import { getLogErrorCode } from "../../lib/log-tags";
import { getStoredAuthorKey } from "../../lib/author-identity";
// internal accounts actions that are not called by the user

import accountsStore from "./accounts-store";
import accountsDatabase from "./accounts-database";
import { retainClient, withClient } from "./client-lifecycle";
import Logger from "@pkcprotocol/pkc-logger";
import assert from "../../lib/assert";
import isEqual from "../../lib/is-equal";
const log = Logger({ namespace: "bitsocial-react-hooks:accounts:stores" });
import {
  Account,
  Accounts,
  AccountComment,
  AccountCommentModerationNotifications,
  AccountCommentReply,
  AccountDeletedNotifications,
  Comment,
  AccountsComments,
  AccountCommentsReplies,
  Community,
  ModerationNotificationType,
} from "../../types";
import utils from "../../lib/utils";
import communitiesStore from "../communities";
import { findLoadedCommentCommunity } from "../../lib/community-ref";
import {
  backfillPublicationCommunityAddress,
  getCommentCommunityAddress,
  normalizePublicationOptionsForPkc,
  normalizePublicationOptionsForStore,
} from "../../lib/pkc-compat";
import {
  addShortAddressesToAccountComment,
  getAccountsCommentsIndexes,
  resolveAccountRole,
  getModerationNotificationKey,
  moderationNotificationTypes,
  sanitizeStoredAccountComment,
} from "./utils";

const accountEditsLoadPromises = new Map<string, Promise<void>>();
// bumped when edits are merged into an account, so a load that read them before is read again
const accountEditsLoadGenerations = new Map<string, number>();
const accountNotificationsMutationQueues = new Map<string, Promise<unknown>>();
const deletingNotificationAccountIds = new Set<string>();
let resettingAccountNotificationsCount = 0;

const isAccountNotificationsBlocked = (accountId: string) =>
  resettingAccountNotificationsCount > 0 || deletingNotificationAccountIds.has(accountId);

export const beginDeletingAccountNotifications = (accountId: string) => {
  deletingNotificationAccountIds.add(accountId);
};

export const endDeletingAccountNotifications = (accountId: string) => {
  deletingNotificationAccountIds.delete(accountId);
};

export const beginResettingAccountNotifications = () => {
  resettingAccountNotificationsCount++;
  stopAccountCommentUpdates();
};

export const endResettingAccountNotifications = () => {
  resettingAccountNotificationsCount = Math.max(0, resettingAccountNotificationsCount - 1);
};

const queueAccountNotificationsMutation = <T>(
  accountId: string,
  mutation: () => Promise<T>,
  options?: { rejectIfBlocked?: boolean },
): Promise<T | undefined> => {
  if (isAccountNotificationsBlocked(accountId)) {
    if (options?.rejectIfBlocked) {
      return Promise.reject(
        Error(`account '${accountId}' is unavailable for notification updates`),
      );
    }
    return Promise.resolve(undefined);
  }
  const previousMutation = accountNotificationsMutationQueues.get(accountId) || Promise.resolve();
  const queuedMutation = previousMutation.catch(() => {}).then(mutation);
  accountNotificationsMutationQueues.set(accountId, queuedMutation);
  return queuedMutation.finally(() => {
    if (accountNotificationsMutationQueues.get(accountId) === queuedMutation) {
      accountNotificationsMutationQueues.delete(accountId);
    }
  });
};

export const waitForAccountNotificationsMutations = async (accountId?: string) => {
  if (accountId) {
    while (accountNotificationsMutationQueues.has(accountId)) {
      const pending = accountNotificationsMutationQueues.get(accountId);
      await pending?.catch(() => {});
    }
    return;
  }
  while (accountNotificationsMutationQueues.size > 0) {
    const pending = [...accountNotificationsMutationQueues.values()];
    await Promise.all(pending.map((promise) => promise.catch(() => {})));
  }
};

const doesStoredAccountEditMatch = (storedAccountEdit: any, targetStoredAccountEdit: any) =>
  storedAccountEdit?.clientId && targetStoredAccountEdit?.clientId
    ? storedAccountEdit.clientId === targetStoredAccountEdit.clientId
    : isEqual(storedAccountEdit, targetStoredAccountEdit);

const mergeLoadedAccountEdits = (
  loadedAccountEdits: Record<string, any[]> | undefined,
  currentAccountEdits: Record<string, any[]> | undefined,
) => {
  const mergedAccountEdits: Record<string, any[]> = { ...(loadedAccountEdits || {}) };
  const editTargets = new Set([
    ...Object.keys(loadedAccountEdits || {}),
    ...Object.keys(currentAccountEdits || {}),
  ]);

  for (const editTarget of editTargets) {
    const mergedTargetEdits = [...(loadedAccountEdits?.[editTarget] || [])];
    for (const currentAccountEdit of currentAccountEdits?.[editTarget] || []) {
      const alreadyLoaded = mergedTargetEdits.some((loadedAccountEdit) =>
        doesStoredAccountEditMatch(loadedAccountEdit, currentAccountEdit),
      );
      if (!alreadyLoaded) {
        mergedTargetEdits.push(currentAccountEdit);
      }
    }
    if (mergedTargetEdits.length > 0) {
      mergedAccountEdits[editTarget] = mergedTargetEdits.sort(
        (a, b) => (a?.timestamp || 0) - (b?.timestamp || 0),
      );
    }
  }

  return mergedAccountEdits;
};

const backfillLiveCommentCommunityAddress = (
  comment: Comment | undefined,
  communityAddress: string | undefined,
) => {
  if (!comment || comment.communityAddress || !communityAddress) {
    return;
  }

  try {
    Object.defineProperty(comment, "communityAddress", {
      value: communityAddress,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  } catch (error) {
    try {
      comment.communityAddress = communityAddress;
    } catch (assignmentError) {
      log.trace("backfillLiveCommentCommunityAddress failed", {
        cid: comment.cid,
        error,
        assignmentError,
      });
    }
  }
};

// two accounts can hold the same comment, e.g. a backup of an identity imported next to the account
// it was exported from, so each account updates its own copy
const getAccountCommentUpdatingKey = (accountId: string, commentCid: string) =>
  `${accountId}:${commentCid}`;

// commentCidsToAccountsComments names only the last account holding a comment, so another account
// holding it finds its own row by cid. Undefined once the account no longer has the comment.
const getAccountCommentIndexByCid = (accountId: string, commentCid: string | undefined) => {
  if (!commentCid) {
    return;
  }
  const { commentCidsToAccountsComments, accountsComments } = accountsStore.getState();
  const mapping = commentCidsToAccountsComments[commentCid];
  if (mapping?.accountId === accountId) {
    return mapping.accountCommentIndex;
  }
  const accountCommentIndex = (accountsComments[accountId] || []).findIndex(
    (accountComment) => accountComment?.cid === commentCid,
  );
  return accountCommentIndex === -1 ? undefined : accountCommentIndex;
};

// A comment update shows the mods reviewed the account's comment when the stored comment was pending
// approval and the update has a boolean `approved`, or when the stored comment was not removed and
// the update removes it. Comparing with the stored state avoids notifying again on later updates,
// and for comments reviewed before they were stored this way.
const getNewModerationNotifications = (
  storedComment: Comment | undefined,
  updatedComment: Comment,
): AccountCommentModerationNotifications | undefined => {
  if (!storedComment) {
    return;
  }
  let type: ModerationNotificationType | undefined;
  if (storedComment.pendingApproval === true && typeof updatedComment?.approved === "boolean") {
    // pkc-js also sets `removed` on a disapproved comment, the disapproval is its only notification
    type = updatedComment.approved ? "commentApproved" : "commentDisapproved";
  } else if (storedComment.removed !== true && updatedComment?.removed === true) {
    type = "commentRemoved";
  }
  if (!type) {
    return;
  }
  const moderationNotification: AccountCommentModerationNotifications[ModerationNotificationType] =
    {
      timestamp:
        typeof updatedComment.updatedAt === "number"
          ? updatedComment.updatedAt
          : Math.round(Date.now() / 1000),
      markedAsRead: false,
    };
  if (storedComment.moderationNotifications?.[type]?.timestamp >= moderationNotification.timestamp)
    return;
  if (typeof updatedComment.reason === "string" && updatedComment.reason) {
    moderationNotification.reason = updatedComment.reason;
  }
  return { [type]: moderationNotification };
};

const mergeModerationNotifications = (
  moderationNotifications?: AccountCommentModerationNotifications,
  newModerationNotifications?: AccountCommentModerationNotifications,
) =>
  moderationNotifications || newModerationNotifications
    ? { ...moderationNotifications, ...newModerationNotifications }
    : undefined;

// The comment write reconciles durable markers under the account comments lock.
// Reflect the result in this tab after any locally queued dismissals.
const refreshModerationNotificationDeletions = (
  accountId: string,
  commentCid: string,
  types: ModerationNotificationType[],
) =>
  queueAccountNotificationsMutation(accountId, async () => {
    for (const type of types) {
      const key = getModerationNotificationKey(type, commentCid);
      let deleted: boolean;
      try {
        deleted = await accountsDatabase.isAccountNotificationDeleted(accountId, key);
      } catch (error) {
        log.error("refresh moderation deletion failed", {
          accountId,
          errorCode: getLogErrorCode(error),
        });
        continue;
      }
      accountsStore.setState((state) => {
        const { accountsDeletedNotifications } = state;
        const current = accountsDeletedNotifications[accountId];
        if (!!current?.[key] === deleted) return state;
        const next = { ...current };
        if (deleted) next[key] = true;
        else delete next[key];
        return {
          accountsDeletedNotifications: { ...accountsDeletedNotifications, [accountId]: next },
        };
      });
    }
  });

// Apply the durable deletion markers even when a refresh returned the same replies. The
// persistence work (including retries and LRU rotation) is independent of what changed in memory.
const mergeReplyNotifications = (
  accountId: string,
  updates: AccountCommentsReplies,
  persistedDeletions: AccountDeletedNotifications,
) => {
  accountsStore.setState((state) => {
    const { accountsCommentsReplies, accountsDeletedNotifications } = state;
    const replies = accountsCommentsReplies[accountId];
    if (!replies) return state;

    const deleted = accountsDeletedNotifications[accountId];
    const nextDeleted = Object.keys(persistedDeletions).some((key) => !deleted?.[key])
      ? { ...deleted, ...persistedDeletions }
      : deleted;
    let nextReplies: AccountCommentsReplies | undefined;
    for (const cid in updates) {
      if (nextDeleted?.[cid] || isEqual(replies[cid], updates[cid])) continue;
      nextReplies ??= { ...replies };
      nextReplies[cid] = updates[cid];
    }
    for (const cid in nextDeleted) {
      if (!(cid in replies)) continue;
      nextReplies ??= { ...replies };
      delete nextReplies[cid];
    }
    if (!nextReplies && nextDeleted === deleted) return state;
    return {
      accountsCommentsReplies: nextReplies
        ? { ...accountsCommentsReplies, [accountId]: nextReplies }
        : accountsCommentsReplies,
      accountsDeletedNotifications:
        nextDeleted === deleted
          ? accountsDeletedNotifications
          : { ...accountsDeletedNotifications, [accountId]: nextDeleted },
    };
  });
};

// A watcher belongs to one account even when two accounts share a client or a CID.
// Register before createComment resolves so a replacement can cancel pending work too.
const accountCommentUpdates = new Map<
  string,
  { accountId: string; cid: string; stop: () => void }
>();

export const stopAccountCommentUpdates = (accountId?: string, replacement?: Account) => {
  for (const watcher of [...accountCommentUpdates.values()]) {
    if (accountId !== undefined && watcher.accountId !== accountId) continue;
    watcher.stop();
    if (replacement?.id !== watcher.accountId) continue;
    const index = getAccountCommentIndexByCid(watcher.accountId, watcher.cid);
    if (index === undefined) continue;
    const stored = accountsStore.getState().accountsComments[watcher.accountId]?.[index];
    if (stored?.cid !== watcher.cid) continue;
    startUpdatingAccountCommentOnCommentUpdateEvents(stored, replacement, index).catch((error) =>
      log.error("restart account comment updates failed", {
        accountId,
        commentCid: watcher.cid,
        errorCode: getLogErrorCode(error),
      }),
    );
  }
};

// TODO: we currently subscribe to updates for every single comment
// in the user's account history. This probably does not scale, we
// need to eventually schedule and queue older comments to look
// for updates at a lower priority.
export const startUpdatingAccountCommentOnCommentUpdateEvents = async (
  comment: Comment,
  account: Account,
  accountCommentIndex: number,
) => {
  assert(
    typeof accountCommentIndex === "number",
    `startUpdatingAccountCommentOnCommentUpdateEvents accountCommentIndex '${accountCommentIndex}' not a number`,
  );
  assert(
    typeof account?.id === "string",
    `startUpdatingAccountCommentOnCommentUpdateEvents account '${account}' account.id '${account?.id}' not a string`,
  );
  // comment doesn't have a cid yet, so can't receive updates
  if (!comment.cid) {
    return;
  }

  // Publishing may finish after an account was edited or deleted.
  const currentAccount = accountsStore.getState().accounts[account.id];
  if (!currentAccount) return;
  if (currentAccount.pkc !== account.pkc) {
    account = currentAccount;
    comment = sanitizeStoredAccountComment(utils.clone(comment));
  }
  const commentArgument = comment;

  // account comment already updating
  const updatingKey = getAccountCommentUpdatingKey(account.id, comment.cid);
  if (accountsStore.getState().accountsCommentsUpdating[updatingKey]) {
    return;
  }
  const release = retainClient(account.pkc);
  let stopped = false;
  let liveComment: Comment | undefined;
  const close = async (live: Comment) => {
    try {
      live.removeAllListeners?.();
    } catch (error) {
      log.trace("remove account comment listeners failed", { errorCode: getLogErrorCode(error) });
    }
    try {
      await live.stop?.();
    } catch (error) {
      log.trace("stop account comment failed", { errorCode: getLogErrorCode(error) });
    } finally {
      release();
    }
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    accountCommentUpdates.delete(updatingKey);
    accountsStore.setState(({ accountsCommentsUpdating }) => {
      const next = { ...accountsCommentsUpdating };
      delete next[updatingKey];
      return { accountsCommentsUpdating: next };
    });
    if (liveComment) void close(liveComment);
  };
  accountCommentUpdates.set(updatingKey, { accountId: account.id, cid: comment.cid, stop });
  accountsStore.setState(({ accountsCommentsUpdating }) => ({
    accountsCommentsUpdating: { ...accountsCommentsUpdating, [updatingKey]: true },
  }));

  // comment is not a `Comment` instance
  if (!comment.on) {
    try {
      comment = backfillPublicationCommunityAddress(
        await account.pkc.createComment(normalizePublicationOptionsForPkc(account.pkc, comment)),
        comment,
      );
    } catch (error) {
      stop();
      release();
      throw error;
    }
  }
  if (stopped) return close(comment);
  liveComment = comment;

  const initialStoredComment =
    accountsStore.getState().accountsComments[account.id]?.[accountCommentIndex];
  backfillLiveCommentCommunityAddress(
    comment,
    getCommentCommunityAddress(commentArgument) ||
      initialStoredComment?.communityAddress ||
      initialStoredComment?.communityAddress,
  );

  const updateParent = async (cid: string | undefined, updatedComment: Comment) => {
    if (stopped || deletingNotificationAccountIds.has(account.id)) return;
    const currentIndex = getAccountCommentIndexByCid(account.id, cid);
    // the account no longer has the comment, e.g. it was deleted
    if (currentIndex === undefined) {
      stop();
      return;
    }

    const storedComment = accountsStore.getState().accountsComments[account.id]?.[currentIndex];
    updatedComment.communityAddress =
      getCommentCommunityAddress(updatedComment) ||
      getCommentCommunityAddress(comment) ||
      getCommentCommunityAddress(commentArgument) ||
      storedComment?.communityAddress ||
      storedComment?.communityAddress;
    // A live comment can contain a stale copy of the account's local events.
    delete updatedComment.moderationNotifications;
    const normalizedUpdatedComment = addShortAddressesToAccountComment(
      normalizePublicationOptionsForStore(updatedComment) as Comment,
    ) as Comment;
    const storedUpdatedComment = await accountsDatabase.addAccountComment(
      account.id,
      normalizedUpdatedComment,
      currentIndex,
      updatedComment.cid,
      // Only the durable row knows whether another tab already saw this removal.
      (persisted) =>
        mergeModerationNotifications(
          persisted.moderationNotifications,
          getNewModerationNotifications(persisted, updatedComment),
        ),
    );
    if (stopped) return;
    // The parent may be gone from storage. Its page can still have new replies.
    if (!storedUpdatedComment) return normalizedUpdatedComment;
    log("startUpdatingAccountCommentOnCommentUpdateEvents comment update", {
      commentCid: comment.cid,
      accountCommentIndex: currentIndex,
      accountId: account.id,
    });
    accountsStore.setState((state) => {
      const { accountsComments, accountsCommentsIndexes } = state;
      // account no longer exists
      if (!accountsComments[account.id]) {
        log.error(
          `startUpdatingAccountCommentOnCommentUpdateEvents comment.on('update') invalid accountsStore.accountsComments['${account.id}'] '${
            accountsComments[account.id]
          }', account may have been deleted`,
        );
        return {};
      }

      const previousComment = accountsComments[account.id][currentIndex];
      const updatedAccountComment = utils.clone({
        ...storedUpdatedComment,
        index: currentIndex,
        accountId: account.id,
      });
      // Preserve local reads made during the write, only for the same event.
      if (previousComment?.cid === updatedAccountComment.cid && previousComment !== storedComment) {
        for (const type of moderationNotificationTypes) {
          const event = previousComment.moderationNotifications?.[type];
          if (
            event &&
            event !== storedComment?.moderationNotifications?.[type] &&
            event.timestamp === updatedAccountComment.moderationNotifications?.[type]?.timestamp
          ) {
            updatedAccountComment.moderationNotifications[type] = event;
          }
        }
      }
      // Reply pages can change without changing the stored parent or its moderation notifications.
      if (isEqual(previousComment, updatedAccountComment)) return state;
      const updatedAccountComments = [...accountsComments[account.id]];
      updatedAccountComments[currentIndex] = updatedAccountComment;
      const nextAccountsComments = {
        ...accountsComments,
        [account.id]: updatedAccountComments,
      };
      return {
        accountsComments: nextAccountsComments,
        accountsCommentsIndexes: {
          ...accountsCommentsIndexes,
          [account.id]: getAccountsCommentsIndexes({
            [account.id]: updatedAccountComments,
          } as AccountsComments)[account.id],
        },
      };
    });

    const events = storedUpdatedComment.moderationNotifications;
    if (events) {
      await refreshModerationNotificationDeletions(
        account.id,
        storedUpdatedComment.cid,
        moderationNotificationTypes.filter((type) => events[type]),
      );
    }

    // Even an older parent update may carry replies absent from the newer page.
    return normalizedUpdatedComment;
  };

  // Validations can finish out of order. Keep a newer validated copy for each CID, while
  // still accepting replies that appeared only in an earlier page.
  let latestReplyUpdate: Map<string, number> | undefined;
  let pendingPages = 0;
  let updateNumber = 0;
  const updateReplies = async (normalizedUpdatedComment: Comment, revision: number) => {
    const replyPageArray: any[] = Object.values(normalizedUpdatedComment.replies?.pages || {});
    const getReplyCount = (replyPage: any) => replyPage?.comments?.length ?? 0;
    const replyCount =
      replyPageArray.length > 0
        ? replyPageArray.map(getReplyCount).reduce((prev, curr) => prev + curr)
        : 0;
    const hasReplies = replyCount > 0;
    if (stopped) return;
    const repliesAreValid = await utils.repliesAreValid(
      normalizedUpdatedComment,
      {
        validateReplies: false,
        blockCommunity: true,
        community: findLoadedCommentCommunity(
          normalizedUpdatedComment,
          communitiesStore.getState().communities,
        ),
      },
      account.pkc,
    );

    if (!stopped && hasReplies && repliesAreValid) {
      await queueAccountNotificationsMutation(
        account.id,
        async () => {
          if (stopped) return;
          const { accountsCommentsReplies, accountsDeletedNotifications } =
            accountsStore.getState();
          // account no longer exists
          if (!accountsCommentsReplies[account.id]) {
            log.error(
              `startUpdatingAccountCommentOnCommentUpdateEvents comment.on('update') invalid accountsStore.accountsCommentsReplies['${account.id}'] '${
                accountsCommentsReplies[account.id]
              }', account may have been deleted`,
            );
            return;
          }

          // Merge durable deleted notification markers from storage so deletions made in another
          // tab or prior to an LRU rotation are never resurrected by a comment refresh. Fall back
          // to in-memory markers if storage reads fail so live notifications still arrive.
          let persistedDeletedNotifications: AccountDeletedNotifications = {};
          try {
            persistedDeletedNotifications = await accountsDatabase.getAccountDeletedNotifications(
              account.id,
            );
          } catch (error) {
            log.error(
              "startUpdatingAccountCommentOnCommentUpdateEvents getAccountDeletedNotifications error",
              { accountId: account.id, error },
            );
          }
          const currentDeletedNotifications = accountsDeletedNotifications[account.id] || {};
          const deletedNotifications: AccountDeletedNotifications = {
            ...currentDeletedNotifications,
            ...persistedDeletedNotifications,
          };

          // check which replies are read or locally deleted
          const updatedAccountCommentsReplies: { [replyCid: string]: AccountCommentReply } = {};
          for (const replyPage of replyPageArray) {
            for (const reply of replyPage?.comments || []) {
              if (!reply?.cid) {
                continue;
              }
              if (
                deletedNotifications[reply.cid] ||
                (latestReplyUpdate?.get(reply.cid) ?? 0) > revision
              ) {
                continue;
              }
              latestReplyUpdate?.set(reply.cid, revision);
              const existingReply = accountsCommentsReplies[account.id]?.[reply.cid];
              const normalizedReply = normalizePublicationOptionsForStore(reply) as Comment;
              normalizedReply.communityAddress =
                getCommentCommunityAddress(normalizedReply) ||
                normalizedUpdatedComment.communityAddress;
              const markedAsRead = existingReply?.markedAsRead === true;
              updatedAccountCommentsReplies[normalizedReply.cid] = {
                ...normalizedReply,
                markedAsRead,
              };
            }
          }

          const replyCidsToPersist = Object.keys(updatedAccountCommentsReplies);
          // persist oldest first sequentially so localForageLru rotation stays deterministic;
          // treat storage writes as best-effort so a storage failure never hides live replies
          replyCidsToPersist.sort(
            (a, b) =>
              (updatedAccountCommentsReplies[a].timestamp || 0) -
              (updatedAccountCommentsReplies[b].timestamp || 0),
          );
          for (const replyCid of replyCidsToPersist) {
            try {
              const reply = updatedAccountCommentsReplies[replyCid];
              const saved = await accountsDatabase.addAccountCommentReply(
                account.id,
                reply,
                "refresh",
              );
              // Storage strips transient fields. Only the read flag comes from the saved row.
              reply.markedAsRead = saved.markedAsRead;
            } catch (error) {
              log.error(
                "startUpdatingAccountCommentOnCommentUpdateEvents addAccountCommentReply error",
                { accountId: account.id, replyCid, error },
              );
            }
          }

          // Re-read deletion markers after persistence so a deletion committed in another tab
          // during the writes above is also pruned from the live store.
          let latestDeletedNotifications = persistedDeletedNotifications;
          try {
            latestDeletedNotifications = await accountsDatabase.getAccountDeletedNotifications(
              account.id,
            );
          } catch (error) {
            log.trace(
              "startUpdatingAccountCommentOnCommentUpdateEvents re-read getAccountDeletedNotifications error",
              { accountId: account.id, error },
            );
          }
          mergeReplyNotifications(
            account.id,
            updatedAccountCommentsReplies,
            latestDeletedNotifications,
          );
        },
        { rejectIfBlocked: false },
      );
    }
  };

  // pkc-js reuses the live object. Capture each event immediately, then derive moderation
  // changes from the previous completed parent write, without blocking on reply validation.
  let parentWrite = Promise.resolve();
  const onUpdate = async (updatedComment: Comment) => {
    if (stopped || deletingNotificationAccountIds.has(account.id)) return;
    const { cid } = updatedComment;
    const snapshot = utils.merge(commentArgument, comment, updatedComment);
    const current = parentWrite.then(() => updateParent(cid, snapshot));
    parentWrite = current.then(
      () => {},
      (error) =>
        log.error("account comment update failed", {
          accountId: account.id,
          commentCid: cid,
          errorCode: getLogErrorCode(error),
        }),
    );
    const parent = await current;
    if (!parent || stopped) return;
    pendingPages++;
    if (pendingPages > 1) latestReplyUpdate ??= new Map();
    try {
      await updateReplies(parent, ++updateNumber);
    } finally {
      if (--pendingPages === 0) latestReplyUpdate = undefined;
    }
  };

  try {
    comment.on("update", onUpdate);
  } catch (error) {
    stop();
    throw error;
  }
  withClient(account.pkc, () => comment.update()).catch((error: unknown) => {
    stop();
    log.trace("comment.update error", {
      commentCid: comment.cid,
      errorCode: getLogErrorCode(error),
    });
  });
};

// internal accounts action: the comment CID is not known at the time of publishing, so every time
// we fetch a new comment, check if its our own, and attempt to add the CID
export const addCidToAccountComment = async (comment: Comment) => {
  const { accounts, accountsComments } = accountsStore.getState();
  assert(accounts, `can't use accountsStore.accountActions before initialized`);
  if (!comment?.author?.publicKey || !accountsComments) return;
  const accountCommentsWithoutCids = getPendingCommentsByAuthor(accounts, accountsComments).get(
    comment.author.publicKey,
  );
  if (!accountCommentsWithoutCids) {
    return;
  }
  // Signing timestamps only have second precision and local accounts can share an
  // alternate signer. Never write a CID to the first of several ambiguous pending rows.
  const original = comment.raw?.comment ?? comment.original ?? comment;
  const identifiers = [
    comment.communityAddress,
    original.communityName,
    original.communityPublicKey,
  ].filter(Boolean);
  const matches = accountCommentsWithoutCids.filter((pending: AccountComment) => {
    if (!pending.timestamp || pending.timestamp !== comment.timestamp) return false;
    if (pending.signature?.signature && comment.signature?.signature) {
      return pending.signature.signature === comment.signature.signature;
    }
    // Pending comments can predate signing. Compare the fields present in the
    // original publication, since edits may have changed the rendered comment.
    if (
      pending.communityAddress &&
      identifiers.length &&
      !identifiers.includes(pending.communityAddress)
    )
      return false;
    return ["content", "title", "link", "parentCid"].every(
      (field) => original[field] === undefined || pending[field] === original[field],
    );
  });
  if (matches.length !== 1) return;
  const [accountComment] = matches;
  if (deletingNotificationAccountIds.has(accountComment.accountId)) return;
  const commentWithCid = utils.merge(accountComment, comment);
  const { accountId, publishAttemptId } = accountComment;
  delete commentWithCid.publishAttemptId;
  const saved = await accountsDatabase.addAccountComment(
    accountId,
    commentWithCid,
    accountComment.index,
    publishAttemptId ? { publishAttemptId } : undefined,
  );
  const current = accountsStore.getState();
  if (!current.accounts[accountId] || (publishAttemptId && !saved)) return;
  const index = publishAttemptId
    ? current.accountsComments[accountId].findIndex(
        (row) => row.publishAttemptId === publishAttemptId,
      )
    : accountComment.index;
  if (index < 0) return;
  commentWithCid.index = index;
  log("accountsActions.addCidToAccountComment", {
    commentCid: comment.cid,
    accountCommentIndex: index,
  });
  accountsStore.setState(
    ({ accountsComments, accountsCommentsIndexes, commentCidsToAccountsComments }) => {
      const updatedAccountComments = [...accountsComments[accountComment.accountId]];
      updatedAccountComments[index] = commentWithCid;
      const newAccountsComments = {
        ...accountsComments,
        [accountComment.accountId]: updatedAccountComments,
      };
      return {
        accountsComments: newAccountsComments,
        accountsCommentsIndexes: {
          ...accountsCommentsIndexes,
          [accountComment.accountId]: getAccountsCommentsIndexes({
            [accountComment.accountId]: updatedAccountComments,
          } as AccountsComments)[accountComment.accountId],
        },
        commentCidsToAccountsComments: {
          ...commentCidsToAccountsComments,
          [comment.cid]: {
            accountId: accountComment.accountId,
            accountCommentIndex: index,
          },
        },
      };
    },
  );

  // The live comment can belong to the public comments store. Give account history
  // its own instance so retiring its client never stops another store's updates.
  startUpdatingAccountCommentOnCommentUpdateEvents(
    sanitizeStoredAccountComment(commentWithCid),
    accounts[accountComment.accountId],
    index,
  ).catch((error: unknown) =>
    log.error(
      "accountsActions.addCidToAccountComment startUpdatingAccountCommentOnCommentUpdateEvents error",
      {
        commentCid: comment.cid,
        accountId: accountComment.accountId,
        accountCommentIndex: index,
        errorCode: getLogErrorCode(error),
      },
    ),
  );
};

// A fetched page checks every comment against the same store snapshots. History writes
// replace accountsComments, and legacy rows without an author also depend on accounts.
// Weak keys let old histories and retired accounts go when the store replaces them.
type PendingCommentsByAuthor = Map<string, AccountComment[]>;
const pendingCommentsCache = new WeakMap<
  Accounts,
  WeakMap<AccountsComments, PendingCommentsByAuthor>
>();

const getPendingCommentsByAuthor = (accounts: Accounts, accountsComments: AccountsComments) => {
  let histories = pendingCommentsCache.get(accounts);
  if (!histories) {
    histories = new WeakMap();
    pendingCommentsCache.set(accounts, histories);
  }
  const cached = histories.get(accountsComments);
  if (cached) return cached;

  const byAuthor: PendingCommentsByAuthor = new Map();
  for (const accountId in accountsComments) {
    for (const comment of accountsComments[accountId]) {
      if (!comment || comment.cid) continue;
      // Prefer the actual signer, including alternate signers. Never infer ownership
      // of a legacy named row from the name alone.
      const key =
        getStoredAuthorKey(comment.author) ||
        (!comment.author?.address ? accounts[accountId]?.author?.publicKey : undefined);
      if (!key) continue;
      const pending = byAuthor.get(key);
      if (pending) pending.push(comment);
      else byAuthor.set(key, [comment]);
    }
  }
  histories.set(accountsComments, byAuthor);
  return byAuthor;
};

export const ensureAccountEditsLoaded = async (accountId: string) => {
  assert(
    accountId && typeof accountId === "string",
    `ensureAccountEditsLoaded invalid '${accountId}'`,
  );

  if (accountsStore.getState().accountsEditsLoaded[accountId]) {
    return;
  }
  const existingPromise = accountEditsLoadPromises.get(accountId);
  if (existingPromise) {
    return existingPromise;
  }

  const loadGeneration = accountEditsLoadGenerations.get(accountId) || 0;
  const loadPromise: Promise<void> = accountsDatabase
    .getAccountEdits(accountId)
    .then((loadedAccountEdits) => {
      // edits were merged into the account while loading, so read them again
      if ((accountEditsLoadGenerations.get(accountId) || 0) !== loadGeneration) {
        accountEditsLoadPromises.delete(accountId);
        return ensureAccountEditsLoaded(accountId);
      }
      accountsStore.setState(({ accountsEdits, accountsEditsLoaded }) => ({
        accountsEdits: {
          ...accountsEdits,
          [accountId]: mergeLoadedAccountEdits(loadedAccountEdits, accountsEdits[accountId]),
        },
        accountsEditsLoaded: { ...accountsEditsLoaded, [accountId]: true },
      }));
    })
    .finally(() => {
      if (accountEditsLoadPromises.get(accountId) === loadPromise) {
        accountEditsLoadPromises.delete(accountId);
      }
    });
  accountEditsLoadPromises.set(accountId, loadPromise);
  return loadPromise;
};

// internal accounts action: after edits were merged into an account's database, reload its edits
// if they were loaded or are loading, and keep them lazy otherwise
export const reloadAccountEditsAfterMerge = async (accountId: string) => {
  accountEditsLoadGenerations.set(accountId, (accountEditsLoadGenerations.get(accountId) || 0) + 1);
  const loadingPromise = accountEditsLoadPromises.get(accountId);
  if (loadingPromise) {
    return loadingPromise;
  }
  if (!accountsStore.getState().accountsEditsLoaded[accountId]) {
    return;
  }
  accountsStore.setState(({ accountsEditsLoaded }) => ({
    accountsEditsLoaded: { ...accountsEditsLoaded, [accountId]: false },
  }));
  return ensureAccountEditsLoaded(accountId);
};

export const resetLazyAccountHistoryLoaders = () => {
  accountEditsLoadPromises.clear();
  accountEditsLoadGenerations.clear();
};

type ModerationNotificationTarget = {
  cid: string;
  type: ModerationNotificationType;
  timestamp?: number;
};

// the account's moderation notifications that are not deleted
const getModerationNotificationTargets = (
  accountId: string,
  deletedNotifications: AccountDeletedNotifications,
) => {
  const targets: (ModerationNotificationTarget & { index: number; timestamp: number })[] = [];
  for (const accountComment of accountsStore.getState().accountsComments[accountId] || []) {
    for (const type of moderationNotificationTypes) {
      const moderationNotification = accountComment?.moderationNotifications?.[type];
      if (
        moderationNotification &&
        accountComment.cid &&
        !deletedNotifications[getModerationNotificationKey(type, accountComment.cid)]
      ) {
        targets.push({
          cid: accountComment.cid,
          type,
          index: accountComment.index,
          timestamp: moderationNotification.timestamp,
        });
      }
    }
  }
  return targets;
};

// Moderation notifications are stored on the account comments. Their read state is set in the store
// first, so a comment update written meanwhile takes it from the store, then in the database.
const setModerationNotificationsReadState = async (
  account: Account,
  targets: ModerationNotificationTarget[],
  markedAsRead: boolean,
) => {
  const accountComments = accountsStore.getState().accountsComments[account.id] || [];
  const typesByIndex = new Map<number, { cid: string; types: ModerationNotificationType[] }>();
  for (const { cid, type, timestamp } of targets) {
    const index = getAccountCommentIndexByCid(account.id, cid);
    const moderationNotification =
      index === undefined ? undefined : accountComments[index]?.moderationNotifications?.[type];
    if (index === undefined || !moderationNotification) {
      continue;
    }
    if (
      (timestamp !== undefined && timestamp !== moderationNotification.timestamp) ||
      moderationNotification.markedAsRead === markedAsRead
    ) {
      continue;
    }
    const indexTypes = typesByIndex.get(index) || { cid, types: [] };
    indexTypes.types.push(type);
    typesByIndex.set(index, indexTypes);
  }
  if (typesByIndex.size === 0) {
    return;
  }

  const setReadState = (
    moderationNotifications: AccountCommentModerationNotifications,
    types: ModerationNotificationType[],
  ) => {
    const nextModerationNotifications = { ...moderationNotifications };
    for (const type of types) {
      const moderationNotification = nextModerationNotifications[type];
      if (moderationNotification) {
        nextModerationNotifications[type] = { ...moderationNotification, markedAsRead };
      }
    }
    return nextModerationNotifications;
  };

  log("accountsActions.setModerationNotificationsReadState", {
    accountId: account.id,
    targetCount: typesByIndex.size,
    markedAsRead,
  });
  accountsStore.setState(({ accountsComments }) => {
    if (!accountsComments[account.id]) {
      return {};
    }
    const nextAccountComments = [...accountsComments[account.id]];
    for (const [index, { cid, types }] of typesByIndex) {
      const accountComment = nextAccountComments[index];
      if (accountComment?.cid !== cid || !accountComment.moderationNotifications) {
        continue;
      }
      nextAccountComments[index] = {
        ...accountComment,
        moderationNotifications: setReadState(accountComment.moderationNotifications, types),
      };
    }
    return { accountsComments: { ...accountsComments, [account.id]: nextAccountComments } };
  });
  await Promise.all(
    [...typesByIndex].map(([index, { cid, types }]) =>
      accountsDatabase.updateAccountCommentModerationNotifications(
        account.id,
        index,
        cid,
        // The row may already hold another event by the time the read reaches storage.
        (notifications) =>
          setReadState(
            notifications,
            types.filter(
              (type) =>
                notifications[type]?.timestamp ===
                accountComments[index].moderationNotifications?.[type]?.timestamp,
            ),
          ),
      ),
    ),
  );
};

const addDeletedNotificationsToStore = (accountId: string, notificationKeys: string[]) => {
  if (notificationKeys.length === 0) {
    return;
  }
  accountsStore.setState(({ accountsDeletedNotifications }) => {
    const nextAccountDeletedNotifications = { ...accountsDeletedNotifications[accountId] };
    for (const notificationKey of notificationKeys) {
      nextAccountDeletedNotifications[notificationKey] = true;
    }
    return {
      accountsDeletedNotifications: {
        ...accountsDeletedNotifications,
        [accountId]: nextAccountDeletedNotifications,
      },
    };
  });
};

// internal accounts action: mark all of an account's unread notifications as read
export const markNotificationsAsRead = async (account: Account) => {
  assert(
    typeof account?.id === "string",
    `accountsStore.markNotificationsAsRead invalid account argument '${account}'`,
  );

  await queueAccountNotificationsMutation(
    account.id,
    async () => {
      const { accountsCommentsReplies, accountsDeletedNotifications } = accountsStore.getState();
      const accountCommentsReplies = accountsCommentsReplies[account.id];
      if (!accountCommentsReplies) {
        return;
      }

      const persistedDeletedNotifications = await accountsDatabase.getAccountDeletedNotifications(
        account.id,
      );
      const currentDeletedNotifications = accountsDeletedNotifications[account.id] || {};
      const deletedNotifications: AccountDeletedNotifications = {
        ...currentDeletedNotifications,
        ...persistedDeletedNotifications,
      };
      const hasStaleDeletedReplies = Object.keys(persistedDeletedNotifications).some(
        (cid) => !currentDeletedNotifications[cid] || cid in accountCommentsReplies,
      );

      await setModerationNotificationsReadState(
        account,
        getModerationNotificationTargets(account.id, deletedNotifications),
        true,
      );

      // find all unread, non-deleted replies
      const repliesToMarkAsRead: AccountCommentsReplies = {};
      for (const replyCid in accountCommentsReplies) {
        const reply = accountCommentsReplies[replyCid];
        if (!reply || deletedNotifications[replyCid] || reply.markedAsRead) {
          continue;
        }
        repliesToMarkAsRead[replyCid] = {
          ...reply,
          markedAsRead: true,
        };
      }

      const replyCidsToPersist = Object.keys(repliesToMarkAsRead);
      if (replyCidsToPersist.length === 0 && !hasStaleDeletedReplies) {
        return;
      }

      // persist oldest first sequentially so localForageLru rotation stays deterministic
      replyCidsToPersist.sort(
        (a, b) => (repliesToMarkAsRead[a].timestamp || 0) - (repliesToMarkAsRead[b].timestamp || 0),
      );
      const persistedReplies: AccountCommentsReplies = {};
      try {
        for (const replyCid of replyCidsToPersist) {
          await accountsDatabase.addAccountCommentReply(
            account.id,
            repliesToMarkAsRead[replyCid],
            "read",
          );
          persistedReplies[replyCid] = repliesToMarkAsRead[replyCid];
        }
      } finally {
        if (Object.keys(persistedReplies).length > 0 || hasStaleDeletedReplies) {
          log("accountsActions.markNotificationsAsRead", {
            accountId: account.id,
            replyCount: Object.keys(persistedReplies).length,
          });
          mergeReplyNotifications(account.id, persistedReplies, persistedDeletedNotifications);
        }
      }
    },
    { rejectIfBlocked: true },
  );
};

const setNotificationReadState = async (
  account: Account,
  notificationCid: string,
  markedAsRead: boolean,
  actionName: "markNotificationAsRead" | "markNotificationAsUnread",
  notificationType?: ModerationNotificationType,
  timestamp?: number,
) => {
  assert(
    typeof account?.id === "string",
    `accountsStore.${actionName} invalid account argument '${account}'`,
  );
  assert(
    typeof notificationCid === "string" && notificationCid.length > 0,
    `accountsStore.${actionName} invalid notificationCid argument '${notificationCid}'`,
  );

  await queueAccountNotificationsMutation(
    account.id,
    async () => {
      const { accountsCommentsReplies, accountsDeletedNotifications } = accountsStore.getState();
      if (notificationType) {
        const notificationKey = getModerationNotificationKey(notificationType, notificationCid);
        if (accountsDeletedNotifications[account.id]?.[notificationKey]) {
          return;
        }
        if (await accountsDatabase.isAccountNotificationDeleted(account.id, notificationKey)) {
          addDeletedNotificationsToStore(account.id, [notificationKey]);
          return;
        }
        await setModerationNotificationsReadState(
          account,
          [{ cid: notificationCid, type: notificationType, timestamp }],
          markedAsRead,
        );
        return;
      }
      const reply = accountsCommentsReplies[account.id]?.[notificationCid];
      if (
        !reply ||
        accountsDeletedNotifications[account.id]?.[notificationCid] ||
        reply.markedAsRead === markedAsRead
      ) {
        return;
      }

      if (await accountsDatabase.isAccountNotificationDeleted(account.id, notificationCid)) {
        accountsStore.setState(({ accountsCommentsReplies, accountsDeletedNotifications }) => {
          if (!accountsCommentsReplies[account.id]) {
            return {};
          }
          const nextReplies = { ...accountsCommentsReplies[account.id] };
          delete nextReplies[notificationCid];
          return {
            accountsCommentsReplies: {
              ...accountsCommentsReplies,
              [account.id]: nextReplies,
            },
            accountsDeletedNotifications: {
              ...accountsDeletedNotifications,
              [account.id]: {
                ...accountsDeletedNotifications[account.id],
                [notificationCid]: true,
              },
            },
          };
        });
        return;
      }

      const updatedReply: AccountCommentReply = {
        ...reply,
        markedAsRead,
      };
      await accountsDatabase.addAccountCommentReply(account.id, updatedReply, "read");

      log(`accountsActions.${actionName}`, { accountId: account.id, notificationCid });
      accountsStore.setState(({ accountsCommentsReplies }) => {
        if (!accountsCommentsReplies[account.id]) {
          return {};
        }
        return {
          accountsCommentsReplies: {
            ...accountsCommentsReplies,
            [account.id]: {
              ...accountsCommentsReplies[account.id],
              [notificationCid]: updatedReply,
            },
          },
        };
      });
    },
    { rejectIfBlocked: true },
  );
};

// internal accounts action: mark a single notification as read, a moderation notification is
// identified by its type and the cid of the account's comment
export const markNotificationAsRead = async (
  account: Account,
  notificationCid: string,
  notificationType?: ModerationNotificationType,
  timestamp?: number,
) =>
  setNotificationReadState(
    account,
    notificationCid,
    true,
    "markNotificationAsRead",
    notificationType,
    timestamp,
  );

// internal accounts action: mark a single notification as unread
export const markNotificationAsUnread = async (
  account: Account,
  notificationCid: string,
  notificationType?: ModerationNotificationType,
  timestamp?: number,
) =>
  setNotificationReadState(
    account,
    notificationCid,
    false,
    "markNotificationAsUnread",
    notificationType,
    timestamp,
  );

// internal accounts action: delete a single notification locally without affecting the protocol comment
export const deleteNotification = async (
  account: Account,
  notificationCid: string,
  notificationType?: ModerationNotificationType,
  timestamp?: number,
) => {
  assert(
    typeof account?.id === "string",
    `accountsStore.deleteNotification invalid account argument '${account}'`,
  );
  assert(
    typeof notificationCid === "string" && notificationCid.length > 0,
    `accountsStore.deleteNotification invalid notificationCid argument '${notificationCid}'`,
  );

  await queueAccountNotificationsMutation(
    account.id,
    async () => {
      const { accountsCommentsReplies, accountsDeletedNotifications } = accountsStore.getState();
      if (notificationType) {
        const notificationKey = getModerationNotificationKey(notificationType, notificationCid);
        const index = getAccountCommentIndexByCid(account.id, notificationCid);
        const accountComment =
          index === undefined
            ? undefined
            : accountsStore.getState().accountsComments[account.id]?.[index];
        const event = accountComment?.moderationNotifications?.[notificationType];
        if (
          index === undefined ||
          !event ||
          (timestamp !== undefined && timestamp !== event.timestamp) ||
          accountsDeletedNotifications[account.id]?.[notificationKey]
        ) {
          return;
        }
        const deleted = await accountsDatabase.deleteModerationNotification(
          account.id,
          index,
          notificationCid,
          notificationType,
          event.timestamp,
        );
        if (!deleted) return;
        log("accountsActions.deleteNotification", {
          accountId: account.id,
          notificationCid,
          notificationType,
        });
        addDeletedNotificationsToStore(account.id, [notificationKey]);
        return;
      }
      const reply = accountsCommentsReplies[account.id]?.[notificationCid];
      if (!reply || accountsDeletedNotifications[account.id]?.[notificationCid]) {
        return;
      }

      // Persist the durable deletion marker first (rejects on storage failure so we never hide
      // a notification that failed to persist), then remove the cached reply payload best-effort.
      await accountsDatabase.addAccountDeletedNotification(account.id, notificationCid);
      try {
        await accountsDatabase.removeAccountCommentReply(account.id, notificationCid);
      } catch (error) {
        log.trace("accountsActions.deleteNotification removeAccountCommentReply error", {
          accountId: account.id,
          notificationCid,
          error,
        });
      }

      log("accountsActions.deleteNotification", { accountId: account.id, notificationCid });
      accountsStore.setState(({ accountsCommentsReplies, accountsDeletedNotifications }) => {
        if (!accountsCommentsReplies[account.id]) {
          return {};
        }
        const nextAccountCommentsReplies = { ...accountsCommentsReplies[account.id] };
        delete nextAccountCommentsReplies[notificationCid];
        return {
          accountsCommentsReplies: {
            ...accountsCommentsReplies,
            [account.id]: nextAccountCommentsReplies,
          },
          accountsDeletedNotifications: {
            ...accountsDeletedNotifications,
            [account.id]: {
              ...accountsDeletedNotifications[account.id],
              [notificationCid]: true,
            },
          },
        };
      });
    },
    { rejectIfBlocked: true },
  );
};

// internal accounts action: delete all notifications locally without affecting protocol comments
export const deleteAllNotifications = async (account: Account) => {
  assert(
    typeof account?.id === "string",
    `accountsStore.deleteAllNotifications invalid account argument '${account}'`,
  );

  await queueAccountNotificationsMutation(
    account.id,
    async () => {
      const { accountsCommentsReplies, accountsDeletedNotifications } = accountsStore.getState();
      const accountCommentsReplies = accountsCommentsReplies[account.id];
      if (!accountCommentsReplies) {
        return;
      }

      const currentDeletedNotifications = accountsDeletedNotifications[account.id] || {};
      const replyCidsToDelete = Object.keys(accountCommentsReplies).filter((replyCid) => {
        const reply = accountCommentsReplies[replyCid];
        return Boolean(reply && !currentDeletedNotifications[replyCid]);
      });
      const moderationToDelete = getModerationNotificationTargets(
        account.id,
        currentDeletedNotifications,
      );
      if (moderationToDelete.length > 0) {
        const persistedModerationNotificationKeys: string[] = [];
        try {
          for (const { index, cid, type, timestamp } of moderationToDelete) {
            const key = await accountsDatabase.deleteModerationNotification(
              account.id,
              index,
              cid,
              type,
              timestamp,
            );
            if (key) persistedModerationNotificationKeys.push(key);
          }
        } finally {
          addDeletedNotificationsToStore(account.id, persistedModerationNotificationKeys);
        }
      }
      if (replyCidsToDelete.length === 0) {
        return;
      }

      replyCidsToDelete.sort(
        (a, b) =>
          (accountCommentsReplies[a]?.timestamp || 0) - (accountCommentsReplies[b]?.timestamp || 0),
      );
      const persistedDeletedCids: string[] = [];
      try {
        for (const replyCid of replyCidsToDelete) {
          await accountsDatabase.addAccountDeletedNotification(account.id, replyCid);
          persistedDeletedCids.push(replyCid);
          try {
            await accountsDatabase.removeAccountCommentReply(account.id, replyCid);
          } catch (error) {
            log.trace("accountsActions.deleteAllNotifications removeAccountCommentReply error", {
              accountId: account.id,
              replyCid,
              error,
            });
          }
        }
      } finally {
        if (persistedDeletedCids.length > 0) {
          log("accountsActions.deleteAllNotifications", {
            accountId: account.id,
            deletedReplyCids: persistedDeletedCids,
          });
          accountsStore.setState(({ accountsCommentsReplies, accountsDeletedNotifications }) => {
            if (!accountsCommentsReplies[account.id]) {
              return {};
            }
            const nextAccountCommentsReplies = { ...accountsCommentsReplies[account.id] };
            const nextAccountDeletedNotifications = {
              ...accountsDeletedNotifications[account.id],
            };
            for (const replyCid of persistedDeletedCids) {
              delete nextAccountCommentsReplies[replyCid];
              nextAccountDeletedNotifications[replyCid] = true;
            }
            return {
              accountsCommentsReplies: {
                ...accountsCommentsReplies,
                [account.id]: nextAccountCommentsReplies,
              },
              accountsDeletedNotifications: {
                ...accountsDeletedNotifications,
                [account.id]: nextAccountDeletedNotifications,
              },
            };
          });
        }
      }
    },
    { rejectIfBlocked: true },
  );
};

// Resolve only domain-keyed roles. A later update may arrive while the name is resolving.
type RoleUpdate = Map<string, "resolving" | "saving">;
const pendingRoleUpdates = new Map<string, RoleUpdate>();

export const cancelPendingRoleUpdate = (accountId: string, address: string) => {
  pendingRoleUpdates.get(address)?.delete(accountId);
};

export const addCommunityRoleToAccountsCommunities = async (community: Community) => {
  if (!community) return;
  const { accounts } = accountsStore.getState();
  assert(accounts, "can't use accountsStore.accountActions before initialized");
  const address = community.address;
  // A newer update supersedes pending lookups, but it may see a role that only exists
  // in memory. Carry those account IDs forward so the latest update finishes the save.
  const previous = pendingRoleUpdates.get(address);
  const pending: RoleUpdate = new Map();
  for (const id of Object.keys(accounts)) pending.set(id, previous?.get(id) ?? "resolving");
  pendingRoleUpdates.set(address, pending);
  const isPending = (accountId: string) =>
    pendingRoleUpdates.get(address) === pending && pending.has(accountId);
  const storedCommunity = findLoadedCommentCommunity(
    { communityAddress: address },
    communitiesStore.getState().communities,
  );
  const roles = await Promise.all(
    Object.values(accounts).map(async (account) => ({
      account,
      role: await resolveAccountRole(account, community),
    })),
  );
  if (pendingRoleUpdates.get(address) !== pending) return;
  if (
    storedCommunity &&
    !findLoadedCommentCommunity(
      { communityAddress: address },
      communitiesStore.getState().communities,
    )
  ) {
    pendingRoleUpdates.delete(address);
    return;
  }

  const sameIdentity = (a: Account, b: Account) =>
    a.author?.name === b.author?.name && a.author?.publicKey === b.author?.publicKey;
  const writes: Promise<void>[] = [];
  const persistRole = async ({ account, role }: (typeof roles)[number]) => {
    // Recheck the durable identity inside the transaction. Only resolve a different
    // name outside the transaction, then compare again before committing the role.
    while (isPending(account.id)) {
      const stored = await accountsDatabase.updateAccount(account.id, (current) => {
        if (!isPending(account.id) || !sameIdentity(account, current)) return;
        const communities = { ...current.communities };
        if (role) communities[address] = { ...communities[address], role };
        else delete communities[address];
        return { ...current, communities };
      });
      if (!stored || sameIdentity(account, stored) || !isPending(account.id)) return;
      account = { ...stored, pkc: account.pkc };
      role = await resolveAccountRole(account, community);
    }
  };

  accountsStore.setState((state) => {
    const nextAccounts = { ...state.accounts };
    let changed = false;
    for (const { account, role } of roles) {
      const current = state.accounts[account.id];
      if (!current || !isPending(account.id) || !sameIdentity(current, account)) continue;
      const previous = current.communities[address];
      const roleChanged = role ? previous?.role?.role !== role.role : !!previous;
      if (roleChanged) {
        const communities = { ...current.communities };
        if (role) communities[address] = { ...previous, role };
        else delete communities[address];
        changed = true;
        nextAccounts[account.id] = { ...current, communities };
        pending.set(account.id, "saving");
      }
      if (pending.get(account.id) !== "saving") continue;
      writes.push(
        persistRole({ account, role }).catch((error) =>
          log.error("saving account community role failed", {
            accountId: account.id,
            errorCode: getLogErrorCode(error),
          }),
        ),
      );
    }
    return changed ? { accounts: nextAccounts } : state;
  });
  await Promise.all(writes);
  if (pendingRoleUpdates.get(address) === pending) pendingRoleUpdates.delete(address);
};
