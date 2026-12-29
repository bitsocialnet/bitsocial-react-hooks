import { clearFailedRollbacks, persistRollback } from "./publication-rollbacks";
import { syncFields, wasDeleted, type SyncMetadata } from "./sync-metadata";
import chain from "../../lib/chain";
import { retireClient, withClient } from "./client-lifecycle";
import { getLogErrorCode } from "../../lib/log-tags";
import {
  getPendingEdits,
  isPublishEndingError,
  publishWithRecovery,
  releasePublicationClient,
  withPublisher,
} from "./publish-with-recovery";
import {
  getAccountAuthor,
  getPublicationAuthor,
  getStoredAuthorKey,
  getStoredAuthorName,
} from "../../lib/author-identity";
// public accounts actions that are called by the user

import accountsStore from "./accounts-store";
import communitiesStore, { isRetriableCommunityLoadError } from "../communities";
import accountsDatabase from "./accounts-database";
import { applyAccountChanges } from "./account-record";
import accountGenerator from "./account-generator";
import Logger from "@pkcprotocol/pkc-logger";
import validator from "../../lib/validator";
import assert from "../../lib/assert";
const log = Logger({ namespace: "bitsocial-react-hooks:accounts:stores" });
import {
  Account,
  AccountEdit,
  Author,
  Accounts,
  PublishCommentOptions,
  UsePublishCommentOptions,
  Challenge,
  ChallengeVerification,
  PublishVoteOptions,
  PublishCommentEditOptions,
  PublishCommentModerationOptions,
  PublishCommunityEditOptions,
  CreateCommunityOptions,
  ExportCommunityOptions,
  CommunityExport,
  Communities,
  AccountComment,
  AccountVote,
  PublishErrorInfo,
} from "../../types";
import * as accountsActionsInternal from "./accounts-actions-internal";
import {
  backfillPublicationCommunityAddress,
  createPkcCommunity,
  createPkcCommunityEdit,
  getPkcCommunityAddresses,
  normalizeCommunityEditOptionsForPkc,
  normalizePublicationOptionsForStore,
  normalizePublicationOptionsForPkc,
  getChallengeIndexes,
  withPublishChallengeAnswersCompat,
} from "../../lib/pkc-compat";
import {
  getAccountCommentsIndex,
  getAccountCommunities,
  getCommentCidsToAccountsComments,
  getAccountsCommentsIndexes,
  COMMENT_MODERATION_AUTHOR_SUMMARY_KEY,
  getAccountEditPropertySummary,
  fetchCommentLinkDimensions,
  getAccountCommentDepth,
  getAccountCommentPostCid,
  addShortAddressesToAccountComment,
  sanitizeAccountCommentForState,
  sanitizeStoredAccountComment,
  getFreshestLoadedComment,
  getInitAccountCommentsToUpdate,
  isSameAccountComment,
} from "./utils";
import isEqual from "../../lib/is-equal";
import { v4 as uuid } from "uuid";
import utils from "../../lib/utils";
import { addOptimisticVoteMetadata } from "../../lib/utils/optimistic-vote-counts";
import { applyCommunityWordfilters } from "../../lib/wordfilters";

const getAccountCommentByCid = (commentCid?: string) => {
  const { commentCidsToAccountsComments, accountsComments } = accountsStore.getState();
  const accountCommentInfo = commentCid ? commentCidsToAccountsComments[commentCid] : undefined;
  return accountCommentInfo
    ? accountsComments[accountCommentInfo.accountId]?.[accountCommentInfo.accountCommentIndex]
    : undefined;
};

const PUBLICATION_COMMUNITY_LOAD_TIMEOUT_MS = 30_000;
const COMMENT_AUTHOR_LOAD_TIMEOUT_MS = 10_000;

const communityHasPublicationConfig = (community: any) =>
  community &&
  (typeof community.updatedAt === "number" ||
    Object.prototype.hasOwnProperty.call(community, "challenges"));

const findLoadedPublicationCommunity = (communityAddress: string) => {
  const communities = communitiesStore.getState().communities;
  return Object.values(communities).find(
    (community: any) =>
      communityHasPublicationConfig(community) &&
      [community.address, community.name, community.publicKey].includes(communityAddress),
  );
};

const loadPublicationCommunity = async (communityAddress: string, account: Account) => {
  const loadedCommunity = findLoadedPublicationCommunity(communityAddress);
  if (loadedCommunity) return loadedCommunity;

  const community = await createPkcCommunity(account.pkc, { address: communityAddress });
  try {
    if (communityHasPublicationConfig(community)) return community;

    return await new Promise<any>((resolve, reject) => {
      let settled = false;
      let timeout: ReturnType<typeof setTimeout>;
      const cleanup = () => {
        clearTimeout(timeout);
        community.removeListener?.("update", onUpdate);
        community.removeListener?.("error", onError);
      };
      const onUpdate = (updatedCommunity: any) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(updatedCommunity || community);
      };
      const onError = (error: Error) => {
        if (settled) return;
        // pkc-js emits an error on every failed fetch attempt while it keeps retrying;
        // keep waiting for a later update and only fail on non-retriable errors or the timeout
        if (isRetriableCommunityLoadError(error)) return;
        settled = true;
        cleanup();
        reject(error);
      };
      timeout = setTimeout(
        () =>
          onError(
            new Error(`timed out loading challenge settings for community '${communityAddress}'`),
          ),
        PUBLICATION_COMMUNITY_LOAD_TIMEOUT_MS,
      );
      community.once("update", onUpdate);
      community.on("error", onError);
      void Promise.resolve()
        .then(() => community.update())
        .then(() => {
          if (communityHasPublicationConfig(community)) onUpdate(community);
        }, onError);
    });
  } finally {
    await community.stop?.();
  }
};

const loadCommentAuthor = async (
  account: Account,
  commentCid: string,
): Promise<Author | undefined> => {
  const abortController = new AbortController();
  const timeout = setTimeout(() => abortController.abort(), COMMENT_AUTHOR_LOAD_TIMEOUT_MS);
  try {
    const comment = await account.pkc.getComment({
      cid: commentCid,
      abortSignal: abortController.signal,
    });
    return comment?.author;
  } catch (error) {
    log.error("accountsActions.loadCommentAuthor error", {
      commentCid,
      errorCode: getLogErrorCode(error),
    });
  } finally {
    clearTimeout(timeout);
  }
};

const loadPublicationChallenges = async (communityAddress: unknown, account: Account) => {
  if (typeof communityAddress !== "string" || !communityAddress) return;
  const community = await loadPublicationCommunity(communityAddress, account);
  return community?.challenges;
};

const applyPublicationWordfilters = async <T extends Record<string, any>>(
  publicationType: string,
  options: T,
  account: Account,
) =>
  applyCommunityWordfilters(
    publicationType,
    options,
    await loadPublicationChallenges(options.communityAddress, account),
  );

type PublishSession = {
  accountId: string;
  originalIndex: number;
  currentIndex: number;
  comment?: any;
  cancelPreview?: () => void;
  pendingWrite?: AccountComment;
  // called with currentIndex after a deletion of an earlier account comment shifted it
  onIndexChange?: (index: number) => void;
};

// Active publish-session tracking for pending comments (Task 3)
const activePublishSessions = new Map<string, PublishSession>();
const abandonedPublishSessionIds = new Set<string>();

type VotePublishSession = {
  // Callers cancel by the requested CID. The signed vote and its rollback use the filtered CID.
  targetCid?: string;
  // Signing timestamps have second precision, so order rapid votes by invocation.
  sequence: number;
  latestVerified: number;
  latestStoredIndex?: number;
  latestWrite?: Promise<void>;
  // the account vote restored when the burst is abandoned or one of its publications failed: the one
  // the first publication replaced, or the latest verified vote of the burst
  previousAccountVote: AccountVote | undefined;
  publications: Set<any>;
  // votes still waiting on account.pkc.createVote(), they join publications once it resolves
  creating: number;
  // a publication of the burst was rejected or failed to publish, so the session restores
  // previousAccountVote when it ends
  failed?: boolean;
};

// A vote has no pending account comment to delete, so abandoning one restores the account vote that
// the optimistic write in publishVote replaced. Keyed per comment because that is what the caller
// abandons, and because rapid votes on the same comment share one revert target.
const activeVotePublishSessions = new Map<string, VotePublishSession>();

const getVotePublishSessionKey = (accountId: string, commentCid: string) =>
  `${accountId}:${commentCid}`;

const getClientsSnapshotForState = (clients: any): any => {
  if (!clients || typeof clients !== "object") {
    return undefined;
  }
  if (typeof clients.on === "function" || "state" in clients) {
    return { state: clients.state };
  }

  const snapshot: Record<string, any> = {};
  for (const key in clients) {
    const childSnapshot = getClientsSnapshotForState(clients[key]);
    if (childSnapshot !== undefined) {
      snapshot[key] = childSnapshot;
    }
  }
  return Object.keys(snapshot).length > 0 ? snapshot : undefined;
};

const unsafeCommentUpdatePropertyNames = new Set(["__proto__", "constructor", "prototype"]);
// commentUpdate.signature is the community's signature over the update, not the comment's own
// signature, which pkc-js keeps on the publication (and which a pseudonymous community re-signs).
const commentOwnedCommentUpdatePropertyNames = new Set(["signature"]);

const isPlainObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const applyChallengeVerificationCommentUpdateToPublication = (
  challengeVerification: ChallengeVerification | undefined,
  publication: Record<string, any> | undefined,
) => {
  const commentUpdate = challengeVerification?.commentUpdate;
  if (
    !commentUpdate ||
    typeof commentUpdate !== "object" ||
    Array.isArray(commentUpdate) ||
    !publication ||
    typeof publication !== "object"
  ) {
    return;
  }

  for (const key of Object.keys(commentUpdate)) {
    if (
      unsafeCommentUpdatePropertyNames.has(key) ||
      commentOwnedCommentUpdatePropertyNames.has(key)
    ) {
      continue;
    }
    // commentUpdate.author only carries community-side fields such as author.community, so merge
    // it like pkc-js does. Replacing it drops the published author address, which in a pseudonymous
    // community is the community-assigned alias, not the account address.
    if (
      key === "author" &&
      isPlainObject(publication.author) &&
      isPlainObject(commentUpdate.author)
    ) {
      publication.author = { ...publication.author, ...commentUpdate.author };
      continue;
    }
    publication[key] = commentUpdate[key];
  }
};

const syncCommentClientsSnapshot = (
  publishSessionId: string,
  accountId: string,
  publication: any,
) => {
  const session = getPublishSession(publishSessionId);
  if (session?.currentIndex === undefined) {
    return;
  }

  const snapshot = getClientsSnapshotForState(publication?.clients);
  accountsStore.setState(({ accountsComments }) =>
    maybeUpdateAccountComment(accountsComments, accountId, session.currentIndex, (ac, acc) => {
      const updatedAccountComment = { ...acc };
      if (snapshot === undefined) {
        delete updatedAccountComment.clients;
      } else {
        updatedAccountComment.clients = snapshot;
      }
      ac[session.currentIndex] = updatedAccountComment;
    }),
  );
};

// only a community hosted by the connected pkc instance can be edited with community.edit(), for any
// other community pkc.createCommunity() returns a remote instance whose edit() throws. owner roles and
// cached signers don't prove hosting, e.g. an owner using a client that doesn't host the community
// must publish a CommunityEdit over pubsub, which the hosting node accepts from owners
const pkcHostsCommunity = (account: Account, communityAddress: string) =>
  getPkcCommunityAddresses(account.pkc).includes(communityAddress);

const createPublishSession = (accountId: string, index: number) => {
  const sessionId = uuid();
  activePublishSessions.set(sessionId, {
    accountId,
    originalIndex: index,
    currentIndex: index,
  });
  return sessionId;
};

// A pending comment takes the next row of its account's live comment list, so the first saves of
// an account's pending comments run one at a time: two overlapping publishComment calls that read
// the length before either saved its row would get the same index and overwrite each other.
const accountCommentAppendQueues = new Map<string, Promise<unknown>>();
const queueAccountCommentAppend = <T>(accountId: string, append: () => Promise<T>) => {
  const previousAppend = accountCommentAppendQueues.get(accountId) || Promise.resolve();
  const queuedAppend = previousAppend.catch(() => {}).then(append);
  accountCommentAppendQueues.set(accountId, queuedAppend);
  return queuedAppend.finally(() => {
    if (accountCommentAppendQueues.get(accountId) === queuedAppend) {
      accountCommentAppendQueues.delete(accountId);
    }
  });
};

const updatePublishSessionComment = (sessionId: string, comment?: any) => {
  const session = activePublishSessions.get(sessionId);
  if (!session) {
    return;
  }
  activePublishSessions.set(sessionId, { ...session, comment });
};

const abandonAndStopPublishSession = (accountId: string, index: number) => {
  const session = getPublishSessionByCurrentIndex(accountId, index);
  if (!session) return;
  abandonedPublishSessionIds.add(session.sessionId);
  session.cancelPreview?.();
  try {
    const stop = session.comment?.stop?.bind(session.comment);
    void Promise.resolve(stop?.())
      .finally(() => releasePublicationClient(session.comment))
      .catch((error) =>
        log.error("comment stop failed", { accountId, index, errorCode: getLogErrorCode(error) }),
      );
  } catch (e) {
    releasePublicationClient(session.comment);
    log.error("comment.stop() error during abandon", {
      accountId,
      index,
      errorCode: getLogErrorCode(e),
    });
  }
  activePublishSessions.delete(session.sessionId);
  return session.pendingWrite;
};

// deleteAccount only abandons the publish sessions that exist when it starts, so a publication that
// reaches its first save later checks that its account is still there
const deletingAccountIds = new Set<string>();
const isAccountDeleted = (accountId: string) =>
  deletingAccountIds.has(accountId) || !accountsStore.getState().accounts?.[accountId];

// a deleted account's pending comments and votes would otherwise keep publishing and write their
// results for an account that no longer exists
const abandonAccountPublishSessions = (accountId: string) => {
  for (const session of activePublishSessions.values()) {
    if (session.accountId === accountId) {
      abandonAndStopPublishSession(accountId, session.currentIndex);
    }
  }
  const toStop = getPendingEdits(accountId);
  const votePublishSessionKeyPrefix = getVotePublishSessionKey(accountId, "");
  for (const [key, session] of activeVotePublishSessions) {
    if (!key.startsWith(votePublishSessionKeyPrefix)) continue;
    activeVotePublishSessions.delete(key);
    toStop.push(...session.publications);
  }
  for (const publication of toStop) {
    Promise.resolve()
      .then(() => publication?.stop?.())
      .finally(() => releasePublicationClient(publication))
      .catch((error) =>
        log.error("publication.stop() error during account delete", {
          accountId,
          errorCode: getLogErrorCode(error),
        }),
      );
  }
};

const startVotePublishSession = (accountId: string, commentCid: string) => {
  const key = getVotePublishSessionKey(accountId, commentCid);
  const session = activeVotePublishSessions.get(key);
  // a retry or a rapid second vote joins the running session so the revert target stays the vote the
  // user had before any of them was published
  if (session) return session;
  const startedSession: VotePublishSession = {
    sequence: 0,
    latestVerified: 0,
    previousAccountVote: undefined,
    publications: new Set(),
    creating: 0,
  };
  activeVotePublishSessions.set(key, startedSession);
  return startedSession;
};

const endVotePublishSession = (accountId: string, commentCid: string) => {
  activeVotePublishSessions.delete(getVotePublishSessionKey(accountId, commentCid));
};

// A community can rewrite vote.commentCid. Only one session can own the optimistic
// write for the resulting CID, or cancelling either one could undo the other's vote.
const bindVoteTarget = (accountId: string, session: VotePublishSession, targetCid: string) => {
  if (session.targetCid === targetCid) return;
  if (session.targetCid !== undefined) {
    throw Error("The community changed the vote target while a vote was pending");
  }
  const prefix = getVotePublishSessionKey(accountId, "");
  for (const [key, other] of activeVotePublishSessions) {
    if (other.targetCid === targetCid && key.startsWith(prefix)) {
      throw Error("Another pending vote has the same vote target after word filtering");
    }
  }
  session.targetCid = targetCid;
  session.previousAccountVote = accountsStore.getState().accountsVotes[accountId]?.[targetCid];
};

const restoreAccountVote = async (
  accountId: string,
  { targetCid: commentCid, previousAccountVote, latestStoredIndex }: VotePublishSession,
) => {
  if (commentCid === undefined || isAccountDeleted(accountId)) return;
  const currentAccountVote = accountsStore.getState().accountsVotes[accountId]?.[commentCid];
  // nothing was written optimistically, so there is nothing to restore
  if (currentAccountVote === previousAccountVote) return;
  // the account votes database only appends, so a comment with no earlier vote is restored to an
  // explicit neutral vote rather than by deleting the abandoned one
  const restoredAccountVote: AccountVote = previousAccountVote ?? {
    commentCid,
    vote: 0,
    timestamp: Math.floor(Date.now() / 1000),
  };
  // A new vote must inherit the last verified value even if storage needs a retry.
  accountsStore.setState(({ accountsVotes }) => ({
    accountsVotes: {
      ...accountsVotes,
      [accountId]: { ...accountsVotes[accountId], [commentCid]: restoredAccountVote },
    },
  }));
  await persistRollback(accountId, () =>
    accountsDatabase.addAccountVote(accountId, restoredAccountVote, latestStoredIndex),
  );
};

const isPublishSessionAbandoned = (sessionId: string) => abandonedPublishSessionIds.has(sessionId);

const getPublishSession = (sessionId: string) => activePublishSessions.get(sessionId);

/** Returns state update or {} when accountComment not yet in state (no-op). Exported for coverage. */
export const maybeUpdateAccountComment = (
  accountsComments: Record<string, any[]>,
  accountId: string,
  index: number,
  updater: (accountComments: any[], accountComment: any) => void,
) => {
  const accountComments = [...(accountsComments[accountId] || [])];
  const accountComment = accountComments[index];
  if (!accountComment) return {};
  updater(accountComments, accountComment);
  return { accountsComments: { ...accountsComments, [accountId]: accountComments } };
};

const getPublishSessionByCurrentIndex = (
  accountId: string,
  index: number,
): ({ sessionId: string } & PublishSession) | undefined => {
  for (const [key, session] of activePublishSessions) {
    if (session.accountId === accountId && session.currentIndex === index) {
      return { sessionId: key, ...session };
    }
  }
  return undefined;
};

const shiftPublishSessionIndicesAfterDelete = (accountId: string, deletedIndex: number) => {
  for (const session of activePublishSessions.values()) {
    if (session.accountId === accountId && session.currentIndex > deletedIndex) {
      session.currentIndex -= 1;
    }
  }
};

// the sessions shifted by a deletion are the ones now at or after the deleted index
const notifyShiftedPublishSessions = (accountId: string, deletedIndex: number) => {
  for (const session of activePublishSessions.values()) {
    if (session.accountId === accountId && session.currentIndex >= deletedIndex) {
      session.onIndexChange?.(session.currentIndex);
    }
  }
};

const cleanupPublishSessionOnTerminal = (sessionId: string) => {
  activePublishSessions.delete(sessionId);
  abandonedPublishSessionIds.delete(sessionId);
};

export const doesStoredAccountEditMatch = (storedAccountEdit: any, targetStoredAccountEdit: any) =>
  storedAccountEdit?.clientId && targetStoredAccountEdit?.clientId
    ? storedAccountEdit.clientId === targetStoredAccountEdit.clientId
    : isEqual(storedAccountEdit, targetStoredAccountEdit);

export const sanitizeStoredAccountEdit = (storedAccountEdit: any) => {
  const sanitizedStoredAccountEdit = { ...storedAccountEdit };
  delete sanitizedStoredAccountEdit.signer;
  delete sanitizedStoredAccountEdit.author;
  return sanitizedStoredAccountEdit;
};

const accountEditNonPropertyNames = new Set([
  "author",
  "signer",
  "clientId",
  "commentCid",
  "communityAddress",
  "communityAddress",
  "communityEdit",
  "communityEdit",
  "timestamp",
]);

const normalizeStoredAccountEditForSummary = (storedAccountEdit: any) => {
  const normalizedEdit = { ...storedAccountEdit };
  const commentModeration = normalizedEdit.commentModeration;
  if (commentModeration && typeof commentModeration === "object") {
    const { author, ...commentModerationProperties } = commentModeration;
    Object.assign(normalizedEdit, commentModerationProperties);
    if (Object.prototype.hasOwnProperty.call(commentModeration, "author")) {
      normalizedEdit[COMMENT_MODERATION_AUTHOR_SUMMARY_KEY] = author;
    }
    normalizedEdit.commentModeration = undefined;
  }
  const communityEdit = normalizedEdit.communityEdit ?? normalizedEdit.communityEdit;
  if (communityEdit && typeof communityEdit === "object") {
    Object.assign(normalizedEdit, communityEdit);
  }
  delete normalizedEdit.communityEdit;
  delete normalizedEdit.communityEdit;
  return normalizedEdit;
};

const getStoredAccountEditTarget = (storedAccountEdit: any) =>
  storedAccountEdit.commentCid ||
  storedAccountEdit.communityAddress ||
  storedAccountEdit.communityAddress;

// The host can apply edits in arrival order. The local history is append-only
// apart from rollbacks, so it also orders edits made in the same second.
const canReplayEdit =
  (account: Account, edit: AccountEdit, onSuperseded: (timeout: unknown) => Promise<void>) =>
  (timeout: unknown) => {
    const accountId = account.id;
    if (isAccountDeleted(accountId)) return false;
    const target = getStoredAccountEditTarget(edit);
    const edits = accountsStore.getState().accountsEdits[accountId]?.[target] ?? [];
    const index = edits.findIndex((entry) => entry.clientId === edit.clientId);
    // A moderation can start publishing before its initial storage write completes.
    if (index < 0 || index === edits.length - 1) return true;
    const original = normalizeStoredAccountEditForSummary(edit);
    const fields = Object.keys(original).filter(
      (field) => original[field] !== undefined && !accountEditNonPropertyNames.has(field),
    );
    for (let i = index + 1; i < edits.length; i++) {
      const newer = normalizeStoredAccountEditForSummary(edits[i]);
      if (fields.some((field) => newer[field] !== undefined)) {
        void withPublisher(account, () => onSuperseded(timeout));
        return false;
      }
    }
    return true;
  };

export const addStoredAccountEditSummaryToState = (
  accountsEditsSummaries: Record<string, Record<string, any>>,
  accountId: string,
  storedAccountEdit: any,
) => {
  const editTarget = getStoredAccountEditTarget(storedAccountEdit);
  if (!editTarget) {
    return { accountsEditsSummaries };
  }

  const accountEditsSummary = accountsEditsSummaries[accountId] || {};
  const targetSummary = accountEditsSummary[editTarget] || {};
  const nextSummary = getAccountEditPropertySummary([storedAccountEdit], targetSummary);

  return {
    accountsEditsSummaries: {
      ...accountsEditsSummaries,
      [accountId]: {
        ...accountEditsSummary,
        [editTarget]: nextSummary,
      },
    },
  };
};

export const removeStoredAccountEditSummaryFromState = (
  accountsEditsSummaries: Record<string, Record<string, any>>,
  accountsEdits: Record<string, Record<string, any[]>>,
  accountId: string,
  storedAccountEdit: any,
) => {
  const editTarget = getStoredAccountEditTarget(storedAccountEdit);
  if (!editTarget) {
    return { accountsEditsSummaries };
  }

  let deletedEdit = false;
  const editsForTarget = (accountsEdits[accountId]?.[editTarget] || []).filter((storedEdit) => {
    if (!deletedEdit && doesStoredAccountEditMatch(storedEdit, storedAccountEdit)) {
      deletedEdit = true;
      return false;
    }
    return true;
  });
  const nextTargetSummary = getAccountEditPropertySummary(editsForTarget);
  const nextAccountSummary = { ...(accountsEditsSummaries[accountId] || {}) };
  if (Object.keys(nextTargetSummary).length > 0) {
    nextAccountSummary[editTarget] = nextTargetSummary;
  } else {
    delete nextAccountSummary[editTarget];
  }

  return {
    accountsEditsSummaries: {
      ...accountsEditsSummaries,
      [accountId]: nextAccountSummary,
    },
  };
};

export const hasTerminalChallengeVerificationError = (challengeVerification: any) => {
  const challengeErrors = challengeVerification?.challengeErrors;
  const hasChallengeErrors = Array.isArray(challengeErrors)
    ? challengeErrors.length > 0
    : challengeErrors && typeof challengeErrors === "object"
      ? Object.keys(challengeErrors).length > 0
      : Boolean(challengeErrors);

  return (
    !challengeVerification?.challengeSuccess &&
    (hasChallengeErrors || Boolean(challengeVerification?.reason))
  );
};

// Decide once, before calling application code. A reason or challenge error rejects the
// publication itself, so resending the same content would loop indefinitely.
const challengeRetryDecision = (
  verification: ChallengeVerification,
  lastChallenge: Challenge | undefined,
  active: boolean,
) => {
  const terminal = hasTerminalChallengeVerificationError(verification);
  return {
    terminal,
    isRetrying: active && !!lastChallenge && !verification.challengeSuccess && !terminal,
  };
};

/**
 * Reports the errors of one publication to a publish action's onError with whether each ended the
 * publish, and runs onPublishEnd before reporting the one that did. Only the first error that ends
 * it is final, none after its challenge verification decided it, and an error pkc-js both emits and
 * rejects publish() with (when every pubsub provider threw or the community's challenge exchange is
 * disabled) is reported once. A rejected publish() ends the publish, although pkc-js leaves the
 * state "publishing" when it rejects before a challenge exchange exists (signing, the RPC call).
 */
const createPublicationErrorReporter = (
  publication: any,
  onError: ((error: unknown, publication: any, info: PublishErrorInfo) => void) | undefined,
  onPublishEnd: () => Promise<void> | void,
) => {
  let publishEnded = false;
  let lastReportedError: unknown;
  const report = async (error: unknown, endsPublish: boolean) => {
    if (error === lastReportedError) return;
    lastReportedError = error;
    const final = endsPublish && !publishEnded;
    if (final) {
      publishEnded = true;
      await onPublishEnd();
    }
    onError?.(error, publication, { final });
  };
  return {
    reportErrorEvent: (error: unknown) => report(error, isPublishEndingError(publication, error)),
    reportPublishRejection: (error: unknown) => report(error, true),
    onChallengeVerification: () => {
      publishEnded = true;
    },
  };
};

export const addStoredAccountEditToState = (
  accountsEdits: Record<string, Record<string, any[]>>,
  accountId: string,
  storedAccountEdit: any,
  storedTargetEdits?: any[],
) => {
  const accountEdits = accountsEdits[accountId] || {};
  const editTarget = getStoredAccountEditTarget(storedAccountEdit);
  if (!editTarget) {
    return { accountsEdits };
  }
  const commentEdits = accountEdits[editTarget] || [];
  return {
    accountsEdits: {
      ...accountsEdits,
      [accountId]: {
        ...accountEdits,
        [editTarget]: storedTargetEdits ?? [...commentEdits, storedAccountEdit],
      },
    },
  };
};

export const removeStoredAccountEditFromState = (
  accountsEdits: Record<string, Record<string, any[]>>,
  accountId: string,
  storedAccountEdit: any,
) => {
  const accountEdits = accountsEdits[accountId] || {};
  const editTarget = getStoredAccountEditTarget(storedAccountEdit);
  if (!editTarget) {
    return { accountsEdits };
  }
  const commentEdits = accountEdits[editTarget] || [];
  let deletedEdit = false;
  const nextCommentEdits = commentEdits.filter((commentEdit) => {
    if (!deletedEdit && doesStoredAccountEditMatch(commentEdit, storedAccountEdit)) {
      deletedEdit = true;
      return false;
    }
    return true;
  });

  const nextAccountEdits =
    nextCommentEdits.length > 0
      ? {
          ...accountEdits,
          [editTarget]: nextCommentEdits,
        }
      : Object.fromEntries(
          Object.entries(accountEdits).filter(([target]) => target !== editTarget),
        );

  return {
    accountsEdits: {
      ...accountsEdits,
      [accountId]: nextAccountEdits,
    },
  };
};

const addNewAccountToDatabaseAndState = async (newAccount: Account) => {
  // add to database first to init the account
  await accountsDatabase.addAccount(newAccount);
  // use database data for these because it's easier
  const [newAccountIds, newAccountNamesToAccountIds] = await Promise.all<any>([
    accountsDatabase.accountsMetadataDatabase.getItem("accountIds"),
    accountsDatabase.accountsMetadataDatabase.getItem("accountNamesToAccountIds"),
  ]);

  // set the new state
  const {
    accounts,
    accountsComments,
    accountsCommentsIndexes,
    accountsVotes,
    accountsEdits,
    accountsEditsSummaries,
    accountsEditsLoaded,
    accountsCommentsReplies,
    accountsDeletedNotifications,
  } = accountsStore.getState();
  const newAccounts = { ...accounts, [newAccount.id]: newAccount };
  const newState: any = {
    accounts: newAccounts,
    accountIds: newAccountIds,
    accountNamesToAccountIds: newAccountNamesToAccountIds,
    accountsComments: { ...accountsComments, [newAccount.id]: [] },
    accountsCommentsIndexes: {
      ...accountsCommentsIndexes,
      [newAccount.id]: getAccountCommentsIndex([]),
    },
    accountsVotes: { ...accountsVotes, [newAccount.id]: {} },
    accountsEdits: { ...accountsEdits, [newAccount.id]: {} },
    accountsEditsSummaries: { ...accountsEditsSummaries, [newAccount.id]: {} },
    accountsEditsLoaded: { ...accountsEditsLoaded, [newAccount.id]: false },
    accountsCommentsReplies: { ...accountsCommentsReplies, [newAccount.id]: {} },
    accountsDeletedNotifications: { ...accountsDeletedNotifications, [newAccount.id]: {} },
  };
  // if there is only 1 account, make it active
  // otherwise stay on the same active account
  if (newAccountIds.length === 1) {
    newState.activeAccountId = newAccount.id;
  }
  accountsStore.setState(newState);
};

export const createAccount = async (accountName?: string) => {
  const newAccount: Account = await accountGenerator.generateDefaultAccount();
  if (accountName) {
    newAccount.name = accountName;
  }
  try {
    await addNewAccountToDatabaseAndState(newAccount);
  } catch (error) {
    retireUnusedClient(newAccount.pkc);
    throw error;
  }
  log("accountsActions.createAccount", { accountName, accountId: newAccount.id });
};

const retireUnusedClient = (client: Account["pkc"], successor?: Account) => {
  if (!Object.values(accountsStore.getState().accounts).some((live) => live.pkc === client)) {
    retireClient(client, successor);
  }
};

export const deleteAccount = async (accountName?: string) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  assert(
    account?.id,
    `accountsActions.deleteAccount account.id '${account?.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`,
  );
  // until the store drops the account, publications and notification mutations must not start
  deletingAccountIds.add(account.id);
  accountsActionsInternal.beginDeletingAccountNotifications(account.id);
  try {
    abandonAccountPublishSessions(account.id);
    // pending comment or notification writes already queued finish before the account is cleared
    await accountCommentAppendQueues.get(account.id)?.catch(() => {});
    await accountsActionsInternal.waitForAccountNotificationsMutations(account.id);
    await accountsDatabase.removeAccount(account);
    clearFailedRollbacks(account.id);
    const [newAccountIds, newActiveAccountId, newAccountNamesToAccountIds] = await Promise.all<any>(
      [
        accountsDatabase.accountsMetadataDatabase.getItem("accountIds"),
        accountsDatabase.accountsMetadataDatabase.getItem("activeAccountId"),
        accountsDatabase.accountsMetadataDatabase.getItem("accountNamesToAccountIds"),
      ],
    );
    const removed = accountsStore.getState().accounts[account.id];
    // from the live state: other accounts may have saved comments, votes, edits or replies during
    // the awaits above
    accountsStore.setState((state) => {
      const withoutAccount = <T extends Record<string, any>>(map: T): T => {
        const newMap = { ...map };
        delete newMap[account.id];
        return newMap;
      };
      const newAccountsComments = withoutAccount(state.accountsComments);
      return {
        accounts: withoutAccount(state.accounts),
        accountIds: newAccountIds,
        activeAccountId: newActiveAccountId,
        accountNamesToAccountIds: newAccountNamesToAccountIds,
        accountsComments: newAccountsComments,
        accountsCommentsIndexes: withoutAccount(state.accountsCommentsIndexes),
        commentCidsToAccountsComments: getCommentCidsToAccountsComments(newAccountsComments),
        accountsVotes: withoutAccount(state.accountsVotes),
        accountsEdits: withoutAccount(state.accountsEdits),
        accountsEditsSummaries: withoutAccount(state.accountsEditsSummaries),
        accountsEditsLoaded: withoutAccount(state.accountsEditsLoaded),
        accountsCommentsReplies: withoutAccount(state.accountsCommentsReplies),
        accountsDeletedNotifications: withoutAccount(state.accountsDeletedNotifications),
      };
    });
    accountsActionsInternal.stopAccountCommentUpdates(account.id);
    const remaining = accountsStore.getState();
    retireUnusedClient(
      removed?.pkc,
      remaining.accounts[remaining.activeAccountId!] ?? Object.values(remaining.accounts)[0],
    );
  } finally {
    deletingAccountIds.delete(account.id);
    accountsActionsInternal.endDeletingAccountNotifications(account.id);
  }
};

export const setActiveAccount = async (accountName: string) => {
  const { accounts, accountNamesToAccountIds } = accountsStore.getState();
  assert(accountNamesToAccountIds, `can't use accountsStore.accountActions before initialized`);
  validator.validateAccountsActionsSetActiveAccountArguments(accountName);
  const accountId = accountNamesToAccountIds[accountName];
  assert(
    accounts[accountId]?.id && !deletingAccountIds.has(accountId),
    `cannot activate unavailable account '${accountName}'`,
  );
  await accountsDatabase.setActiveAccountId(accountId);
  log("accountsActions.setActiveAccount", { accountName, accountId });
  accountsStore.setState({ activeAccountId: accountId });
};

type AccountSaveQueue = { pending: Promise<void>; lastSaved?: Account };
const setAccountMutations = new Map<string, AccountSaveQueue>();

export const setAccount = (account: Account) => saveAccount(account);

const saveAccount = async (account: Account, rotationSource?: Account) => {
  const { accounts } = accountsStore.getState();
  validator.validateAccountsActionsSetAccountArguments(account);
  assert(
    accounts?.[account.id],
    `cannot set account with account.id '${account.id}' id does not exist in database`,
  );
  const snapshot = accountsDatabase.getAccountSnapshot(accounts[account.id]);
  // Earlier optimistic writes must settle before we compare against local state. A rollback
  // from one of them is not a newer edit to replay over this save.
  const earlierWrites = Array.from(
    pendingAccountFields.get(account.id)?.values() ?? [],
    (field) => field.latestWrite,
  );

  const queue: AccountSaveQueue = setAccountMutations.get(account.id) ?? {
    pending: Promise.resolve(),
  };
  const saving = queue.pending
    .catch(() => {})
    .then(async () => {
      if (earlierWrites.length) await Promise.allSettled(earlierWrites);
      // Saved-comment actions publish their local result after persistence; let prior ones finish
      // before taking the local reconciliation snapshot.
      while (savedCommentMutationQueues.has(account.id)) {
        await savedCommentMutationQueues.get(account.id)?.catch(() => {});
      }
      const beforeSave = accountsStore.getState().accounts[account.id];
      assert(beforeSave?.id, `account '${account.id}' was removed while setting the account`);
      // A queued edit can undo an earlier save before it appears in the store. Compare with
      // that submission, excluding other tabs' fields learned when we reloaded after saving.
      const previousAccount = queue.lastSaved ?? snapshot;

      await validator.validateAccountsActionsSetAccountAuthorName(
        account.author,
        previousAccount.author,
        beforeSave.pkc?.nameResolvers,
      );
      account = { ...account, author: getAccountAuthor(account, previousAccount.author) };
      if (beforeSave.signerSeedExposed) account.signerSeedExposed = true;
      if (
        account.author.name !== previousAccount.author.name ||
        account.author.publicKey !== previousAccount.author.publicKey
      ) {
        const communities = await getAccountCommunities(
          account,
          () => communitiesStore.getState().communities,
        );
        account = { ...account, communities };
      }

      // use this function to serialize and update all databases
      await accountsDatabase.addAccount(account, { previousAccount, rotationSource });
      queue.lastSaved = account;
      const newAccountNamesToAccountIds =
        await accountsDatabase.accountsMetadataDatabase.getItem<any>("accountNamesToAccountIds");
      const newAccount = await accountsDatabase.getAccount(account.id, beforeSave);
      log("accountsActions.setAccount", { accountId: newAccount.id });
      accountsStore.setState(({ accounts: latestAccounts }) => {
        if (!latestAccounts[account.id]) return {};
        return {
          accounts: {
            ...latestAccounts,
            [newAccount.id]: applyAccountChanges(
              newAccount,
              beforeSave,
              latestAccounts[account.id],
            ),
          },
          accountNamesToAccountIds: newAccountNamesToAccountIds,
        };
      });
      const current = accountsStore.getState().accounts[account.id];
      if (current && beforeSave.pkc !== current.pkc) {
        accountsActionsInternal.stopAccountCommentUpdates(account.id, current);
        retireUnusedClient(beforeSave.pkc, current);
      }
      if (current?.pkc !== newAccount.pkc) retireUnusedClient(newAccount.pkc, current);
    });
  queue.pending = saving;
  setAccountMutations.set(account.id, queue);
  try {
    await saving;
  } finally {
    if (queue.pending === saving) setAccountMutations.delete(account.id);
  }
};

/** Explicit rotation changes the wallet address. A pass on the old address cannot move with it. */
export const rotateAccountEthWallet = async (accountName?: string) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  const id = accountName === undefined ? activeAccountId : accountNamesToAccountIds[accountName];
  const account = id && accounts[id];
  assert(
    account &&
      account.ethWalletDerivation === "legacy" &&
      (await chain.isAccountEthWallet(account)),
    "Only a legacy built-in ETH wallet can be rotated. Disconnect any external wallet first.",
  );
  const eth = await chain.getEthWalletFromPkcPrivateKey(account.signer.privateKey);
  assert(eth, "Could not derive the new ETH wallet");
  if (accountsStore.getState().accounts[id!] !== account)
    throw Error("Account changed during wallet rotation");
  await saveAccount(
    {
      ...account,
      ethWalletDerivation: "hkdf-v1",
      signerSeedExposed: true,
      author: { ...account.author, wallets: { ...account.author.wallets, eth } },
    },
    accountsDatabase.getAccountSnapshot(account),
  );
  return eth;
};

export const setAccountsOrder = async (newOrderedAccountNames: string[]) => {
  const { accounts, accountNamesToAccountIds } = accountsStore.getState();
  assert(
    accounts && accountNamesToAccountIds,
    `can't use accountsStore.accountActions before initialized`,
  );
  const accountIds = [];
  const accountNames = [];
  for (const accountName of newOrderedAccountNames) {
    const accountId = accountNamesToAccountIds[accountName];
    accountIds.push(accountId);
    accountNames.push(accounts[accountId].name);
  }
  validator.validateAccountsActionsSetAccountsOrderArguments(newOrderedAccountNames, accountNames);
  log("accountsActions.setAccountsOrder", {
    previousAccountNames: accountNames,
    newAccountNames: newOrderedAccountNames,
  });
  await accountsDatabase.accountsMetadataDatabase.setItem("accountIds", accountIds);
  accountsStore.setState({ accountIds });
};

// PKC exports unpadded base64, but a backup can spell the same signer with padding.
const signerKeyForComparison = (key: string) => {
  try {
    const bytes = atob(key);
    if (bytes.length === 32) return btoa(bytes);
  } catch {
    // Preserve exact matching for old, non-base64 identifiers.
  }
  return key;
};

// The account on this device with the backup's signing key, if any. Accounts that an older
// version imported as copies share a key; the first in the accounts order is used.
const getAccountWithSameSigner = (
  accounts: Accounts,
  accountIds: string[] | undefined,
  importedAccount: Account,
) => {
  const importedPrivateKey = importedAccount?.signer?.privateKey;
  if (!importedPrivateKey || typeof importedPrivateKey !== "string") {
    return;
  }
  const importedKey = signerKeyForComparison(importedPrivateKey);
  for (const accountId of accountIds?.length ? accountIds : Object.keys(accounts)) {
    const key = accounts[accountId]?.signer?.privateKey;
    if (typeof key === "string" && signerKeyForComparison(key) === importedKey) {
      return accounts[accountId];
    }
  }
};

// Merge a backup of an account already on this device into it, so its history is not split
// between two copies. The account's own name and settings stay as they are. New comments wait
// in the append queue until the merged ones are in the store, so a comment published meanwhile
// gets the index after them, the one the database gives it.
export const mergeImportedAccountHistory = (
  account: Account,
  imported: any,
  { sync = false } = {},
) =>
  queueAccountCommentAppend(account.id, async () => {
    if (isAccountDeleted(account.id)) {
      throw Error(`accountsActions.importAccount account '${account.id}' was deleted`);
    }
    const {
      replacedAccountComments,
      appendedAccountComments,
      changedAccountVotes,
      changedAccountEditsSummary,
      error,
    } = await accountsDatabase.mergeAccountHistory(
      account.id,
      {
        accountComments: imported.accountComments || [],
        accountVotes: imported.accountVotes || [],
        accountEdits: imported.accountEdits || [],
      },
      {
        sync,
        // runs before an edit queued after the merge is written, so that edit's summary update
        // lands after this one
        onEditsSummaryChanged: (changedAccountEditsSummary) =>
          accountsStore.setState((state) => ({
            accountsEditsSummaries: {
              ...state.accountsEditsSummaries,
              [account.id]: {
                ...state.accountsEditsSummaries[account.id],
                ...changedAccountEditsSummary,
              },
            },
          })),
      },
    );

    // patch only what the merge changed, so comments still publishing keep their live state and
    // votes published meanwhile stay (the edits summary is patched in the edits write queue)
    const mergedAccountComments: AccountComment[] = [];
    accountsStore.setState((state) => {
      const accountComments = [...(state.accountsComments[account.id] || [])];
      // a deletion during the merge moves rows, in the store at once and in the database after the
      // merge, so a replaced row is found by what it is and appended rows go after the live rows
      for (const replacedAccountComment of replacedAccountComments) {
        const index = accountComments.findIndex(
          (accountComment) =>
            !accountComment?.cid && isSameAccountComment(accountComment, replacedAccountComment),
        );
        if (index !== -1) {
          accountComments[index] = { ...replacedAccountComment, index };
          mergedAccountComments.push(accountComments[index]);
        }
      }
      for (const appendedAccountComment of appendedAccountComments) {
        const index = accountComments.length;
        accountComments.push({ ...appendedAccountComment, index });
        mergedAccountComments.push(accountComments[index]);
      }
      const accountVotes = { ...state.accountsVotes[account.id] };
      for (const [commentCid, { vote, previousVote }] of Object.entries(changedAccountVotes)) {
        // a vote published during the import is newer than the backup's
        const currentVote = accountVotes[commentCid];
        if (
          currentVote?.timestamp === previousVote?.timestamp &&
          currentVote?.vote === previousVote?.vote
        ) {
          accountVotes[commentCid] = vote;
        }
      }
      return {
        accountsComments: { ...state.accountsComments, [account.id]: accountComments },
        accountsCommentsIndexes: {
          ...state.accountsCommentsIndexes,
          [account.id]: getAccountCommentsIndex(accountComments),
        },
        commentCidsToAccountsComments: getCommentCidsToAccountsComments({
          ...state.accountsComments,
          [account.id]: accountComments,
        }),
        accountsVotes: { ...state.accountsVotes, [account.id]: accountVotes },
      };
    });
    if (Object.keys(changedAccountEditsSummary).length > 0) {
      // the merge is saved, so a failed reload does not fail the import; the next use retries it
      await accountsStore
        .getState()
        .accountsActionsInternal.reloadAccountEditsAfterMerge(account.id)
        .catch((error: unknown) =>
          log.error("accountsActions.importAccount reloadAccountEditsAfterMerge error", {
            accountId: account.id,
            error,
          }),
        );
    }

    log("accountsActions.importAccount merged into existing account", {
      accountId: account.id,
      mergedCommentCount: mergedAccountComments.length,
      changedVoteCount: Object.keys(changedAccountVotes).length,
      changedEditTargetCount: Object.keys(changedAccountEditsSummary).length,
    });
    startUpdatingImportedAccountComments(account, mergedAccountComments);
    // the parts of the history that were merged are applied above, so the store matches the database
    if (error) {
      throw error;
    }
    return accountsStore.getState().accounts[account.id];
  });

// Match normal startup: refresh only the ten newest comments instead of opening a watcher
// for the entire imported history at once.
const startUpdatingImportedAccountComments = (
  account: Account,
  accountComments: AccountComment[],
) => {
  for (const { accountComment } of getInitAccountCommentsToUpdate({
    [account.id]: accountComments,
  })) {
    accountsStore
      .getState()
      .accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        accountComment,
        account,
        accountComment.index,
      )
      .catch((error: unknown) =>
        log.error(
          "accountsActions.importAccount startUpdatingAccountCommentOnCommentUpdateEvents error",
          {
            accountId: account.id,
            commentCid: accountComment.cid,
            accountCommentIndex: accountComment.index,
            errorCode: getLogErrorCode(error),
          },
        ),
      );
  }
};

export const importAccount = async (serializedAccount: string): Promise<Account> => {
  const {
    accounts,
    accountIds: orderedAccountIds,
    accountNamesToAccountIds,
    activeAccountId,
  } = accountsStore.getState();
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let imported;
  try {
    imported = JSON.parse(serializedAccount);
  } catch (e) {}
  assert(
    imported?.account && imported?.account?.id && imported?.account?.name,
    `accountsActions.importAccount failed JSON.stringify json serializedAccount '${serializedAccount}'`,
  );

  // A backup of an account already on this device (e.g. exported again from another device)
  // updates that account instead of adding a copy with the same key.
  const existingAccount = getAccountWithSameSigner(accounts, orderedAccountIds, imported.account);
  if (existingAccount) {
    if (
      !existingAccount.signerSeedExposed &&
      (!(imported.account.version >= 8) ||
        imported.account.signerSeedExposed !== false ||
        imported.account.ethWalletDerivation !== "hkdf-v1")
    ) {
      await setAccount({ ...existingAccount, signerSeedExposed: true });
    }
    return mergeImportedAccountHistory(existingAccount, imported);
  }

  // add community roles already in communities store to imported account
  // TODO: add test to check if roles get added
  imported.account.author = getAccountAuthor(imported.account);
  // Preserve the imported name when possible; otherwise use the next available numeric suffix.
  const importedAccountName = imported.account.name;
  let accountNameNumber = 2;
  while (accountNamesToAccountIds[imported.account.name]) {
    imported.account.name = `${importedAccountName} ${accountNameNumber}`;
    accountNameNumber++;
  }

  // Always assign a new local id so a backup cannot overwrite an existing account.
  const accountToImport = {
    ...accountGenerator.getDefaultAccountFields(),
    ...imported.account,
    id: uuid(),
  };

  // Hydrate the imported identity once, then persist its history in bulk instead of replaying
  // every record through the single-publication write path.
  const newAccount = await accountsDatabase.addAccount(accountToImport, {
    returnHydratedAccount: true,
  });
  assert(newAccount, `accountsActions.importAccount failed to hydrate imported account`);
  let importedHistory;
  let accountIds;
  let newAccountNamesToAccountIds;
  try {
    if (Object.keys(communitiesStore.getState().communities).length) {
      newAccount.communities = await getAccountCommunities(
        newAccount,
        () => communitiesStore.getState().communities,
      );
      await accountsDatabase.addAccount(newAccount);
    }
    importedHistory = await accountsDatabase.importAccountHistory(newAccount.id, {
      accountComments: imported.accountComments || [],
      accountVotes: imported.accountVotes || [],
      accountEdits: imported.accountEdits || [],
    });
    [accountIds, newAccountNamesToAccountIds] = await Promise.all<any>([
      accountsDatabase.accountsMetadataDatabase.getItem("accountIds"),
      accountsDatabase.accountsMetadataDatabase.getItem("accountNamesToAccountIds"),
    ]);
  } catch (error) {
    try {
      await accountsDatabase.removeAccount(newAccount);
    } finally {
      retireUnusedClient(newAccount.pkc);
    }
    throw error;
  }
  const { accountComments, accountVotes, accountEditsSummary } = importedHistory;

  accountsStore.setState((state) => ({
    accounts: { ...state.accounts, [newAccount.id]: newAccount },
    accountIds,
    accountNamesToAccountIds: newAccountNamesToAccountIds,
    accountsComments: { ...state.accountsComments, [newAccount.id]: accountComments },
    accountsCommentsIndexes: {
      ...state.accountsCommentsIndexes,
      [newAccount.id]: getAccountCommentsIndex(accountComments),
    },
    commentCidsToAccountsComments: getCommentCidsToAccountsComments({
      ...state.accountsComments,
      [newAccount.id]: accountComments,
    }),
    accountsVotes: { ...state.accountsVotes, [newAccount.id]: accountVotes },
    accountsEdits: { ...state.accountsEdits, [newAccount.id]: {} },
    accountsEditsSummaries: {
      ...state.accountsEditsSummaries,
      [newAccount.id]: accountEditsSummary,
    },
    accountsEditsLoaded: { ...state.accountsEditsLoaded, [newAccount.id]: false },
    // don't import/export replies to own comments, those are just cached and can be refetched
    accountsCommentsReplies: { ...state.accountsCommentsReplies, [newAccount.id]: {} },
    accountsDeletedNotifications: { ...state.accountsDeletedNotifications, [newAccount.id]: {} },
  }));

  log("accountsActions.importAccount", {
    accountId: newAccount.id,
    commentCount: accountComments.length,
    voteCount: Object.keys(accountVotes).length,
  });

  startUpdatingImportedAccountComments(newAccount, accountComments);

  // TODO: add options to only import private key, account settings, or include all account comments/votes history
  return newAccount;
};

export const exportAccount = async (accountName?: string) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  assert(
    account?.id,
    `accountsActions.exportAccount account.id '${account?.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`,
  );
  const exportedAccountJson = await accountsDatabase.getExportedAccountJson(account.id);
  log("accountsActions.exportAccount", { accountId: account.id });
  return exportedAccountJson;
};

const getCommunityAddressesToExport = (
  communityAddressOrAddresses: string | string[] | undefined,
  account: Account,
) => {
  if (Array.isArray(communityAddressOrAddresses)) {
    return communityAddressOrAddresses;
  }
  if (communityAddressOrAddresses) {
    return [communityAddressOrAddresses];
  }
  return getPkcCommunityAddresses(account.pkc);
};

// community.export() only starts an export. Its record says when the file can be downloaded, and from where.
const waitForExport = (community: any, exportId: string, signal?: AbortSignal) =>
  new Promise<Record<string, unknown>>((resolve, reject) => {
    let wasListed = false;
    const stopWaiting = () => {
      community.removeListener("exportschange", onExportsChange);
      signal?.removeEventListener("abort", onAbort);
    };
    // pkc-js asks the node to cancel, but an unreachable node may never confirm it
    const onAbort = () => {
      stopWaiting();
      reject(signal?.reason ?? new DOMException("The operation was aborted.", "AbortError"));
    };
    const onExportsChange = (records: any[]) => {
      const record = records.find((record) => record.exportId === exportId);
      wasListed ||= Boolean(record);
      const isGone = wasListed && !record;
      if (!isGone && !record?.error && record?.progress !== 1) return;
      stopWaiting();
      if (record && !record.error) return resolve(record);
      reject(
        Object.assign(
          Error(record?.error?.message || `export '${exportId}' was removed before it finished`),
          record?.error?.code && { code: record.error.code },
        ),
      );
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort);
    community.on("exportschange", onExportsChange);
    onExportsChange(community.exports);
  });

export const exportCommunity = async (
  communityAddressOrAddresses?: string | string[],
  exportCommunityOptions: ExportCommunityOptions = {},
  accountName?: string,
): Promise<CommunityExport[]> => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountsActions before initialized`,
  );
  assert(
    !exportCommunityOptions || typeof exportCommunityOptions === "object",
    `accountsActions.exportCommunity invalid exportCommunityOptions argument '${exportCommunityOptions}'`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  assert(
    account?.id,
    `accountsActions.exportCommunity account.id '${account?.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`,
  );

  const communityAddresses = getCommunityAddressesToExport(communityAddressOrAddresses, account);
  assert(
    communityAddresses.length > 0,
    `accountsActions.exportCommunity no community addresses to export`,
  );
  for (const communityAddress of communityAddresses) {
    assert(
      communityAddress && typeof communityAddress === "string",
      `accountsActions.exportCommunity invalid communityAddress '${communityAddress}'`,
    );
  }

  const communityExports = await Promise.all(
    [...new Set(communityAddresses)].map((communityAddress) =>
      withClient(account.pkc, async () => {
        const community = await createPkcCommunity(account.pkc, { address: communityAddress });
        assert(
          typeof community?.export === "function",
          `accountsActions.exportCommunity community.export missing for communityAddress '${communityAddress}'`,
        );
        const { exportId } = await community.export(exportCommunityOptions);
        const finishedExport = await waitForExport(
          community,
          exportId,
          exportCommunityOptions.signal,
        );
        return { ...finishedExport, exportId, communityAddress };
      }),
    ),
  );
  log("accountsActions.exportCommunity", {
    communityAddresses,
    includePrivateKey: exportCommunityOptions.includePrivateKey === true,
    communityExportCount: communityExports.length,
  });
  return communityExports;
};

type PendingAccountField = {
  latestWrite: Promise<Account | null>;
  durableValue: any;
  localValue: any;
  updates: Array<(value: any) => any>;
};
const pendingAccountFields = new Map<string, Map<string, PendingAccountField>>();

// Rebase pending intents on the last durable value after each completion. Rolling back to each
// caller's snapshot would leave a failed earlier intent behind when two overlapping writes fail.
const persistAccountField = async (
  account: Account,
  updatedAccount: Account,
  field: string,
  update: (storedValue: any) => any,
) => {
  const latestWrite = accountsDatabase.updateAccount(account.id, (storedAccount) => ({
    ...storedAccount,
    [field]: update(storedAccount[field]),
  }));
  let fields = pendingAccountFields.get(account.id);
  if (!fields) pendingAccountFields.set(account.id, (fields = new Map()));
  let pending = fields.get(field);
  if (!pending) {
    pending = {
      durableValue: account[field],
      localValue: account[field],
      updates: [],
      latestWrite,
    };
    fields.set(field, pending);
  } else {
    pending.latestWrite = latestWrite;
  }
  pending.updates.push(update);
  pending.localValue = updatedAccount[field];
  accountsStore.setState(({ accounts }) => ({
    accounts: { ...accounts, [account.id]: updatedAccount },
  }));
  try {
    const storedAccount = await latestWrite;
    pending.durableValue = storedAccount![field];
  } finally {
    pending.updates.splice(pending.updates.indexOf(update), 1);
    const value = pending.updates.reduce((value, update) => update(value), pending.durableValue);
    const previousLocalValue = pending.localValue;
    pending.localValue = value;
    accountsStore.setState(({ accounts }) => {
      const currentAccount = accounts[account.id];
      if (!currentAccount || currentAccount[field] !== previousLocalValue) return {};
      return { accounts: { ...accounts, [account.id]: { ...currentAccount, [field]: value } } };
    });
    if (!pending.updates.length) {
      fields.delete(field);
      if (!fields.size) pendingAccountFields.delete(account.id);
    }
  }
};

export const applySyncSettings = async (account: Account, remote: SyncMetadata) => {
  const merged = await accountsDatabase.mergeSyncSettings(
    account.id,
    account.signer.privateKey,
    remote,
  );
  if (!merged || isAccountDeleted(account.id)) throw Error("Sync account removed");
  accountsStore.setState(({ accounts }) => {
    const live = accounts[account.id];
    const updated: Account = { ...live, syncMetadata: merged.syncMetadata };
    for (const field of syncFields) {
      const pending = pendingAccountFields.get(account.id)?.get(field);
      if (pending) pending.durableValue = merged[field];
      updated[field] = pending
        ? pending.updates.reduce((value, update) => update(value), merged[field])
        : merged[field];
      if (pending) pending.localValue = updated[field];
    }
    return { accounts: { ...accounts, [account.id]: updated } };
  });

  const deleted = new Set<string>(merged.syncMetadata.deletedComments);
  await applySyncCommentDeletions(account, deleted);
  return deleted;
};

export const applySyncCommentDeletions = async (account: Account, deleted: Set<string>) => {
  if (deleted.size) {
    await queueAccountCommentAppend(account.id, async () => {
      await accountsDatabase.applyCommentDeletions(account.id, deleted);
      // Live comments can include newer state and may already lack a deleted row.
      // Apply the same filter here and move each publishing session at most once.
      const comments = accountsStore.getState().accountsComments[account.id] ?? [];
      const kept: AccountComment[] = [];
      const newIndices = comments.map((comment, index) => {
        if (wasDeleted(deleted, comment)) return -1;
        const next = kept.length;
        kept.push(index === next ? comment : { ...comment, index: next });
        return next;
      });
      if (kept.length === comments.length) return;
      const shifted: PublishSession[] = [];
      for (const session of activePublishSessions.values()) {
        if (session.accountId !== account.id) continue;
        const next = newIndices[session.currentIndex];
        if (next === -1) abandonAndStopPublishSession(account.id, session.currentIndex);
        else if (next !== undefined && next !== session.currentIndex) {
          session.currentIndex = next;
          shifted.push(session);
        }
      }
      updateAccountCommentIndexes(account.id, kept);
      for (const session of shifted) session.onIndexChange?.(session.currentIndex);
    });
  }
};

export const subscribe = async (communityAddress: string, accountName?: string) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    communityAddress && typeof communityAddress === "string",
    `accountsActions.subscribe invalid communityAddress '${communityAddress}'`,
  );
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  assert(
    account?.id,
    `accountsActions.subscribe account.id '${account?.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`,
  );

  let subscriptions: string[] = account.subscriptions || [];
  if (subscriptions.includes(communityAddress)) {
    throw Error(`account '${account.id}' already subscribed to '${communityAddress}'`);
  }
  subscriptions = [...subscriptions, communityAddress];

  const updatedAccount: Account = { ...account, subscriptions };
  log("accountsActions.subscribe", { accountId: updatedAccount.id, communityAddress });
  await persistAccountField(
    account,
    updatedAccount,
    "subscriptions",
    (current: string[] | null) => {
      const list = current ?? [];
      return list.includes(communityAddress) ? list : [...list, communityAddress];
    },
  );
};

export const unsubscribe = async (communityAddress: string, accountName?: string) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    communityAddress && typeof communityAddress === "string",
    `accountsActions.unsubscribe invalid communityAddress '${communityAddress}'`,
  );
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  assert(
    account?.id,
    `accountsActions.unsubscribe account.id '${account?.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`,
  );

  let subscriptions: string[] = account.subscriptions || [];
  if (!subscriptions.includes(communityAddress)) {
    throw Error(`account '${account.id}' already unsubscribed from '${communityAddress}'`);
  }
  // remove communityAddress
  subscriptions = subscriptions.filter((address) => address !== communityAddress);

  const updatedAccount: Account = { ...account, subscriptions };
  log("accountsActions.unsubscribe", { accountId: updatedAccount.id, communityAddress });
  await persistAccountField(account, updatedAccount, "subscriptions", (current: string[] | null) =>
    (current ?? []).filter((address) => address !== communityAddress),
  );
};

export const blockAddress = async (address: string, accountName?: string) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    address && typeof address === "string",
    `accountsActions.blockAddress invalid address '${address}'`,
  );
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  assert(
    account?.id,
    `accountsActions.blockAddress account.id '${account?.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`,
  );

  const blockedAddresses: { [address: string]: boolean } = { ...account.blockedAddresses };
  if (blockedAddresses[address] === true) {
    throw Error(`account '${account.id}' already blocked address '${address}'`);
  }
  blockedAddresses[address] = true;

  const updatedAccount: Account = { ...account, blockedAddresses };
  log("accountsActions.blockAddress", { accountId: updatedAccount.id, address });
  await persistAccountField(
    account,
    updatedAccount,
    "blockedAddresses",
    (current: Record<string, boolean> = {}) => ({ ...current, [address]: true }),
  );
};

export const unblockAddress = async (address: string, accountName?: string) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    address && typeof address === "string",
    `accountsActions.unblockAddress invalid address '${address}'`,
  );
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  assert(
    account?.id,
    `accountsActions.unblockAddress account.id '${account?.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`,
  );

  const blockedAddresses: { [address: string]: boolean } = { ...account.blockedAddresses };
  if (!blockedAddresses[address]) {
    throw Error(`account '${account.id}' already unblocked address '${address}'`);
  }
  delete blockedAddresses[address];

  const updatedAccount: Account = { ...account, blockedAddresses };
  log("accountsActions.unblockAddress", { accountId: updatedAccount.id, address });
  await persistAccountField(
    account,
    updatedAccount,
    "blockedAddresses",
    (current: Record<string, boolean> = {}) => {
      const updated = { ...current };
      delete updated[address];
      return updated;
    },
  );
};

export const blockCid = async (cid: string, accountName?: string) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(cid && typeof cid === "string", `accountsActions.blockCid invalid cid '${cid}'`);
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  assert(
    account?.id,
    `accountsActions.blockCid account.id '${account?.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`,
  );

  const blockedCids: { [cid: string]: boolean } = { ...account.blockedCids };
  if (blockedCids[cid] === true) {
    throw Error(`account '${account.id}' already blocked cid '${cid}'`);
  }
  blockedCids[cid] = true;

  const updatedAccount: Account = { ...account, blockedCids };
  log("accountsActions.blockCid", { accountId: updatedAccount.id, cid });
  await persistAccountField(
    account,
    updatedAccount,
    "blockedCids",
    (current: Record<string, boolean> = {}) => ({ ...current, [cid]: true }),
  );
};

export const unblockCid = async (cid: string, accountName?: string) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(cid && typeof cid === "string", `accountsActions.unblockCid invalid cid '${cid}'`);
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  assert(
    account?.id,
    `accountsActions.unblockCid account.id '${account?.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`,
  );

  const blockedCids: { [cid: string]: boolean } = { ...account.blockedCids };
  if (!blockedCids[cid]) {
    throw Error(`account '${account.id}' already unblocked cid '${cid}'`);
  }
  delete blockedCids[cid];

  const updatedAccount: Account = { ...account, blockedCids };
  log("accountsActions.unblockCid", { accountId: updatedAccount.id, cid });
  await persistAccountField(
    account,
    updatedAccount,
    "blockedCids",
    (current: Record<string, boolean> = {}) => {
      const updated = { ...current };
      delete updated[cid];
      return updated;
    },
  );
};

const savedCommentMutationQueues = new Map<string, Promise<void>>();

const updateSavedComments = async (
  commentCid: string,
  accountName: string | undefined,
  shouldSave: boolean,
) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    commentCid && typeof commentCid === "string",
    `accountsActions.${shouldSave ? "saveComment" : "unsaveComment"} invalid commentCid '${commentCid}'`,
  );
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  const accountId = accountName ? accountNamesToAccountIds[accountName] : activeAccountId;
  assert(
    accounts[accountId]?.id,
    `accountsActions.${shouldSave ? "saveComment" : "unsaveComment"} account.id '${accounts[accountId]?.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`,
  );

  const previousMutation = savedCommentMutationQueues.get(accountId) || Promise.resolve();
  const mutation = previousMutation
    .catch(() => {})
    .then(async () => {
      const currentAccounts = accountsStore.getState().accounts;
      const account = currentAccounts[accountId];
      assert(
        account?.id,
        `accountsActions.${shouldSave ? "saveComment" : "unsaveComment"} account.id '${account?.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`,
      );

      const isSaved = account.savedComments.includes(commentCid);
      if (shouldSave && isSaved) {
        throw Error(`account '${account.id}' already saved comment '${commentCid}'`);
      }
      if (!shouldSave && !isSaved) {
        throw Error(`account '${account.id}' already unsaved comment '${commentCid}'`);
      }

      const storedAccount = await accountsDatabase.updateAccount(account.id, (storedAccount) => {
        const currentSavedComments = storedAccount.savedComments || [];
        return {
          ...storedAccount,
          savedComments: shouldSave
            ? [commentCid, ...currentSavedComments.filter((cid: string) => cid !== commentCid)]
            : currentSavedComments.filter((cid: string) => cid !== commentCid),
        };
      });

      const latestAccounts = accountsStore.getState().accounts;
      const latestAccount = latestAccounts[accountId];
      assert(latestAccount?.id, `account '${accountId}' was removed while updating saved comments`);
      const mergedAccount: Account = {
        ...latestAccount,
        savedComments: storedAccount!.savedComments,
      };
      const updatedAccounts = { ...latestAccounts, [accountId]: mergedAccount };
      const actionName = shouldSave ? "saveComment" : "unsaveComment";
      log(`accountsActions.${actionName}`, {
        accountId,
        accountName,
        commentCid,
      });
      accountsStore.setState({ accounts: updatedAccounts });
    });

  savedCommentMutationQueues.set(accountId, mutation);
  try {
    await mutation;
  } finally {
    if (savedCommentMutationQueues.get(accountId) === mutation) {
      savedCommentMutationQueues.delete(accountId);
    }
  }
};

export const saveComment = async (commentCid: string, accountName?: string) => {
  await updateSavedComments(commentCid, accountName, true);
};

export const unsaveComment = async (commentCid: string, accountName?: string) => {
  await updateSavedComments(commentCid, accountName, false);
};

// callbacks passed with the comment publish options, never part of the published comment
const publishCommentCallbackNames = [
  "onChallenge",
  "onChallengeVerification",
  "onError",
  "onPendingComment",
  "onPublishingStateChange",
  "onBeforeRepublish",
  "validatePreparedComment",
  "_onPendingCommentIndex",
];
const getCommentPublicationOptions = (options: PublishCommentOptions, retryAttemptId?: string) => {
  const publicationOptions = { ...options };
  delete publicationOptions.publishAttemptId;
  // A caller copying the failed row must not restore a retryable state on the claim.
  if (retryAttemptId) {
    // The pending callback can run between validation and the actual signing.
    for (const key of ["gallery", "quotedCids", "crosspost", "flairs", "author"]) {
      if (publicationOptions[key])
        publicationOptions[key] = structuredClone(publicationOptions[key]);
    }
    for (const key of [
      "accountId",
      "index",
      "cid",
      "state",
      "publishingState",
      "error",
      "errors",
      "clients",
    ]) {
      delete publicationOptions[key];
    }
  }
  for (const callbackName of publishCommentCallbackNames) {
    delete publicationOptions[callbackName];
  }
  return publicationOptions;
};

// Each author.wallets proof names the key that signs the publication (BSIP-22), and the account's
// proofs name the account's signing key, so pkc-js 0.0.155 and later refuse to publish them under
// another signer, e.g. one generated for an anonymous publication. Such a publication doesn't
// inherit the account's wallets.
const isOtherSigner = (account: Account, signer: any) =>
  Boolean(signer) && signer !== account.signer && signer.privateKey !== account.signer?.privateKey;
const getAuthorForSigner = (account: Account, signer: any) => {
  if (!isOtherSigner(account, signer)) return account.author;
  const author = { ...account.author };
  delete author.wallets;
  delete author.name;
  delete author.address;
  return author;
};

export const publishComment = async (
  publishCommentOptions: PublishCommentOptions,
  accountName?: string,
) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  // Pin the destination and callbacks before waiting for the history lock.
  const options = { ...publishCommentOptions };
  return withPublisher(account, () => publishCommentForAccount(account, options, accountName));
};

const preparingRetries = new Set<string>();

// Identity comes from the persisted attempt. Separately check that refreshed
// timestamps and proofs haven't changed what the user is retrying.
const preserveRetryDraft = (
  failed: AccountComment,
  next: AccountComment,
  publishedPostCid?: string,
) => {
  const fields = [
    "communityAddress",
    "parentCid",
    "content",
    "title",
    "link",
    "spoiler",
    "nsfw",
    "flairs",
    "gallery",
    "quotedCids",
    "crosspost",
  ];
  if (
    fields.some((key) => !isEqual(failed[key], next[key])) ||
    (publishedPostCid !== undefined && publishedPostCid !== failed.postCid) ||
    getStoredAuthorKey(failed.author) !== getStoredAuthorKey(next.author)
  ) {
    throw Error("Retry must preserve the original draft and signer");
  }
  // Unlike a caller-supplied postCid, the root inferred from a cached parent
  // is local metadata. Keep it across reloads without adding it to the publication.
  return failed.postCid ? { ...next, postCid: failed.postCid } : next;
};

// Only the local status write can be repeated. The session has already
// stopped, so use its durable identity even if deletion shifted the row.
const saveRetryCancellation = async (
  accountId: string,
  publishAttemptId: string,
  publishingState: "failed" | "unconfirmed",
) => {
  const currentIndex = () => {
    if (isAccountDeleted(accountId)) return -1;
    const comments = accountsStore.getState().accountsComments[accountId] ?? [];
    return comments.findIndex(
      (row) =>
        row.publishAttemptId === publishAttemptId &&
        !row.cid &&
        row.publishingState !== "already-published" &&
        row.publishingState !== "succeeded" &&
        (row.publishingState !== "unconfirmed" || publishingState === "unconfirmed"),
    );
  };
  const show = (
    state: "cancellation-pending" | "failed" | "unconfirmed" | "succeeded" | "already-published",
  ) => {
    const index = currentIndex();
    if (index < 0) return;
    accountsStore.setState(({ accountsComments }) =>
      maybeUpdateAccountComment(accountsComments, accountId, index, (rows, row) => {
        rows[index] = { ...row, state: "stopped", publishingState: state };
      }),
    );
  };
  // Stop showing the prompt immediately, but only offer Retry after a durable failure.
  show(publishingState === "failed" ? "cancellation-pending" : "unconfirmed");
  for (let attempt = 0; attempt < 2; attempt++) {
    const index = currentIndex();
    if (index < 0) return;
    let saved;
    try {
      saved = await accountsDatabase.addAccountComment(accountId, { publishingState }, index, {
        publishAttemptId,
        cancelRetry: true,
      });
    } catch (cause) {
      if (attempt === 0) continue;
      if (currentIndex() < 0) return;
      throw Object.assign(
        Error(
          "Could not save the cancellation. Your draft is still stored, but retry is unavailable.",
        ),
        { cause },
      );
    }
    // Use the verdict observed under the lock, including an earlier confirmation
    // or a commit whose acknowledgement was lost. Never downgrade uncertainty.
    const verdict = saved?.publishingState;
    if (verdict === "already-published" || verdict === "succeeded" || verdict === "unconfirmed") {
      show(verdict);
    } else if (publishingState === "failed" && saved?.state === "stopped" && verdict === "failed") {
      show("failed");
    }
    return;
  }
};

const failedAttempt = (accountId: string, attemptId: string) => {
  const row = accountsStore
    .getState()
    .accountsComments[accountId]?.find((item) => item.publishAttemptId === attemptId);
  if (
    !row ||
    row.cid ||
    row.state !== "stopped" ||
    row.publishingState !== "failed" ||
    getPublishSessionByCurrentIndex(accountId, row.index)
  ) {
    throw Error("Failed comment is no longer available");
  }
  return row;
};

export const retryFailedComment = async (
  failed: AccountComment,
  options: PublishCommentOptions,
  accountName?: string,
) => {
  const { accountId, publishAttemptId } = failed || {};
  const { accounts, accountNamesToAccountIds } = accountsStore.getState();
  const account = accounts?.[accountId];
  if (
    !account ||
    !publishAttemptId ||
    (accountName && accountNamesToAccountIds[accountName] !== accountId)
  ) {
    throw Error("Retry requires the original account and failed comment");
  }
  failedAttempt(accountId, publishAttemptId);
  if (preparingRetries.has(publishAttemptId)) throw Error("Retry already in progress");
  preparingRetries.add(publishAttemptId);
  try {
    const retryOptions = { ...options };
    return await withPublisher(account, () =>
      publishCommentForAccount(account, retryOptions, accountName, publishAttemptId),
    );
  } finally {
    preparingRetries.delete(publishAttemptId);
  }
};

const publishCommentForAccount = async (
  account: Account,
  publishCommentOptions: PublishCommentOptions,
  accountName?: string,
  retryAttemptId?: string,
) => {
  const { accountsComments } = accountsStore.getState();
  validator.validateAccountsActionsPublishCommentArguments({
    publishCommentOptions,
    accountName,
    account,
  });

  // find author.previousCommentCid if any
  const accountCommentsWithCids = accountsComments[account.id]
    .filter((comment: AccountComment) => comment.cid)
    // a pseudonymous community published the comment under an alias, linking it would reveal the account
    .filter((comment: AccountComment) => !comment.pseudonymityMode)
    .filter((comment: AccountComment) => {
      const key = getStoredAuthorKey(comment.author);
      const name = getStoredAuthorName(comment.author);
      // A pre-migration record can lack its signer or its entire immutable author.
      // Check the fetched author before linking such a record below.
      return (
        (!key || key === account.author.publicKey) &&
        (name === account.author.name || (!key && !name))
      );
    })
    // comments merged from a backup of the account are appended after newer ones, so order by time;
    // the sort is stable, so comments with the same timestamp keep their order
    .sort((a: AccountComment, b: AccountComment) => (a.timestamp || 0) - (b.timestamp || 0));
  const previousComment = accountCommentsWithCids[accountCommentsWithCids.length - 1];
  let previousCommentAuthorPromise: ReturnType<typeof loadCommentAuthor> | undefined;
  let validatePreparedComment: UsePublishCommentOptions["validatePreparedComment"] =
    publishCommentOptions.validatePreparedComment;
  const approveComment = async (options: PublishCommentOptions, communityPublicKey?: string) => {
    const { parentCid, postCid, communityAddress } = publishCommentOptions;
    if (
      options.parentCid !== parentCid ||
      options.postCid !== postCid ||
      (parentCid && options.communityAddress !== communityAddress)
    ) {
      throw Error("Cannot change the selected reply destination");
    }
    if (!validatePreparedComment) return options;

    // Neither the caller's mutable gallery nor edits to the validation copy
    // may change the approved fields between validation and signing.
    const { signer: _signer, challengeRequest: _challengeRequest, ...fields } = options;
    const snapshot = structuredClone(fields);
    const approved = await validatePreparedComment(structuredClone(snapshot), communityPublicKey);
    if (approved !== true) throw Error("Prepared comment was not approved");
    return { ...options, ...snapshot };
  };
  const createPublishCommentOptions = async (options: PublishCommentOptions) => {
    const otherSigner = isOtherSigner(account, options.signer);
    const publicationAuthor = getPublicationAuthor({
      ...getAuthorForSigner(account, options.signer),
      ...options.author,
    });
    // A legacy address override supersedes the inherited domain, even when it clears that name.
    if (options.author && ("name" in options.author || "address" in options.author)) {
      const name = getPublicationAuthor(options.author).name;
      if (name) publicationAuthor.name = name;
      else delete publicationAuthor.name;
    }
    if (otherSigner && options.author?.wallets === undefined) delete publicationAuthor.wallets;

    if (
      previousComment &&
      !otherSigner &&
      publicationAuthor.name === account.author.name &&
      options.author?.previousCommentCid === undefined
    ) {
      let previous: AccountComment | undefined = previousComment;
      if (!getStoredAuthorKey(previous.author)) {
        previousCommentAuthorPromise ??= loadCommentAuthor(account, previous.cid);
        const fetched = await previousCommentAuthorPromise;
        if (
          !fetched?.publicKey ||
          fetched.publicKey !== account.author.publicKey ||
          fetched.name !== account.author.name
        ) {
          previous = accountCommentsWithCids
            .filter((comment: AccountComment) => getStoredAuthorKey(comment.author))
            .pop();
        }
      }
      if (previous) publicationAuthor.previousCommentCid = previous.cid;
    }
    const createCommentOptions: any = normalizePublicationOptionsForPkc(account.pkc, {
      timestamp: Math.floor(Date.now() / 1000),
      signer: account.signer,
      ...options,
      author: publicationAuthor,
    });
    const community = createCommentOptions.communityAddress
      ? await loadPublicationCommunity(createCommentOptions.communityAddress, account)
      : undefined;
    const challenges = community?.challenges;
    const communityPublicKey = community?.publicKey;
    const filtered = await approveComment(
      applyCommunityWordfilters("comment", createCommentOptions, challenges),
      communityPublicKey,
    );
    // Never fetch a community-supplied URL or attach the original URL's metadata to a different link.
    // The preview can add linkHtmlTagName after the first validation, so filter that too.
    const link = filtered.link;
    const loadDimensions =
      link && link === options.link
        ? async () =>
            applyCommunityWordfilters("comment", await getCommentLinkDimensions(link), challenges)
        : undefined;
    return { filtered, loadDimensions, communityPublicKey };
  };
  const createAccountComment = (createCommentOptions: any, author: Author, index: number) =>
    addShortAddressesToAccountComment(
      sanitizeAccountCommentForState({
        ...normalizePublicationOptionsForStore(createCommentOptions),
        // pkc-js derived the key from the actual signer, including private-key-only signers.
        author,
        // try to get comment depth needed for custom depth flat account replies
        depth: getAccountCommentDepth(createCommentOptions),
        // try to get the post cid so a pending reply can link to its thread
        postCid: getAccountCommentPostCid(
          createCommentOptions,
          // the parent can be a comment of a local account that only the accounts store has so far
          getAccountCommentByCid(createCommentOptions.parentCid),
        ),
        index,
        accountId: account.id,
        publishAttemptId: publishSessionId,
      }),
    ) as AccountComment;
  const commentLinkDimensionsPromises = new Map<
    string,
    ReturnType<typeof fetchCommentLinkDimensions>
  >();
  const getCommentLinkDimensions = (link: string) => {
    if (!commentLinkDimensionsPromises.has(link)) {
      commentLinkDimensionsPromises.set(link, fetchCommentLinkDimensions(link));
    }
    return commentLinkDimensionsPromises.get(link)!;
  };

  // the client's options, without callbacks, as last published: onBeforeRepublish receives them
  let publicationOptions = getCommentPublicationOptions(publishCommentOptions, retryAttemptId);
  const initial = await createPublishCommentOptions(publicationOptions);
  let createCommentOptions: any = initial.filtered;
  let initialPreview: Awaited<ReturnType<typeof fetchCommentLinkDimensions>> | undefined;

  const validatedComment = await account.pkc.createComment(createCommentOptions);

  // set fetching link dimensions state
  let fetchingLinkDimensionsStates: { state: string; publishingState: string };
  if (initial.loadDimensions) {
    publishCommentOptions.onPublishingStateChange?.("fetching-link-dimensions");
    fetchingLinkDimensionsStates = {
      state: "publishing",
      publishingState: "fetching-link-dimensions",
    };
  }

  // save comment to db: the row index and the publish session are set by the queued first save
  let accountCommentIndex!: number;
  let publishSessionId!: string;
  let savedOnce = false;
  const saveCreatedAccountComment = async (
    accountComment: AccountComment,
  ): Promise<number | undefined> => {
    if (isPublishSessionAbandoned(publishSessionId)) {
      return;
    }
    const isUpdate = savedOnce || !!retryAttemptId;
    const session = getPublishSession(publishSessionId);
    const currentIndex = session?.currentIndex ?? accountCommentIndex;
    const persistedAccountComment = addShortAddressesToAccountComment(
      sanitizeStoredAccountComment(accountComment),
    ) as AccountComment;
    const liveAccountComment = addShortAddressesToAccountComment(
      sanitizeAccountCommentForState(accountComment),
    ) as AccountComment;
    const liveAccountComments = accountsStore.getState().accountsComments[account.id] || [];
    if (isUpdate && !liveAccountComments[currentIndex]) {
      return;
    }
    // A retry can replace even the timestamp and body. A delete queued behind
    // this write needs its new identity as well as the one still on screen.
    if (session && isUpdate) session.pendingWrite = persistedAccountComment;
    try {
      if (isUpdate) {
        const saved = await accountsDatabase.addAccountComment(
          account.id,
          persistedAccountComment,
          currentIndex,
          !savedOnce && retryAttemptId
            ? { publishAttemptId: retryAttemptId, claimFailed: true }
            : { publishAttemptId: publishSessionId },
        );
        if (!saved) throw Error("Comment attempt is no longer available");
      } else {
        await accountsDatabase.addAccountComment(account.id, persistedAccountComment, undefined);
      }
    } finally {
      if (session) delete session.pendingWrite;
    }
    const currentSession = getPublishSession(publishSessionId);
    if (!currentSession || isPublishSessionAbandoned(publishSessionId)) {
      return;
    }
    const persistedIndex = currentSession.currentIndex;
    if (isUpdate) {
      const current = accountsStore.getState().accountsComments[account.id]?.[persistedIndex];
      if (
        current?.cid ||
        current?.publishAttemptId !== (savedOnce ? publishSessionId : retryAttemptId)
      ) {
        throw Error("Comment attempt changed during save");
      }
    }
    savedOnce = true;
    accountsStore.setState(({ accountsComments, accountsCommentsIndexes }) => {
      const accountComments = [...accountsComments[account.id]];
      if (isUpdate && !accountComments[persistedIndex]) {
        return {};
      }
      accountComments[persistedIndex] = {
        ...liveAccountComment,
        index: persistedIndex,
        accountId: account.id,
      };
      return {
        accountsComments: { ...accountsComments, [account.id]: accountComments },
        accountsCommentsIndexes: {
          ...accountsCommentsIndexes,
          [account.id]: getAccountCommentsIndex(accountComments),
        },
      };
    });
    return persistedIndex;
  };
  let createdAccountComment!: AccountComment;
  // A CID-less row needs its terminal outcome after reload or it counts as pending until it expires.
  const saveTerminalAccountComment = (
    index: number,
    publishingState: "failed" | "already-published" | "unconfirmed",
  ) => {
    if (!accountsStore.getState().accountsComments[account.id]?.[index]) {
      return;
    }
    const terminalAccountComment = addShortAddressesToAccountComment(
      sanitizeStoredAccountComment({
        ...createdAccountComment,
        state: "stopped",
        publishingState,
      } as AccountComment),
    ) as AccountComment;
    return accountsDatabase
      .addAccountComment(account.id, terminalAccountComment, index, {
        publishAttemptId: publishSessionId,
      })
      .catch((error: unknown) =>
        log.error("accountsActions.publishComment save terminal account comment error", {
          accountId: account.id,
          accountCommentIndex: index,
          publishingState,
          errorCode: getLogErrorCode(error),
        }),
      );
  };
  const reportOnPendingCommentError = (error: unknown, pendingCommentIndex: number) => {
    log.error("accountsActions.publishComment onPendingComment callback error", {
      accountId: account.id,
      accountCommentIndex: pendingCommentIndex,
      error,
    });
  };
  const notifyPendingComment = (pendingCommentIndex: number, pendingComment: AccountComment) => {
    try {
      const pendingCommentSnapshot = utils.clone(pendingComment) as AccountComment;
      void Promise.resolve(
        publishCommentOptions.onPendingComment?.(pendingCommentIndex, pendingCommentSnapshot),
      ).catch((error) => reportOnPendingCommentError(error, pendingCommentIndex));
    } catch (error) {
      reportOnPendingCommentError(error, pendingCommentIndex);
    }
  };
  const pendingCommentIndex = await queueAccountCommentAppend(account.id, async () => {
    if (isAccountDeleted(account.id)) {
      throw Error(`accountsActions.publishComment account '${account.id}' was deleted`);
    }
    // Look up the selected attempt again after validation. Compaction can move it,
    // and another tab may have claimed it even if it still looks failed here.
    const failed = retryAttemptId ? failedAttempt(account.id, retryAttemptId) : undefined;
    accountCommentIndex =
      failed?.index ?? accountsStore.getState().accountsComments[account.id].length;
    publishSessionId = createPublishSession(account.id, accountCommentIndex);
    createdAccountComment = createAccountComment(
      createCommentOptions,
      validatedComment.author,
      accountCommentIndex,
    );
    try {
      if (failed) {
        createdAccountComment = preserveRetryDraft(
          failed,
          createdAccountComment,
          createCommentOptions.postCid,
        );
      } else {
        notifyPendingComment(accountCommentIndex, createdAccountComment);
      }
      return await saveCreatedAccountComment(createdAccountComment);
    } catch (error) {
      cleanupPublishSessionOnTerminal(publishSessionId);
      throw error;
    }
  });
  if (pendingCommentIndex === undefined) {
    return createdAccountComment;
  }
  createdAccountComment = { ...createdAccountComment, index: pendingCommentIndex };
  if (retryAttemptId || pendingCommentIndex !== accountCommentIndex) {
    notifyPendingComment(pendingCommentIndex, createdAccountComment);
  }
  // the hooks abandon the pending comment with abandonPendingComment, and learn its new index when a
  // deletion of an earlier account comment shifts it
  let deliveryUncertain = false;
  let accepted = false;
  let cancellation: "failed" | "unconfirmed" | undefined;
  const abandonPendingComment = async () => {
    if (!cancellation) {
      const session = getPublishSession(publishSessionId);
      if (!session || accepted) return;
      const index = session.currentIndex;
      if (accountsStore.getState().accountsComments[account.id]?.[index]?.cid) return;
      if (!retryAttemptId) return abandonPublishSession(publishSessionId);
      abandonAndStopPublishSession(account.id, index);
      cancellation = deliveryUncertain ? "unconfirmed" : "failed";
    }
    await saveRetryCancellation(account.id, publishSessionId, cancellation);
  };
  const onPendingCommentIndex = publishCommentOptions._onPendingCommentIndex;
  onPendingCommentIndex?.(pendingCommentIndex, createdAccountComment, abandonPendingComment);
  const pendingPublishSession = getPublishSession(publishSessionId);
  if (onPendingCommentIndex && pendingPublishSession) {
    pendingPublishSession.onIndexChange = (index) =>
      onPendingCommentIndex(index, { ...createdAccountComment, index }, abandonPendingComment);
  }

  let comment: any;
  let lastChallenge: Challenge | undefined;
  let lastReportedPublishError: Error | undefined;
  const normalizePublishError = (error: unknown): Error =>
    error instanceof Error ? error : new Error(String(error));
  const getActiveSessionForComment = (activeComment: any) => {
    const session = getPublishSession(publishSessionId);
    if (
      !session ||
      isPublishSessionAbandoned(publishSessionId) ||
      session.comment !== activeComment
    )
      return;
    const row = accountsStore.getState().accountsComments[account.id]?.[session.currentIndex];
    if (row && row.publishAttemptId !== publishSessionId) return;
    return session;
  };
  // CID discovery can finish while the publication is still waiting for a verdict.
  // A terminal event must release its own session without rewriting the confirmed row.
  const getSessionForVerdict = (activeComment: any) => {
    const active = getActiveSessionForComment(activeComment);
    if (active) return active;
    const session = getPublishSession(publishSessionId);
    if (!session || session.comment !== activeComment) return;
    cleanupPublishSessionOnTerminal(publishSessionId);
    if (accountsStore.getState().accountsComments[account.id]?.[session.currentIndex]?.cid)
      publishCommentOptions.onPublishingStateChange?.("succeeded", activeComment);
  };
  // No instance is attached while preparing a first send or a replacement.
  // Approval, preview and signing can each outlive cancellation or CID discovery.
  const canFinishPreparation = () => Boolean(getSessionForVerdict(undefined));
  const queueCleanupFailedPublishSession = (activeComment: any) => {
    if (!getActiveSessionForComment(activeComment)) return;
    queueMicrotask(() => {
      if (getActiveSessionForComment(activeComment)) {
        cleanupPublishSessionOnTerminal(publishSessionId);
      }
    });
  };
  const recordPublishCommentError = (error: Error, activeComment: any, final: boolean) => {
    if (lastReportedPublishError === error) {
      return;
    }
    lastReportedPublishError = error;

    const session = getActiveSessionForComment(activeComment);
    if (!session) return;
    const currentIndex = session.currentIndex;
    accountsStore.setState(({ accountsComments }) =>
      maybeUpdateAccountComment(accountsComments, account.id, currentIndex, (ac, acc) => {
        const previousErrors = Array.isArray(acc.errors) ? acc.errors : [];
        const errors =
          previousErrors[previousErrors.length - 1] === error
            ? previousErrors
            : [...previousErrors, error];
        // a final error ends the account comment failed, also when pkc-js left the publication
        // publishing, as it does when publish() rejects in pre-flight
        ac[currentIndex] = final
          ? { ...acc, errors, error, state: "stopped", publishingState: "failed" }
          : { ...acc, errors, error };
      }),
    );
    if (final) {
      return saveTerminalAccountComment(currentIndex, "failed");
    }
  };
  const reportActivePublishCommentError = (
    rawError: unknown,
    activeComment: any,
    final: boolean,
  ) => {
    if (!(final ? getSessionForVerdict(activeComment) : getActiveSessionForComment(activeComment)))
      return;
    const error = normalizePublishError(rawError);
    const saved = recordPublishCommentError(error, activeComment, final);
    // only an error that ended the publish ends the session: pkc-js keeps processing the exchange
    // after an error it recovers from
    if (final) {
      queueCleanupFailedPublishSession(activeComment);
    }
    publishCommentOptions.onError?.(error, activeComment, { final });
    return saved;
  };
  // the options onBeforeRepublish returns go through the same pipeline as the first publish; resolves
  // to false when the publish was abandoned while onBeforeRepublish ran
  const createRepublishCommentOptions = async (timestamp: number) => {
    const nextOptions = await publishCommentOptions.onBeforeRepublish({
      ...publicationOptions,
      timestamp,
    });
    if (isPublishSessionAbandoned(publishSessionId)) {
      return false;
    }
    assert(
      nextOptions && typeof nextOptions === "object",
      "publishComment publishCommentOptions.onBeforeRepublish did not return an object",
    );
    const nextPublicationOptions = getCommentPublicationOptions(nextOptions, retryAttemptId);
    validatePreparedComment = nextOptions.validatePreparedComment ?? validatePreparedComment;
    validator.validateAccountsActionsPublishCommentArguments({
      publishCommentOptions: {
        ...nextPublicationOptions,
        validatePreparedComment,
        onChallenge: publishCommentOptions.onChallenge,
        onChallengeVerification: publishCommentOptions.onChallengeVerification,
      },
      accountName,
      account,
    });
    const refreshed = await createPublishCommentOptions(nextPublicationOptions);
    if (!canFinishPreparation()) return false;
    let nextCreateCommentOptions = refreshed.filtered;
    if (refreshed.loadDimensions) {
      nextCreateCommentOptions = {
        ...nextCreateCommentOptions,
        ...(await refreshed.loadDimensions()),
      };
      if (!canFinishPreparation()) return false;
    }
    const validatedComment = await account.pkc.createComment(nextCreateCommentOptions);
    publicationOptions = nextPublicationOptions;
    createCommentOptions = nextCreateCommentOptions;
    const next = createAccountComment(
      createCommentOptions,
      validatedComment.author,
      createdAccountComment.index,
    );
    createdAccountComment = retryAttemptId
      ? preserveRetryDraft(createdAccountComment, next, nextCreateCommentOptions.postCid)
      : next;
    return true;
  };
  // Preparation can fail before the first exchange or between attempts.
  // Attach the last valid instance so the pending row gets its terminal state.
  const failCommentPreparation = (error: unknown, failedComment: any) => {
    const session = getPublishSession(publishSessionId);
    if (!session || isPublishSessionAbandoned(publishSessionId)) return;
    updatePublishSessionComment(publishSessionId, failedComment);
    if (!getSessionForVerdict(failedComment)) return;
    accountsStore.setState(({ accountsComments }) =>
      maybeUpdateAccountComment(accountsComments, account.id, session.currentIndex, (ac, acc) => {
        ac[session.currentIndex] = { ...acc, state: "stopped", publishingState: "failed" };
      }),
    );
    publishCommentOptions.onPublishingStateChange?.("failed", failedComment);
    return reportActivePublishCommentError(error, failedComment, true);
  };
  async function publishAndRetryFailedChallengeVerification(isReplay = false) {
    if (isPublishSessionAbandoned(publishSessionId)) {
      return;
    }
    const activeComment = comment;
    if (
      retryAttemptId &&
      getStoredAuthorKey(activeComment.author) !== getStoredAuthorKey(createdAccountComment.author)
    ) {
      return failCommentPreparation(Error("Retry signer changed before dispatch"), activeComment);
    }
    updatePublishSessionComment(publishSessionId, activeComment);
    activeComment.once("challenge", async (challenge: Challenge) => {
      if (!getActiveSessionForComment(activeComment)) return;
      lastChallenge = challenge;
      // An unanswered prompt requires another action before acceptance is possible.
      // Once an answer starts, even a rejected RPC call can have reached the peer.
      if (retryAttemptId && getChallengeIndexes(challenge).length) deliveryUncertain = false;
      const beforeSubmit = retryAttemptId
        ? () => {
            if (accepted || !getActiveSessionForComment(activeComment))
              throw Error("Challenge exchange ended");
            deliveryUncertain = true;
          }
        : undefined;
      publishCommentOptions.onChallenge(
        challenge,
        withPublishChallengeAnswersCompat(activeComment, challenge, beforeSubmit),
      );
    });
    const onVerification = async (
      challengeVerification: ChallengeVerification,
      alreadyPublished = false,
    ) => {
      if (retryAttemptId && getPublishSession(publishSessionId)?.comment !== activeComment) return;
      // The callback may close the challenge synchronously. A rejection is
      // definitive until the next dispatch, even if republish preparation awaits.
      if (challengeVerification.challengeSuccess) accepted = true;
      else if (challengeVerification.challengeSuccess === false) deliveryUncertain = false;
      applyChallengeVerificationCommentUpdateToPublication(challengeVerification, activeComment);
      const { isRetrying } = challengeRetryDecision(
        challengeVerification,
        lastChallenge,
        !!getActiveSessionForComment(activeComment),
      );
      publishCommentOptions.onChallengeVerification(challengeVerification, activeComment, {
        isRetrying,
      });
      if (!getSessionForVerdict(activeComment)) return;
      if (isRetrying) {
        // publish again automatically on fail, unless the publish was abandoned meanwhile
        if (isPublishSessionAbandoned(publishSessionId)) {
          return;
        }
        const timestamp = Math.floor(Date.now() / 1000);
        updatePublishSessionComment(publishSessionId, undefined);
        try {
          if (publishCommentOptions.onBeforeRepublish) {
            if (!(await createRepublishCommentOptions(timestamp))) return;
          } else {
            // Recheck the new timestamp against the same pre-preview fields.
            // Keep the already filtered preview on the outgoing publication.
            if (validatePreparedComment) {
              const approved = await approveComment(
                { ...initial.filtered, timestamp },
                initial.communityPublicKey,
              );
              createCommentOptions = { ...approved, ...initialPreview };
            } else {
              createCommentOptions = { ...createCommentOptions, timestamp };
            }
            createdAccountComment = { ...createdAccountComment, timestamp };
          }
          if (!canFinishPreparation()) return;
          await saveCreatedAccountComment(createdAccountComment);
          if (isPublishSessionAbandoned(publishSessionId)) return;
          comment = backfillPublicationCommunityAddress(
            await account.pkc.createComment(createCommentOptions),
            createCommentOptions,
          );
        } catch (error) {
          return failCommentPreparation(error, activeComment);
        }
        if (!canFinishPreparation()) return;
        syncCommentClientsSnapshot(publishSessionId, account.id, comment);
        lastChallenge = undefined;
        publishAndRetryFailedChallengeVerification();
      } else {
        // the challengeverification message of a comment publication should in theory send back the CID
        // of the published comment which is needed to resolve it for replies, upvotes, etc
        const session = getPublishSession(publishSessionId);
        if (!session || isPublishSessionAbandoned(publishSessionId)) return;
        const hasCid = !!challengeVerification?.commentUpdate?.cid;
        if (retryAttemptId && !hasCid && challengeVerification.challengeSuccess) {
          onPublishingStateChange("succeeded", true);
          cleanupPublishSessionOnTerminal(publishSessionId);
          return saveTerminalAccountComment(session.currentIndex, "already-published");
        }
        if (alreadyPublished) {
          saveTerminalAccountComment(session.currentIndex, "already-published");
        } else if (!hasCid && !challengeVerification.challengeSuccess) {
          saveTerminalAccountComment(session.currentIndex, "failed");
        }
        // once the publication's last state events ran, they and any later ones are ignored; with a
        // cid the session stays registered until the cid is saved, so a deleteComment meanwhile still
        // shifts or abandons its row
        queueMicrotask(() =>
          hasCid
            ? updatePublishSessionComment(publishSessionId, undefined)
            : cleanupPublishSessionOnTerminal(publishSessionId),
        );
        if (hasCid) {
          const persistedCommentWithCid = addShortAddressesToAccountComment(
            sanitizeStoredAccountComment(normalizePublicationOptionsForStore(comment as any)),
          );
          const liveCommentWithCid = addShortAddressesToAccountComment(
            sanitizeAccountCommentForState(normalizePublicationOptionsForStore(comment as any)),
          );
          delete (persistedCommentWithCid as any).clients;
          delete (persistedCommentWithCid as any).publishingState;
          delete (persistedCommentWithCid as any).error;
          delete (persistedCommentWithCid as any).errors;
          delete (liveCommentWithCid as any).clients;
          delete (liveCommentWithCid as any).publishingState;
          delete (liveCommentWithCid as any).error;
          delete (liveCommentWithCid as any).errors;
          let savedSession: PublishSession | undefined;
          try {
            const saved = await accountsDatabase.addAccountComment(
              account.id,
              persistedCommentWithCid,
              session.currentIndex,
              { publishAttemptId: publishSessionId },
            );
            if (!saved) return;
            savedSession = isPublishSessionAbandoned(publishSessionId)
              ? undefined
              : getPublishSession(publishSessionId);
          } catch (error) {
            // The community already accepted it. The durable claim must never
            // revert to a failed row on a local CID write error.
            log.error("Could not persist published comment CID", {
              accountId: account.id,
              errorCode: getLogErrorCode(error),
            });
            const current = getPublishSession(publishSessionId);
            if (retryAttemptId && current) {
              const index = current.currentIndex;
              accountsStore.setState(({ accountsComments }) =>
                maybeUpdateAccountComment(accountsComments, account.id, index, (rows, row) => {
                  if (row.publishAttemptId === publishSessionId && !row.cid)
                    rows[index] = {
                      ...row,
                      state: "stopped",
                      publishingState: "already-published",
                    };
                }),
              );
              await saveTerminalAccountComment(index, "already-published");
            }
            return;
          } finally {
            cleanupPublishSessionOnTerminal(publishSessionId);
          }
          // the comment was deleted during the save
          if (!savedSession) return;
          const currentIndex = savedSession.currentIndex;
          accountsStore.setState(
            ({ accountsComments, accountsCommentsIndexes, commentCidsToAccountsComments }) => {
              const updatedAccountComments = [...accountsComments[account.id]];
              if (updatedAccountComments[currentIndex]?.publishAttemptId !== publishSessionId)
                return {};
              const updatedAccountComment = {
                ...liveCommentWithCid,
                index: currentIndex,
                accountId: account.id,
              };
              updatedAccountComments[currentIndex] = updatedAccountComment;
              return {
                accountsComments: { ...accountsComments, [account.id]: updatedAccountComments },
                accountsCommentsIndexes: {
                  ...accountsCommentsIndexes,
                  [account.id]: getAccountCommentsIndex(updatedAccountComments),
                },
                commentCidsToAccountsComments: {
                  ...commentCidsToAccountsComments,
                  [challengeVerification?.commentUpdate?.cid]: {
                    accountId: account.id,
                    accountCommentIndex: currentIndex,
                  },
                },
              };
            },
          );

          // clone the comment or it bugs publishing callbacks
          const updatingComment = await account.pkc.createComment(
            normalizePublicationOptionsForPkc(account.pkc, { ...comment }),
          );
          applyChallengeVerificationCommentUpdateToPublication(
            challengeVerification,
            updatingComment,
          );
          accountsActionsInternal
            .startUpdatingAccountCommentOnCommentUpdateEvents(
              updatingComment,
              account,
              currentIndex,
            )
            .catch((error: unknown) =>
              log.error(
                "accountsActions.publishComment startUpdatingAccountCommentOnCommentUpdateEvents error",
                {
                  accountId: account.id,
                  commentCid: updatingComment.cid,
                  accountCommentIndex: currentIndex,
                  errorCode: getLogErrorCode(error),
                },
              ),
            );
        }
      }
    };
    // the session ends with the publication's final error, its rejected publish() or its verdict,
    // not with a stopped and failed state: pkc-js stops a publication before emitting the error that
    // ends it, awaiting its teardown in between, and stops it before publish() rejects when the
    // community fails to load, so ending the session here dropped that error
    activeComment.on("statechange", (state: string) => {
      const session = getActiveSessionForComment(activeComment);
      if (!session) return;
      const currentIndex = session.currentIndex;
      accountsStore.setState(({ accountsComments }) =>
        maybeUpdateAccountComment(accountsComments, account.id, currentIndex, (ac, acc) => {
          ac[currentIndex] = { ...acc, state };
        }),
      );
    });
    const onPublishingStateChange = (publishingState: string, alreadyPublished = false) => {
      const session = getActiveSessionForComment(activeComment);
      if (!session) return;
      const currentIndex = session.currentIndex;
      accountsStore.setState(({ accountsComments }) =>
        maybeUpdateAccountComment(accountsComments, account.id, currentIndex, (ac, acc) => {
          // Keep an accepted duplicate terminal even when the database write fails.
          ac[currentIndex] = alreadyPublished
            ? { ...acc, state: "stopped", publishingState: "already-published" }
            : { ...acc, publishingState };
        }),
      );
      // the hooks read the publication's state: pkc-js also reports "failed" for an error it
      // recovers from, while the publication keeps publishing
      publishCommentOptions.onPublishingStateChange?.(publishingState, activeComment);
    };

    // set clients on account comment so the frontend can display it, dont persist in db because a reload cancels publishing
    utils.clientsOnStateChange(
      activeComment.clients,
      (clientState: string, clientType: string, clientUrl: string, chainTicker?: string) => {
        const session = getActiveSessionForComment(activeComment);
        if (!session) return;
        const currentIndex = session.currentIndex;
        accountsStore.setState(({ accountsComments }) =>
          maybeUpdateAccountComment(accountsComments, account.id, currentIndex, (ac, acc) => {
            const clients = getClientsSnapshotForState(activeComment.clients) || {};
            const client = { state: clientState };
            if (chainTicker) {
              const chainProviders = { ...clients[clientType][chainTicker], [clientUrl]: client };
              clients[clientType] = { ...clients[clientType], [chainTicker]: chainProviders };
            } else {
              clients[clientType] = { ...clients[clientType], [clientUrl]: client };
            }
            ac[currentIndex] = { ...acc, clients };
          }),
        );
      },
    );

    deliveryUncertain = true;
    await publishWithRecovery(activeComment, {
      account,
      type: "comment",
      onUnconfirmed: retryAttemptId
        ? async (error) => {
            if (!deliveryUncertain) {
              await reportActivePublishCommentError(error, activeComment, true);
              return;
            }
            const session = getSessionForVerdict(activeComment);
            if (!session) return;
            onPublishingStateChange("unconfirmed");
            const saved = saveTerminalAccountComment(session.currentIndex, "unconfirmed");
            cleanupPublishSessionOnTerminal(publishSessionId);
            publishCommentOptions.onError?.(error, activeComment, { final: true });
            await saved;
          }
        : undefined,
      isReplay,
      createFromSigned: (signed) => account.pkc.createComment(signed),
      canReplay: () => Boolean(getSessionForVerdict(activeComment)),
      onReplay: (replay) => {
        comment = replay;
        lastChallenge = undefined;
        syncCommentClientsSnapshot(publishSessionId, account.id, replay);
        void publishAndRetryFailedChallengeVerification(true);
      },
      onVerification,
      onPublishingStateChange,
      onError: (error) =>
        reportActivePublishCommentError(
          error,
          activeComment,
          isPublishEndingError(activeComment, error),
        ),
      onRejection: (error) => reportActivePublishCommentError(error, activeComment, true),
    });
  }

  // The pending row returns before link preparation finishes. Keep its client
  // and sync guard until publishWithRecovery takes ownership or preparation ends.
  void withPublisher(account, async () => {
    if (!pendingPublishSession || isPublishSessionAbandoned(publishSessionId)) return;
    try {
      if (initial.loadDimensions) {
        const cancelled = new Promise<void>((resolve) => {
          pendingPublishSession.cancelPreview = resolve;
        });
        const dimensions = await Promise.race([initial.loadDimensions(), cancelled]);
        delete pendingPublishSession.cancelPreview;
        if (!dimensions || isPublishSessionAbandoned(publishSessionId)) return;
        initialPreview = dimensions;
        createCommentOptions = { ...createCommentOptions, ...dimensions };
        createdAccountComment = { ...createdAccountComment, ...dimensions };
        await saveCreatedAccountComment(createdAccountComment);
      }
      if (isPublishSessionAbandoned(publishSessionId)) return;
      comment = backfillPublicationCommunityAddress(
        await account.pkc.createComment(createCommentOptions),
        createCommentOptions,
      );
    } catch (error) {
      return failCommentPreparation(error, validatedComment);
    }
    if (!canFinishPreparation()) return;
    syncCommentClientsSnapshot(publishSessionId, account.id, comment);
    void publishAndRetryFailedChallengeVerification();
    log("accountsActions.publishComment", {
      accountId: account.id,
      communityAddress: comment.communityAddress,
      accountCommentIndex,
    });
  });

  return createdAccountComment;
};

export const deleteComment = async (
  commentCidOrAccountCommentIndex: string | number,
  accountName?: string,
) => {
  const {
    accounts,
    accountsComments,
    accountNamesToAccountIds,
    activeAccountId,
    commentCidsToAccountsComments,
  } = accountsStore.getState();
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  assert(account?.id, `accountsActions.deleteComment account.id '${account?.id}' doesn't exist`);
  const accountComments = accountsComments[account.id] || [];
  assert(accountComments.length > 0, `accountsActions.deleteComment no comments for account`);

  let accountCommentIndex: number;
  if (typeof commentCidOrAccountCommentIndex === "number") {
    accountCommentIndex = commentCidOrAccountCommentIndex;
  } else {
    const mapping = commentCidsToAccountsComments[commentCidOrAccountCommentIndex];
    assert(
      mapping && mapping.accountId === account.id,
      `accountsActions.deleteComment cid '${commentCidOrAccountCommentIndex}' not found for account`,
    );
    accountCommentIndex = mapping.accountCommentIndex;
  }
  await deleteAccountComment(account.id, accountCommentIndex);
};

const updateAccountCommentIndexes = (accountId: string, comments: AccountComment[]) => {
  accountsStore.setState(({ accountsComments, accountsCommentsIndexes }) => {
    const next = { ...accountsComments, [accountId]: comments };
    return {
      accountsComments: next,
      accountsCommentsIndexes: {
        ...accountsCommentsIndexes,
        [accountId]: getAccountCommentsIndex(comments),
      },
      commentCidsToAccountsComments: getCommentCidsToAccountsComments(next),
    };
  });
};

const deleteAccountComment = async (accountId: string, accountCommentIndex: number) => {
  const { accountsComments } = accountsStore.getState();
  const accountComments = accountsComments[accountId] || [];
  assert(
    accountCommentIndex >= 0 && accountCommentIndex < accountComments.length,
    `accountsActions.deleteComment index '${accountCommentIndex}' out of range`,
  );

  const pendingWrite = abandonAndStopPublishSession(accountId, accountCommentIndex);
  shiftPublishSessionIndicesAfterDelete(accountId, accountCommentIndex);

  const spliced = [...accountComments];
  spliced.splice(accountCommentIndex, 1);
  const reindexed = spliced.map((c, i) => ({ ...c, index: i, accountId }));
  updateAccountCommentIndexes(accountId, reindexed);
  notifyShiftedPublishSessions(accountId, accountCommentIndex);

  await accountsDatabase.deleteAccountComment(
    accountId,
    accountCommentIndex,
    accountComments[accountCommentIndex],
    pendingWrite,
  );

  log("accountsActions.deleteComment", { accountId, accountCommentIndex });
};

// deletes a comment that is still publishing from where its session has it now, in the account that
// published it, so a deletion that shifted it or a change of the active account can't redirect it
const abandonPublishSession = async (sessionId: string) => {
  const session = getPublishSession(sessionId);
  if (!session || isPublishSessionAbandoned(sessionId)) return;
  await deleteAccountComment(session.accountId, session.currentIndex);
};

export const publishVote = async (publishVoteOptions: PublishVoteOptions, accountName?: string) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  return withPublisher(account, () =>
    publishVoteForAccount(account, publishVoteOptions, accountName),
  );
};

const publishVoteForAccount = async (
  account: Account,
  publishVoteOptions: PublishVoteOptions,
  accountName?: string,
) => {
  validator.validateAccountsActionsPublishVoteArguments({
    publishVoteOptions,
    accountName,
    account,
  });

  let createVoteOptions: any = normalizePublicationOptionsForPkc(account.pkc, {
    timestamp: Math.floor(Date.now() / 1000),
    author: getAuthorForSigner(account, publishVoteOptions.signer),
    signer: account.signer,
    ...publishVoteOptions,
  });
  delete createVoteOptions.onChallenge;
  delete createVoteOptions.onChallengeVerification;
  delete createVoteOptions.onError;
  delete createVoteOptions.onPublishingStateChange;
  delete createVoteOptions._onVotePublishSession;
  const { commentCid } = createVoteOptions;
  // started before the community's wordfilters load, so abandoning the vote meanwhile ends it
  const votePublishSession = startVotePublishSession(account.id, commentCid);
  const voteSequence = ++votePublishSession.sequence;
  const votePublishSessionKey = getVotePublishSessionKey(account.id, commentCid);
  const isVotePublishSessionActive = () =>
    activeVotePublishSessions.get(votePublishSessionKey) === votePublishSession;
  // the hooks abandon this vote's session in the account that published it, whichever is active
  publishVoteOptions._onVotePublishSession?.(() =>
    abandonVotePublishSession(account.id, commentCid, votePublishSession),
  );
  const endVotePublishSessionIfSettled = async () => {
    if (
      votePublishSession.publications.size !== 0 ||
      votePublishSession.creating !== 0 ||
      !isVotePublishSessionActive()
    ) {
      return;
    }
    activeVotePublishSessions.delete(votePublishSessionKey);
    if (!votePublishSession.failed) return;
    try {
      // the optimistic write may still be running when the publication fails fast
      await votePublishSession.latestWrite;
      await restoreAccountVote(account.id, votePublishSession);
    } catch (error) {
      log.error("accountsActions.publishVote restore failed vote error", { error });
    }
  };

  // counted as a vote being created, so the rest of the burst can't end the session meanwhile
  votePublishSession.creating++;
  try {
    createVoteOptions = await applyPublicationWordfilters("vote", createVoteOptions, account);
    if (isVotePublishSessionActive() && !isAccountDeleted(account.id)) {
      bindVoteTarget(account.id, votePublishSession, createVoteOptions.commentCid);
    }
  } catch (error) {
    votePublishSession.creating--;
    await endVotePublishSessionIfSettled();
    throw error;
  }
  votePublishSession.creating--;
  // abandoned while the wordfilters loaded: nothing was published or written, so stop here
  if (!isVotePublishSessionActive()) return;
  // the account was deleted while the wordfilters loaded: nothing was published or written. Its
  // delete only abandoned the sessions that existed when it started, so end this one here
  if (isAccountDeleted(account.id)) {
    endVotePublishSession(account.id, commentCid);
    return;
  }
  const accountsState = accountsStore.getState();
  const accountCommentInfo =
    accountsState.commentCidsToAccountsComments[createVoteOptions.commentCid];
  const accountComment = accountCommentInfo
    ? accountsState.accountsComments[accountCommentInfo.accountId]?.[
        accountCommentInfo.accountCommentIndex
      ]
    : undefined;
  const previousAccountVote =
    accountsState.accountsVotes[account.id]?.[createVoteOptions.commentCid];
  const storedCreateVoteOptions = addOptimisticVoteMetadata(
    normalizePublicationOptionsForStore(createVoteOptions),
    previousAccountVote,
    getFreshestLoadedComment(createVoteOptions.commentCid, accountComment),
  );
  const accountVote: AccountVote = {
    ...storedCreateVoteOptions,
    // remove signer and author because not needed and they expose private key
    signer: undefined,
    author: undefined,
  };
  const createSessionVote = async () => {
    votePublishSession.creating++;
    try {
      return backfillPublicationCommunityAddress(
        await account.pkc.createVote(createVoteOptions),
        createVoteOptions,
      );
    } finally {
      votePublishSession.creating--;
    }
  };

  // a publication is verified, rejected by the community, or failed to publish: it is no longer
  // abandonable. The session ends only once no other publication of the burst is waiting on its
  // challenge or still being created, and only if a newer session has not replaced it in the
  // meantime; if one of them failed, the account vote goes back to the last one verified.
  const endVotePublication = async (endedVote: any, verified: boolean) => {
    // already ended, e.g. publish() rejecting after its error event
    if (!votePublishSession.publications.delete(endedVote)) return;
    if (verified) {
      // the verified vote is the one the account has now, so abandoning the rest of the burst
      // restores it instead of the vote from before the burst
      if (voteSequence > votePublishSession.latestVerified) {
        votePublishSession.latestVerified = voteSequence;
        votePublishSession.previousAccountVote = accountVote;
      }
    } else {
      votePublishSession.failed = true;
    }
    await endVotePublishSessionIfSettled();
  };
  let vote = await createSessionVote().catch(async (error) => {
    // nothing was published or written for this vote, but an earlier vote of the burst may have
    // failed while it was being created and left the session for this one to end
    await endVotePublishSessionIfSettled();
    throw error;
  });
  // abandoned while the vote was being created: nothing was published or written, so stop here
  if (!isVotePublishSessionActive()) return;
  let lastChallenge: Challenge | undefined;
  const publishAndRetryFailedChallengeVerification = async (isReplay = false) => {
    const activeVote = vote;
    votePublishSession.publications.add(vote);
    // only an error that ended the publish fails the vote
    const errorReporter = createPublicationErrorReporter(
      activeVote,
      publishVoteOptions.onError,
      () => endVotePublication(activeVote, false),
    );
    vote.once("challenge", async (challenge: Challenge) => {
      lastChallenge = challenge;
      publishVoteOptions.onChallenge(challenge, withPublishChallengeAnswersCompat(vote, challenge));
    });
    const onVerification = async (challengeVerification: ChallengeVerification) => {
      errorReporter.onChallengeVerification();
      const { isRetrying } = challengeRetryDecision(
        challengeVerification,
        lastChallenge,
        isVotePublishSessionActive(),
      );
      publishVoteOptions.onChallengeVerification(challengeVerification, activeVote, { isRetrying });
      if (!isVotePublishSessionActive()) return;
      if (isRetrying) {
        // publish again automatically on fail
        votePublishSession.publications.delete(vote);
        createVoteOptions = { ...createVoteOptions, timestamp: Math.floor(Date.now() / 1000) };
        try {
          vote = await createSessionVote();
        } catch (error) {
          // no retry was published, so the failed vote ends the burst like a rejected one
          votePublishSession.failed = true;
          await endVotePublishSessionIfSettled();
          publishVoteOptions.onError?.(error, activeVote, { final: true });
          return;
        }
        if (!isVotePublishSessionActive()) return;
        lastChallenge = undefined;
        publishAndRetryFailedChallengeVerification();
      } else {
        await endVotePublication(activeVote, challengeVerification.challengeSuccess);
      }
    };
    await publishWithRecovery(activeVote, {
      account,
      type: "vote",
      isReplay,
      createFromSigned: (signed) => account.pkc.createVote(signed),
      canReplay: (timeout) => {
        if (!isVotePublishSessionActive()) return false;
        if (voteSequence === votePublishSession.sequence) return true;
        // The host replaces a vote on arrival, regardless of its timestamp. End the
        // older attempt with its original timeout rather than overwrite a newer vote.
        void withPublisher(account, () => errorReporter.reportPublishRejection(timeout));
        return false;
      },
      onReplay: (replay) => {
        votePublishSession.publications.delete(activeVote);
        vote = replay;
        lastChallenge = undefined;
        void publishAndRetryFailedChallengeVerification(true);
      },
      onStop: () =>
        isVotePublishSessionActive() ? endVotePublication(activeVote, false) : undefined,
      onVerification,
      onPublishingStateChange: (state) =>
        publishVoteOptions.onPublishingStateChange?.(state, activeVote),
      onError: errorReporter.reportErrorEvent,
      onRejection: errorReporter.reportPublishRejection,
    });
  };

  let resolveAccountVoteWritten!: () => void;
  votePublishSession.latestWrite = new Promise<void>(
    (resolve) => (resolveAccountVoteWritten = resolve),
  );
  publishAndRetryFailedChallengeVerification();
  try {
    votePublishSession.latestStoredIndex = await accountsDatabase.addAccountVote(
      account.id,
      storedCreateVoteOptions,
    );
    log("accountsActions.publishVote", { accountId: account.id, commentCid });
    accountsStore.setState(({ accountsVotes }) => ({
      accountsVotes: {
        ...accountsVotes,
        [account.id]: {
          ...accountsVotes[account.id],
          [storedCreateVoteOptions.commentCid]: accountVote,
        },
      },
    }));
  } finally {
    resolveAccountVoteWritten();
  }
};

/**
 * Stops the vote publications still waiting on a challenge for a comment and restores the account
 * vote they optimistically replaced. Does nothing once the vote has been verified.
 */
export const abandonVote = async (commentCid: string, accountName?: string) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  assert(account?.id, `accountsActions.abandonVote account.id '${account?.id}' doesn't exist`);
  assert(
    commentCid && typeof commentCid === "string",
    `accountsActions.abandonVote commentCid '${commentCid}' not a string`,
  );
  await abandonVotePublishSession(account.id, commentCid);
};

// with votePublishSession, abandons only that session, not a newer one for the same comment
const abandonVotePublishSession = async (
  accountId: string,
  commentCid: string,
  votePublishSession?: VotePublishSession,
) => {
  const session = activeVotePublishSessions.get(getVotePublishSessionKey(accountId, commentCid));
  if (!session || (votePublishSession && session !== votePublishSession)) return;
  endVotePublishSession(accountId, commentCid);

  // stop() itself can release the last publication. Keep the sync guard
  // until the optimistic vote has also been rolled back in storage.
  const account = accountsStore.getState().accounts[accountId];
  if (!account) return;
  await withPublisher(account, async () => {
    // Queue the rollback behind the optimistic write, before a slow stop lets a new
    // vote inherit the cancelled value or get overwritten when stop completes.
    const rollback = session.latestWrite?.then(() => restoreAccountVote(accountId, session));
    for (const publication of session.publications) {
      try {
        const stop = publication?.stop?.bind(publication);
        try {
          if (typeof stop === "function") await stop();
        } finally {
          releasePublicationClient(publication);
        }
      } catch (e) {
        log.error("vote.stop() error during abandon", {
          accountId,
          commentCid,
          errorCode: getLogErrorCode(e),
        });
      }
    }
    await rollback;
  });
  log("accountsActions.abandonVote", { accountId, commentCid });
};

const rollbackAccountEdit = (accountId: string, edit: AccountEdit) =>
  persistRollback(accountId, () => {
    if (!accountsStore.getState().accounts[accountId]) return Promise.resolve();
    // A later edit may have loaded a target's persisted history again while
    // storage was failing. Remove only this clientId on every retry.
    accountsStore.setState(({ accountsEdits, accountsEditsSummaries }) => ({
      ...removeStoredAccountEditSummaryFromState(
        accountsEditsSummaries,
        accountsEdits,
        accountId,
        edit,
      ),
      ...removeStoredAccountEditFromState(accountsEdits, accountId, edit),
    }));
    return accountsDatabase.deleteAccountEdit(accountId, edit);
  });

export const publishCommentEdit = async (
  publishCommentEditOptions: PublishCommentEditOptions,
  accountName?: string,
) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  return withPublisher(account, () =>
    publishCommentEditForAccount(account, publishCommentEditOptions, accountName),
  );
};

const publishCommentEditForAccount = async (
  account: Account,
  publishCommentEditOptions: PublishCommentEditOptions,
  accountName?: string,
) => {
  validator.validateAccountsActionsPublishCommentEditArguments({
    publishCommentEditOptions,
    accountName,
    account,
  });

  let createCommentEditOptions: any = normalizePublicationOptionsForPkc(account.pkc, {
    timestamp: Math.floor(Date.now() / 1000),
    author: getAuthorForSigner(account, publishCommentEditOptions.signer),
    signer: account.signer,
    ...publishCommentEditOptions,
  });
  delete createCommentEditOptions.onChallenge;
  delete createCommentEditOptions.onChallengeVerification;
  delete createCommentEditOptions.onError;
  delete createCommentEditOptions.onPublishingStateChange;
  createCommentEditOptions = await applyPublicationWordfilters(
    "commentEdit",
    createCommentEditOptions,
    account,
  );
  if (isAccountDeleted(account.id)) return;
  const storedCreateCommentEditOptions = {
    ...normalizePublicationOptionsForStore(createCommentEditOptions),
    clientId: uuid(),
  };
  const storedCommentEdit = sanitizeStoredAccountEdit(storedCreateCommentEditOptions);

  let commentEdit = backfillPublicationCommunityAddress(
    await account.pkc.createCommentEdit(createCommentEditOptions),
    createCommentEditOptions,
  );
  let lastChallenge: Challenge | undefined;
  let challengeSucceeded = false;
  let rollbackPendingEditPromise: Promise<void> | undefined;
  const rollbackStoredCommentEdit = () => {
    if (isAccountDeleted(account.id)) return;
    if (!rollbackPendingEditPromise && !challengeSucceeded) {
      rollbackPendingEditPromise = rollbackAccountEdit(account.id, storedCommentEdit);
    }
    return rollbackPendingEditPromise;
  };

  if (isAccountDeleted(account.id)) return;
  const targetEdits = await accountsDatabase.addAccountEdit(
    account.id,
    storedCreateCommentEditOptions,
  );
  if (isAccountDeleted(account.id)) return;
  log("accountsActions.publishCommentEdit", {
    accountId: account.id,
    commentCid: createCommentEditOptions.commentCid,
  });
  accountsStore.setState(({ accountsEdits, accountsEditsSummaries }) => {
    const nextState: any = addStoredAccountEditSummaryToState(
      accountsEditsSummaries,
      account.id,
      storedCommentEdit,
    );
    Object.assign(
      nextState,
      addStoredAccountEditToState(accountsEdits, account.id, storedCommentEdit, targetEdits),
    );
    return nextState;
  });

  const publishAndRetryFailedChallengeVerification = async (isReplay = false) => {
    if (isAccountDeleted(account.id)) return;
    const activeCommentEdit = commentEdit;
    // only an error that ended the publish rolls back the edit
    const errorReporter = createPublicationErrorReporter(
      activeCommentEdit,
      publishCommentEditOptions.onError,
      rollbackStoredCommentEdit,
    );
    commentEdit.once("challenge", async (challenge: Challenge) => {
      lastChallenge = challenge;
      publishCommentEditOptions.onChallenge(
        challenge,
        withPublishChallengeAnswersCompat(commentEdit, challenge),
      );
    });
    const onVerification = async (challengeVerification: ChallengeVerification) => {
      errorReporter.onChallengeVerification();
      const { terminal, isRetrying } = challengeRetryDecision(
        challengeVerification,
        lastChallenge,
        !isAccountDeleted(account.id),
      );
      publishCommentEditOptions.onChallengeVerification(challengeVerification, activeCommentEdit, {
        isRetrying,
      });
      if (challengeVerification.challengeSuccess) {
        challengeSucceeded = true;
      }
      if (terminal) {
        lastChallenge = undefined;
        await rollbackStoredCommentEdit();
        return;
      }
      if (isAccountDeleted(account.id)) return;
      if (isRetrying) {
        // publish again automatically on fail
        createCommentEditOptions = {
          ...createCommentEditOptions,
          timestamp: Math.floor(Date.now() / 1000),
        };
        try {
          commentEdit = backfillPublicationCommunityAddress(
            await account.pkc.createCommentEdit(createCommentEditOptions),
            createCommentEditOptions,
          );
        } catch (error) {
          await rollbackStoredCommentEdit();
          publishCommentEditOptions.onError?.(error, activeCommentEdit, { final: true });
          return;
        }
        lastChallenge = undefined;
        publishAndRetryFailedChallengeVerification();
      }
    };
    await publishWithRecovery(activeCommentEdit, {
      account,
      type: "commentEdit",
      isReplay,
      createFromSigned: (signed) => account.pkc.createCommentEdit(signed),
      canReplay: canReplayEdit(account, storedCommentEdit, errorReporter.reportPublishRejection),
      onReplay: (replay) => {
        commentEdit = replay;
        lastChallenge = undefined;
        void publishAndRetryFailedChallengeVerification(true);
      },
      onStop: rollbackStoredCommentEdit,
      onVerification,
      onPublishingStateChange: (state) =>
        publishCommentEditOptions.onPublishingStateChange?.(state, activeCommentEdit),
      onError: errorReporter.reportErrorEvent,
      onRejection: errorReporter.reportPublishRejection,
    });
  };

  publishAndRetryFailedChallengeVerification();
};

export const publishCommentModeration = async (
  publishCommentModerationOptions: PublishCommentModerationOptions,
  accountName?: string,
) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  return withPublisher(account, () =>
    publishCommentModerationForAccount(account, publishCommentModerationOptions, accountName),
  );
};

const publishCommentModerationForAccount = async (
  account: Account,
  publishCommentModerationOptions: PublishCommentModerationOptions,
  accountName?: string,
) => {
  validator.validateAccountsActionsPublishCommentModerationArguments({
    publishCommentModerationOptions,
    accountName,
    account,
  });

  let createCommentModerationOptions: any = normalizePublicationOptionsForPkc(account.pkc, {
    timestamp: Math.floor(Date.now() / 1000),
    author: getAuthorForSigner(account, publishCommentModerationOptions.signer),
    signer: account.signer,
    ...publishCommentModerationOptions,
  });
  delete createCommentModerationOptions.onChallenge;
  delete createCommentModerationOptions.onChallengeVerification;
  delete createCommentModerationOptions.onError;
  delete createCommentModerationOptions.onPublishingStateChange;
  createCommentModerationOptions = await applyPublicationWordfilters(
    "commentModeration",
    createCommentModerationOptions,
    account,
  );
  if (isAccountDeleted(account.id)) return;
  const storedCreateCommentModerationOptions = {
    ...normalizePublicationOptionsForStore(createCommentModerationOptions),
    clientId: uuid(),
  };
  const storedCommentModeration = sanitizeStoredAccountEdit(storedCreateCommentModerationOptions);

  let commentModeration = backfillPublicationCommunityAddress(
    await account.pkc.createCommentModeration(createCommentModerationOptions),
    createCommentModerationOptions,
  );
  let lastChallenge: Challenge | undefined;
  let challengeSucceeded = false;
  let storedCommentModerationAdded = false;
  let rollbackStoredCommentModerationRequested = false;
  let rollbackPendingEditPromise: Promise<void> | undefined;
  const rollbackStoredCommentModeration = () => {
    if (isAccountDeleted(account.id)) return;
    rollbackStoredCommentModerationRequested = true;
    if (!storedCommentModerationAdded) {
      return Promise.resolve();
    }
    if (!rollbackPendingEditPromise && !challengeSucceeded) {
      rollbackPendingEditPromise = rollbackAccountEdit(account.id, storedCommentModeration);
    }
    return rollbackPendingEditPromise || Promise.resolve();
  };

  const publishAndRetryFailedChallengeVerification = async (isReplay = false) => {
    if (isAccountDeleted(account.id)) return;
    const activeCommentModeration = commentModeration;
    // only an error that ended the publish rolls back the moderation
    const errorReporter = createPublicationErrorReporter(
      activeCommentModeration,
      publishCommentModerationOptions.onError,
      rollbackStoredCommentModeration,
    );
    commentModeration.once("challenge", async (challenge: Challenge) => {
      lastChallenge = challenge;
      publishCommentModerationOptions.onChallenge(
        challenge,
        withPublishChallengeAnswersCompat(commentModeration, challenge),
      );
    });
    const onVerification = async (challengeVerification: ChallengeVerification) => {
      errorReporter.onChallengeVerification();
      const { terminal, isRetrying } = challengeRetryDecision(
        challengeVerification,
        lastChallenge,
        !isAccountDeleted(account.id),
      );
      publishCommentModerationOptions.onChallengeVerification(
        challengeVerification,
        activeCommentModeration,
        { isRetrying },
      );
      if (challengeVerification.challengeSuccess) {
        challengeSucceeded = true;
      }
      if (terminal) {
        lastChallenge = undefined;
        await rollbackStoredCommentModeration();
        return;
      }
      if (isAccountDeleted(account.id)) return;
      if (isRetrying) {
        // publish again automatically on fail
        createCommentModerationOptions = {
          ...createCommentModerationOptions,
          timestamp: Math.floor(Date.now() / 1000),
        };
        try {
          commentModeration = backfillPublicationCommunityAddress(
            await account.pkc.createCommentModeration(createCommentModerationOptions),
            createCommentModerationOptions,
          );
        } catch (error) {
          await rollbackStoredCommentModeration();
          publishCommentModerationOptions.onError?.(error, activeCommentModeration, {
            final: true,
          });
          return;
        }
        lastChallenge = undefined;
        publishAndRetryFailedChallengeVerification();
      }
    };
    await publishWithRecovery(activeCommentModeration, {
      account,
      type: "commentModeration",
      isReplay,
      createFromSigned: (signed) => account.pkc.createCommentModeration(signed),
      canReplay: canReplayEdit(
        account,
        storedCommentModeration,
        errorReporter.reportPublishRejection,
      ),
      onReplay: (replay) => {
        commentModeration = replay;
        lastChallenge = undefined;
        void publishAndRetryFailedChallengeVerification(true);
      },
      onStop: rollbackStoredCommentModeration,
      onVerification,
      onPublishingStateChange: (state) =>
        publishCommentModerationOptions.onPublishingStateChange?.(state, activeCommentModeration),
      onError: errorReporter.reportErrorEvent,
      onRejection: errorReporter.reportPublishRejection,
    });
  };

  publishAndRetryFailedChallengeVerification();

  if (isAccountDeleted(account.id)) return;
  const targetEdits = await accountsDatabase.addAccountEdit(
    account.id,
    storedCreateCommentModerationOptions,
  );
  if (isAccountDeleted(account.id)) return;
  log("accountsActions.publishCommentModeration", {
    accountId: account.id,
    commentCid: createCommentModerationOptions.commentCid,
  });
  accountsStore.setState(({ accountsEdits, accountsEditsSummaries }) => {
    const nextState: any = addStoredAccountEditSummaryToState(
      accountsEditsSummaries,
      account.id,
      storedCommentModeration,
    );
    Object.assign(
      nextState,
      addStoredAccountEditToState(accountsEdits, account.id, storedCommentModeration, targetEdits),
    );
    return nextState;
  });
  storedCommentModerationAdded = true;
  if (rollbackStoredCommentModerationRequested) {
    await rollbackStoredCommentModeration();
  }
};

export const publishCommunityEdit = async (
  communityAddress: string,
  publishCommunityEditOptions: PublishCommunityEditOptions,
  accountName?: string,
) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  return withPublisher(account, () =>
    publishCommunityEditForAccount(
      account,
      communityAddress,
      publishCommunityEditOptions,
      accountName,
    ),
  );
};

const publishCommunityEditForAccount = async (
  account: Account,
  communityAddress: string,
  publishCommunityEditOptions: PublishCommunityEditOptions,
  accountName?: string,
) => {
  await validator.validateAccountsActionsPublishCommunityEditArguments({
    communityAddress,
    publishCommunityEditOptions,
    accountName,
    account,
  });

  const communityEditOptions = { ...publishCommunityEditOptions };
  delete communityEditOptions.onChallenge;
  delete communityEditOptions.onChallengeVerification;
  delete communityEditOptions.onError;
  delete communityEditOptions.onPublishingStateChange;
  let createCommunityEditOptions: any = normalizeCommunityEditOptionsForPkc(account.pkc, {
    timestamp: Math.floor(Date.now() / 1000),
    author: account.author,
    signer: account.signer,
    // the current address, a new address is in communityEdit.address, which the hosting node only
    // accepts from the owner
    communityAddress,
    communityEdit: communityEditOptions,
  });
  createCommunityEditOptions = await applyPublicationWordfilters(
    "communityEdit",
    createCommunityEditOptions,
    account,
  );
  if (isAccountDeleted(account.id)) return;
  const storedCreateCommunityEditOptions = {
    ...normalizePublicationOptionsForStore(createCommunityEditOptions),
    clientId: uuid(),
  };
  const storedCommunityEdit = sanitizeStoredAccountEdit(storedCreateCommunityEditOptions);
  let challengeSucceeded = false;
  let rollbackPendingEditPromise: Promise<void> | undefined;
  const rollbackStoredCommunityEdit = () => {
    if (isAccountDeleted(account.id)) return;
    if (!rollbackPendingEditPromise && !challengeSucceeded) {
      rollbackPendingEditPromise = rollbackAccountEdit(account.id, storedCommunityEdit);
    }
    return rollbackPendingEditPromise;
  };
  const storePublishedCommunityEdit = async () => {
    if (isAccountDeleted(account.id)) return;
    await accountsDatabase.addAccountEdit(account.id, storedCreateCommunityEditOptions);
    if (isAccountDeleted(account.id)) return;
    accountsStore.setState(({ accountsEdits, accountsEditsSummaries }) => {
      const nextState: any = addStoredAccountEditSummaryToState(
        accountsEditsSummaries,
        account.id,
        storedCommunityEdit,
      );
      Object.assign(
        nextState,
        addStoredAccountEditToState(accountsEdits, account.id, storedCommunityEdit),
      );
      return nextState;
    });
  };

  // the connected pkc instance hosts the community and can edit it locally, no need to publish
  if (pkcHostsCommunity(account, communityAddress)) {
    // use the wordfiltered edit so the applied community state matches the stored account edit
    await communitiesStore
      .getState()
      .editCommunity(communityAddress, createCommunityEditOptions.communityEdit, account);
    await storePublishedCommunityEdit();
    // create fake success challenge verification for consistent behavior with remote community edit
    publishCommunityEditOptions.onChallengeVerification({ challengeSuccess: true }, undefined, {
      isRetrying: false,
    });
    publishCommunityEditOptions.onPublishingStateChange?.("succeeded");
    return;
  }

  let communityEdit = backfillPublicationCommunityAddress(
    await createPkcCommunityEdit(account.pkc, createCommunityEditOptions),
    createCommunityEditOptions,
  );
  let lastChallenge: Challenge | undefined;
  const publishAndRetryFailedChallengeVerification = async (isReplay = false) => {
    if (isAccountDeleted(account.id)) return;
    const activeCommunityEdit = communityEdit;
    // only an error that ended the publish rolls back the edit
    const errorReporter = createPublicationErrorReporter(
      activeCommunityEdit,
      publishCommunityEditOptions.onError,
      rollbackStoredCommunityEdit,
    );
    communityEdit.once("challenge", async (challenge: Challenge) => {
      lastChallenge = challenge;
      publishCommunityEditOptions.onChallenge(
        challenge,
        withPublishChallengeAnswersCompat(communityEdit, challenge),
      );
    });
    const onVerification = async (challengeVerification: ChallengeVerification) => {
      errorReporter.onChallengeVerification();
      const { terminal, isRetrying } = challengeRetryDecision(
        challengeVerification,
        lastChallenge,
        !isAccountDeleted(account.id),
      );
      publishCommunityEditOptions.onChallengeVerification(
        challengeVerification,
        activeCommunityEdit,
        { isRetrying },
      );
      if (challengeVerification.challengeSuccess) {
        challengeSucceeded = true;
      }
      if (terminal) {
        lastChallenge = undefined;
        await rollbackStoredCommunityEdit();
        return;
      }
      if (isAccountDeleted(account.id)) return;
      if (isRetrying) {
        // publish again automatically on fail
        createCommunityEditOptions = {
          ...createCommunityEditOptions,
          timestamp: Math.floor(Date.now() / 1000),
        };
        try {
          communityEdit = backfillPublicationCommunityAddress(
            await createPkcCommunityEdit(account.pkc, createCommunityEditOptions),
            createCommunityEditOptions,
          );
        } catch (error) {
          await rollbackStoredCommunityEdit();
          publishCommunityEditOptions.onError?.(error, activeCommunityEdit, { final: true });
          return;
        }
        lastChallenge = undefined;
        publishAndRetryFailedChallengeVerification();
      }
    };
    await publishWithRecovery(activeCommunityEdit, {
      account,
      type: "communityEdit",
      isReplay,
      createFromSigned: (signed) => createPkcCommunityEdit(account.pkc, signed),
      canReplay: canReplayEdit(account, storedCommunityEdit, errorReporter.reportPublishRejection),
      onReplay: (replay) => {
        communityEdit = replay;
        lastChallenge = undefined;
        void publishAndRetryFailedChallengeVerification(true);
      },
      onStop: rollbackStoredCommunityEdit,
      onVerification,
      onPublishingStateChange: (state) =>
        publishCommunityEditOptions.onPublishingStateChange?.(state, activeCommunityEdit),
      onError: errorReporter.reportErrorEvent,
      onRejection: errorReporter.reportPublishRejection,
    });
  };

  await storePublishedCommunityEdit();
  publishAndRetryFailedChallengeVerification();
  log("accountsActions.publishCommunityEdit", { accountId: account.id, communityAddress });
};

export const createCommunity = async (
  createCommunityOptions: CreateCommunityOptions,
  accountName?: string,
) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountsActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }
  await validator.validateAccountsActionsCreateCommunityArguments(
    createCommunityOptions,
    account.pkc?.nameResolvers,
  );

  const community = await communitiesStore
    .getState()
    .createCommunity(createCommunityOptions, account);
  log("accountsActions.createCommunity", {
    accountId: account.id,
    communityAddress: community.address,
  });
  return community;
};

export const deleteCommunity = async (communityAddress: string, accountName?: string) => {
  const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
  assert(
    accounts && accountNamesToAccountIds && activeAccountId,
    `can't use accountsStore.accountsActions before initialized`,
  );
  let account = accounts[activeAccountId];
  if (accountName) {
    const accountId = accountNamesToAccountIds[accountName];
    account = accounts[accountId];
  }

  // read the other identifiers of the community (name, public key) before the store forgets them
  const deletedCommunity = communitiesStore.getState().communities[communityAddress];
  await communitiesStore.getState().deleteCommunity(communityAddress, account);

  // remove the deleted community from the deleting account's stored communities, under every
  // address it is known by, or useAccountCommunities keeps listing it. Other local accounts keep
  // their entry: they did not delete the community
  const deletedIdentifiers = new Set([
    communityAddress,
    deletedCommunity?.address,
    deletedCommunity?.name,
    deletedCommunity?.publicKey,
  ]);
  for (const identifier of deletedIdentifiers) {
    if (identifier) accountsActionsInternal.cancelPendingRoleUpdate(account.id, identifier);
  }
  if (isAccountDeleted(account.id)) return;

  const removeCommunity = (current: Account) => {
    const addresses = Object.keys(current.communities || {}).filter((address) =>
      deletedIdentifiers.has(address),
    );
    if (!addresses.length) return;
    const communities = { ...current.communities };
    for (const address of addresses) delete communities[address];
    return { ...current, communities };
  };
  accountsStore.setState(({ accounts }) => {
    const updated = accounts[account.id] && removeCommunity(accounts[account.id]);
    return updated ? { accounts: { ...accounts, [account.id]: updated } } : {};
  });
  // Another tab may have discovered a role missing from this tab's snapshot.
  await accountsDatabase.updateAccount(account.id, removeCommunity);
  log("accountsActions.deleteCommunity", { communityAddress });
};
