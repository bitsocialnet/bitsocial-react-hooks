var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __rest = (this && this.__rest) || function (s, e) {
    var t = {};
    for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
        t[p] = s[p];
    if (s != null && typeof Object.getOwnPropertySymbols === "function")
        for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) {
            if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
                t[p[i]] = s[p[i]];
        }
    return t;
};
import { clearFailedRollbacks, persistRollback } from "./publication-rollbacks.js";
import { syncFields, wasDeleted } from "./sync-metadata.js";
import chain from "../../lib/chain/index.js";
import { retireClient, withClient } from "./client-lifecycle.js";
import { getLogErrorCode } from "../../lib/log-tags.js";
import { getPendingEdits, isPublishEndingError, publishWithRecovery, releasePublicationClient, withPublisher, } from "./publish-with-recovery.js";
import { getAccountAuthor, getPublicationAuthor, getStoredAuthorKey, getStoredAuthorName, } from "../../lib/author-identity.js";
// public accounts actions that are called by the user
import accountsStore from "./accounts-store.js";
import communitiesStore, { isRetriableCommunityLoadError } from "../communities/index.js";
import accountsDatabase from "./accounts-database.js";
import { applyAccountChanges } from "./account-record.js";
import accountGenerator from "./account-generator.js";
import Logger from "@pkcprotocol/pkc-logger";
import validator from "../../lib/validator.js";
import assert from "../../lib/assert.js";
const log = Logger({ namespace: "bitsocial-react-hooks:accounts:stores" });
import * as accountsActionsInternal from "./accounts-actions-internal.js";
import { backfillPublicationCommunityAddress, createPkcCommunity, createPkcCommunityEdit, getPkcCommunityAddresses, normalizeCommunityEditOptionsForPkc, normalizePublicationOptionsForStore, normalizePublicationOptionsForPkc, getChallengeIndexes, withPublishChallengeAnswersCompat, } from "../../lib/pkc-compat.js";
import { getAccountCommentsIndex, getAccountCommunities, getCommentCidsToAccountsComments, COMMENT_MODERATION_AUTHOR_SUMMARY_KEY, getAccountEditPropertySummary, fetchCommentLinkDimensions, getAccountCommentDepth, getAccountCommentPostCid, addShortAddressesToAccountComment, sanitizeAccountCommentForState, sanitizeStoredAccountComment, getFreshestLoadedComment, getInitAccountCommentsToUpdate, isSameAccountComment, } from "./utils.js";
import isEqual from "../../lib/is-equal.js";
import { v4 as uuid } from "uuid";
import utils from "../../lib/utils/index.js";
import { addOptimisticVoteMetadata } from "../../lib/utils/optimistic-vote-counts.js";
import { applyCommunityWordfilters } from "../../lib/wordfilters.js";
const getAccountCommentByCid = (commentCid) => {
    var _a;
    const { commentCidsToAccountsComments, accountsComments } = accountsStore.getState();
    const accountCommentInfo = commentCid ? commentCidsToAccountsComments[commentCid] : undefined;
    return accountCommentInfo
        ? (_a = accountsComments[accountCommentInfo.accountId]) === null || _a === void 0 ? void 0 : _a[accountCommentInfo.accountCommentIndex]
        : undefined;
};
const PUBLICATION_COMMUNITY_LOAD_TIMEOUT_MS = 30000;
const COMMENT_AUTHOR_LOAD_TIMEOUT_MS = 10000;
const communityHasPublicationConfig = (community) => community &&
    (typeof community.updatedAt === "number" ||
        Object.prototype.hasOwnProperty.call(community, "challenges"));
const findLoadedPublicationCommunity = (communityAddress) => {
    const communities = communitiesStore.getState().communities;
    return Object.values(communities).find((community) => communityHasPublicationConfig(community) &&
        [community.address, community.name, community.publicKey].includes(communityAddress));
};
const loadPublicationCommunity = (communityAddress, account) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    const loadedCommunity = findLoadedPublicationCommunity(communityAddress);
    if (loadedCommunity)
        return loadedCommunity;
    const community = yield createPkcCommunity(account.pkc, { address: communityAddress });
    try {
        if (communityHasPublicationConfig(community))
            return community;
        return yield new Promise((resolve, reject) => {
            let settled = false;
            let timeout;
            const cleanup = () => {
                var _a, _b;
                clearTimeout(timeout);
                (_a = community.removeListener) === null || _a === void 0 ? void 0 : _a.call(community, "update", onUpdate);
                (_b = community.removeListener) === null || _b === void 0 ? void 0 : _b.call(community, "error", onError);
            };
            const onUpdate = (updatedCommunity) => {
                if (settled)
                    return;
                settled = true;
                cleanup();
                resolve(updatedCommunity || community);
            };
            const onError = (error) => {
                if (settled)
                    return;
                // pkc-js emits an error on every failed fetch attempt while it keeps retrying;
                // keep waiting for a later update and only fail on non-retriable errors or the timeout
                if (isRetriableCommunityLoadError(error))
                    return;
                settled = true;
                cleanup();
                reject(error);
            };
            timeout = setTimeout(() => onError(new Error(`timed out loading challenge settings for community '${communityAddress}'`)), PUBLICATION_COMMUNITY_LOAD_TIMEOUT_MS);
            community.once("update", onUpdate);
            community.on("error", onError);
            void Promise.resolve()
                .then(() => community.update())
                .then(() => {
                if (communityHasPublicationConfig(community))
                    onUpdate(community);
            }, onError);
        });
    }
    finally {
        yield ((_a = community.stop) === null || _a === void 0 ? void 0 : _a.call(community));
    }
});
const loadCommentAuthor = (account, commentCid) => __awaiter(void 0, void 0, void 0, function* () {
    const abortController = new AbortController();
    const timeout = setTimeout(() => abortController.abort(), COMMENT_AUTHOR_LOAD_TIMEOUT_MS);
    try {
        const comment = yield account.pkc.getComment({
            cid: commentCid,
            abortSignal: abortController.signal,
        });
        return comment === null || comment === void 0 ? void 0 : comment.author;
    }
    catch (error) {
        log.error("accountsActions.loadCommentAuthor error", {
            commentCid,
            errorCode: getLogErrorCode(error),
        });
    }
    finally {
        clearTimeout(timeout);
    }
});
const loadPublicationChallenges = (communityAddress, account) => __awaiter(void 0, void 0, void 0, function* () {
    if (typeof communityAddress !== "string" || !communityAddress)
        return;
    const community = yield loadPublicationCommunity(communityAddress, account);
    return community === null || community === void 0 ? void 0 : community.challenges;
});
const applyPublicationWordfilters = (publicationType, options, account) => __awaiter(void 0, void 0, void 0, function* () {
    return applyCommunityWordfilters(publicationType, options, yield loadPublicationChallenges(options.communityAddress, account));
});
// Active publish-session tracking for pending comments (Task 3)
const activePublishSessions = new Map();
const abandonedPublishSessionIds = new Set();
// A vote has no pending account comment to delete, so abandoning one restores the account vote that
// the optimistic write in publishVote replaced. Keyed per comment because that is what the caller
// abandons, and because rapid votes on the same comment share one revert target.
const activeVotePublishSessions = new Map();
const getVotePublishSessionKey = (accountId, commentCid) => `${accountId}:${commentCid}`;
const getClientsSnapshotForState = (clients) => {
    if (!clients || typeof clients !== "object") {
        return undefined;
    }
    if (typeof clients.on === "function" || "state" in clients) {
        return { state: clients.state };
    }
    const snapshot = {};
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
const isPlainObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const applyChallengeVerificationCommentUpdateToPublication = (challengeVerification, publication) => {
    const commentUpdate = challengeVerification === null || challengeVerification === void 0 ? void 0 : challengeVerification.commentUpdate;
    if (!commentUpdate ||
        typeof commentUpdate !== "object" ||
        Array.isArray(commentUpdate) ||
        !publication ||
        typeof publication !== "object") {
        return;
    }
    for (const key of Object.keys(commentUpdate)) {
        if (unsafeCommentUpdatePropertyNames.has(key) ||
            commentOwnedCommentUpdatePropertyNames.has(key)) {
            continue;
        }
        // commentUpdate.author only carries community-side fields such as author.community, so merge
        // it like pkc-js does. Replacing it drops the published author address, which in a pseudonymous
        // community is the community-assigned alias, not the account address.
        if (key === "author" &&
            isPlainObject(publication.author) &&
            isPlainObject(commentUpdate.author)) {
            publication.author = Object.assign(Object.assign({}, publication.author), commentUpdate.author);
            continue;
        }
        publication[key] = commentUpdate[key];
    }
};
const syncCommentClientsSnapshot = (publishSessionId, accountId, publication) => {
    const session = getPublishSession(publishSessionId);
    if ((session === null || session === void 0 ? void 0 : session.currentIndex) === undefined) {
        return;
    }
    const snapshot = getClientsSnapshotForState(publication === null || publication === void 0 ? void 0 : publication.clients);
    accountsStore.setState(({ accountsComments }) => maybeUpdateAccountComment(accountsComments, accountId, session.currentIndex, (ac, acc) => {
        const updatedAccountComment = Object.assign({}, acc);
        if (snapshot === undefined) {
            delete updatedAccountComment.clients;
        }
        else {
            updatedAccountComment.clients = snapshot;
        }
        ac[session.currentIndex] = updatedAccountComment;
    }));
};
// only a community hosted by the connected pkc instance can be edited with community.edit(), for any
// other community pkc.createCommunity() returns a remote instance whose edit() throws. owner roles and
// cached signers don't prove hosting, e.g. an owner using a client that doesn't host the community
// must publish a CommunityEdit over pubsub, which the hosting node accepts from owners
const pkcHostsCommunity = (account, communityAddress) => getPkcCommunityAddresses(account.pkc).includes(communityAddress);
const createPublishSession = (accountId, index) => {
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
const accountCommentAppendQueues = new Map();
const queueAccountCommentAppend = (accountId, append) => {
    const previousAppend = accountCommentAppendQueues.get(accountId) || Promise.resolve();
    const queuedAppend = previousAppend.catch(() => { }).then(append);
    accountCommentAppendQueues.set(accountId, queuedAppend);
    return queuedAppend.finally(() => {
        if (accountCommentAppendQueues.get(accountId) === queuedAppend) {
            accountCommentAppendQueues.delete(accountId);
        }
    });
};
const updatePublishSessionComment = (sessionId, comment) => {
    const session = activePublishSessions.get(sessionId);
    if (!session) {
        return;
    }
    activePublishSessions.set(sessionId, Object.assign(Object.assign({}, session), { comment }));
};
const abandonAndStopPublishSession = (accountId, index) => {
    var _a, _b, _c;
    const session = getPublishSessionByCurrentIndex(accountId, index);
    if (!session)
        return;
    abandonedPublishSessionIds.add(session.sessionId);
    (_a = session.cancelPreview) === null || _a === void 0 ? void 0 : _a.call(session);
    try {
        const stop = (_c = (_b = session.comment) === null || _b === void 0 ? void 0 : _b.stop) === null || _c === void 0 ? void 0 : _c.bind(session.comment);
        void Promise.resolve(stop === null || stop === void 0 ? void 0 : stop())
            .finally(() => releasePublicationClient(session.comment))
            .catch((error) => log.error("comment stop failed", { accountId, index, errorCode: getLogErrorCode(error) }));
    }
    catch (e) {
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
const deletingAccountIds = new Set();
const isAccountDeleted = (accountId) => { var _a; return deletingAccountIds.has(accountId) || !((_a = accountsStore.getState().accounts) === null || _a === void 0 ? void 0 : _a[accountId]); };
// a deleted account's pending comments and votes would otherwise keep publishing and write their
// results for an account that no longer exists
const abandonAccountPublishSessions = (accountId) => {
    for (const session of activePublishSessions.values()) {
        if (session.accountId === accountId) {
            abandonAndStopPublishSession(accountId, session.currentIndex);
        }
    }
    const toStop = getPendingEdits(accountId);
    const votePublishSessionKeyPrefix = getVotePublishSessionKey(accountId, "");
    for (const [key, session] of activeVotePublishSessions) {
        if (!key.startsWith(votePublishSessionKeyPrefix))
            continue;
        activeVotePublishSessions.delete(key);
        toStop.push(...session.publications);
    }
    for (const publication of toStop) {
        Promise.resolve()
            .then(() => { var _a; return (_a = publication === null || publication === void 0 ? void 0 : publication.stop) === null || _a === void 0 ? void 0 : _a.call(publication); })
            .finally(() => releasePublicationClient(publication))
            .catch((error) => log.error("publication.stop() error during account delete", {
            accountId,
            errorCode: getLogErrorCode(error),
        }));
    }
};
const startVotePublishSession = (accountId, commentCid) => {
    const key = getVotePublishSessionKey(accountId, commentCid);
    const session = activeVotePublishSessions.get(key);
    // a retry or a rapid second vote joins the running session so the revert target stays the vote the
    // user had before any of them was published
    if (session)
        return session;
    const startedSession = {
        sequence: 0,
        latestVerified: 0,
        previousAccountVote: undefined,
        publications: new Set(),
        creating: 0,
    };
    activeVotePublishSessions.set(key, startedSession);
    return startedSession;
};
const endVotePublishSession = (accountId, commentCid) => {
    activeVotePublishSessions.delete(getVotePublishSessionKey(accountId, commentCid));
};
// A community can rewrite vote.commentCid. Only one session can own the optimistic
// write for the resulting CID, or cancelling either one could undo the other's vote.
const bindVoteTarget = (accountId, session, targetCid) => {
    var _a;
    if (session.targetCid === targetCid)
        return;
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
    session.previousAccountVote = (_a = accountsStore.getState().accountsVotes[accountId]) === null || _a === void 0 ? void 0 : _a[targetCid];
};
const restoreAccountVote = (accountId_1, _a) => __awaiter(void 0, [accountId_1, _a], void 0, function* (accountId, { targetCid: commentCid, previousAccountVote, latestStoredIndex }) {
    var _b;
    if (commentCid === undefined || isAccountDeleted(accountId))
        return;
    const currentAccountVote = (_b = accountsStore.getState().accountsVotes[accountId]) === null || _b === void 0 ? void 0 : _b[commentCid];
    // nothing was written optimistically, so there is nothing to restore
    if (currentAccountVote === previousAccountVote)
        return;
    // the account votes database only appends, so a comment with no earlier vote is restored to an
    // explicit neutral vote rather than by deleting the abandoned one
    const restoredAccountVote = previousAccountVote !== null && previousAccountVote !== void 0 ? previousAccountVote : {
        commentCid,
        vote: 0,
        timestamp: Math.floor(Date.now() / 1000),
    };
    // A new vote must inherit the last verified value even if storage needs a retry.
    accountsStore.setState(({ accountsVotes }) => ({
        accountsVotes: Object.assign(Object.assign({}, accountsVotes), { [accountId]: Object.assign(Object.assign({}, accountsVotes[accountId]), { [commentCid]: restoredAccountVote }) }),
    }));
    yield persistRollback(accountId, () => accountsDatabase.addAccountVote(accountId, restoredAccountVote, latestStoredIndex));
});
const isPublishSessionAbandoned = (sessionId) => abandonedPublishSessionIds.has(sessionId);
const getPublishSession = (sessionId) => activePublishSessions.get(sessionId);
/** Returns state update or {} when accountComment not yet in state (no-op). Exported for coverage. */
export const maybeUpdateAccountComment = (accountsComments, accountId, index, updater) => {
    const accountComments = [...(accountsComments[accountId] || [])];
    const accountComment = accountComments[index];
    if (!accountComment)
        return {};
    updater(accountComments, accountComment);
    return { accountsComments: Object.assign(Object.assign({}, accountsComments), { [accountId]: accountComments }) };
};
const getPublishSessionByCurrentIndex = (accountId, index) => {
    for (const [key, session] of activePublishSessions) {
        if (session.accountId === accountId && session.currentIndex === index) {
            return Object.assign({ sessionId: key }, session);
        }
    }
    return undefined;
};
const shiftPublishSessionIndicesAfterDelete = (accountId, deletedIndex) => {
    for (const session of activePublishSessions.values()) {
        if (session.accountId === accountId && session.currentIndex > deletedIndex) {
            session.currentIndex -= 1;
        }
    }
};
// the sessions shifted by a deletion are the ones now at or after the deleted index
const notifyShiftedPublishSessions = (accountId, deletedIndex) => {
    var _a;
    for (const session of activePublishSessions.values()) {
        if (session.accountId === accountId && session.currentIndex >= deletedIndex) {
            (_a = session.onIndexChange) === null || _a === void 0 ? void 0 : _a.call(session, session.currentIndex);
        }
    }
};
const cleanupPublishSessionOnTerminal = (sessionId) => {
    activePublishSessions.delete(sessionId);
    abandonedPublishSessionIds.delete(sessionId);
};
export const doesStoredAccountEditMatch = (storedAccountEdit, targetStoredAccountEdit) => (storedAccountEdit === null || storedAccountEdit === void 0 ? void 0 : storedAccountEdit.clientId) && (targetStoredAccountEdit === null || targetStoredAccountEdit === void 0 ? void 0 : targetStoredAccountEdit.clientId)
    ? storedAccountEdit.clientId === targetStoredAccountEdit.clientId
    : isEqual(storedAccountEdit, targetStoredAccountEdit);
export const sanitizeStoredAccountEdit = (storedAccountEdit) => {
    const sanitizedStoredAccountEdit = Object.assign({}, storedAccountEdit);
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
const normalizeStoredAccountEditForSummary = (storedAccountEdit) => {
    var _a;
    const normalizedEdit = Object.assign({}, storedAccountEdit);
    const commentModeration = normalizedEdit.commentModeration;
    if (commentModeration && typeof commentModeration === "object") {
        const { author } = commentModeration, commentModerationProperties = __rest(commentModeration, ["author"]);
        Object.assign(normalizedEdit, commentModerationProperties);
        if (Object.prototype.hasOwnProperty.call(commentModeration, "author")) {
            normalizedEdit[COMMENT_MODERATION_AUTHOR_SUMMARY_KEY] = author;
        }
        normalizedEdit.commentModeration = undefined;
    }
    const communityEdit = (_a = normalizedEdit.communityEdit) !== null && _a !== void 0 ? _a : normalizedEdit.communityEdit;
    if (communityEdit && typeof communityEdit === "object") {
        Object.assign(normalizedEdit, communityEdit);
    }
    delete normalizedEdit.communityEdit;
    delete normalizedEdit.communityEdit;
    return normalizedEdit;
};
const getStoredAccountEditTarget = (storedAccountEdit) => storedAccountEdit.commentCid ||
    storedAccountEdit.communityAddress ||
    storedAccountEdit.communityAddress;
// The host can apply edits in arrival order. The local history is append-only
// apart from rollbacks, so it also orders edits made in the same second.
const canReplayEdit = (account, edit, onSuperseded) => (timeout) => {
    var _a, _b;
    const accountId = account.id;
    if (isAccountDeleted(accountId))
        return false;
    const target = getStoredAccountEditTarget(edit);
    const edits = (_b = (_a = accountsStore.getState().accountsEdits[accountId]) === null || _a === void 0 ? void 0 : _a[target]) !== null && _b !== void 0 ? _b : [];
    const index = edits.findIndex((entry) => entry.clientId === edit.clientId);
    // A moderation can start publishing before its initial storage write completes.
    if (index < 0 || index === edits.length - 1)
        return true;
    const original = normalizeStoredAccountEditForSummary(edit);
    const fields = Object.keys(original).filter((field) => original[field] !== undefined && !accountEditNonPropertyNames.has(field));
    for (let i = index + 1; i < edits.length; i++) {
        const newer = normalizeStoredAccountEditForSummary(edits[i]);
        if (fields.some((field) => newer[field] !== undefined)) {
            void withPublisher(account, () => onSuperseded(timeout));
            return false;
        }
    }
    return true;
};
export const addStoredAccountEditSummaryToState = (accountsEditsSummaries, accountId, storedAccountEdit) => {
    const editTarget = getStoredAccountEditTarget(storedAccountEdit);
    if (!editTarget) {
        return { accountsEditsSummaries };
    }
    const accountEditsSummary = accountsEditsSummaries[accountId] || {};
    const targetSummary = accountEditsSummary[editTarget] || {};
    const nextSummary = getAccountEditPropertySummary([storedAccountEdit], targetSummary);
    return {
        accountsEditsSummaries: Object.assign(Object.assign({}, accountsEditsSummaries), { [accountId]: Object.assign(Object.assign({}, accountEditsSummary), { [editTarget]: nextSummary }) }),
    };
};
export const removeStoredAccountEditSummaryFromState = (accountsEditsSummaries, accountsEdits, accountId, storedAccountEdit) => {
    var _a;
    const editTarget = getStoredAccountEditTarget(storedAccountEdit);
    if (!editTarget) {
        return { accountsEditsSummaries };
    }
    let deletedEdit = false;
    const editsForTarget = (((_a = accountsEdits[accountId]) === null || _a === void 0 ? void 0 : _a[editTarget]) || []).filter((storedEdit) => {
        if (!deletedEdit && doesStoredAccountEditMatch(storedEdit, storedAccountEdit)) {
            deletedEdit = true;
            return false;
        }
        return true;
    });
    const nextTargetSummary = getAccountEditPropertySummary(editsForTarget);
    const nextAccountSummary = Object.assign({}, (accountsEditsSummaries[accountId] || {}));
    if (Object.keys(nextTargetSummary).length > 0) {
        nextAccountSummary[editTarget] = nextTargetSummary;
    }
    else {
        delete nextAccountSummary[editTarget];
    }
    return {
        accountsEditsSummaries: Object.assign(Object.assign({}, accountsEditsSummaries), { [accountId]: nextAccountSummary }),
    };
};
export const hasTerminalChallengeVerificationError = (challengeVerification) => {
    const challengeErrors = challengeVerification === null || challengeVerification === void 0 ? void 0 : challengeVerification.challengeErrors;
    const hasChallengeErrors = Array.isArray(challengeErrors)
        ? challengeErrors.length > 0
        : challengeErrors && typeof challengeErrors === "object"
            ? Object.keys(challengeErrors).length > 0
            : Boolean(challengeErrors);
    return (!(challengeVerification === null || challengeVerification === void 0 ? void 0 : challengeVerification.challengeSuccess) &&
        (hasChallengeErrors || Boolean(challengeVerification === null || challengeVerification === void 0 ? void 0 : challengeVerification.reason)));
};
// Decide once, before calling application code. A reason or challenge error rejects the
// publication itself, so resending the same content would loop indefinitely.
const challengeRetryDecision = (verification, lastChallenge, active) => {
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
const createPublicationErrorReporter = (publication, onError, onPublishEnd) => {
    let publishEnded = false;
    let lastReportedError;
    const report = (error, endsPublish) => __awaiter(void 0, void 0, void 0, function* () {
        if (error === lastReportedError)
            return;
        lastReportedError = error;
        const final = endsPublish && !publishEnded;
        if (final) {
            publishEnded = true;
            yield onPublishEnd();
        }
        onError === null || onError === void 0 ? void 0 : onError(error, publication, { final });
    });
    return {
        reportErrorEvent: (error) => report(error, isPublishEndingError(publication, error)),
        reportPublishRejection: (error) => report(error, true),
        onChallengeVerification: () => {
            publishEnded = true;
        },
    };
};
export const addStoredAccountEditToState = (accountsEdits, accountId, storedAccountEdit, storedTargetEdits) => {
    const accountEdits = accountsEdits[accountId] || {};
    const editTarget = getStoredAccountEditTarget(storedAccountEdit);
    if (!editTarget) {
        return { accountsEdits };
    }
    const commentEdits = accountEdits[editTarget] || [];
    return {
        accountsEdits: Object.assign(Object.assign({}, accountsEdits), { [accountId]: Object.assign(Object.assign({}, accountEdits), { [editTarget]: storedTargetEdits !== null && storedTargetEdits !== void 0 ? storedTargetEdits : [...commentEdits, storedAccountEdit] }) }),
    };
};
export const removeStoredAccountEditFromState = (accountsEdits, accountId, storedAccountEdit) => {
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
    const nextAccountEdits = nextCommentEdits.length > 0
        ? Object.assign(Object.assign({}, accountEdits), { [editTarget]: nextCommentEdits }) : Object.fromEntries(Object.entries(accountEdits).filter(([target]) => target !== editTarget));
    return {
        accountsEdits: Object.assign(Object.assign({}, accountsEdits), { [accountId]: nextAccountEdits }),
    };
};
const addNewAccountToDatabaseAndState = (newAccount) => __awaiter(void 0, void 0, void 0, function* () {
    // add to database first to init the account
    yield accountsDatabase.addAccount(newAccount);
    // use database data for these because it's easier
    const [newAccountIds, newAccountNamesToAccountIds] = yield Promise.all([
        accountsDatabase.accountsMetadataDatabase.getItem("accountIds"),
        accountsDatabase.accountsMetadataDatabase.getItem("accountNamesToAccountIds"),
    ]);
    // set the new state
    const { accounts, accountsComments, accountsCommentsIndexes, accountsVotes, accountsEdits, accountsEditsSummaries, accountsEditsLoaded, accountsCommentsReplies, accountsDeletedNotifications, } = accountsStore.getState();
    const newAccounts = Object.assign(Object.assign({}, accounts), { [newAccount.id]: newAccount });
    const newState = {
        accounts: newAccounts,
        accountIds: newAccountIds,
        accountNamesToAccountIds: newAccountNamesToAccountIds,
        accountsComments: Object.assign(Object.assign({}, accountsComments), { [newAccount.id]: [] }),
        accountsCommentsIndexes: Object.assign(Object.assign({}, accountsCommentsIndexes), { [newAccount.id]: getAccountCommentsIndex([]) }),
        accountsVotes: Object.assign(Object.assign({}, accountsVotes), { [newAccount.id]: {} }),
        accountsEdits: Object.assign(Object.assign({}, accountsEdits), { [newAccount.id]: {} }),
        accountsEditsSummaries: Object.assign(Object.assign({}, accountsEditsSummaries), { [newAccount.id]: {} }),
        accountsEditsLoaded: Object.assign(Object.assign({}, accountsEditsLoaded), { [newAccount.id]: false }),
        accountsCommentsReplies: Object.assign(Object.assign({}, accountsCommentsReplies), { [newAccount.id]: {} }),
        accountsDeletedNotifications: Object.assign(Object.assign({}, accountsDeletedNotifications), { [newAccount.id]: {} }),
    };
    // if there is only 1 account, make it active
    // otherwise stay on the same active account
    if (newAccountIds.length === 1) {
        newState.activeAccountId = newAccount.id;
    }
    accountsStore.setState(newState);
});
export const createAccount = (accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const newAccount = yield accountGenerator.generateDefaultAccount();
    if (accountName) {
        newAccount.name = accountName;
    }
    try {
        yield addNewAccountToDatabaseAndState(newAccount);
    }
    catch (error) {
        retireUnusedClient(newAccount.pkc);
        throw error;
    }
    log("accountsActions.createAccount", { accountName, accountId: newAccount.id });
});
const retireUnusedClient = (client, successor) => {
    if (!Object.values(accountsStore.getState().accounts).some((live) => live.pkc === client)) {
        retireClient(client, successor);
    }
};
export const deleteAccount = (accountName) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b;
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    assert(account === null || account === void 0 ? void 0 : account.id, `accountsActions.deleteAccount account.id '${account === null || account === void 0 ? void 0 : account.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`);
    // until the store drops the account, publications and notification mutations must not start
    deletingAccountIds.add(account.id);
    accountsActionsInternal.beginDeletingAccountNotifications(account.id);
    try {
        abandonAccountPublishSessions(account.id);
        // pending comment or notification writes already queued finish before the account is cleared
        yield ((_a = accountCommentAppendQueues.get(account.id)) === null || _a === void 0 ? void 0 : _a.catch(() => { }));
        yield accountsActionsInternal.waitForAccountNotificationsMutations(account.id);
        yield accountsDatabase.removeAccount(account);
        clearFailedRollbacks(account.id);
        const [newAccountIds, newActiveAccountId, newAccountNamesToAccountIds] = yield Promise.all([
            accountsDatabase.accountsMetadataDatabase.getItem("accountIds"),
            accountsDatabase.accountsMetadataDatabase.getItem("activeAccountId"),
            accountsDatabase.accountsMetadataDatabase.getItem("accountNamesToAccountIds"),
        ]);
        const removed = accountsStore.getState().accounts[account.id];
        // from the live state: other accounts may have saved comments, votes, edits or replies during
        // the awaits above
        accountsStore.setState((state) => {
            const withoutAccount = (map) => {
                const newMap = Object.assign({}, map);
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
        retireUnusedClient(removed === null || removed === void 0 ? void 0 : removed.pkc, (_b = remaining.accounts[remaining.activeAccountId]) !== null && _b !== void 0 ? _b : Object.values(remaining.accounts)[0]);
    }
    finally {
        deletingAccountIds.delete(account.id);
        accountsActionsInternal.endDeletingAccountNotifications(account.id);
    }
});
export const setActiveAccount = (accountName) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    const { accounts, accountNamesToAccountIds } = accountsStore.getState();
    assert(accountNamesToAccountIds, `can't use accountsStore.accountActions before initialized`);
    validator.validateAccountsActionsSetActiveAccountArguments(accountName);
    const accountId = accountNamesToAccountIds[accountName];
    assert(((_a = accounts[accountId]) === null || _a === void 0 ? void 0 : _a.id) && !deletingAccountIds.has(accountId), `cannot activate unavailable account '${accountName}'`);
    yield accountsDatabase.setActiveAccountId(accountId);
    log("accountsActions.setActiveAccount", { accountName, accountId });
    accountsStore.setState({ activeAccountId: accountId });
});
const setAccountMutations = new Map();
export const setAccount = (account) => saveAccount(account);
const saveAccount = (account, rotationSource) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c;
    const { accounts } = accountsStore.getState();
    validator.validateAccountsActionsSetAccountArguments(account);
    assert(accounts === null || accounts === void 0 ? void 0 : accounts[account.id], `cannot set account with account.id '${account.id}' id does not exist in database`);
    const snapshot = accountsDatabase.getAccountSnapshot(accounts[account.id]);
    // Earlier optimistic writes must settle before we compare against local state. A rollback
    // from one of them is not a newer edit to replay over this save.
    const earlierWrites = Array.from((_b = (_a = pendingAccountFields.get(account.id)) === null || _a === void 0 ? void 0 : _a.values()) !== null && _b !== void 0 ? _b : [], (field) => field.latestWrite);
    const queue = (_c = setAccountMutations.get(account.id)) !== null && _c !== void 0 ? _c : {
        pending: Promise.resolve(),
    };
    const saving = queue.pending
        .catch(() => { })
        .then(() => __awaiter(void 0, void 0, void 0, function* () {
        var _a, _b, _c;
        if (earlierWrites.length)
            yield Promise.allSettled(earlierWrites);
        // Saved-comment actions publish their local result after persistence; let prior ones finish
        // before taking the local reconciliation snapshot.
        while (savedCommentMutationQueues.has(account.id)) {
            yield ((_a = savedCommentMutationQueues.get(account.id)) === null || _a === void 0 ? void 0 : _a.catch(() => { }));
        }
        const beforeSave = accountsStore.getState().accounts[account.id];
        assert(beforeSave === null || beforeSave === void 0 ? void 0 : beforeSave.id, `account '${account.id}' was removed while setting the account`);
        // A queued edit can undo an earlier save before it appears in the store. Compare with
        // that submission, excluding other tabs' fields learned when we reloaded after saving.
        const previousAccount = (_b = queue.lastSaved) !== null && _b !== void 0 ? _b : snapshot;
        yield validator.validateAccountsActionsSetAccountAuthorName(account.author, previousAccount.author, (_c = beforeSave.pkc) === null || _c === void 0 ? void 0 : _c.nameResolvers);
        account = Object.assign(Object.assign({}, account), { author: getAccountAuthor(account, previousAccount.author) });
        if (beforeSave.signerSeedExposed)
            account.signerSeedExposed = true;
        if (account.author.name !== previousAccount.author.name ||
            account.author.publicKey !== previousAccount.author.publicKey) {
            const communities = yield getAccountCommunities(account, () => communitiesStore.getState().communities);
            account = Object.assign(Object.assign({}, account), { communities });
        }
        // use this function to serialize and update all databases
        yield accountsDatabase.addAccount(account, { previousAccount, rotationSource });
        queue.lastSaved = account;
        const newAccountNamesToAccountIds = yield accountsDatabase.accountsMetadataDatabase.getItem("accountNamesToAccountIds");
        const newAccount = yield accountsDatabase.getAccount(account.id, beforeSave);
        log("accountsActions.setAccount", { accountId: newAccount.id });
        accountsStore.setState(({ accounts: latestAccounts }) => {
            if (!latestAccounts[account.id])
                return {};
            return {
                accounts: Object.assign(Object.assign({}, latestAccounts), { [newAccount.id]: applyAccountChanges(newAccount, beforeSave, latestAccounts[account.id]) }),
                accountNamesToAccountIds: newAccountNamesToAccountIds,
            };
        });
        const current = accountsStore.getState().accounts[account.id];
        if (current && beforeSave.pkc !== current.pkc) {
            accountsActionsInternal.stopAccountCommentUpdates(account.id, current);
            retireUnusedClient(beforeSave.pkc, current);
        }
        if ((current === null || current === void 0 ? void 0 : current.pkc) !== newAccount.pkc)
            retireUnusedClient(newAccount.pkc, current);
    }));
    queue.pending = saving;
    setAccountMutations.set(account.id, queue);
    try {
        yield saving;
    }
    finally {
        if (queue.pending === saving)
            setAccountMutations.delete(account.id);
    }
});
/** Explicit rotation changes the wallet address. A pass on the old address cannot move with it. */
export const rotateAccountEthWallet = (accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    const id = accountName === undefined ? activeAccountId : accountNamesToAccountIds[accountName];
    const account = id && accounts[id];
    assert(account &&
        account.ethWalletDerivation === "legacy" &&
        (yield chain.isAccountEthWallet(account)), "Only a legacy built-in ETH wallet can be rotated. Disconnect any external wallet first.");
    const eth = yield chain.getEthWalletFromPkcPrivateKey(account.signer.privateKey);
    assert(eth, "Could not derive the new ETH wallet");
    if (accountsStore.getState().accounts[id] !== account)
        throw Error("Account changed during wallet rotation");
    yield saveAccount(Object.assign(Object.assign({}, account), { ethWalletDerivation: "hkdf-v1", signerSeedExposed: true, author: Object.assign(Object.assign({}, account.author), { wallets: Object.assign(Object.assign({}, account.author.wallets), { eth }) }) }), accountsDatabase.getAccountSnapshot(account));
    return eth;
});
export const setAccountsOrder = (newOrderedAccountNames) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds } = accountsStore.getState();
    assert(accounts && accountNamesToAccountIds, `can't use accountsStore.accountActions before initialized`);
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
    yield accountsDatabase.accountsMetadataDatabase.setItem("accountIds", accountIds);
    accountsStore.setState({ accountIds });
});
// PKC exports unpadded base64, but a backup can spell the same signer with padding.
const signerKeyForComparison = (key) => {
    try {
        const bytes = atob(key);
        if (bytes.length === 32)
            return btoa(bytes);
    }
    catch (_a) {
        // Preserve exact matching for old, non-base64 identifiers.
    }
    return key;
};
// The account on this device with the backup's signing key, if any. Accounts that an older
// version imported as copies share a key; the first in the accounts order is used.
const getAccountWithSameSigner = (accounts, accountIds, importedAccount) => {
    var _a, _b, _c;
    const importedPrivateKey = (_a = importedAccount === null || importedAccount === void 0 ? void 0 : importedAccount.signer) === null || _a === void 0 ? void 0 : _a.privateKey;
    if (!importedPrivateKey || typeof importedPrivateKey !== "string") {
        return;
    }
    const importedKey = signerKeyForComparison(importedPrivateKey);
    for (const accountId of (accountIds === null || accountIds === void 0 ? void 0 : accountIds.length) ? accountIds : Object.keys(accounts)) {
        const key = (_c = (_b = accounts[accountId]) === null || _b === void 0 ? void 0 : _b.signer) === null || _c === void 0 ? void 0 : _c.privateKey;
        if (typeof key === "string" && signerKeyForComparison(key) === importedKey) {
            return accounts[accountId];
        }
    }
};
// Merge a backup of an account already on this device into it, so its history is not split
// between two copies. The account's own name and settings stay as they are. New comments wait
// in the append queue until the merged ones are in the store, so a comment published meanwhile
// gets the index after them, the one the database gives it.
export const mergeImportedAccountHistory = (account, imported, { sync = false } = {}) => queueAccountCommentAppend(account.id, () => __awaiter(void 0, void 0, void 0, function* () {
    if (isAccountDeleted(account.id)) {
        throw Error(`accountsActions.importAccount account '${account.id}' was deleted`);
    }
    const { replacedAccountComments, appendedAccountComments, changedAccountVotes, changedAccountEditsSummary, error, } = yield accountsDatabase.mergeAccountHistory(account.id, {
        accountComments: imported.accountComments || [],
        accountVotes: imported.accountVotes || [],
        accountEdits: imported.accountEdits || [],
    }, {
        sync,
        // runs before an edit queued after the merge is written, so that edit's summary update
        // lands after this one
        onEditsSummaryChanged: (changedAccountEditsSummary) => accountsStore.setState((state) => ({
            accountsEditsSummaries: Object.assign(Object.assign({}, state.accountsEditsSummaries), { [account.id]: Object.assign(Object.assign({}, state.accountsEditsSummaries[account.id]), changedAccountEditsSummary) }),
        })),
    });
    // patch only what the merge changed, so comments still publishing keep their live state and
    // votes published meanwhile stay (the edits summary is patched in the edits write queue)
    const mergedAccountComments = [];
    accountsStore.setState((state) => {
        const accountComments = [...(state.accountsComments[account.id] || [])];
        // a deletion during the merge moves rows, in the store at once and in the database after the
        // merge, so a replaced row is found by what it is and appended rows go after the live rows
        for (const replacedAccountComment of replacedAccountComments) {
            const index = accountComments.findIndex((accountComment) => !(accountComment === null || accountComment === void 0 ? void 0 : accountComment.cid) && isSameAccountComment(accountComment, replacedAccountComment));
            if (index !== -1) {
                accountComments[index] = Object.assign(Object.assign({}, replacedAccountComment), { index });
                mergedAccountComments.push(accountComments[index]);
            }
        }
        for (const appendedAccountComment of appendedAccountComments) {
            const index = accountComments.length;
            accountComments.push(Object.assign(Object.assign({}, appendedAccountComment), { index }));
            mergedAccountComments.push(accountComments[index]);
        }
        const accountVotes = Object.assign({}, state.accountsVotes[account.id]);
        for (const [commentCid, { vote, previousVote }] of Object.entries(changedAccountVotes)) {
            // a vote published during the import is newer than the backup's
            const currentVote = accountVotes[commentCid];
            if ((currentVote === null || currentVote === void 0 ? void 0 : currentVote.timestamp) === (previousVote === null || previousVote === void 0 ? void 0 : previousVote.timestamp) &&
                (currentVote === null || currentVote === void 0 ? void 0 : currentVote.vote) === (previousVote === null || previousVote === void 0 ? void 0 : previousVote.vote)) {
                accountVotes[commentCid] = vote;
            }
        }
        return {
            accountsComments: Object.assign(Object.assign({}, state.accountsComments), { [account.id]: accountComments }),
            accountsCommentsIndexes: Object.assign(Object.assign({}, state.accountsCommentsIndexes), { [account.id]: getAccountCommentsIndex(accountComments) }),
            commentCidsToAccountsComments: getCommentCidsToAccountsComments(Object.assign(Object.assign({}, state.accountsComments), { [account.id]: accountComments })),
            accountsVotes: Object.assign(Object.assign({}, state.accountsVotes), { [account.id]: accountVotes }),
        };
    });
    if (Object.keys(changedAccountEditsSummary).length > 0) {
        // the merge is saved, so a failed reload does not fail the import; the next use retries it
        yield accountsStore
            .getState()
            .accountsActionsInternal.reloadAccountEditsAfterMerge(account.id)
            .catch((error) => log.error("accountsActions.importAccount reloadAccountEditsAfterMerge error", {
            accountId: account.id,
            error,
        }));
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
}));
// Match normal startup: refresh only the ten newest comments instead of opening a watcher
// for the entire imported history at once.
const startUpdatingImportedAccountComments = (account, accountComments) => {
    for (const { accountComment } of getInitAccountCommentsToUpdate({
        [account.id]: accountComments,
    })) {
        accountsStore
            .getState()
            .accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(accountComment, account, accountComment.index)
            .catch((error) => log.error("accountsActions.importAccount startUpdatingAccountCommentOnCommentUpdateEvents error", {
            accountId: account.id,
            commentCid: accountComment.cid,
            accountCommentIndex: accountComment.index,
            errorCode: getLogErrorCode(error),
        }));
    }
};
export const importAccount = (serializedAccount) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b;
    const { accounts, accountIds: orderedAccountIds, accountNamesToAccountIds, activeAccountId, } = accountsStore.getState();
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let imported;
    try {
        imported = JSON.parse(serializedAccount);
    }
    catch (e) { }
    assert((imported === null || imported === void 0 ? void 0 : imported.account) && ((_a = imported === null || imported === void 0 ? void 0 : imported.account) === null || _a === void 0 ? void 0 : _a.id) && ((_b = imported === null || imported === void 0 ? void 0 : imported.account) === null || _b === void 0 ? void 0 : _b.name), `accountsActions.importAccount failed JSON.stringify json serializedAccount '${serializedAccount}'`);
    // A backup of an account already on this device (e.g. exported again from another device)
    // updates that account instead of adding a copy with the same key.
    const existingAccount = getAccountWithSameSigner(accounts, orderedAccountIds, imported.account);
    if (existingAccount) {
        if (!existingAccount.signerSeedExposed &&
            (!(imported.account.version >= 8) ||
                imported.account.signerSeedExposed !== false ||
                imported.account.ethWalletDerivation !== "hkdf-v1")) {
            yield setAccount(Object.assign(Object.assign({}, existingAccount), { signerSeedExposed: true }));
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
    const accountToImport = Object.assign(Object.assign(Object.assign({}, accountGenerator.getDefaultAccountFields()), imported.account), { id: uuid() });
    // Hydrate the imported identity once, then persist its history in bulk instead of replaying
    // every record through the single-publication write path.
    const newAccount = yield accountsDatabase.addAccount(accountToImport, {
        returnHydratedAccount: true,
    });
    assert(newAccount, `accountsActions.importAccount failed to hydrate imported account`);
    let importedHistory;
    let accountIds;
    let newAccountNamesToAccountIds;
    try {
        if (Object.keys(communitiesStore.getState().communities).length) {
            newAccount.communities = yield getAccountCommunities(newAccount, () => communitiesStore.getState().communities);
            yield accountsDatabase.addAccount(newAccount);
        }
        importedHistory = yield accountsDatabase.importAccountHistory(newAccount.id, {
            accountComments: imported.accountComments || [],
            accountVotes: imported.accountVotes || [],
            accountEdits: imported.accountEdits || [],
        });
        [accountIds, newAccountNamesToAccountIds] = yield Promise.all([
            accountsDatabase.accountsMetadataDatabase.getItem("accountIds"),
            accountsDatabase.accountsMetadataDatabase.getItem("accountNamesToAccountIds"),
        ]);
    }
    catch (error) {
        try {
            yield accountsDatabase.removeAccount(newAccount);
        }
        finally {
            retireUnusedClient(newAccount.pkc);
        }
        throw error;
    }
    const { accountComments, accountVotes, accountEditsSummary } = importedHistory;
    accountsStore.setState((state) => ({
        accounts: Object.assign(Object.assign({}, state.accounts), { [newAccount.id]: newAccount }),
        accountIds,
        accountNamesToAccountIds: newAccountNamesToAccountIds,
        accountsComments: Object.assign(Object.assign({}, state.accountsComments), { [newAccount.id]: accountComments }),
        accountsCommentsIndexes: Object.assign(Object.assign({}, state.accountsCommentsIndexes), { [newAccount.id]: getAccountCommentsIndex(accountComments) }),
        commentCidsToAccountsComments: getCommentCidsToAccountsComments(Object.assign(Object.assign({}, state.accountsComments), { [newAccount.id]: accountComments })),
        accountsVotes: Object.assign(Object.assign({}, state.accountsVotes), { [newAccount.id]: accountVotes }),
        accountsEdits: Object.assign(Object.assign({}, state.accountsEdits), { [newAccount.id]: {} }),
        accountsEditsSummaries: Object.assign(Object.assign({}, state.accountsEditsSummaries), { [newAccount.id]: accountEditsSummary }),
        accountsEditsLoaded: Object.assign(Object.assign({}, state.accountsEditsLoaded), { [newAccount.id]: false }),
        // don't import/export replies to own comments, those are just cached and can be refetched
        accountsCommentsReplies: Object.assign(Object.assign({}, state.accountsCommentsReplies), { [newAccount.id]: {} }),
        accountsDeletedNotifications: Object.assign(Object.assign({}, state.accountsDeletedNotifications), { [newAccount.id]: {} }),
    }));
    log("accountsActions.importAccount", {
        accountId: newAccount.id,
        commentCount: accountComments.length,
        voteCount: Object.keys(accountVotes).length,
    });
    startUpdatingImportedAccountComments(newAccount, accountComments);
    // TODO: add options to only import private key, account settings, or include all account comments/votes history
    return newAccount;
});
export const exportAccount = (accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    assert(account === null || account === void 0 ? void 0 : account.id, `accountsActions.exportAccount account.id '${account === null || account === void 0 ? void 0 : account.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`);
    const exportedAccountJson = yield accountsDatabase.getExportedAccountJson(account.id);
    log("accountsActions.exportAccount", { accountId: account.id });
    return exportedAccountJson;
});
const getCommunityAddressesToExport = (communityAddressOrAddresses, account) => {
    if (Array.isArray(communityAddressOrAddresses)) {
        return communityAddressOrAddresses;
    }
    if (communityAddressOrAddresses) {
        return [communityAddressOrAddresses];
    }
    return getPkcCommunityAddresses(account.pkc);
};
// community.export() only starts an export. Its record says when the file can be downloaded, and from where.
const waitForExport = (community, exportId, signal) => new Promise((resolve, reject) => {
    let wasListed = false;
    const stopWaiting = () => {
        community.removeListener("exportschange", onExportsChange);
        signal === null || signal === void 0 ? void 0 : signal.removeEventListener("abort", onAbort);
    };
    // pkc-js asks the node to cancel, but an unreachable node may never confirm it
    const onAbort = () => {
        var _a;
        stopWaiting();
        reject((_a = signal === null || signal === void 0 ? void 0 : signal.reason) !== null && _a !== void 0 ? _a : new DOMException("The operation was aborted.", "AbortError"));
    };
    const onExportsChange = (records) => {
        var _a, _b;
        const record = records.find((record) => record.exportId === exportId);
        wasListed || (wasListed = Boolean(record));
        const isGone = wasListed && !record;
        if (!isGone && !(record === null || record === void 0 ? void 0 : record.error) && (record === null || record === void 0 ? void 0 : record.progress) !== 1)
            return;
        stopWaiting();
        if (record && !record.error)
            return resolve(record);
        reject(Object.assign(Error(((_a = record === null || record === void 0 ? void 0 : record.error) === null || _a === void 0 ? void 0 : _a.message) || `export '${exportId}' was removed before it finished`), ((_b = record === null || record === void 0 ? void 0 : record.error) === null || _b === void 0 ? void 0 : _b.code) && { code: record.error.code }));
    };
    if (signal === null || signal === void 0 ? void 0 : signal.aborted)
        return onAbort();
    signal === null || signal === void 0 ? void 0 : signal.addEventListener("abort", onAbort);
    community.on("exportschange", onExportsChange);
    onExportsChange(community.exports);
});
export const exportCommunity = (communityAddressOrAddresses_1, ...args_1) => __awaiter(void 0, [communityAddressOrAddresses_1, ...args_1], void 0, function* (communityAddressOrAddresses, exportCommunityOptions = {}, accountName) {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountsActions before initialized`);
    assert(!exportCommunityOptions || typeof exportCommunityOptions === "object", `accountsActions.exportCommunity invalid exportCommunityOptions argument '${exportCommunityOptions}'`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    assert(account === null || account === void 0 ? void 0 : account.id, `accountsActions.exportCommunity account.id '${account === null || account === void 0 ? void 0 : account.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`);
    const communityAddresses = getCommunityAddressesToExport(communityAddressOrAddresses, account);
    assert(communityAddresses.length > 0, `accountsActions.exportCommunity no community addresses to export`);
    for (const communityAddress of communityAddresses) {
        assert(communityAddress && typeof communityAddress === "string", `accountsActions.exportCommunity invalid communityAddress '${communityAddress}'`);
    }
    const communityExports = yield Promise.all([...new Set(communityAddresses)].map((communityAddress) => withClient(account.pkc, () => __awaiter(void 0, void 0, void 0, function* () {
        const community = yield createPkcCommunity(account.pkc, { address: communityAddress });
        assert(typeof (community === null || community === void 0 ? void 0 : community.export) === "function", `accountsActions.exportCommunity community.export missing for communityAddress '${communityAddress}'`);
        const { exportId } = yield community.export(exportCommunityOptions);
        const finishedExport = yield waitForExport(community, exportId, exportCommunityOptions.signal);
        return Object.assign(Object.assign({}, finishedExport), { exportId, communityAddress });
    }))));
    log("accountsActions.exportCommunity", {
        communityAddresses,
        includePrivateKey: exportCommunityOptions.includePrivateKey === true,
        communityExportCount: communityExports.length,
    });
    return communityExports;
});
const pendingAccountFields = new Map();
// Rebase pending intents on the last durable value after each completion. Rolling back to each
// caller's snapshot would leave a failed earlier intent behind when two overlapping writes fail.
const persistAccountField = (account, updatedAccount, field, update) => __awaiter(void 0, void 0, void 0, function* () {
    const latestWrite = accountsDatabase.updateAccount(account.id, (storedAccount) => (Object.assign(Object.assign({}, storedAccount), { [field]: update(storedAccount[field]) })));
    let fields = pendingAccountFields.get(account.id);
    if (!fields)
        pendingAccountFields.set(account.id, (fields = new Map()));
    let pending = fields.get(field);
    if (!pending) {
        pending = {
            durableValue: account[field],
            localValue: account[field],
            updates: [],
            latestWrite,
        };
        fields.set(field, pending);
    }
    else {
        pending.latestWrite = latestWrite;
    }
    pending.updates.push(update);
    pending.localValue = updatedAccount[field];
    accountsStore.setState(({ accounts }) => ({
        accounts: Object.assign(Object.assign({}, accounts), { [account.id]: updatedAccount }),
    }));
    try {
        const storedAccount = yield latestWrite;
        pending.durableValue = storedAccount[field];
    }
    finally {
        pending.updates.splice(pending.updates.indexOf(update), 1);
        const value = pending.updates.reduce((value, update) => update(value), pending.durableValue);
        const previousLocalValue = pending.localValue;
        pending.localValue = value;
        accountsStore.setState(({ accounts }) => {
            const currentAccount = accounts[account.id];
            if (!currentAccount || currentAccount[field] !== previousLocalValue)
                return {};
            return { accounts: Object.assign(Object.assign({}, accounts), { [account.id]: Object.assign(Object.assign({}, currentAccount), { [field]: value }) }) };
        });
        if (!pending.updates.length) {
            fields.delete(field);
            if (!fields.size)
                pendingAccountFields.delete(account.id);
        }
    }
});
export const applySyncSettings = (account, remote) => __awaiter(void 0, void 0, void 0, function* () {
    const merged = yield accountsDatabase.mergeSyncSettings(account.id, account.signer.privateKey, remote);
    if (!merged || isAccountDeleted(account.id))
        throw Error("Sync account removed");
    accountsStore.setState(({ accounts }) => {
        var _a;
        const live = accounts[account.id];
        const updated = Object.assign(Object.assign({}, live), { syncMetadata: merged.syncMetadata });
        for (const field of syncFields) {
            const pending = (_a = pendingAccountFields.get(account.id)) === null || _a === void 0 ? void 0 : _a.get(field);
            if (pending)
                pending.durableValue = merged[field];
            updated[field] = pending
                ? pending.updates.reduce((value, update) => update(value), merged[field])
                : merged[field];
            if (pending)
                pending.localValue = updated[field];
        }
        return { accounts: Object.assign(Object.assign({}, accounts), { [account.id]: updated }) };
    });
    const deleted = new Set(merged.syncMetadata.deletedComments);
    yield applySyncCommentDeletions(account, deleted);
    return deleted;
});
export const applySyncCommentDeletions = (account, deleted) => __awaiter(void 0, void 0, void 0, function* () {
    if (deleted.size) {
        yield queueAccountCommentAppend(account.id, () => __awaiter(void 0, void 0, void 0, function* () {
            var _a, _b;
            yield accountsDatabase.applyCommentDeletions(account.id, deleted);
            // Live comments can include newer state and may already lack a deleted row.
            // Apply the same filter here and move each publishing session at most once.
            const comments = (_a = accountsStore.getState().accountsComments[account.id]) !== null && _a !== void 0 ? _a : [];
            const kept = [];
            const newIndices = comments.map((comment, index) => {
                if (wasDeleted(deleted, comment))
                    return -1;
                const next = kept.length;
                kept.push(index === next ? comment : Object.assign(Object.assign({}, comment), { index: next }));
                return next;
            });
            if (kept.length === comments.length)
                return;
            const shifted = [];
            for (const session of activePublishSessions.values()) {
                if (session.accountId !== account.id)
                    continue;
                const next = newIndices[session.currentIndex];
                if (next === -1)
                    abandonAndStopPublishSession(account.id, session.currentIndex);
                else if (next !== undefined && next !== session.currentIndex) {
                    session.currentIndex = next;
                    shifted.push(session);
                }
            }
            updateAccountCommentIndexes(account.id, kept);
            for (const session of shifted)
                (_b = session.onIndexChange) === null || _b === void 0 ? void 0 : _b.call(session, session.currentIndex);
        }));
    }
});
export const subscribe = (communityAddress, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(communityAddress && typeof communityAddress === "string", `accountsActions.subscribe invalid communityAddress '${communityAddress}'`);
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    assert(account === null || account === void 0 ? void 0 : account.id, `accountsActions.subscribe account.id '${account === null || account === void 0 ? void 0 : account.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`);
    let subscriptions = account.subscriptions || [];
    if (subscriptions.includes(communityAddress)) {
        throw Error(`account '${account.id}' already subscribed to '${communityAddress}'`);
    }
    subscriptions = [...subscriptions, communityAddress];
    const updatedAccount = Object.assign(Object.assign({}, account), { subscriptions });
    log("accountsActions.subscribe", { accountId: updatedAccount.id, communityAddress });
    yield persistAccountField(account, updatedAccount, "subscriptions", (current) => {
        const list = current !== null && current !== void 0 ? current : [];
        return list.includes(communityAddress) ? list : [...list, communityAddress];
    });
});
export const unsubscribe = (communityAddress, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(communityAddress && typeof communityAddress === "string", `accountsActions.unsubscribe invalid communityAddress '${communityAddress}'`);
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    assert(account === null || account === void 0 ? void 0 : account.id, `accountsActions.unsubscribe account.id '${account === null || account === void 0 ? void 0 : account.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`);
    let subscriptions = account.subscriptions || [];
    if (!subscriptions.includes(communityAddress)) {
        throw Error(`account '${account.id}' already unsubscribed from '${communityAddress}'`);
    }
    // remove communityAddress
    subscriptions = subscriptions.filter((address) => address !== communityAddress);
    const updatedAccount = Object.assign(Object.assign({}, account), { subscriptions });
    log("accountsActions.unsubscribe", { accountId: updatedAccount.id, communityAddress });
    yield persistAccountField(account, updatedAccount, "subscriptions", (current) => (current !== null && current !== void 0 ? current : []).filter((address) => address !== communityAddress));
});
export const blockAddress = (address, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(address && typeof address === "string", `accountsActions.blockAddress invalid address '${address}'`);
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    assert(account === null || account === void 0 ? void 0 : account.id, `accountsActions.blockAddress account.id '${account === null || account === void 0 ? void 0 : account.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`);
    const blockedAddresses = Object.assign({}, account.blockedAddresses);
    if (blockedAddresses[address] === true) {
        throw Error(`account '${account.id}' already blocked address '${address}'`);
    }
    blockedAddresses[address] = true;
    const updatedAccount = Object.assign(Object.assign({}, account), { blockedAddresses });
    log("accountsActions.blockAddress", { accountId: updatedAccount.id, address });
    yield persistAccountField(account, updatedAccount, "blockedAddresses", (current = {}) => (Object.assign(Object.assign({}, current), { [address]: true })));
});
export const unblockAddress = (address, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(address && typeof address === "string", `accountsActions.unblockAddress invalid address '${address}'`);
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    assert(account === null || account === void 0 ? void 0 : account.id, `accountsActions.unblockAddress account.id '${account === null || account === void 0 ? void 0 : account.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`);
    const blockedAddresses = Object.assign({}, account.blockedAddresses);
    if (!blockedAddresses[address]) {
        throw Error(`account '${account.id}' already unblocked address '${address}'`);
    }
    delete blockedAddresses[address];
    const updatedAccount = Object.assign(Object.assign({}, account), { blockedAddresses });
    log("accountsActions.unblockAddress", { accountId: updatedAccount.id, address });
    yield persistAccountField(account, updatedAccount, "blockedAddresses", (current = {}) => {
        const updated = Object.assign({}, current);
        delete updated[address];
        return updated;
    });
});
export const blockCid = (cid, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(cid && typeof cid === "string", `accountsActions.blockCid invalid cid '${cid}'`);
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    assert(account === null || account === void 0 ? void 0 : account.id, `accountsActions.blockCid account.id '${account === null || account === void 0 ? void 0 : account.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`);
    const blockedCids = Object.assign({}, account.blockedCids);
    if (blockedCids[cid] === true) {
        throw Error(`account '${account.id}' already blocked cid '${cid}'`);
    }
    blockedCids[cid] = true;
    const updatedAccount = Object.assign(Object.assign({}, account), { blockedCids });
    log("accountsActions.blockCid", { accountId: updatedAccount.id, cid });
    yield persistAccountField(account, updatedAccount, "blockedCids", (current = {}) => (Object.assign(Object.assign({}, current), { [cid]: true })));
});
export const unblockCid = (cid, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(cid && typeof cid === "string", `accountsActions.unblockCid invalid cid '${cid}'`);
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    assert(account === null || account === void 0 ? void 0 : account.id, `accountsActions.unblockCid account.id '${account === null || account === void 0 ? void 0 : account.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`);
    const blockedCids = Object.assign({}, account.blockedCids);
    if (!blockedCids[cid]) {
        throw Error(`account '${account.id}' already unblocked cid '${cid}'`);
    }
    delete blockedCids[cid];
    const updatedAccount = Object.assign(Object.assign({}, account), { blockedCids });
    log("accountsActions.unblockCid", { accountId: updatedAccount.id, cid });
    yield persistAccountField(account, updatedAccount, "blockedCids", (current = {}) => {
        const updated = Object.assign({}, current);
        delete updated[cid];
        return updated;
    });
});
const savedCommentMutationQueues = new Map();
const updateSavedComments = (commentCid, accountName, shouldSave) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b;
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(commentCid && typeof commentCid === "string", `accountsActions.${shouldSave ? "saveComment" : "unsaveComment"} invalid commentCid '${commentCid}'`);
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    const accountId = accountName ? accountNamesToAccountIds[accountName] : activeAccountId;
    assert((_a = accounts[accountId]) === null || _a === void 0 ? void 0 : _a.id, `accountsActions.${shouldSave ? "saveComment" : "unsaveComment"} account.id '${(_b = accounts[accountId]) === null || _b === void 0 ? void 0 : _b.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`);
    const previousMutation = savedCommentMutationQueues.get(accountId) || Promise.resolve();
    const mutation = previousMutation
        .catch(() => { })
        .then(() => __awaiter(void 0, void 0, void 0, function* () {
        const currentAccounts = accountsStore.getState().accounts;
        const account = currentAccounts[accountId];
        assert(account === null || account === void 0 ? void 0 : account.id, `accountsActions.${shouldSave ? "saveComment" : "unsaveComment"} account.id '${account === null || account === void 0 ? void 0 : account.id}' doesn't exist, activeAccountId '${activeAccountId}' accountName '${accountName}'`);
        const isSaved = account.savedComments.includes(commentCid);
        if (shouldSave && isSaved) {
            throw Error(`account '${account.id}' already saved comment '${commentCid}'`);
        }
        if (!shouldSave && !isSaved) {
            throw Error(`account '${account.id}' already unsaved comment '${commentCid}'`);
        }
        const storedAccount = yield accountsDatabase.updateAccount(account.id, (storedAccount) => {
            const currentSavedComments = storedAccount.savedComments || [];
            return Object.assign(Object.assign({}, storedAccount), { savedComments: shouldSave
                    ? [commentCid, ...currentSavedComments.filter((cid) => cid !== commentCid)]
                    : currentSavedComments.filter((cid) => cid !== commentCid) });
        });
        const latestAccounts = accountsStore.getState().accounts;
        const latestAccount = latestAccounts[accountId];
        assert(latestAccount === null || latestAccount === void 0 ? void 0 : latestAccount.id, `account '${accountId}' was removed while updating saved comments`);
        const mergedAccount = Object.assign(Object.assign({}, latestAccount), { savedComments: storedAccount.savedComments });
        const updatedAccounts = Object.assign(Object.assign({}, latestAccounts), { [accountId]: mergedAccount });
        const actionName = shouldSave ? "saveComment" : "unsaveComment";
        log(`accountsActions.${actionName}`, {
            accountId,
            accountName,
            commentCid,
        });
        accountsStore.setState({ accounts: updatedAccounts });
    }));
    savedCommentMutationQueues.set(accountId, mutation);
    try {
        yield mutation;
    }
    finally {
        if (savedCommentMutationQueues.get(accountId) === mutation) {
            savedCommentMutationQueues.delete(accountId);
        }
    }
});
export const saveComment = (commentCid, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    yield updateSavedComments(commentCid, accountName, true);
});
export const unsaveComment = (commentCid, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    yield updateSavedComments(commentCid, accountName, false);
});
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
const getCommentPublicationOptions = (options, retryAttemptId) => {
    const publicationOptions = Object.assign({}, options);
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
const isOtherSigner = (account, signer) => { var _a; return Boolean(signer) && signer !== account.signer && signer.privateKey !== ((_a = account.signer) === null || _a === void 0 ? void 0 : _a.privateKey); };
const getAuthorForSigner = (account, signer) => {
    if (!isOtherSigner(account, signer))
        return account.author;
    const author = Object.assign({}, account.author);
    delete author.wallets;
    delete author.name;
    delete author.address;
    return author;
};
export const publishComment = (publishCommentOptions, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    // Pin the destination and callbacks before waiting for the history lock.
    const options = Object.assign({}, publishCommentOptions);
    return withPublisher(account, () => publishCommentForAccount(account, options, accountName));
});
const preparingRetries = new Set();
// Identity comes from the persisted attempt. Separately check that refreshed
// timestamps and proofs haven't changed what the user is retrying.
const preserveRetryDraft = (failed, next, publishedPostCid) => {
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
    if (fields.some((key) => !isEqual(failed[key], next[key])) ||
        (publishedPostCid !== undefined && publishedPostCid !== failed.postCid) ||
        getStoredAuthorKey(failed.author) !== getStoredAuthorKey(next.author)) {
        throw Error("Retry must preserve the original draft and signer");
    }
    // Unlike a caller-supplied postCid, the root inferred from a cached parent
    // is local metadata. Keep it across reloads without adding it to the publication.
    return failed.postCid ? Object.assign(Object.assign({}, next), { postCid: failed.postCid }) : next;
};
// Only the local status write can be repeated. The session has already
// stopped, so use its durable identity even if deletion shifted the row.
const saveRetryCancellation = (accountId, publishAttemptId, publishingState) => __awaiter(void 0, void 0, void 0, function* () {
    const currentIndex = () => {
        var _a;
        if (isAccountDeleted(accountId))
            return -1;
        const comments = (_a = accountsStore.getState().accountsComments[accountId]) !== null && _a !== void 0 ? _a : [];
        return comments.findIndex((row) => row.publishAttemptId === publishAttemptId &&
            !row.cid &&
            row.publishingState !== "already-published" &&
            row.publishingState !== "succeeded" &&
            (row.publishingState !== "unconfirmed" || publishingState === "unconfirmed"));
    };
    const show = (state) => {
        const index = currentIndex();
        if (index < 0)
            return;
        accountsStore.setState(({ accountsComments }) => maybeUpdateAccountComment(accountsComments, accountId, index, (rows, row) => {
            rows[index] = Object.assign(Object.assign({}, row), { state: "stopped", publishingState: state });
        }));
    };
    // Stop showing the prompt immediately, but only offer Retry after a durable failure.
    show(publishingState === "failed" ? "cancellation-pending" : "unconfirmed");
    for (let attempt = 0; attempt < 2; attempt++) {
        const index = currentIndex();
        if (index < 0)
            return;
        let saved;
        try {
            saved = yield accountsDatabase.addAccountComment(accountId, { publishingState }, index, {
                publishAttemptId,
                cancelRetry: true,
            });
        }
        catch (cause) {
            if (attempt === 0)
                continue;
            if (currentIndex() < 0)
                return;
            throw Object.assign(Error("Could not save the cancellation. Your draft is still stored, but retry is unavailable."), { cause });
        }
        // Use the verdict observed under the lock, including an earlier confirmation
        // or a commit whose acknowledgement was lost. Never downgrade uncertainty.
        const verdict = saved === null || saved === void 0 ? void 0 : saved.publishingState;
        if (verdict === "already-published" || verdict === "succeeded" || verdict === "unconfirmed") {
            show(verdict);
        }
        else if (publishingState === "failed" && (saved === null || saved === void 0 ? void 0 : saved.state) === "stopped" && verdict === "failed") {
            show("failed");
        }
        return;
    }
});
const failedAttempt = (accountId, attemptId) => {
    var _a;
    const row = (_a = accountsStore
        .getState()
        .accountsComments[accountId]) === null || _a === void 0 ? void 0 : _a.find((item) => item.publishAttemptId === attemptId);
    if (!row ||
        row.cid ||
        row.state !== "stopped" ||
        row.publishingState !== "failed" ||
        getPublishSessionByCurrentIndex(accountId, row.index)) {
        throw Error("Failed comment is no longer available");
    }
    return row;
};
export const retryFailedComment = (failed, options, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accountId, publishAttemptId } = failed || {};
    const { accounts, accountNamesToAccountIds } = accountsStore.getState();
    const account = accounts === null || accounts === void 0 ? void 0 : accounts[accountId];
    if (!account ||
        !publishAttemptId ||
        (accountName && accountNamesToAccountIds[accountName] !== accountId)) {
        throw Error("Retry requires the original account and failed comment");
    }
    failedAttempt(accountId, publishAttemptId);
    if (preparingRetries.has(publishAttemptId))
        throw Error("Retry already in progress");
    preparingRetries.add(publishAttemptId);
    try {
        const retryOptions = Object.assign({}, options);
        return yield withPublisher(account, () => publishCommentForAccount(account, retryOptions, accountName, publishAttemptId));
    }
    finally {
        preparingRetries.delete(publishAttemptId);
    }
});
const publishCommentForAccount = (account, publishCommentOptions, accountName, retryAttemptId) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    const { accountsComments } = accountsStore.getState();
    validator.validateAccountsActionsPublishCommentArguments({
        publishCommentOptions,
        accountName,
        account,
    });
    // find author.previousCommentCid if any
    const accountCommentsWithCids = accountsComments[account.id]
        .filter((comment) => comment.cid)
        // a pseudonymous community published the comment under an alias, linking it would reveal the account
        .filter((comment) => !comment.pseudonymityMode)
        .filter((comment) => {
        const key = getStoredAuthorKey(comment.author);
        const name = getStoredAuthorName(comment.author);
        // A pre-migration record can lack its signer or its entire immutable author.
        // Check the fetched author before linking such a record below.
        return ((!key || key === account.author.publicKey) &&
            (name === account.author.name || (!key && !name)));
    })
        // comments merged from a backup of the account are appended after newer ones, so order by time;
        // the sort is stable, so comments with the same timestamp keep their order
        .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    const previousComment = accountCommentsWithCids[accountCommentsWithCids.length - 1];
    let previousCommentAuthorPromise;
    let validatePreparedComment = publishCommentOptions.validatePreparedComment;
    const approveComment = (options, communityPublicKey) => __awaiter(void 0, void 0, void 0, function* () {
        const { parentCid, postCid, communityAddress } = publishCommentOptions;
        if (options.parentCid !== parentCid ||
            options.postCid !== postCid ||
            (parentCid && options.communityAddress !== communityAddress)) {
            throw Error("Cannot change the selected reply destination");
        }
        if (!validatePreparedComment)
            return options;
        // Neither the caller's mutable gallery nor edits to the validation copy
        // may change the approved fields between validation and signing.
        const { signer: _signer, challengeRequest: _challengeRequest } = options, fields = __rest(options, ["signer", "challengeRequest"]);
        const snapshot = structuredClone(fields);
        const approved = yield validatePreparedComment(structuredClone(snapshot), communityPublicKey);
        if (approved !== true)
            throw Error("Prepared comment was not approved");
        return Object.assign(Object.assign({}, options), snapshot);
    });
    const createPublishCommentOptions = (options) => __awaiter(void 0, void 0, void 0, function* () {
        var _a, _b;
        const otherSigner = isOtherSigner(account, options.signer);
        const publicationAuthor = getPublicationAuthor(Object.assign(Object.assign({}, getAuthorForSigner(account, options.signer)), options.author));
        // A legacy address override supersedes the inherited domain, even when it clears that name.
        if (options.author && ("name" in options.author || "address" in options.author)) {
            const name = getPublicationAuthor(options.author).name;
            if (name)
                publicationAuthor.name = name;
            else
                delete publicationAuthor.name;
        }
        if (otherSigner && ((_a = options.author) === null || _a === void 0 ? void 0 : _a.wallets) === undefined)
            delete publicationAuthor.wallets;
        if (previousComment &&
            !otherSigner &&
            publicationAuthor.name === account.author.name &&
            ((_b = options.author) === null || _b === void 0 ? void 0 : _b.previousCommentCid) === undefined) {
            let previous = previousComment;
            if (!getStoredAuthorKey(previous.author)) {
                previousCommentAuthorPromise !== null && previousCommentAuthorPromise !== void 0 ? previousCommentAuthorPromise : (previousCommentAuthorPromise = loadCommentAuthor(account, previous.cid));
                const fetched = yield previousCommentAuthorPromise;
                if (!(fetched === null || fetched === void 0 ? void 0 : fetched.publicKey) ||
                    fetched.publicKey !== account.author.publicKey ||
                    fetched.name !== account.author.name) {
                    previous = accountCommentsWithCids
                        .filter((comment) => getStoredAuthorKey(comment.author))
                        .pop();
                }
            }
            if (previous)
                publicationAuthor.previousCommentCid = previous.cid;
        }
        const createCommentOptions = normalizePublicationOptionsForPkc(account.pkc, Object.assign(Object.assign({ timestamp: Math.floor(Date.now() / 1000), signer: account.signer }, options), { author: publicationAuthor }));
        const community = createCommentOptions.communityAddress
            ? yield loadPublicationCommunity(createCommentOptions.communityAddress, account)
            : undefined;
        const challenges = community === null || community === void 0 ? void 0 : community.challenges;
        const communityPublicKey = community === null || community === void 0 ? void 0 : community.publicKey;
        const filtered = yield approveComment(applyCommunityWordfilters("comment", createCommentOptions, challenges), communityPublicKey);
        // Never fetch a community-supplied URL or attach the original URL's metadata to a different link.
        // The preview can add linkHtmlTagName after the first validation, so filter that too.
        const link = filtered.link;
        const loadDimensions = link && link === options.link
            ? () => __awaiter(void 0, void 0, void 0, function* () { return applyCommunityWordfilters("comment", yield getCommentLinkDimensions(link), challenges); })
            : undefined;
        return { filtered, loadDimensions, communityPublicKey };
    });
    const createAccountComment = (createCommentOptions, author, index) => addShortAddressesToAccountComment(sanitizeAccountCommentForState(Object.assign(Object.assign({}, normalizePublicationOptionsForStore(createCommentOptions)), { 
        // pkc-js derived the key from the actual signer, including private-key-only signers.
        author, 
        // try to get comment depth needed for custom depth flat account replies
        depth: getAccountCommentDepth(createCommentOptions), 
        // try to get the post cid so a pending reply can link to its thread
        postCid: getAccountCommentPostCid(createCommentOptions, 
        // the parent can be a comment of a local account that only the accounts store has so far
        getAccountCommentByCid(createCommentOptions.parentCid)), index, accountId: account.id, publishAttemptId: publishSessionId })));
    const commentLinkDimensionsPromises = new Map();
    const getCommentLinkDimensions = (link) => {
        if (!commentLinkDimensionsPromises.has(link)) {
            commentLinkDimensionsPromises.set(link, fetchCommentLinkDimensions(link));
        }
        return commentLinkDimensionsPromises.get(link);
    };
    // the client's options, without callbacks, as last published: onBeforeRepublish receives them
    let publicationOptions = getCommentPublicationOptions(publishCommentOptions, retryAttemptId);
    const initial = yield createPublishCommentOptions(publicationOptions);
    let createCommentOptions = initial.filtered;
    let initialPreview;
    const validatedComment = yield account.pkc.createComment(createCommentOptions);
    // set fetching link dimensions state
    let fetchingLinkDimensionsStates;
    if (initial.loadDimensions) {
        (_a = publishCommentOptions.onPublishingStateChange) === null || _a === void 0 ? void 0 : _a.call(publishCommentOptions, "fetching-link-dimensions");
        fetchingLinkDimensionsStates = {
            state: "publishing",
            publishingState: "fetching-link-dimensions",
        };
    }
    // save comment to db: the row index and the publish session are set by the queued first save
    let accountCommentIndex;
    let publishSessionId;
    let savedOnce = false;
    const saveCreatedAccountComment = (accountComment) => __awaiter(void 0, void 0, void 0, function* () {
        var _a, _b;
        if (isPublishSessionAbandoned(publishSessionId)) {
            return;
        }
        const isUpdate = savedOnce || !!retryAttemptId;
        const session = getPublishSession(publishSessionId);
        const currentIndex = (_a = session === null || session === void 0 ? void 0 : session.currentIndex) !== null && _a !== void 0 ? _a : accountCommentIndex;
        const persistedAccountComment = addShortAddressesToAccountComment(sanitizeStoredAccountComment(accountComment));
        const liveAccountComment = addShortAddressesToAccountComment(sanitizeAccountCommentForState(accountComment));
        const liveAccountComments = accountsStore.getState().accountsComments[account.id] || [];
        if (isUpdate && !liveAccountComments[currentIndex]) {
            return;
        }
        // A retry can replace even the timestamp and body. A delete queued behind
        // this write needs its new identity as well as the one still on screen.
        if (session && isUpdate)
            session.pendingWrite = persistedAccountComment;
        try {
            if (isUpdate) {
                const saved = yield accountsDatabase.addAccountComment(account.id, persistedAccountComment, currentIndex, !savedOnce && retryAttemptId
                    ? { publishAttemptId: retryAttemptId, claimFailed: true }
                    : { publishAttemptId: publishSessionId });
                if (!saved)
                    throw Error("Comment attempt is no longer available");
            }
            else {
                yield accountsDatabase.addAccountComment(account.id, persistedAccountComment, undefined);
            }
        }
        finally {
            if (session)
                delete session.pendingWrite;
        }
        const currentSession = getPublishSession(publishSessionId);
        if (!currentSession || isPublishSessionAbandoned(publishSessionId)) {
            return;
        }
        const persistedIndex = currentSession.currentIndex;
        if (isUpdate) {
            const current = (_b = accountsStore.getState().accountsComments[account.id]) === null || _b === void 0 ? void 0 : _b[persistedIndex];
            if ((current === null || current === void 0 ? void 0 : current.cid) ||
                (current === null || current === void 0 ? void 0 : current.publishAttemptId) !== (savedOnce ? publishSessionId : retryAttemptId)) {
                throw Error("Comment attempt changed during save");
            }
        }
        savedOnce = true;
        accountsStore.setState(({ accountsComments, accountsCommentsIndexes }) => {
            const accountComments = [...accountsComments[account.id]];
            if (isUpdate && !accountComments[persistedIndex]) {
                return {};
            }
            accountComments[persistedIndex] = Object.assign(Object.assign({}, liveAccountComment), { index: persistedIndex, accountId: account.id });
            return {
                accountsComments: Object.assign(Object.assign({}, accountsComments), { [account.id]: accountComments }),
                accountsCommentsIndexes: Object.assign(Object.assign({}, accountsCommentsIndexes), { [account.id]: getAccountCommentsIndex(accountComments) }),
            };
        });
        return persistedIndex;
    });
    let createdAccountComment;
    // A CID-less row needs its terminal outcome after reload or it counts as pending until it expires.
    const saveTerminalAccountComment = (index, publishingState) => {
        var _a;
        if (!((_a = accountsStore.getState().accountsComments[account.id]) === null || _a === void 0 ? void 0 : _a[index])) {
            return;
        }
        const terminalAccountComment = addShortAddressesToAccountComment(sanitizeStoredAccountComment(Object.assign(Object.assign({}, createdAccountComment), { state: "stopped", publishingState })));
        return accountsDatabase
            .addAccountComment(account.id, terminalAccountComment, index, {
            publishAttemptId: publishSessionId,
        })
            .catch((error) => log.error("accountsActions.publishComment save terminal account comment error", {
            accountId: account.id,
            accountCommentIndex: index,
            publishingState,
            errorCode: getLogErrorCode(error),
        }));
    };
    const reportOnPendingCommentError = (error, pendingCommentIndex) => {
        log.error("accountsActions.publishComment onPendingComment callback error", {
            accountId: account.id,
            accountCommentIndex: pendingCommentIndex,
            error,
        });
    };
    const notifyPendingComment = (pendingCommentIndex, pendingComment) => {
        var _a;
        try {
            const pendingCommentSnapshot = utils.clone(pendingComment);
            void Promise.resolve((_a = publishCommentOptions.onPendingComment) === null || _a === void 0 ? void 0 : _a.call(publishCommentOptions, pendingCommentIndex, pendingCommentSnapshot)).catch((error) => reportOnPendingCommentError(error, pendingCommentIndex));
        }
        catch (error) {
            reportOnPendingCommentError(error, pendingCommentIndex);
        }
    };
    const pendingCommentIndex = yield queueAccountCommentAppend(account.id, () => __awaiter(void 0, void 0, void 0, function* () {
        var _a;
        if (isAccountDeleted(account.id)) {
            throw Error(`accountsActions.publishComment account '${account.id}' was deleted`);
        }
        // Look up the selected attempt again after validation. Compaction can move it,
        // and another tab may have claimed it even if it still looks failed here.
        const failed = retryAttemptId ? failedAttempt(account.id, retryAttemptId) : undefined;
        accountCommentIndex =
            (_a = failed === null || failed === void 0 ? void 0 : failed.index) !== null && _a !== void 0 ? _a : accountsStore.getState().accountsComments[account.id].length;
        publishSessionId = createPublishSession(account.id, accountCommentIndex);
        createdAccountComment = createAccountComment(createCommentOptions, validatedComment.author, accountCommentIndex);
        try {
            if (failed) {
                createdAccountComment = preserveRetryDraft(failed, createdAccountComment, createCommentOptions.postCid);
            }
            else {
                notifyPendingComment(accountCommentIndex, createdAccountComment);
            }
            return yield saveCreatedAccountComment(createdAccountComment);
        }
        catch (error) {
            cleanupPublishSessionOnTerminal(publishSessionId);
            throw error;
        }
    }));
    if (pendingCommentIndex === undefined) {
        return createdAccountComment;
    }
    createdAccountComment = Object.assign(Object.assign({}, createdAccountComment), { index: pendingCommentIndex });
    if (retryAttemptId || pendingCommentIndex !== accountCommentIndex) {
        notifyPendingComment(pendingCommentIndex, createdAccountComment);
    }
    // the hooks abandon the pending comment with abandonPendingComment, and learn its new index when a
    // deletion of an earlier account comment shifts it
    let deliveryUncertain = false;
    let accepted = false;
    let cancellation;
    const abandonPendingComment = () => __awaiter(void 0, void 0, void 0, function* () {
        var _a, _b;
        if (!cancellation) {
            const session = getPublishSession(publishSessionId);
            if (!session || accepted)
                return;
            const index = session.currentIndex;
            if ((_b = (_a = accountsStore.getState().accountsComments[account.id]) === null || _a === void 0 ? void 0 : _a[index]) === null || _b === void 0 ? void 0 : _b.cid)
                return;
            if (!retryAttemptId)
                return abandonPublishSession(publishSessionId);
            abandonAndStopPublishSession(account.id, index);
            cancellation = deliveryUncertain ? "unconfirmed" : "failed";
        }
        yield saveRetryCancellation(account.id, publishSessionId, cancellation);
    });
    const onPendingCommentIndex = publishCommentOptions._onPendingCommentIndex;
    onPendingCommentIndex === null || onPendingCommentIndex === void 0 ? void 0 : onPendingCommentIndex(pendingCommentIndex, createdAccountComment, abandonPendingComment);
    const pendingPublishSession = getPublishSession(publishSessionId);
    if (onPendingCommentIndex && pendingPublishSession) {
        pendingPublishSession.onIndexChange = (index) => onPendingCommentIndex(index, Object.assign(Object.assign({}, createdAccountComment), { index }), abandonPendingComment);
    }
    let comment;
    let lastChallenge;
    let lastReportedPublishError;
    const normalizePublishError = (error) => error instanceof Error ? error : new Error(String(error));
    const getActiveSessionForComment = (activeComment) => {
        var _a;
        const session = getPublishSession(publishSessionId);
        if (!session ||
            isPublishSessionAbandoned(publishSessionId) ||
            session.comment !== activeComment)
            return;
        const row = (_a = accountsStore.getState().accountsComments[account.id]) === null || _a === void 0 ? void 0 : _a[session.currentIndex];
        if (row && row.publishAttemptId !== publishSessionId)
            return;
        return session;
    };
    // CID discovery can finish while the publication is still waiting for a verdict.
    // A terminal event must release its own session without rewriting the confirmed row.
    const getSessionForVerdict = (activeComment) => {
        var _a, _b, _c;
        const active = getActiveSessionForComment(activeComment);
        if (active)
            return active;
        const session = getPublishSession(publishSessionId);
        if (!session || session.comment !== activeComment)
            return;
        cleanupPublishSessionOnTerminal(publishSessionId);
        if ((_b = (_a = accountsStore.getState().accountsComments[account.id]) === null || _a === void 0 ? void 0 : _a[session.currentIndex]) === null || _b === void 0 ? void 0 : _b.cid)
            (_c = publishCommentOptions.onPublishingStateChange) === null || _c === void 0 ? void 0 : _c.call(publishCommentOptions, "succeeded", activeComment);
    };
    // No instance is attached while preparing a first send or a replacement.
    // Approval, preview and signing can each outlive cancellation or CID discovery.
    const canFinishPreparation = () => Boolean(getSessionForVerdict(undefined));
    const queueCleanupFailedPublishSession = (activeComment) => {
        if (!getActiveSessionForComment(activeComment))
            return;
        queueMicrotask(() => {
            if (getActiveSessionForComment(activeComment)) {
                cleanupPublishSessionOnTerminal(publishSessionId);
            }
        });
    };
    const recordPublishCommentError = (error, activeComment, final) => {
        if (lastReportedPublishError === error) {
            return;
        }
        lastReportedPublishError = error;
        const session = getActiveSessionForComment(activeComment);
        if (!session)
            return;
        const currentIndex = session.currentIndex;
        accountsStore.setState(({ accountsComments }) => maybeUpdateAccountComment(accountsComments, account.id, currentIndex, (ac, acc) => {
            const previousErrors = Array.isArray(acc.errors) ? acc.errors : [];
            const errors = previousErrors[previousErrors.length - 1] === error
                ? previousErrors
                : [...previousErrors, error];
            // a final error ends the account comment failed, also when pkc-js left the publication
            // publishing, as it does when publish() rejects in pre-flight
            ac[currentIndex] = final
                ? Object.assign(Object.assign({}, acc), { errors, error, state: "stopped", publishingState: "failed" }) : Object.assign(Object.assign({}, acc), { errors, error });
        }));
        if (final) {
            return saveTerminalAccountComment(currentIndex, "failed");
        }
    };
    const reportActivePublishCommentError = (rawError, activeComment, final) => {
        var _a;
        if (!(final ? getSessionForVerdict(activeComment) : getActiveSessionForComment(activeComment)))
            return;
        const error = normalizePublishError(rawError);
        const saved = recordPublishCommentError(error, activeComment, final);
        // only an error that ended the publish ends the session: pkc-js keeps processing the exchange
        // after an error it recovers from
        if (final) {
            queueCleanupFailedPublishSession(activeComment);
        }
        (_a = publishCommentOptions.onError) === null || _a === void 0 ? void 0 : _a.call(publishCommentOptions, error, activeComment, { final });
        return saved;
    };
    // the options onBeforeRepublish returns go through the same pipeline as the first publish; resolves
    // to false when the publish was abandoned while onBeforeRepublish ran
    const createRepublishCommentOptions = (timestamp) => __awaiter(void 0, void 0, void 0, function* () {
        var _a;
        const nextOptions = yield publishCommentOptions.onBeforeRepublish(Object.assign(Object.assign({}, publicationOptions), { timestamp }));
        if (isPublishSessionAbandoned(publishSessionId)) {
            return false;
        }
        assert(nextOptions && typeof nextOptions === "object", "publishComment publishCommentOptions.onBeforeRepublish did not return an object");
        const nextPublicationOptions = getCommentPublicationOptions(nextOptions, retryAttemptId);
        validatePreparedComment = (_a = nextOptions.validatePreparedComment) !== null && _a !== void 0 ? _a : validatePreparedComment;
        validator.validateAccountsActionsPublishCommentArguments({
            publishCommentOptions: Object.assign(Object.assign({}, nextPublicationOptions), { validatePreparedComment, onChallenge: publishCommentOptions.onChallenge, onChallengeVerification: publishCommentOptions.onChallengeVerification }),
            accountName,
            account,
        });
        const refreshed = yield createPublishCommentOptions(nextPublicationOptions);
        if (!canFinishPreparation())
            return false;
        let nextCreateCommentOptions = refreshed.filtered;
        if (refreshed.loadDimensions) {
            nextCreateCommentOptions = Object.assign(Object.assign({}, nextCreateCommentOptions), (yield refreshed.loadDimensions()));
            if (!canFinishPreparation())
                return false;
        }
        const validatedComment = yield account.pkc.createComment(nextCreateCommentOptions);
        publicationOptions = nextPublicationOptions;
        createCommentOptions = nextCreateCommentOptions;
        const next = createAccountComment(createCommentOptions, validatedComment.author, createdAccountComment.index);
        createdAccountComment = retryAttemptId
            ? preserveRetryDraft(createdAccountComment, next, nextCreateCommentOptions.postCid)
            : next;
        return true;
    });
    // Preparation can fail before the first exchange or between attempts.
    // Attach the last valid instance so the pending row gets its terminal state.
    const failCommentPreparation = (error, failedComment) => {
        var _a;
        const session = getPublishSession(publishSessionId);
        if (!session || isPublishSessionAbandoned(publishSessionId))
            return;
        updatePublishSessionComment(publishSessionId, failedComment);
        if (!getSessionForVerdict(failedComment))
            return;
        accountsStore.setState(({ accountsComments }) => maybeUpdateAccountComment(accountsComments, account.id, session.currentIndex, (ac, acc) => {
            ac[session.currentIndex] = Object.assign(Object.assign({}, acc), { state: "stopped", publishingState: "failed" });
        }));
        (_a = publishCommentOptions.onPublishingStateChange) === null || _a === void 0 ? void 0 : _a.call(publishCommentOptions, "failed", failedComment);
        return reportActivePublishCommentError(error, failedComment, true);
    };
    function publishAndRetryFailedChallengeVerification() {
        return __awaiter(this, arguments, void 0, function* (isReplay = false) {
            if (isPublishSessionAbandoned(publishSessionId)) {
                return;
            }
            const activeComment = comment;
            if (retryAttemptId &&
                getStoredAuthorKey(activeComment.author) !== getStoredAuthorKey(createdAccountComment.author)) {
                return failCommentPreparation(Error("Retry signer changed before dispatch"), activeComment);
            }
            updatePublishSessionComment(publishSessionId, activeComment);
            activeComment.once("challenge", (challenge) => __awaiter(this, void 0, void 0, function* () {
                if (!getActiveSessionForComment(activeComment))
                    return;
                lastChallenge = challenge;
                // An unanswered prompt requires another action before acceptance is possible.
                // Once an answer starts, even a rejected RPC call can have reached the peer.
                if (retryAttemptId && getChallengeIndexes(challenge).length)
                    deliveryUncertain = false;
                const beforeSubmit = retryAttemptId
                    ? () => {
                        if (accepted || !getActiveSessionForComment(activeComment))
                            throw Error("Challenge exchange ended");
                        deliveryUncertain = true;
                    }
                    : undefined;
                publishCommentOptions.onChallenge(challenge, withPublishChallengeAnswersCompat(activeComment, challenge, beforeSubmit));
            }));
            const onVerification = (challengeVerification_1, ...args_1) => __awaiter(this, [challengeVerification_1, ...args_1], void 0, function* (challengeVerification, alreadyPublished = false) {
                var _a, _b;
                if (retryAttemptId && ((_a = getPublishSession(publishSessionId)) === null || _a === void 0 ? void 0 : _a.comment) !== activeComment)
                    return;
                // The callback may close the challenge synchronously. A rejection is
                // definitive until the next dispatch, even if republish preparation awaits.
                if (challengeVerification.challengeSuccess)
                    accepted = true;
                else if (challengeVerification.challengeSuccess === false)
                    deliveryUncertain = false;
                applyChallengeVerificationCommentUpdateToPublication(challengeVerification, activeComment);
                const { isRetrying } = challengeRetryDecision(challengeVerification, lastChallenge, !!getActiveSessionForComment(activeComment));
                publishCommentOptions.onChallengeVerification(challengeVerification, activeComment, {
                    isRetrying,
                });
                if (!getSessionForVerdict(activeComment))
                    return;
                if (isRetrying) {
                    // publish again automatically on fail, unless the publish was abandoned meanwhile
                    if (isPublishSessionAbandoned(publishSessionId)) {
                        return;
                    }
                    const timestamp = Math.floor(Date.now() / 1000);
                    updatePublishSessionComment(publishSessionId, undefined);
                    try {
                        if (publishCommentOptions.onBeforeRepublish) {
                            if (!(yield createRepublishCommentOptions(timestamp)))
                                return;
                        }
                        else {
                            // Recheck the new timestamp against the same pre-preview fields.
                            // Keep the already filtered preview on the outgoing publication.
                            if (validatePreparedComment) {
                                const approved = yield approveComment(Object.assign(Object.assign({}, initial.filtered), { timestamp }), initial.communityPublicKey);
                                createCommentOptions = Object.assign(Object.assign({}, approved), initialPreview);
                            }
                            else {
                                createCommentOptions = Object.assign(Object.assign({}, createCommentOptions), { timestamp });
                            }
                            createdAccountComment = Object.assign(Object.assign({}, createdAccountComment), { timestamp });
                        }
                        if (!canFinishPreparation())
                            return;
                        yield saveCreatedAccountComment(createdAccountComment);
                        if (isPublishSessionAbandoned(publishSessionId))
                            return;
                        comment = backfillPublicationCommunityAddress(yield account.pkc.createComment(createCommentOptions), createCommentOptions);
                    }
                    catch (error) {
                        return failCommentPreparation(error, activeComment);
                    }
                    if (!canFinishPreparation())
                        return;
                    syncCommentClientsSnapshot(publishSessionId, account.id, comment);
                    lastChallenge = undefined;
                    publishAndRetryFailedChallengeVerification();
                }
                else {
                    // the challengeverification message of a comment publication should in theory send back the CID
                    // of the published comment which is needed to resolve it for replies, upvotes, etc
                    const session = getPublishSession(publishSessionId);
                    if (!session || isPublishSessionAbandoned(publishSessionId))
                        return;
                    const hasCid = !!((_b = challengeVerification === null || challengeVerification === void 0 ? void 0 : challengeVerification.commentUpdate) === null || _b === void 0 ? void 0 : _b.cid);
                    if (retryAttemptId && !hasCid && challengeVerification.challengeSuccess) {
                        onPublishingStateChange("succeeded", true);
                        cleanupPublishSessionOnTerminal(publishSessionId);
                        return saveTerminalAccountComment(session.currentIndex, "already-published");
                    }
                    if (alreadyPublished) {
                        saveTerminalAccountComment(session.currentIndex, "already-published");
                    }
                    else if (!hasCid && !challengeVerification.challengeSuccess) {
                        saveTerminalAccountComment(session.currentIndex, "failed");
                    }
                    // once the publication's last state events ran, they and any later ones are ignored; with a
                    // cid the session stays registered until the cid is saved, so a deleteComment meanwhile still
                    // shifts or abandons its row
                    queueMicrotask(() => hasCid
                        ? updatePublishSessionComment(publishSessionId, undefined)
                        : cleanupPublishSessionOnTerminal(publishSessionId));
                    if (hasCid) {
                        const persistedCommentWithCid = addShortAddressesToAccountComment(sanitizeStoredAccountComment(normalizePublicationOptionsForStore(comment)));
                        const liveCommentWithCid = addShortAddressesToAccountComment(sanitizeAccountCommentForState(normalizePublicationOptionsForStore(comment)));
                        delete persistedCommentWithCid.clients;
                        delete persistedCommentWithCid.publishingState;
                        delete persistedCommentWithCid.error;
                        delete persistedCommentWithCid.errors;
                        delete liveCommentWithCid.clients;
                        delete liveCommentWithCid.publishingState;
                        delete liveCommentWithCid.error;
                        delete liveCommentWithCid.errors;
                        let savedSession;
                        try {
                            const saved = yield accountsDatabase.addAccountComment(account.id, persistedCommentWithCid, session.currentIndex, { publishAttemptId: publishSessionId });
                            if (!saved)
                                return;
                            savedSession = isPublishSessionAbandoned(publishSessionId)
                                ? undefined
                                : getPublishSession(publishSessionId);
                        }
                        catch (error) {
                            // The community already accepted it. The durable claim must never
                            // revert to a failed row on a local CID write error.
                            log.error("Could not persist published comment CID", {
                                accountId: account.id,
                                errorCode: getLogErrorCode(error),
                            });
                            const current = getPublishSession(publishSessionId);
                            if (retryAttemptId && current) {
                                const index = current.currentIndex;
                                accountsStore.setState(({ accountsComments }) => maybeUpdateAccountComment(accountsComments, account.id, index, (rows, row) => {
                                    if (row.publishAttemptId === publishSessionId && !row.cid)
                                        rows[index] = Object.assign(Object.assign({}, row), { state: "stopped", publishingState: "already-published" });
                                }));
                                yield saveTerminalAccountComment(index, "already-published");
                            }
                            return;
                        }
                        finally {
                            cleanupPublishSessionOnTerminal(publishSessionId);
                        }
                        // the comment was deleted during the save
                        if (!savedSession)
                            return;
                        const currentIndex = savedSession.currentIndex;
                        accountsStore.setState(({ accountsComments, accountsCommentsIndexes, commentCidsToAccountsComments }) => {
                            var _a, _b;
                            const updatedAccountComments = [...accountsComments[account.id]];
                            if (((_a = updatedAccountComments[currentIndex]) === null || _a === void 0 ? void 0 : _a.publishAttemptId) !== publishSessionId)
                                return {};
                            const updatedAccountComment = Object.assign(Object.assign({}, liveCommentWithCid), { index: currentIndex, accountId: account.id });
                            updatedAccountComments[currentIndex] = updatedAccountComment;
                            return {
                                accountsComments: Object.assign(Object.assign({}, accountsComments), { [account.id]: updatedAccountComments }),
                                accountsCommentsIndexes: Object.assign(Object.assign({}, accountsCommentsIndexes), { [account.id]: getAccountCommentsIndex(updatedAccountComments) }),
                                commentCidsToAccountsComments: Object.assign(Object.assign({}, commentCidsToAccountsComments), { [(_b = challengeVerification === null || challengeVerification === void 0 ? void 0 : challengeVerification.commentUpdate) === null || _b === void 0 ? void 0 : _b.cid]: {
                                        accountId: account.id,
                                        accountCommentIndex: currentIndex,
                                    } }),
                            };
                        });
                        // clone the comment or it bugs publishing callbacks
                        const updatingComment = yield account.pkc.createComment(normalizePublicationOptionsForPkc(account.pkc, Object.assign({}, comment)));
                        applyChallengeVerificationCommentUpdateToPublication(challengeVerification, updatingComment);
                        accountsActionsInternal
                            .startUpdatingAccountCommentOnCommentUpdateEvents(updatingComment, account, currentIndex)
                            .catch((error) => log.error("accountsActions.publishComment startUpdatingAccountCommentOnCommentUpdateEvents error", {
                            accountId: account.id,
                            commentCid: updatingComment.cid,
                            accountCommentIndex: currentIndex,
                            errorCode: getLogErrorCode(error),
                        }));
                    }
                }
            });
            // the session ends with the publication's final error, its rejected publish() or its verdict,
            // not with a stopped and failed state: pkc-js stops a publication before emitting the error that
            // ends it, awaiting its teardown in between, and stops it before publish() rejects when the
            // community fails to load, so ending the session here dropped that error
            activeComment.on("statechange", (state) => {
                const session = getActiveSessionForComment(activeComment);
                if (!session)
                    return;
                const currentIndex = session.currentIndex;
                accountsStore.setState(({ accountsComments }) => maybeUpdateAccountComment(accountsComments, account.id, currentIndex, (ac, acc) => {
                    ac[currentIndex] = Object.assign(Object.assign({}, acc), { state });
                }));
            });
            const onPublishingStateChange = (publishingState, alreadyPublished = false) => {
                var _a;
                const session = getActiveSessionForComment(activeComment);
                if (!session)
                    return;
                const currentIndex = session.currentIndex;
                accountsStore.setState(({ accountsComments }) => maybeUpdateAccountComment(accountsComments, account.id, currentIndex, (ac, acc) => {
                    // Keep an accepted duplicate terminal even when the database write fails.
                    ac[currentIndex] = alreadyPublished
                        ? Object.assign(Object.assign({}, acc), { state: "stopped", publishingState: "already-published" }) : Object.assign(Object.assign({}, acc), { publishingState });
                }));
                // the hooks read the publication's state: pkc-js also reports "failed" for an error it
                // recovers from, while the publication keeps publishing
                (_a = publishCommentOptions.onPublishingStateChange) === null || _a === void 0 ? void 0 : _a.call(publishCommentOptions, publishingState, activeComment);
            };
            // set clients on account comment so the frontend can display it, dont persist in db because a reload cancels publishing
            utils.clientsOnStateChange(activeComment.clients, (clientState, clientType, clientUrl, chainTicker) => {
                const session = getActiveSessionForComment(activeComment);
                if (!session)
                    return;
                const currentIndex = session.currentIndex;
                accountsStore.setState(({ accountsComments }) => maybeUpdateAccountComment(accountsComments, account.id, currentIndex, (ac, acc) => {
                    const clients = getClientsSnapshotForState(activeComment.clients) || {};
                    const client = { state: clientState };
                    if (chainTicker) {
                        const chainProviders = Object.assign(Object.assign({}, clients[clientType][chainTicker]), { [clientUrl]: client });
                        clients[clientType] = Object.assign(Object.assign({}, clients[clientType]), { [chainTicker]: chainProviders });
                    }
                    else {
                        clients[clientType] = Object.assign(Object.assign({}, clients[clientType]), { [clientUrl]: client });
                    }
                    ac[currentIndex] = Object.assign(Object.assign({}, acc), { clients });
                }));
            });
            deliveryUncertain = true;
            yield publishWithRecovery(activeComment, {
                account,
                type: "comment",
                onUnconfirmed: retryAttemptId
                    ? (error) => __awaiter(this, void 0, void 0, function* () {
                        var _a;
                        if (!deliveryUncertain) {
                            yield reportActivePublishCommentError(error, activeComment, true);
                            return;
                        }
                        const session = getSessionForVerdict(activeComment);
                        if (!session)
                            return;
                        onPublishingStateChange("unconfirmed");
                        const saved = saveTerminalAccountComment(session.currentIndex, "unconfirmed");
                        cleanupPublishSessionOnTerminal(publishSessionId);
                        (_a = publishCommentOptions.onError) === null || _a === void 0 ? void 0 : _a.call(publishCommentOptions, error, activeComment, { final: true });
                        yield saved;
                    })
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
                onError: (error) => reportActivePublishCommentError(error, activeComment, isPublishEndingError(activeComment, error)),
                onRejection: (error) => reportActivePublishCommentError(error, activeComment, true),
            });
        });
    }
    // The pending row returns before link preparation finishes. Keep its client
    // and sync guard until publishWithRecovery takes ownership or preparation ends.
    void withPublisher(account, () => __awaiter(void 0, void 0, void 0, function* () {
        if (!pendingPublishSession || isPublishSessionAbandoned(publishSessionId))
            return;
        try {
            if (initial.loadDimensions) {
                const cancelled = new Promise((resolve) => {
                    pendingPublishSession.cancelPreview = resolve;
                });
                const dimensions = yield Promise.race([initial.loadDimensions(), cancelled]);
                delete pendingPublishSession.cancelPreview;
                if (!dimensions || isPublishSessionAbandoned(publishSessionId))
                    return;
                initialPreview = dimensions;
                createCommentOptions = Object.assign(Object.assign({}, createCommentOptions), dimensions);
                createdAccountComment = Object.assign(Object.assign({}, createdAccountComment), dimensions);
                yield saveCreatedAccountComment(createdAccountComment);
            }
            if (isPublishSessionAbandoned(publishSessionId))
                return;
            comment = backfillPublicationCommunityAddress(yield account.pkc.createComment(createCommentOptions), createCommentOptions);
        }
        catch (error) {
            return failCommentPreparation(error, validatedComment);
        }
        if (!canFinishPreparation())
            return;
        syncCommentClientsSnapshot(publishSessionId, account.id, comment);
        void publishAndRetryFailedChallengeVerification();
        log("accountsActions.publishComment", {
            accountId: account.id,
            communityAddress: comment.communityAddress,
            accountCommentIndex,
        });
    }));
    return createdAccountComment;
});
export const deleteComment = (commentCidOrAccountCommentIndex, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountsComments, accountNamesToAccountIds, activeAccountId, commentCidsToAccountsComments, } = accountsStore.getState();
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    assert(account === null || account === void 0 ? void 0 : account.id, `accountsActions.deleteComment account.id '${account === null || account === void 0 ? void 0 : account.id}' doesn't exist`);
    const accountComments = accountsComments[account.id] || [];
    assert(accountComments.length > 0, `accountsActions.deleteComment no comments for account`);
    let accountCommentIndex;
    if (typeof commentCidOrAccountCommentIndex === "number") {
        accountCommentIndex = commentCidOrAccountCommentIndex;
    }
    else {
        const mapping = commentCidsToAccountsComments[commentCidOrAccountCommentIndex];
        assert(mapping && mapping.accountId === account.id, `accountsActions.deleteComment cid '${commentCidOrAccountCommentIndex}' not found for account`);
        accountCommentIndex = mapping.accountCommentIndex;
    }
    yield deleteAccountComment(account.id, accountCommentIndex);
});
const updateAccountCommentIndexes = (accountId, comments) => {
    accountsStore.setState(({ accountsComments, accountsCommentsIndexes }) => {
        const next = Object.assign(Object.assign({}, accountsComments), { [accountId]: comments });
        return {
            accountsComments: next,
            accountsCommentsIndexes: Object.assign(Object.assign({}, accountsCommentsIndexes), { [accountId]: getAccountCommentsIndex(comments) }),
            commentCidsToAccountsComments: getCommentCidsToAccountsComments(next),
        };
    });
};
const deleteAccountComment = (accountId, accountCommentIndex) => __awaiter(void 0, void 0, void 0, function* () {
    const { accountsComments } = accountsStore.getState();
    const accountComments = accountsComments[accountId] || [];
    assert(accountCommentIndex >= 0 && accountCommentIndex < accountComments.length, `accountsActions.deleteComment index '${accountCommentIndex}' out of range`);
    const pendingWrite = abandonAndStopPublishSession(accountId, accountCommentIndex);
    shiftPublishSessionIndicesAfterDelete(accountId, accountCommentIndex);
    const spliced = [...accountComments];
    spliced.splice(accountCommentIndex, 1);
    const reindexed = spliced.map((c, i) => (Object.assign(Object.assign({}, c), { index: i, accountId })));
    updateAccountCommentIndexes(accountId, reindexed);
    notifyShiftedPublishSessions(accountId, accountCommentIndex);
    yield accountsDatabase.deleteAccountComment(accountId, accountCommentIndex, accountComments[accountCommentIndex], pendingWrite);
    log("accountsActions.deleteComment", { accountId, accountCommentIndex });
});
// deletes a comment that is still publishing from where its session has it now, in the account that
// published it, so a deletion that shifted it or a change of the active account can't redirect it
const abandonPublishSession = (sessionId) => __awaiter(void 0, void 0, void 0, function* () {
    const session = getPublishSession(sessionId);
    if (!session || isPublishSessionAbandoned(sessionId))
        return;
    yield deleteAccountComment(session.accountId, session.currentIndex);
});
export const publishVote = (publishVoteOptions, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    return withPublisher(account, () => publishVoteForAccount(account, publishVoteOptions, accountName));
});
const publishVoteForAccount = (account, publishVoteOptions, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c;
    validator.validateAccountsActionsPublishVoteArguments({
        publishVoteOptions,
        accountName,
        account,
    });
    let createVoteOptions = normalizePublicationOptionsForPkc(account.pkc, Object.assign({ timestamp: Math.floor(Date.now() / 1000), author: getAuthorForSigner(account, publishVoteOptions.signer), signer: account.signer }, publishVoteOptions));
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
    const isVotePublishSessionActive = () => activeVotePublishSessions.get(votePublishSessionKey) === votePublishSession;
    // the hooks abandon this vote's session in the account that published it, whichever is active
    (_a = publishVoteOptions._onVotePublishSession) === null || _a === void 0 ? void 0 : _a.call(publishVoteOptions, () => abandonVotePublishSession(account.id, commentCid, votePublishSession));
    const endVotePublishSessionIfSettled = () => __awaiter(void 0, void 0, void 0, function* () {
        if (votePublishSession.publications.size !== 0 ||
            votePublishSession.creating !== 0 ||
            !isVotePublishSessionActive()) {
            return;
        }
        activeVotePublishSessions.delete(votePublishSessionKey);
        if (!votePublishSession.failed)
            return;
        try {
            // the optimistic write may still be running when the publication fails fast
            yield votePublishSession.latestWrite;
            yield restoreAccountVote(account.id, votePublishSession);
        }
        catch (error) {
            log.error("accountsActions.publishVote restore failed vote error", { error });
        }
    });
    // counted as a vote being created, so the rest of the burst can't end the session meanwhile
    votePublishSession.creating++;
    try {
        createVoteOptions = yield applyPublicationWordfilters("vote", createVoteOptions, account);
        if (isVotePublishSessionActive() && !isAccountDeleted(account.id)) {
            bindVoteTarget(account.id, votePublishSession, createVoteOptions.commentCid);
        }
    }
    catch (error) {
        votePublishSession.creating--;
        yield endVotePublishSessionIfSettled();
        throw error;
    }
    votePublishSession.creating--;
    // abandoned while the wordfilters loaded: nothing was published or written, so stop here
    if (!isVotePublishSessionActive())
        return;
    // the account was deleted while the wordfilters loaded: nothing was published or written. Its
    // delete only abandoned the sessions that existed when it started, so end this one here
    if (isAccountDeleted(account.id)) {
        endVotePublishSession(account.id, commentCid);
        return;
    }
    const accountsState = accountsStore.getState();
    const accountCommentInfo = accountsState.commentCidsToAccountsComments[createVoteOptions.commentCid];
    const accountComment = accountCommentInfo
        ? (_b = accountsState.accountsComments[accountCommentInfo.accountId]) === null || _b === void 0 ? void 0 : _b[accountCommentInfo.accountCommentIndex]
        : undefined;
    const previousAccountVote = (_c = accountsState.accountsVotes[account.id]) === null || _c === void 0 ? void 0 : _c[createVoteOptions.commentCid];
    const storedCreateVoteOptions = addOptimisticVoteMetadata(normalizePublicationOptionsForStore(createVoteOptions), previousAccountVote, getFreshestLoadedComment(createVoteOptions.commentCid, accountComment));
    const accountVote = Object.assign(Object.assign({}, storedCreateVoteOptions), { 
        // remove signer and author because not needed and they expose private key
        signer: undefined, author: undefined });
    const createSessionVote = () => __awaiter(void 0, void 0, void 0, function* () {
        votePublishSession.creating++;
        try {
            return backfillPublicationCommunityAddress(yield account.pkc.createVote(createVoteOptions), createVoteOptions);
        }
        finally {
            votePublishSession.creating--;
        }
    });
    // a publication is verified, rejected by the community, or failed to publish: it is no longer
    // abandonable. The session ends only once no other publication of the burst is waiting on its
    // challenge or still being created, and only if a newer session has not replaced it in the
    // meantime; if one of them failed, the account vote goes back to the last one verified.
    const endVotePublication = (endedVote, verified) => __awaiter(void 0, void 0, void 0, function* () {
        // already ended, e.g. publish() rejecting after its error event
        if (!votePublishSession.publications.delete(endedVote))
            return;
        if (verified) {
            // the verified vote is the one the account has now, so abandoning the rest of the burst
            // restores it instead of the vote from before the burst
            if (voteSequence > votePublishSession.latestVerified) {
                votePublishSession.latestVerified = voteSequence;
                votePublishSession.previousAccountVote = accountVote;
            }
        }
        else {
            votePublishSession.failed = true;
        }
        yield endVotePublishSessionIfSettled();
    });
    let vote = yield createSessionVote().catch((error) => __awaiter(void 0, void 0, void 0, function* () {
        // nothing was published or written for this vote, but an earlier vote of the burst may have
        // failed while it was being created and left the session for this one to end
        yield endVotePublishSessionIfSettled();
        throw error;
    }));
    // abandoned while the vote was being created: nothing was published or written, so stop here
    if (!isVotePublishSessionActive())
        return;
    let lastChallenge;
    const publishAndRetryFailedChallengeVerification = (...args_1) => __awaiter(void 0, [...args_1], void 0, function* (isReplay = false) {
        const activeVote = vote;
        votePublishSession.publications.add(vote);
        // only an error that ended the publish fails the vote
        const errorReporter = createPublicationErrorReporter(activeVote, publishVoteOptions.onError, () => endVotePublication(activeVote, false));
        vote.once("challenge", (challenge) => __awaiter(void 0, void 0, void 0, function* () {
            lastChallenge = challenge;
            publishVoteOptions.onChallenge(challenge, withPublishChallengeAnswersCompat(vote, challenge));
        }));
        const onVerification = (challengeVerification) => __awaiter(void 0, void 0, void 0, function* () {
            var _a;
            errorReporter.onChallengeVerification();
            const { isRetrying } = challengeRetryDecision(challengeVerification, lastChallenge, isVotePublishSessionActive());
            publishVoteOptions.onChallengeVerification(challengeVerification, activeVote, { isRetrying });
            if (!isVotePublishSessionActive())
                return;
            if (isRetrying) {
                // publish again automatically on fail
                votePublishSession.publications.delete(vote);
                createVoteOptions = Object.assign(Object.assign({}, createVoteOptions), { timestamp: Math.floor(Date.now() / 1000) });
                try {
                    vote = yield createSessionVote();
                }
                catch (error) {
                    // no retry was published, so the failed vote ends the burst like a rejected one
                    votePublishSession.failed = true;
                    yield endVotePublishSessionIfSettled();
                    (_a = publishVoteOptions.onError) === null || _a === void 0 ? void 0 : _a.call(publishVoteOptions, error, activeVote, { final: true });
                    return;
                }
                if (!isVotePublishSessionActive())
                    return;
                lastChallenge = undefined;
                publishAndRetryFailedChallengeVerification();
            }
            else {
                yield endVotePublication(activeVote, challengeVerification.challengeSuccess);
            }
        });
        yield publishWithRecovery(activeVote, {
            account,
            type: "vote",
            isReplay,
            createFromSigned: (signed) => account.pkc.createVote(signed),
            canReplay: (timeout) => {
                if (!isVotePublishSessionActive())
                    return false;
                if (voteSequence === votePublishSession.sequence)
                    return true;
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
            onStop: () => isVotePublishSessionActive() ? endVotePublication(activeVote, false) : undefined,
            onVerification,
            onPublishingStateChange: (state) => { var _a; return (_a = publishVoteOptions.onPublishingStateChange) === null || _a === void 0 ? void 0 : _a.call(publishVoteOptions, state, activeVote); },
            onError: errorReporter.reportErrorEvent,
            onRejection: errorReporter.reportPublishRejection,
        });
    });
    let resolveAccountVoteWritten;
    votePublishSession.latestWrite = new Promise((resolve) => (resolveAccountVoteWritten = resolve));
    publishAndRetryFailedChallengeVerification();
    try {
        votePublishSession.latestStoredIndex = yield accountsDatabase.addAccountVote(account.id, storedCreateVoteOptions);
        log("accountsActions.publishVote", { accountId: account.id, commentCid });
        accountsStore.setState(({ accountsVotes }) => ({
            accountsVotes: Object.assign(Object.assign({}, accountsVotes), { [account.id]: Object.assign(Object.assign({}, accountsVotes[account.id]), { [storedCreateVoteOptions.commentCid]: accountVote }) }),
        }));
    }
    finally {
        resolveAccountVoteWritten();
    }
});
/**
 * Stops the vote publications still waiting on a challenge for a comment and restores the account
 * vote they optimistically replaced. Does nothing once the vote has been verified.
 */
export const abandonVote = (commentCid, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    assert(account === null || account === void 0 ? void 0 : account.id, `accountsActions.abandonVote account.id '${account === null || account === void 0 ? void 0 : account.id}' doesn't exist`);
    assert(commentCid && typeof commentCid === "string", `accountsActions.abandonVote commentCid '${commentCid}' not a string`);
    yield abandonVotePublishSession(account.id, commentCid);
});
// with votePublishSession, abandons only that session, not a newer one for the same comment
const abandonVotePublishSession = (accountId, commentCid, votePublishSession) => __awaiter(void 0, void 0, void 0, function* () {
    const session = activeVotePublishSessions.get(getVotePublishSessionKey(accountId, commentCid));
    if (!session || (votePublishSession && session !== votePublishSession))
        return;
    endVotePublishSession(accountId, commentCid);
    // stop() itself can release the last publication. Keep the sync guard
    // until the optimistic vote has also been rolled back in storage.
    const account = accountsStore.getState().accounts[accountId];
    if (!account)
        return;
    yield withPublisher(account, () => __awaiter(void 0, void 0, void 0, function* () {
        var _a, _b;
        // Queue the rollback behind the optimistic write, before a slow stop lets a new
        // vote inherit the cancelled value or get overwritten when stop completes.
        const rollback = (_a = session.latestWrite) === null || _a === void 0 ? void 0 : _a.then(() => restoreAccountVote(accountId, session));
        for (const publication of session.publications) {
            try {
                const stop = (_b = publication === null || publication === void 0 ? void 0 : publication.stop) === null || _b === void 0 ? void 0 : _b.bind(publication);
                try {
                    if (typeof stop === "function")
                        yield stop();
                }
                finally {
                    releasePublicationClient(publication);
                }
            }
            catch (e) {
                log.error("vote.stop() error during abandon", {
                    accountId,
                    commentCid,
                    errorCode: getLogErrorCode(e),
                });
            }
        }
        yield rollback;
    }));
    log("accountsActions.abandonVote", { accountId, commentCid });
});
const rollbackAccountEdit = (accountId, edit) => persistRollback(accountId, () => {
    if (!accountsStore.getState().accounts[accountId])
        return Promise.resolve();
    // A later edit may have loaded a target's persisted history again while
    // storage was failing. Remove only this clientId on every retry.
    accountsStore.setState(({ accountsEdits, accountsEditsSummaries }) => (Object.assign(Object.assign({}, removeStoredAccountEditSummaryFromState(accountsEditsSummaries, accountsEdits, accountId, edit)), removeStoredAccountEditFromState(accountsEdits, accountId, edit))));
    return accountsDatabase.deleteAccountEdit(accountId, edit);
});
export const publishCommentEdit = (publishCommentEditOptions, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    return withPublisher(account, () => publishCommentEditForAccount(account, publishCommentEditOptions, accountName));
});
const publishCommentEditForAccount = (account, publishCommentEditOptions, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    validator.validateAccountsActionsPublishCommentEditArguments({
        publishCommentEditOptions,
        accountName,
        account,
    });
    let createCommentEditOptions = normalizePublicationOptionsForPkc(account.pkc, Object.assign({ timestamp: Math.floor(Date.now() / 1000), author: getAuthorForSigner(account, publishCommentEditOptions.signer), signer: account.signer }, publishCommentEditOptions));
    delete createCommentEditOptions.onChallenge;
    delete createCommentEditOptions.onChallengeVerification;
    delete createCommentEditOptions.onError;
    delete createCommentEditOptions.onPublishingStateChange;
    createCommentEditOptions = yield applyPublicationWordfilters("commentEdit", createCommentEditOptions, account);
    if (isAccountDeleted(account.id))
        return;
    const storedCreateCommentEditOptions = Object.assign(Object.assign({}, normalizePublicationOptionsForStore(createCommentEditOptions)), { clientId: uuid() });
    const storedCommentEdit = sanitizeStoredAccountEdit(storedCreateCommentEditOptions);
    let commentEdit = backfillPublicationCommunityAddress(yield account.pkc.createCommentEdit(createCommentEditOptions), createCommentEditOptions);
    let lastChallenge;
    let challengeSucceeded = false;
    let rollbackPendingEditPromise;
    const rollbackStoredCommentEdit = () => {
        if (isAccountDeleted(account.id))
            return;
        if (!rollbackPendingEditPromise && !challengeSucceeded) {
            rollbackPendingEditPromise = rollbackAccountEdit(account.id, storedCommentEdit);
        }
        return rollbackPendingEditPromise;
    };
    if (isAccountDeleted(account.id))
        return;
    const targetEdits = yield accountsDatabase.addAccountEdit(account.id, storedCreateCommentEditOptions);
    if (isAccountDeleted(account.id))
        return;
    log("accountsActions.publishCommentEdit", {
        accountId: account.id,
        commentCid: createCommentEditOptions.commentCid,
    });
    accountsStore.setState(({ accountsEdits, accountsEditsSummaries }) => {
        const nextState = addStoredAccountEditSummaryToState(accountsEditsSummaries, account.id, storedCommentEdit);
        Object.assign(nextState, addStoredAccountEditToState(accountsEdits, account.id, storedCommentEdit, targetEdits));
        return nextState;
    });
    const publishAndRetryFailedChallengeVerification = (...args_1) => __awaiter(void 0, [...args_1], void 0, function* (isReplay = false) {
        if (isAccountDeleted(account.id))
            return;
        const activeCommentEdit = commentEdit;
        // only an error that ended the publish rolls back the edit
        const errorReporter = createPublicationErrorReporter(activeCommentEdit, publishCommentEditOptions.onError, rollbackStoredCommentEdit);
        commentEdit.once("challenge", (challenge) => __awaiter(void 0, void 0, void 0, function* () {
            lastChallenge = challenge;
            publishCommentEditOptions.onChallenge(challenge, withPublishChallengeAnswersCompat(commentEdit, challenge));
        }));
        const onVerification = (challengeVerification) => __awaiter(void 0, void 0, void 0, function* () {
            var _a;
            errorReporter.onChallengeVerification();
            const { terminal, isRetrying } = challengeRetryDecision(challengeVerification, lastChallenge, !isAccountDeleted(account.id));
            publishCommentEditOptions.onChallengeVerification(challengeVerification, activeCommentEdit, {
                isRetrying,
            });
            if (challengeVerification.challengeSuccess) {
                challengeSucceeded = true;
            }
            if (terminal) {
                lastChallenge = undefined;
                yield rollbackStoredCommentEdit();
                return;
            }
            if (isAccountDeleted(account.id))
                return;
            if (isRetrying) {
                // publish again automatically on fail
                createCommentEditOptions = Object.assign(Object.assign({}, createCommentEditOptions), { timestamp: Math.floor(Date.now() / 1000) });
                try {
                    commentEdit = backfillPublicationCommunityAddress(yield account.pkc.createCommentEdit(createCommentEditOptions), createCommentEditOptions);
                }
                catch (error) {
                    yield rollbackStoredCommentEdit();
                    (_a = publishCommentEditOptions.onError) === null || _a === void 0 ? void 0 : _a.call(publishCommentEditOptions, error, activeCommentEdit, { final: true });
                    return;
                }
                lastChallenge = undefined;
                publishAndRetryFailedChallengeVerification();
            }
        });
        yield publishWithRecovery(activeCommentEdit, {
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
            onPublishingStateChange: (state) => { var _a; return (_a = publishCommentEditOptions.onPublishingStateChange) === null || _a === void 0 ? void 0 : _a.call(publishCommentEditOptions, state, activeCommentEdit); },
            onError: errorReporter.reportErrorEvent,
            onRejection: errorReporter.reportPublishRejection,
        });
    });
    publishAndRetryFailedChallengeVerification();
});
export const publishCommentModeration = (publishCommentModerationOptions, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    return withPublisher(account, () => publishCommentModerationForAccount(account, publishCommentModerationOptions, accountName));
});
const publishCommentModerationForAccount = (account, publishCommentModerationOptions, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    validator.validateAccountsActionsPublishCommentModerationArguments({
        publishCommentModerationOptions,
        accountName,
        account,
    });
    let createCommentModerationOptions = normalizePublicationOptionsForPkc(account.pkc, Object.assign({ timestamp: Math.floor(Date.now() / 1000), author: getAuthorForSigner(account, publishCommentModerationOptions.signer), signer: account.signer }, publishCommentModerationOptions));
    delete createCommentModerationOptions.onChallenge;
    delete createCommentModerationOptions.onChallengeVerification;
    delete createCommentModerationOptions.onError;
    delete createCommentModerationOptions.onPublishingStateChange;
    createCommentModerationOptions = yield applyPublicationWordfilters("commentModeration", createCommentModerationOptions, account);
    if (isAccountDeleted(account.id))
        return;
    const storedCreateCommentModerationOptions = Object.assign(Object.assign({}, normalizePublicationOptionsForStore(createCommentModerationOptions)), { clientId: uuid() });
    const storedCommentModeration = sanitizeStoredAccountEdit(storedCreateCommentModerationOptions);
    let commentModeration = backfillPublicationCommunityAddress(yield account.pkc.createCommentModeration(createCommentModerationOptions), createCommentModerationOptions);
    let lastChallenge;
    let challengeSucceeded = false;
    let storedCommentModerationAdded = false;
    let rollbackStoredCommentModerationRequested = false;
    let rollbackPendingEditPromise;
    const rollbackStoredCommentModeration = () => {
        if (isAccountDeleted(account.id))
            return;
        rollbackStoredCommentModerationRequested = true;
        if (!storedCommentModerationAdded) {
            return Promise.resolve();
        }
        if (!rollbackPendingEditPromise && !challengeSucceeded) {
            rollbackPendingEditPromise = rollbackAccountEdit(account.id, storedCommentModeration);
        }
        return rollbackPendingEditPromise || Promise.resolve();
    };
    const publishAndRetryFailedChallengeVerification = (...args_1) => __awaiter(void 0, [...args_1], void 0, function* (isReplay = false) {
        if (isAccountDeleted(account.id))
            return;
        const activeCommentModeration = commentModeration;
        // only an error that ended the publish rolls back the moderation
        const errorReporter = createPublicationErrorReporter(activeCommentModeration, publishCommentModerationOptions.onError, rollbackStoredCommentModeration);
        commentModeration.once("challenge", (challenge) => __awaiter(void 0, void 0, void 0, function* () {
            lastChallenge = challenge;
            publishCommentModerationOptions.onChallenge(challenge, withPublishChallengeAnswersCompat(commentModeration, challenge));
        }));
        const onVerification = (challengeVerification) => __awaiter(void 0, void 0, void 0, function* () {
            var _a;
            errorReporter.onChallengeVerification();
            const { terminal, isRetrying } = challengeRetryDecision(challengeVerification, lastChallenge, !isAccountDeleted(account.id));
            publishCommentModerationOptions.onChallengeVerification(challengeVerification, activeCommentModeration, { isRetrying });
            if (challengeVerification.challengeSuccess) {
                challengeSucceeded = true;
            }
            if (terminal) {
                lastChallenge = undefined;
                yield rollbackStoredCommentModeration();
                return;
            }
            if (isAccountDeleted(account.id))
                return;
            if (isRetrying) {
                // publish again automatically on fail
                createCommentModerationOptions = Object.assign(Object.assign({}, createCommentModerationOptions), { timestamp: Math.floor(Date.now() / 1000) });
                try {
                    commentModeration = backfillPublicationCommunityAddress(yield account.pkc.createCommentModeration(createCommentModerationOptions), createCommentModerationOptions);
                }
                catch (error) {
                    yield rollbackStoredCommentModeration();
                    (_a = publishCommentModerationOptions.onError) === null || _a === void 0 ? void 0 : _a.call(publishCommentModerationOptions, error, activeCommentModeration, {
                        final: true,
                    });
                    return;
                }
                lastChallenge = undefined;
                publishAndRetryFailedChallengeVerification();
            }
        });
        yield publishWithRecovery(activeCommentModeration, {
            account,
            type: "commentModeration",
            isReplay,
            createFromSigned: (signed) => account.pkc.createCommentModeration(signed),
            canReplay: canReplayEdit(account, storedCommentModeration, errorReporter.reportPublishRejection),
            onReplay: (replay) => {
                commentModeration = replay;
                lastChallenge = undefined;
                void publishAndRetryFailedChallengeVerification(true);
            },
            onStop: rollbackStoredCommentModeration,
            onVerification,
            onPublishingStateChange: (state) => { var _a; return (_a = publishCommentModerationOptions.onPublishingStateChange) === null || _a === void 0 ? void 0 : _a.call(publishCommentModerationOptions, state, activeCommentModeration); },
            onError: errorReporter.reportErrorEvent,
            onRejection: errorReporter.reportPublishRejection,
        });
    });
    publishAndRetryFailedChallengeVerification();
    if (isAccountDeleted(account.id))
        return;
    const targetEdits = yield accountsDatabase.addAccountEdit(account.id, storedCreateCommentModerationOptions);
    if (isAccountDeleted(account.id))
        return;
    log("accountsActions.publishCommentModeration", {
        accountId: account.id,
        commentCid: createCommentModerationOptions.commentCid,
    });
    accountsStore.setState(({ accountsEdits, accountsEditsSummaries }) => {
        const nextState = addStoredAccountEditSummaryToState(accountsEditsSummaries, account.id, storedCommentModeration);
        Object.assign(nextState, addStoredAccountEditToState(accountsEdits, account.id, storedCommentModeration, targetEdits));
        return nextState;
    });
    storedCommentModerationAdded = true;
    if (rollbackStoredCommentModerationRequested) {
        yield rollbackStoredCommentModeration();
    }
});
export const publishCommunityEdit = (communityAddress, publishCommunityEditOptions, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    return withPublisher(account, () => publishCommunityEditForAccount(account, communityAddress, publishCommunityEditOptions, accountName));
});
const publishCommunityEditForAccount = (account, communityAddress, publishCommunityEditOptions, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    yield validator.validateAccountsActionsPublishCommunityEditArguments({
        communityAddress,
        publishCommunityEditOptions,
        accountName,
        account,
    });
    const communityEditOptions = Object.assign({}, publishCommunityEditOptions);
    delete communityEditOptions.onChallenge;
    delete communityEditOptions.onChallengeVerification;
    delete communityEditOptions.onError;
    delete communityEditOptions.onPublishingStateChange;
    let createCommunityEditOptions = normalizeCommunityEditOptionsForPkc(account.pkc, {
        timestamp: Math.floor(Date.now() / 1000),
        author: account.author,
        signer: account.signer,
        // the current address, a new address is in communityEdit.address, which the hosting node only
        // accepts from the owner
        communityAddress,
        communityEdit: communityEditOptions,
    });
    createCommunityEditOptions = yield applyPublicationWordfilters("communityEdit", createCommunityEditOptions, account);
    if (isAccountDeleted(account.id))
        return;
    const storedCreateCommunityEditOptions = Object.assign(Object.assign({}, normalizePublicationOptionsForStore(createCommunityEditOptions)), { clientId: uuid() });
    const storedCommunityEdit = sanitizeStoredAccountEdit(storedCreateCommunityEditOptions);
    let challengeSucceeded = false;
    let rollbackPendingEditPromise;
    const rollbackStoredCommunityEdit = () => {
        if (isAccountDeleted(account.id))
            return;
        if (!rollbackPendingEditPromise && !challengeSucceeded) {
            rollbackPendingEditPromise = rollbackAccountEdit(account.id, storedCommunityEdit);
        }
        return rollbackPendingEditPromise;
    };
    const storePublishedCommunityEdit = () => __awaiter(void 0, void 0, void 0, function* () {
        if (isAccountDeleted(account.id))
            return;
        yield accountsDatabase.addAccountEdit(account.id, storedCreateCommunityEditOptions);
        if (isAccountDeleted(account.id))
            return;
        accountsStore.setState(({ accountsEdits, accountsEditsSummaries }) => {
            const nextState = addStoredAccountEditSummaryToState(accountsEditsSummaries, account.id, storedCommunityEdit);
            Object.assign(nextState, addStoredAccountEditToState(accountsEdits, account.id, storedCommunityEdit));
            return nextState;
        });
    });
    // the connected pkc instance hosts the community and can edit it locally, no need to publish
    if (pkcHostsCommunity(account, communityAddress)) {
        // use the wordfiltered edit so the applied community state matches the stored account edit
        yield communitiesStore
            .getState()
            .editCommunity(communityAddress, createCommunityEditOptions.communityEdit, account);
        yield storePublishedCommunityEdit();
        // create fake success challenge verification for consistent behavior with remote community edit
        publishCommunityEditOptions.onChallengeVerification({ challengeSuccess: true }, undefined, {
            isRetrying: false,
        });
        (_a = publishCommunityEditOptions.onPublishingStateChange) === null || _a === void 0 ? void 0 : _a.call(publishCommunityEditOptions, "succeeded");
        return;
    }
    let communityEdit = backfillPublicationCommunityAddress(yield createPkcCommunityEdit(account.pkc, createCommunityEditOptions), createCommunityEditOptions);
    let lastChallenge;
    const publishAndRetryFailedChallengeVerification = (...args_1) => __awaiter(void 0, [...args_1], void 0, function* (isReplay = false) {
        if (isAccountDeleted(account.id))
            return;
        const activeCommunityEdit = communityEdit;
        // only an error that ended the publish rolls back the edit
        const errorReporter = createPublicationErrorReporter(activeCommunityEdit, publishCommunityEditOptions.onError, rollbackStoredCommunityEdit);
        communityEdit.once("challenge", (challenge) => __awaiter(void 0, void 0, void 0, function* () {
            lastChallenge = challenge;
            publishCommunityEditOptions.onChallenge(challenge, withPublishChallengeAnswersCompat(communityEdit, challenge));
        }));
        const onVerification = (challengeVerification) => __awaiter(void 0, void 0, void 0, function* () {
            var _a;
            errorReporter.onChallengeVerification();
            const { terminal, isRetrying } = challengeRetryDecision(challengeVerification, lastChallenge, !isAccountDeleted(account.id));
            publishCommunityEditOptions.onChallengeVerification(challengeVerification, activeCommunityEdit, { isRetrying });
            if (challengeVerification.challengeSuccess) {
                challengeSucceeded = true;
            }
            if (terminal) {
                lastChallenge = undefined;
                yield rollbackStoredCommunityEdit();
                return;
            }
            if (isAccountDeleted(account.id))
                return;
            if (isRetrying) {
                // publish again automatically on fail
                createCommunityEditOptions = Object.assign(Object.assign({}, createCommunityEditOptions), { timestamp: Math.floor(Date.now() / 1000) });
                try {
                    communityEdit = backfillPublicationCommunityAddress(yield createPkcCommunityEdit(account.pkc, createCommunityEditOptions), createCommunityEditOptions);
                }
                catch (error) {
                    yield rollbackStoredCommunityEdit();
                    (_a = publishCommunityEditOptions.onError) === null || _a === void 0 ? void 0 : _a.call(publishCommunityEditOptions, error, activeCommunityEdit, { final: true });
                    return;
                }
                lastChallenge = undefined;
                publishAndRetryFailedChallengeVerification();
            }
        });
        yield publishWithRecovery(activeCommunityEdit, {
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
            onPublishingStateChange: (state) => { var _a; return (_a = publishCommunityEditOptions.onPublishingStateChange) === null || _a === void 0 ? void 0 : _a.call(publishCommunityEditOptions, state, activeCommunityEdit); },
            onError: errorReporter.reportErrorEvent,
            onRejection: errorReporter.reportPublishRejection,
        });
    });
    yield storePublishedCommunityEdit();
    publishAndRetryFailedChallengeVerification();
    log("accountsActions.publishCommunityEdit", { accountId: account.id, communityAddress });
});
export const createCommunity = (createCommunityOptions, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountsActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    yield validator.validateAccountsActionsCreateCommunityArguments(createCommunityOptions, (_a = account.pkc) === null || _a === void 0 ? void 0 : _a.nameResolvers);
    const community = yield communitiesStore
        .getState()
        .createCommunity(createCommunityOptions, account);
    log("accountsActions.createCommunity", {
        accountId: account.id,
        communityAddress: community.address,
    });
    return community;
});
export const deleteCommunity = (communityAddress, accountName) => __awaiter(void 0, void 0, void 0, function* () {
    const { accounts, accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
    assert(accounts && accountNamesToAccountIds && activeAccountId, `can't use accountsStore.accountsActions before initialized`);
    let account = accounts[activeAccountId];
    if (accountName) {
        const accountId = accountNamesToAccountIds[accountName];
        account = accounts[accountId];
    }
    // read the other identifiers of the community (name, public key) before the store forgets them
    const deletedCommunity = communitiesStore.getState().communities[communityAddress];
    yield communitiesStore.getState().deleteCommunity(communityAddress, account);
    // remove the deleted community from the deleting account's stored communities, under every
    // address it is known by, or useAccountCommunities keeps listing it. Other local accounts keep
    // their entry: they did not delete the community
    const deletedIdentifiers = new Set([
        communityAddress,
        deletedCommunity === null || deletedCommunity === void 0 ? void 0 : deletedCommunity.address,
        deletedCommunity === null || deletedCommunity === void 0 ? void 0 : deletedCommunity.name,
        deletedCommunity === null || deletedCommunity === void 0 ? void 0 : deletedCommunity.publicKey,
    ]);
    for (const identifier of deletedIdentifiers) {
        if (identifier)
            accountsActionsInternal.cancelPendingRoleUpdate(account.id, identifier);
    }
    if (isAccountDeleted(account.id))
        return;
    const removeCommunity = (current) => {
        const addresses = Object.keys(current.communities || {}).filter((address) => deletedIdentifiers.has(address));
        if (!addresses.length)
            return;
        const communities = Object.assign({}, current.communities);
        for (const address of addresses)
            delete communities[address];
        return Object.assign(Object.assign({}, current), { communities });
    };
    accountsStore.setState(({ accounts }) => {
        const updated = accounts[account.id] && removeCommunity(accounts[account.id]);
        return updated ? { accounts: Object.assign(Object.assign({}, accounts), { [account.id]: updated }) } : {};
    });
    // Another tab may have discovered a role missing from this tab's snapshot.
    yield accountsDatabase.updateAccount(account.id, removeCommunity);
    log("accountsActions.deleteCommunity", { communityAddress });
});
//# sourceMappingURL=accounts-actions.js.map