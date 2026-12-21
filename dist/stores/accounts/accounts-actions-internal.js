var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { getLogErrorCode } from "../../lib/log-tags.js";
import { getStoredAuthorKey } from "../../lib/author-identity.js";
// internal accounts actions that are not called by the user
import accountsStore from "./accounts-store.js";
import accountsDatabase from "./accounts-database.js";
import { retainClient, withClient } from "./client-lifecycle.js";
import Logger from "@pkcprotocol/pkc-logger";
import assert from "../../lib/assert.js";
import isEqual from "../../lib/is-equal.js";
const log = Logger({ namespace: "bitsocial-react-hooks:accounts:stores" });
import utils from "../../lib/utils/index.js";
import communitiesStore from "../communities/index.js";
import { findLoadedCommentCommunity } from "../../lib/community-ref.js";
import { backfillPublicationCommunityAddress, getCommentCommunityAddress, normalizePublicationOptionsForPkc, normalizePublicationOptionsForStore, } from "../../lib/pkc-compat.js";
import { addShortAddressesToAccountComment, getAccountsCommentsIndexes, resolveAccountRole, getModerationNotificationKey, moderationNotificationTypes, sanitizeStoredAccountComment, } from "./utils.js";
const accountEditsLoadPromises = new Map();
// bumped when edits are merged into an account, so a load that read them before is read again
const accountEditsLoadGenerations = new Map();
const accountNotificationsMutationQueues = new Map();
const deletingNotificationAccountIds = new Set();
let resettingAccountNotificationsCount = 0;
const isAccountNotificationsBlocked = (accountId) => resettingAccountNotificationsCount > 0 || deletingNotificationAccountIds.has(accountId);
export const beginDeletingAccountNotifications = (accountId) => {
    deletingNotificationAccountIds.add(accountId);
};
export const endDeletingAccountNotifications = (accountId) => {
    deletingNotificationAccountIds.delete(accountId);
};
export const beginResettingAccountNotifications = () => {
    resettingAccountNotificationsCount++;
    stopAccountCommentUpdates();
};
export const endResettingAccountNotifications = () => {
    resettingAccountNotificationsCount = Math.max(0, resettingAccountNotificationsCount - 1);
};
const queueAccountNotificationsMutation = (accountId, mutation, options) => {
    if (isAccountNotificationsBlocked(accountId)) {
        if (options === null || options === void 0 ? void 0 : options.rejectIfBlocked) {
            return Promise.reject(Error(`account '${accountId}' is unavailable for notification updates`));
        }
        return Promise.resolve(undefined);
    }
    const previousMutation = accountNotificationsMutationQueues.get(accountId) || Promise.resolve();
    const queuedMutation = previousMutation.catch(() => { }).then(mutation);
    accountNotificationsMutationQueues.set(accountId, queuedMutation);
    return queuedMutation.finally(() => {
        if (accountNotificationsMutationQueues.get(accountId) === queuedMutation) {
            accountNotificationsMutationQueues.delete(accountId);
        }
    });
};
export const waitForAccountNotificationsMutations = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    if (accountId) {
        while (accountNotificationsMutationQueues.has(accountId)) {
            const pending = accountNotificationsMutationQueues.get(accountId);
            yield (pending === null || pending === void 0 ? void 0 : pending.catch(() => { }));
        }
        return;
    }
    while (accountNotificationsMutationQueues.size > 0) {
        const pending = [...accountNotificationsMutationQueues.values()];
        yield Promise.all(pending.map((promise) => promise.catch(() => { })));
    }
});
const doesStoredAccountEditMatch = (storedAccountEdit, targetStoredAccountEdit) => (storedAccountEdit === null || storedAccountEdit === void 0 ? void 0 : storedAccountEdit.clientId) && (targetStoredAccountEdit === null || targetStoredAccountEdit === void 0 ? void 0 : targetStoredAccountEdit.clientId)
    ? storedAccountEdit.clientId === targetStoredAccountEdit.clientId
    : isEqual(storedAccountEdit, targetStoredAccountEdit);
const mergeLoadedAccountEdits = (loadedAccountEdits, currentAccountEdits) => {
    const mergedAccountEdits = Object.assign({}, (loadedAccountEdits || {}));
    const editTargets = new Set([
        ...Object.keys(loadedAccountEdits || {}),
        ...Object.keys(currentAccountEdits || {}),
    ]);
    for (const editTarget of editTargets) {
        const mergedTargetEdits = [...((loadedAccountEdits === null || loadedAccountEdits === void 0 ? void 0 : loadedAccountEdits[editTarget]) || [])];
        for (const currentAccountEdit of (currentAccountEdits === null || currentAccountEdits === void 0 ? void 0 : currentAccountEdits[editTarget]) || []) {
            const alreadyLoaded = mergedTargetEdits.some((loadedAccountEdit) => doesStoredAccountEditMatch(loadedAccountEdit, currentAccountEdit));
            if (!alreadyLoaded) {
                mergedTargetEdits.push(currentAccountEdit);
            }
        }
        if (mergedTargetEdits.length > 0) {
            mergedAccountEdits[editTarget] = mergedTargetEdits.sort((a, b) => ((a === null || a === void 0 ? void 0 : a.timestamp) || 0) - ((b === null || b === void 0 ? void 0 : b.timestamp) || 0));
        }
    }
    return mergedAccountEdits;
};
const backfillLiveCommentCommunityAddress = (comment, communityAddress) => {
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
    }
    catch (error) {
        try {
            comment.communityAddress = communityAddress;
        }
        catch (assignmentError) {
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
const getAccountCommentUpdatingKey = (accountId, commentCid) => `${accountId}:${commentCid}`;
// commentCidsToAccountsComments names only the last account holding a comment, so another account
// holding it finds its own row by cid. Undefined once the account no longer has the comment.
const getAccountCommentIndexByCid = (accountId, commentCid) => {
    if (!commentCid) {
        return;
    }
    const { commentCidsToAccountsComments, accountsComments } = accountsStore.getState();
    const mapping = commentCidsToAccountsComments[commentCid];
    if ((mapping === null || mapping === void 0 ? void 0 : mapping.accountId) === accountId) {
        return mapping.accountCommentIndex;
    }
    const accountCommentIndex = (accountsComments[accountId] || []).findIndex((accountComment) => (accountComment === null || accountComment === void 0 ? void 0 : accountComment.cid) === commentCid);
    return accountCommentIndex === -1 ? undefined : accountCommentIndex;
};
// A comment update shows the mods reviewed the account's comment when the stored comment was pending
// approval and the update has a boolean `approved`, or when the stored comment was not removed and
// the update removes it. Comparing with the stored state avoids notifying again on later updates,
// and for comments reviewed before they were stored this way.
const getNewModerationNotifications = (storedComment, updatedComment) => {
    var _a, _b;
    if (!storedComment) {
        return;
    }
    let type;
    if (storedComment.pendingApproval === true && typeof (updatedComment === null || updatedComment === void 0 ? void 0 : updatedComment.approved) === "boolean") {
        // pkc-js also sets `removed` on a disapproved comment, the disapproval is its only notification
        type = updatedComment.approved ? "commentApproved" : "commentDisapproved";
    }
    else if (storedComment.removed !== true && (updatedComment === null || updatedComment === void 0 ? void 0 : updatedComment.removed) === true) {
        type = "commentRemoved";
    }
    if (!type) {
        return;
    }
    const moderationNotification = {
        timestamp: typeof updatedComment.updatedAt === "number"
            ? updatedComment.updatedAt
            : Math.round(Date.now() / 1000),
        markedAsRead: false,
    };
    if (((_b = (_a = storedComment.moderationNotifications) === null || _a === void 0 ? void 0 : _a[type]) === null || _b === void 0 ? void 0 : _b.timestamp) >= moderationNotification.timestamp)
        return;
    if (typeof updatedComment.reason === "string" && updatedComment.reason) {
        moderationNotification.reason = updatedComment.reason;
    }
    return { [type]: moderationNotification };
};
const mergeModerationNotifications = (moderationNotifications, newModerationNotifications) => moderationNotifications || newModerationNotifications
    ? Object.assign(Object.assign({}, moderationNotifications), newModerationNotifications) : undefined;
// The comment write reconciles durable markers under the account comments lock.
// Reflect the result in this tab after any locally queued dismissals.
const refreshModerationNotificationDeletions = (accountId, commentCid, types) => queueAccountNotificationsMutation(accountId, () => __awaiter(void 0, void 0, void 0, function* () {
    for (const type of types) {
        const key = getModerationNotificationKey(type, commentCid);
        let deleted;
        try {
            deleted = yield accountsDatabase.isAccountNotificationDeleted(accountId, key);
        }
        catch (error) {
            log.error("refresh moderation deletion failed", {
                accountId,
                errorCode: getLogErrorCode(error),
            });
            continue;
        }
        accountsStore.setState((state) => {
            const { accountsDeletedNotifications } = state;
            const current = accountsDeletedNotifications[accountId];
            if (!!(current === null || current === void 0 ? void 0 : current[key]) === deleted)
                return state;
            const next = Object.assign({}, current);
            if (deleted)
                next[key] = true;
            else
                delete next[key];
            return {
                accountsDeletedNotifications: Object.assign(Object.assign({}, accountsDeletedNotifications), { [accountId]: next }),
            };
        });
    }
}));
// Apply the durable deletion markers even when a refresh returned the same replies. The
// persistence work (including retries and LRU rotation) is independent of what changed in memory.
const mergeReplyNotifications = (accountId, updates, persistedDeletions) => {
    accountsStore.setState((state) => {
        const { accountsCommentsReplies, accountsDeletedNotifications } = state;
        const replies = accountsCommentsReplies[accountId];
        if (!replies)
            return state;
        const deleted = accountsDeletedNotifications[accountId];
        const nextDeleted = Object.keys(persistedDeletions).some((key) => !(deleted === null || deleted === void 0 ? void 0 : deleted[key]))
            ? Object.assign(Object.assign({}, deleted), persistedDeletions) : deleted;
        let nextReplies;
        for (const cid in updates) {
            if ((nextDeleted === null || nextDeleted === void 0 ? void 0 : nextDeleted[cid]) || isEqual(replies[cid], updates[cid]))
                continue;
            nextReplies !== null && nextReplies !== void 0 ? nextReplies : (nextReplies = Object.assign({}, replies));
            nextReplies[cid] = updates[cid];
        }
        for (const cid in nextDeleted) {
            if (!(cid in replies))
                continue;
            nextReplies !== null && nextReplies !== void 0 ? nextReplies : (nextReplies = Object.assign({}, replies));
            delete nextReplies[cid];
        }
        if (!nextReplies && nextDeleted === deleted)
            return state;
        return {
            accountsCommentsReplies: nextReplies
                ? Object.assign(Object.assign({}, accountsCommentsReplies), { [accountId]: nextReplies }) : accountsCommentsReplies,
            accountsDeletedNotifications: nextDeleted === deleted
                ? accountsDeletedNotifications
                : Object.assign(Object.assign({}, accountsDeletedNotifications), { [accountId]: nextDeleted }),
        };
    });
};
// A watcher belongs to one account even when two accounts share a client or a CID.
// Register before createComment resolves so a replacement can cancel pending work too.
const accountCommentUpdates = new Map();
export const stopAccountCommentUpdates = (accountId, replacement) => {
    var _a;
    for (const watcher of [...accountCommentUpdates.values()]) {
        if (accountId !== undefined && watcher.accountId !== accountId)
            continue;
        watcher.stop();
        if ((replacement === null || replacement === void 0 ? void 0 : replacement.id) !== watcher.accountId)
            continue;
        const index = getAccountCommentIndexByCid(watcher.accountId, watcher.cid);
        if (index === undefined)
            continue;
        const stored = (_a = accountsStore.getState().accountsComments[watcher.accountId]) === null || _a === void 0 ? void 0 : _a[index];
        if ((stored === null || stored === void 0 ? void 0 : stored.cid) !== watcher.cid)
            continue;
        startUpdatingAccountCommentOnCommentUpdateEvents(stored, replacement, index).catch((error) => log.error("restart account comment updates failed", {
            accountId,
            commentCid: watcher.cid,
            errorCode: getLogErrorCode(error),
        }));
    }
};
// TODO: we currently subscribe to updates for every single comment
// in the user's account history. This probably does not scale, we
// need to eventually schedule and queue older comments to look
// for updates at a lower priority.
export const startUpdatingAccountCommentOnCommentUpdateEvents = (comment, account, accountCommentIndex) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    assert(typeof accountCommentIndex === "number", `startUpdatingAccountCommentOnCommentUpdateEvents accountCommentIndex '${accountCommentIndex}' not a number`);
    assert(typeof (account === null || account === void 0 ? void 0 : account.id) === "string", `startUpdatingAccountCommentOnCommentUpdateEvents account '${account}' account.id '${account === null || account === void 0 ? void 0 : account.id}' not a string`);
    // comment doesn't have a cid yet, so can't receive updates
    if (!comment.cid) {
        return;
    }
    // Publishing may finish after an account was edited or deleted.
    const currentAccount = accountsStore.getState().accounts[account.id];
    if (!currentAccount)
        return;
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
    let liveComment;
    const close = (live) => __awaiter(void 0, void 0, void 0, function* () {
        var _a, _b;
        try {
            (_a = live.removeAllListeners) === null || _a === void 0 ? void 0 : _a.call(live);
        }
        catch (error) {
            log.trace("remove account comment listeners failed", { errorCode: getLogErrorCode(error) });
        }
        try {
            yield ((_b = live.stop) === null || _b === void 0 ? void 0 : _b.call(live));
        }
        catch (error) {
            log.trace("stop account comment failed", { errorCode: getLogErrorCode(error) });
        }
        finally {
            release();
        }
    });
    const stop = () => {
        if (stopped)
            return;
        stopped = true;
        accountCommentUpdates.delete(updatingKey);
        accountsStore.setState(({ accountsCommentsUpdating }) => {
            const next = Object.assign({}, accountsCommentsUpdating);
            delete next[updatingKey];
            return { accountsCommentsUpdating: next };
        });
        if (liveComment)
            void close(liveComment);
    };
    accountCommentUpdates.set(updatingKey, { accountId: account.id, cid: comment.cid, stop });
    accountsStore.setState(({ accountsCommentsUpdating }) => ({
        accountsCommentsUpdating: Object.assign(Object.assign({}, accountsCommentsUpdating), { [updatingKey]: true }),
    }));
    // comment is not a `Comment` instance
    if (!comment.on) {
        try {
            comment = backfillPublicationCommunityAddress(yield account.pkc.createComment(normalizePublicationOptionsForPkc(account.pkc, comment)), comment);
        }
        catch (error) {
            stop();
            release();
            throw error;
        }
    }
    if (stopped)
        return close(comment);
    liveComment = comment;
    const initialStoredComment = (_a = accountsStore.getState().accountsComments[account.id]) === null || _a === void 0 ? void 0 : _a[accountCommentIndex];
    backfillLiveCommentCommunityAddress(comment, getCommentCommunityAddress(commentArgument) ||
        (initialStoredComment === null || initialStoredComment === void 0 ? void 0 : initialStoredComment.communityAddress) ||
        (initialStoredComment === null || initialStoredComment === void 0 ? void 0 : initialStoredComment.communityAddress));
    const updateParent = (cid, updatedComment) => __awaiter(void 0, void 0, void 0, function* () {
        var _a;
        if (stopped || deletingNotificationAccountIds.has(account.id))
            return;
        const currentIndex = getAccountCommentIndexByCid(account.id, cid);
        // the account no longer has the comment, e.g. it was deleted
        if (currentIndex === undefined) {
            stop();
            return;
        }
        const storedComment = (_a = accountsStore.getState().accountsComments[account.id]) === null || _a === void 0 ? void 0 : _a[currentIndex];
        updatedComment.communityAddress =
            getCommentCommunityAddress(updatedComment) ||
                getCommentCommunityAddress(comment) ||
                getCommentCommunityAddress(commentArgument) ||
                (storedComment === null || storedComment === void 0 ? void 0 : storedComment.communityAddress) ||
                (storedComment === null || storedComment === void 0 ? void 0 : storedComment.communityAddress);
        // A live comment can contain a stale copy of the account's local events.
        delete updatedComment.moderationNotifications;
        const normalizedUpdatedComment = addShortAddressesToAccountComment(normalizePublicationOptionsForStore(updatedComment));
        const storedUpdatedComment = yield accountsDatabase.addAccountComment(account.id, normalizedUpdatedComment, currentIndex, updatedComment.cid, 
        // Only the durable row knows whether another tab already saw this removal.
        (persisted) => mergeModerationNotifications(persisted.moderationNotifications, getNewModerationNotifications(persisted, updatedComment)));
        if (stopped)
            return;
        // The parent may be gone from storage. Its page can still have new replies.
        if (!storedUpdatedComment)
            return normalizedUpdatedComment;
        log("startUpdatingAccountCommentOnCommentUpdateEvents comment update", {
            commentCid: comment.cid,
            accountCommentIndex: currentIndex,
            accountId: account.id,
        });
        accountsStore.setState((state) => {
            var _a, _b, _c, _d;
            const { accountsComments, accountsCommentsIndexes } = state;
            // account no longer exists
            if (!accountsComments[account.id]) {
                log.error(`startUpdatingAccountCommentOnCommentUpdateEvents comment.on('update') invalid accountsStore.accountsComments['${account.id}'] '${accountsComments[account.id]}', account may have been deleted`);
                return {};
            }
            const previousComment = accountsComments[account.id][currentIndex];
            const updatedAccountComment = utils.clone(Object.assign(Object.assign({}, storedUpdatedComment), { index: currentIndex, accountId: account.id }));
            // Preserve local reads made during the write, only for the same event.
            if ((previousComment === null || previousComment === void 0 ? void 0 : previousComment.cid) === updatedAccountComment.cid && previousComment !== storedComment) {
                for (const type of moderationNotificationTypes) {
                    const event = (_a = previousComment.moderationNotifications) === null || _a === void 0 ? void 0 : _a[type];
                    if (event &&
                        event !== ((_b = storedComment === null || storedComment === void 0 ? void 0 : storedComment.moderationNotifications) === null || _b === void 0 ? void 0 : _b[type]) &&
                        event.timestamp === ((_d = (_c = updatedAccountComment.moderationNotifications) === null || _c === void 0 ? void 0 : _c[type]) === null || _d === void 0 ? void 0 : _d.timestamp)) {
                        updatedAccountComment.moderationNotifications[type] = event;
                    }
                }
            }
            // Reply pages can change without changing the stored parent or its moderation notifications.
            if (isEqual(previousComment, updatedAccountComment))
                return state;
            const updatedAccountComments = [...accountsComments[account.id]];
            updatedAccountComments[currentIndex] = updatedAccountComment;
            const nextAccountsComments = Object.assign(Object.assign({}, accountsComments), { [account.id]: updatedAccountComments });
            return {
                accountsComments: nextAccountsComments,
                accountsCommentsIndexes: Object.assign(Object.assign({}, accountsCommentsIndexes), { [account.id]: getAccountsCommentsIndexes({
                        [account.id]: updatedAccountComments,
                    })[account.id] }),
            };
        });
        const events = storedUpdatedComment.moderationNotifications;
        if (events) {
            yield refreshModerationNotificationDeletions(account.id, storedUpdatedComment.cid, moderationNotificationTypes.filter((type) => events[type]));
        }
        // Even an older parent update may carry replies absent from the newer page.
        return normalizedUpdatedComment;
    });
    // Validations can finish out of order. Keep a newer validated copy for each CID, while
    // still accepting replies that appeared only in an earlier page.
    let latestReplyUpdate;
    let pendingPages = 0;
    let updateNumber = 0;
    const updateReplies = (normalizedUpdatedComment, revision) => __awaiter(void 0, void 0, void 0, function* () {
        var _a;
        const replyPageArray = Object.values(((_a = normalizedUpdatedComment.replies) === null || _a === void 0 ? void 0 : _a.pages) || {});
        const getReplyCount = (replyPage) => { var _a, _b; return (_b = (_a = replyPage === null || replyPage === void 0 ? void 0 : replyPage.comments) === null || _a === void 0 ? void 0 : _a.length) !== null && _b !== void 0 ? _b : 0; };
        const replyCount = replyPageArray.length > 0
            ? replyPageArray.map(getReplyCount).reduce((prev, curr) => prev + curr)
            : 0;
        const hasReplies = replyCount > 0;
        if (stopped)
            return;
        const repliesAreValid = yield utils.repliesAreValid(normalizedUpdatedComment, {
            validateReplies: false,
            blockCommunity: true,
            community: findLoadedCommentCommunity(normalizedUpdatedComment, communitiesStore.getState().communities),
        }, account.pkc);
        if (!stopped && hasReplies && repliesAreValid) {
            yield queueAccountNotificationsMutation(account.id, () => __awaiter(void 0, void 0, void 0, function* () {
                var _a, _b;
                if (stopped)
                    return;
                const { accountsCommentsReplies, accountsDeletedNotifications } = accountsStore.getState();
                // account no longer exists
                if (!accountsCommentsReplies[account.id]) {
                    log.error(`startUpdatingAccountCommentOnCommentUpdateEvents comment.on('update') invalid accountsStore.accountsCommentsReplies['${account.id}'] '${accountsCommentsReplies[account.id]}', account may have been deleted`);
                    return;
                }
                // Merge durable deleted notification markers from storage so deletions made in another
                // tab or prior to an LRU rotation are never resurrected by a comment refresh. Fall back
                // to in-memory markers if storage reads fail so live notifications still arrive.
                let persistedDeletedNotifications = {};
                try {
                    persistedDeletedNotifications = yield accountsDatabase.getAccountDeletedNotifications(account.id);
                }
                catch (error) {
                    log.error("startUpdatingAccountCommentOnCommentUpdateEvents getAccountDeletedNotifications error", { accountId: account.id, error });
                }
                const currentDeletedNotifications = accountsDeletedNotifications[account.id] || {};
                const deletedNotifications = Object.assign(Object.assign({}, currentDeletedNotifications), persistedDeletedNotifications);
                // check which replies are read or locally deleted
                const updatedAccountCommentsReplies = {};
                for (const replyPage of replyPageArray) {
                    for (const reply of (replyPage === null || replyPage === void 0 ? void 0 : replyPage.comments) || []) {
                        if (!(reply === null || reply === void 0 ? void 0 : reply.cid)) {
                            continue;
                        }
                        if (deletedNotifications[reply.cid] ||
                            ((_a = latestReplyUpdate === null || latestReplyUpdate === void 0 ? void 0 : latestReplyUpdate.get(reply.cid)) !== null && _a !== void 0 ? _a : 0) > revision) {
                            continue;
                        }
                        latestReplyUpdate === null || latestReplyUpdate === void 0 ? void 0 : latestReplyUpdate.set(reply.cid, revision);
                        const existingReply = (_b = accountsCommentsReplies[account.id]) === null || _b === void 0 ? void 0 : _b[reply.cid];
                        const normalizedReply = normalizePublicationOptionsForStore(reply);
                        normalizedReply.communityAddress =
                            getCommentCommunityAddress(normalizedReply) ||
                                normalizedUpdatedComment.communityAddress;
                        const markedAsRead = (existingReply === null || existingReply === void 0 ? void 0 : existingReply.markedAsRead) === true;
                        updatedAccountCommentsReplies[normalizedReply.cid] = Object.assign(Object.assign({}, normalizedReply), { markedAsRead });
                    }
                }
                const replyCidsToPersist = Object.keys(updatedAccountCommentsReplies);
                // persist oldest first sequentially so localForageLru rotation stays deterministic;
                // treat storage writes as best-effort so a storage failure never hides live replies
                replyCidsToPersist.sort((a, b) => (updatedAccountCommentsReplies[a].timestamp || 0) -
                    (updatedAccountCommentsReplies[b].timestamp || 0));
                for (const replyCid of replyCidsToPersist) {
                    try {
                        const reply = updatedAccountCommentsReplies[replyCid];
                        const saved = yield accountsDatabase.addAccountCommentReply(account.id, reply, "refresh");
                        // Storage strips transient fields. Only the read flag comes from the saved row.
                        reply.markedAsRead = saved.markedAsRead;
                    }
                    catch (error) {
                        log.error("startUpdatingAccountCommentOnCommentUpdateEvents addAccountCommentReply error", { accountId: account.id, replyCid, error });
                    }
                }
                // Re-read deletion markers after persistence so a deletion committed in another tab
                // during the writes above is also pruned from the live store.
                let latestDeletedNotifications = persistedDeletedNotifications;
                try {
                    latestDeletedNotifications = yield accountsDatabase.getAccountDeletedNotifications(account.id);
                }
                catch (error) {
                    log.trace("startUpdatingAccountCommentOnCommentUpdateEvents re-read getAccountDeletedNotifications error", { accountId: account.id, error });
                }
                mergeReplyNotifications(account.id, updatedAccountCommentsReplies, latestDeletedNotifications);
            }), { rejectIfBlocked: false });
        }
    });
    // pkc-js reuses the live object. Capture each event immediately, then derive moderation
    // changes from the previous completed parent write, without blocking on reply validation.
    let parentWrite = Promise.resolve();
    const onUpdate = (updatedComment) => __awaiter(void 0, void 0, void 0, function* () {
        if (stopped || deletingNotificationAccountIds.has(account.id))
            return;
        const { cid } = updatedComment;
        const snapshot = utils.merge(commentArgument, comment, updatedComment);
        const current = parentWrite.then(() => updateParent(cid, snapshot));
        parentWrite = current.then(() => { }, (error) => log.error("account comment update failed", {
            accountId: account.id,
            commentCid: cid,
            errorCode: getLogErrorCode(error),
        }));
        const parent = yield current;
        if (!parent || stopped)
            return;
        pendingPages++;
        if (pendingPages > 1)
            latestReplyUpdate !== null && latestReplyUpdate !== void 0 ? latestReplyUpdate : (latestReplyUpdate = new Map());
        try {
            yield updateReplies(parent, ++updateNumber);
        }
        finally {
            if (--pendingPages === 0)
                latestReplyUpdate = undefined;
        }
    });
    try {
        comment.on("update", onUpdate);
    }
    catch (error) {
        stop();
        throw error;
    }
    withClient(account.pkc, () => comment.update()).catch((error) => {
        stop();
        log.trace("comment.update error", {
            commentCid: comment.cid,
            errorCode: getLogErrorCode(error),
        });
    });
});
// internal accounts action: the comment CID is not known at the time of publishing, so every time
// we fetch a new comment, check if its our own, and attempt to add the CID
export const addCidToAccountComment = (comment) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c, _d;
    const { accounts, accountsComments } = accountsStore.getState();
    assert(accounts, `can't use accountsStore.accountActions before initialized`);
    if (!((_a = comment === null || comment === void 0 ? void 0 : comment.author) === null || _a === void 0 ? void 0 : _a.publicKey) || !accountsComments)
        return;
    const accountCommentsWithoutCids = getPendingCommentsByAuthor(accounts, accountsComments).get(comment.author.publicKey);
    if (!accountCommentsWithoutCids) {
        return;
    }
    // Signing timestamps only have second precision and local accounts can share an
    // alternate signer. Never write a CID to the first of several ambiguous pending rows.
    const original = (_d = (_c = (_b = comment.raw) === null || _b === void 0 ? void 0 : _b.comment) !== null && _c !== void 0 ? _c : comment.original) !== null && _d !== void 0 ? _d : comment;
    const identifiers = [
        comment.communityAddress,
        original.communityName,
        original.communityPublicKey,
    ].filter(Boolean);
    const matches = accountCommentsWithoutCids.filter((pending) => {
        var _a, _b;
        if (!pending.timestamp || pending.timestamp !== comment.timestamp)
            return false;
        if (((_a = pending.signature) === null || _a === void 0 ? void 0 : _a.signature) && ((_b = comment.signature) === null || _b === void 0 ? void 0 : _b.signature)) {
            return pending.signature.signature === comment.signature.signature;
        }
        // Pending comments can predate signing. Compare the fields present in the
        // original publication, since edits may have changed the rendered comment.
        if (pending.communityAddress &&
            identifiers.length &&
            !identifiers.includes(pending.communityAddress))
            return false;
        return ["content", "title", "link", "parentCid"].every((field) => original[field] === undefined || pending[field] === original[field]);
    });
    if (matches.length !== 1)
        return;
    const [accountComment] = matches;
    if (deletingNotificationAccountIds.has(accountComment.accountId))
        return;
    const commentWithCid = utils.merge(accountComment, comment);
    const { accountId, publishAttemptId } = accountComment;
    delete commentWithCid.publishAttemptId;
    const saved = yield accountsDatabase.addAccountComment(accountId, commentWithCid, accountComment.index, publishAttemptId ? { publishAttemptId } : undefined);
    const current = accountsStore.getState();
    if (!current.accounts[accountId] || (publishAttemptId && !saved))
        return;
    const index = publishAttemptId
        ? current.accountsComments[accountId].findIndex((row) => row.publishAttemptId === publishAttemptId)
        : accountComment.index;
    if (index < 0)
        return;
    commentWithCid.index = index;
    log("accountsActions.addCidToAccountComment", {
        commentCid: comment.cid,
        accountCommentIndex: index,
    });
    accountsStore.setState(({ accountsComments, accountsCommentsIndexes, commentCidsToAccountsComments }) => {
        const updatedAccountComments = [...accountsComments[accountComment.accountId]];
        updatedAccountComments[index] = commentWithCid;
        const newAccountsComments = Object.assign(Object.assign({}, accountsComments), { [accountComment.accountId]: updatedAccountComments });
        return {
            accountsComments: newAccountsComments,
            accountsCommentsIndexes: Object.assign(Object.assign({}, accountsCommentsIndexes), { [accountComment.accountId]: getAccountsCommentsIndexes({
                    [accountComment.accountId]: updatedAccountComments,
                })[accountComment.accountId] }),
            commentCidsToAccountsComments: Object.assign(Object.assign({}, commentCidsToAccountsComments), { [comment.cid]: {
                    accountId: accountComment.accountId,
                    accountCommentIndex: index,
                } }),
        };
    });
    // The live comment can belong to the public comments store. Give account history
    // its own instance so retiring its client never stops another store's updates.
    startUpdatingAccountCommentOnCommentUpdateEvents(sanitizeStoredAccountComment(commentWithCid), accounts[accountComment.accountId], index).catch((error) => log.error("accountsActions.addCidToAccountComment startUpdatingAccountCommentOnCommentUpdateEvents error", {
        commentCid: comment.cid,
        accountId: accountComment.accountId,
        accountCommentIndex: index,
        errorCode: getLogErrorCode(error),
    }));
});
const pendingCommentsCache = new WeakMap();
const getPendingCommentsByAuthor = (accounts, accountsComments) => {
    var _a, _b, _c;
    let histories = pendingCommentsCache.get(accounts);
    if (!histories) {
        histories = new WeakMap();
        pendingCommentsCache.set(accounts, histories);
    }
    const cached = histories.get(accountsComments);
    if (cached)
        return cached;
    const byAuthor = new Map();
    for (const accountId in accountsComments) {
        for (const comment of accountsComments[accountId]) {
            if (!comment || comment.cid)
                continue;
            // Prefer the actual signer, including alternate signers. Never infer ownership
            // of a legacy named row from the name alone.
            const key = getStoredAuthorKey(comment.author) ||
                (!((_a = comment.author) === null || _a === void 0 ? void 0 : _a.address) ? (_c = (_b = accounts[accountId]) === null || _b === void 0 ? void 0 : _b.author) === null || _c === void 0 ? void 0 : _c.publicKey : undefined);
            if (!key)
                continue;
            const pending = byAuthor.get(key);
            if (pending)
                pending.push(comment);
            else
                byAuthor.set(key, [comment]);
        }
    }
    histories.set(accountsComments, byAuthor);
    return byAuthor;
};
export const ensureAccountEditsLoaded = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    assert(accountId && typeof accountId === "string", `ensureAccountEditsLoaded invalid '${accountId}'`);
    if (accountsStore.getState().accountsEditsLoaded[accountId]) {
        return;
    }
    const existingPromise = accountEditsLoadPromises.get(accountId);
    if (existingPromise) {
        return existingPromise;
    }
    const loadGeneration = accountEditsLoadGenerations.get(accountId) || 0;
    const loadPromise = accountsDatabase
        .getAccountEdits(accountId)
        .then((loadedAccountEdits) => {
        // edits were merged into the account while loading, so read them again
        if ((accountEditsLoadGenerations.get(accountId) || 0) !== loadGeneration) {
            accountEditsLoadPromises.delete(accountId);
            return ensureAccountEditsLoaded(accountId);
        }
        accountsStore.setState(({ accountsEdits, accountsEditsLoaded }) => ({
            accountsEdits: Object.assign(Object.assign({}, accountsEdits), { [accountId]: mergeLoadedAccountEdits(loadedAccountEdits, accountsEdits[accountId]) }),
            accountsEditsLoaded: Object.assign(Object.assign({}, accountsEditsLoaded), { [accountId]: true }),
        }));
    })
        .finally(() => {
        if (accountEditsLoadPromises.get(accountId) === loadPromise) {
            accountEditsLoadPromises.delete(accountId);
        }
    });
    accountEditsLoadPromises.set(accountId, loadPromise);
    return loadPromise;
});
// internal accounts action: after edits were merged into an account's database, reload its edits
// if they were loaded or are loading, and keep them lazy otherwise
export const reloadAccountEditsAfterMerge = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    accountEditsLoadGenerations.set(accountId, (accountEditsLoadGenerations.get(accountId) || 0) + 1);
    const loadingPromise = accountEditsLoadPromises.get(accountId);
    if (loadingPromise) {
        return loadingPromise;
    }
    if (!accountsStore.getState().accountsEditsLoaded[accountId]) {
        return;
    }
    accountsStore.setState(({ accountsEditsLoaded }) => ({
        accountsEditsLoaded: Object.assign(Object.assign({}, accountsEditsLoaded), { [accountId]: false }),
    }));
    return ensureAccountEditsLoaded(accountId);
});
export const resetLazyAccountHistoryLoaders = () => {
    accountEditsLoadPromises.clear();
    accountEditsLoadGenerations.clear();
};
// the account's moderation notifications that are not deleted
const getModerationNotificationTargets = (accountId, deletedNotifications) => {
    var _a;
    const targets = [];
    for (const accountComment of accountsStore.getState().accountsComments[accountId] || []) {
        for (const type of moderationNotificationTypes) {
            const moderationNotification = (_a = accountComment === null || accountComment === void 0 ? void 0 : accountComment.moderationNotifications) === null || _a === void 0 ? void 0 : _a[type];
            if (moderationNotification &&
                accountComment.cid &&
                !deletedNotifications[getModerationNotificationKey(type, accountComment.cid)]) {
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
const setModerationNotificationsReadState = (account, targets, markedAsRead) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b;
    const accountComments = accountsStore.getState().accountsComments[account.id] || [];
    const typesByIndex = new Map();
    for (const { cid, type, timestamp } of targets) {
        const index = getAccountCommentIndexByCid(account.id, cid);
        const moderationNotification = index === undefined ? undefined : (_b = (_a = accountComments[index]) === null || _a === void 0 ? void 0 : _a.moderationNotifications) === null || _b === void 0 ? void 0 : _b[type];
        if (index === undefined || !moderationNotification) {
            continue;
        }
        if ((timestamp !== undefined && timestamp !== moderationNotification.timestamp) ||
            moderationNotification.markedAsRead === markedAsRead) {
            continue;
        }
        const indexTypes = typesByIndex.get(index) || { cid, types: [] };
        indexTypes.types.push(type);
        typesByIndex.set(index, indexTypes);
    }
    if (typesByIndex.size === 0) {
        return;
    }
    const setReadState = (moderationNotifications, types) => {
        const nextModerationNotifications = Object.assign({}, moderationNotifications);
        for (const type of types) {
            const moderationNotification = nextModerationNotifications[type];
            if (moderationNotification) {
                nextModerationNotifications[type] = Object.assign(Object.assign({}, moderationNotification), { markedAsRead });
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
            if ((accountComment === null || accountComment === void 0 ? void 0 : accountComment.cid) !== cid || !accountComment.moderationNotifications) {
                continue;
            }
            nextAccountComments[index] = Object.assign(Object.assign({}, accountComment), { moderationNotifications: setReadState(accountComment.moderationNotifications, types) });
        }
        return { accountsComments: Object.assign(Object.assign({}, accountsComments), { [account.id]: nextAccountComments }) };
    });
    yield Promise.all([...typesByIndex].map(([index, { cid, types }]) => accountsDatabase.updateAccountCommentModerationNotifications(account.id, index, cid, 
    // The row may already hold another event by the time the read reaches storage.
    (notifications) => setReadState(notifications, types.filter((type) => {
        var _a, _b, _c;
        return ((_a = notifications[type]) === null || _a === void 0 ? void 0 : _a.timestamp) ===
            ((_c = (_b = accountComments[index].moderationNotifications) === null || _b === void 0 ? void 0 : _b[type]) === null || _c === void 0 ? void 0 : _c.timestamp);
    })))));
});
const addDeletedNotificationsToStore = (accountId, notificationKeys) => {
    if (notificationKeys.length === 0) {
        return;
    }
    accountsStore.setState(({ accountsDeletedNotifications }) => {
        const nextAccountDeletedNotifications = Object.assign({}, accountsDeletedNotifications[accountId]);
        for (const notificationKey of notificationKeys) {
            nextAccountDeletedNotifications[notificationKey] = true;
        }
        return {
            accountsDeletedNotifications: Object.assign(Object.assign({}, accountsDeletedNotifications), { [accountId]: nextAccountDeletedNotifications }),
        };
    });
};
// internal accounts action: mark all of an account's unread notifications as read
export const markNotificationsAsRead = (account) => __awaiter(void 0, void 0, void 0, function* () {
    assert(typeof (account === null || account === void 0 ? void 0 : account.id) === "string", `accountsStore.markNotificationsAsRead invalid account argument '${account}'`);
    yield queueAccountNotificationsMutation(account.id, () => __awaiter(void 0, void 0, void 0, function* () {
        const { accountsCommentsReplies, accountsDeletedNotifications } = accountsStore.getState();
        const accountCommentsReplies = accountsCommentsReplies[account.id];
        if (!accountCommentsReplies) {
            return;
        }
        const persistedDeletedNotifications = yield accountsDatabase.getAccountDeletedNotifications(account.id);
        const currentDeletedNotifications = accountsDeletedNotifications[account.id] || {};
        const deletedNotifications = Object.assign(Object.assign({}, currentDeletedNotifications), persistedDeletedNotifications);
        const hasStaleDeletedReplies = Object.keys(persistedDeletedNotifications).some((cid) => !currentDeletedNotifications[cid] || cid in accountCommentsReplies);
        yield setModerationNotificationsReadState(account, getModerationNotificationTargets(account.id, deletedNotifications), true);
        // find all unread, non-deleted replies
        const repliesToMarkAsRead = {};
        for (const replyCid in accountCommentsReplies) {
            const reply = accountCommentsReplies[replyCid];
            if (!reply || deletedNotifications[replyCid] || reply.markedAsRead) {
                continue;
            }
            repliesToMarkAsRead[replyCid] = Object.assign(Object.assign({}, reply), { markedAsRead: true });
        }
        const replyCidsToPersist = Object.keys(repliesToMarkAsRead);
        if (replyCidsToPersist.length === 0 && !hasStaleDeletedReplies) {
            return;
        }
        // persist oldest first sequentially so localForageLru rotation stays deterministic
        replyCidsToPersist.sort((a, b) => (repliesToMarkAsRead[a].timestamp || 0) - (repliesToMarkAsRead[b].timestamp || 0));
        const persistedReplies = {};
        try {
            for (const replyCid of replyCidsToPersist) {
                yield accountsDatabase.addAccountCommentReply(account.id, repliesToMarkAsRead[replyCid], "read");
                persistedReplies[replyCid] = repliesToMarkAsRead[replyCid];
            }
        }
        finally {
            if (Object.keys(persistedReplies).length > 0 || hasStaleDeletedReplies) {
                log("accountsActions.markNotificationsAsRead", {
                    accountId: account.id,
                    replyCount: Object.keys(persistedReplies).length,
                });
                mergeReplyNotifications(account.id, persistedReplies, persistedDeletedNotifications);
            }
        }
    }), { rejectIfBlocked: true });
});
const setNotificationReadState = (account, notificationCid, markedAsRead, actionName, notificationType, timestamp) => __awaiter(void 0, void 0, void 0, function* () {
    assert(typeof (account === null || account === void 0 ? void 0 : account.id) === "string", `accountsStore.${actionName} invalid account argument '${account}'`);
    assert(typeof notificationCid === "string" && notificationCid.length > 0, `accountsStore.${actionName} invalid notificationCid argument '${notificationCid}'`);
    yield queueAccountNotificationsMutation(account.id, () => __awaiter(void 0, void 0, void 0, function* () {
        var _a, _b, _c;
        const { accountsCommentsReplies, accountsDeletedNotifications } = accountsStore.getState();
        if (notificationType) {
            const notificationKey = getModerationNotificationKey(notificationType, notificationCid);
            if ((_a = accountsDeletedNotifications[account.id]) === null || _a === void 0 ? void 0 : _a[notificationKey]) {
                return;
            }
            if (yield accountsDatabase.isAccountNotificationDeleted(account.id, notificationKey)) {
                addDeletedNotificationsToStore(account.id, [notificationKey]);
                return;
            }
            yield setModerationNotificationsReadState(account, [{ cid: notificationCid, type: notificationType, timestamp }], markedAsRead);
            return;
        }
        const reply = (_b = accountsCommentsReplies[account.id]) === null || _b === void 0 ? void 0 : _b[notificationCid];
        if (!reply ||
            ((_c = accountsDeletedNotifications[account.id]) === null || _c === void 0 ? void 0 : _c[notificationCid]) ||
            reply.markedAsRead === markedAsRead) {
            return;
        }
        if (yield accountsDatabase.isAccountNotificationDeleted(account.id, notificationCid)) {
            accountsStore.setState(({ accountsCommentsReplies, accountsDeletedNotifications }) => {
                if (!accountsCommentsReplies[account.id]) {
                    return {};
                }
                const nextReplies = Object.assign({}, accountsCommentsReplies[account.id]);
                delete nextReplies[notificationCid];
                return {
                    accountsCommentsReplies: Object.assign(Object.assign({}, accountsCommentsReplies), { [account.id]: nextReplies }),
                    accountsDeletedNotifications: Object.assign(Object.assign({}, accountsDeletedNotifications), { [account.id]: Object.assign(Object.assign({}, accountsDeletedNotifications[account.id]), { [notificationCid]: true }) }),
                };
            });
            return;
        }
        const updatedReply = Object.assign(Object.assign({}, reply), { markedAsRead });
        yield accountsDatabase.addAccountCommentReply(account.id, updatedReply, "read");
        log(`accountsActions.${actionName}`, { accountId: account.id, notificationCid });
        accountsStore.setState(({ accountsCommentsReplies }) => {
            if (!accountsCommentsReplies[account.id]) {
                return {};
            }
            return {
                accountsCommentsReplies: Object.assign(Object.assign({}, accountsCommentsReplies), { [account.id]: Object.assign(Object.assign({}, accountsCommentsReplies[account.id]), { [notificationCid]: updatedReply }) }),
            };
        });
    }), { rejectIfBlocked: true });
});
// internal accounts action: mark a single notification as read, a moderation notification is
// identified by its type and the cid of the account's comment
export const markNotificationAsRead = (account, notificationCid, notificationType, timestamp) => __awaiter(void 0, void 0, void 0, function* () {
    return setNotificationReadState(account, notificationCid, true, "markNotificationAsRead", notificationType, timestamp);
});
// internal accounts action: mark a single notification as unread
export const markNotificationAsUnread = (account, notificationCid, notificationType, timestamp) => __awaiter(void 0, void 0, void 0, function* () {
    return setNotificationReadState(account, notificationCid, false, "markNotificationAsUnread", notificationType, timestamp);
});
// internal accounts action: delete a single notification locally without affecting the protocol comment
export const deleteNotification = (account, notificationCid, notificationType, timestamp) => __awaiter(void 0, void 0, void 0, function* () {
    assert(typeof (account === null || account === void 0 ? void 0 : account.id) === "string", `accountsStore.deleteNotification invalid account argument '${account}'`);
    assert(typeof notificationCid === "string" && notificationCid.length > 0, `accountsStore.deleteNotification invalid notificationCid argument '${notificationCid}'`);
    yield queueAccountNotificationsMutation(account.id, () => __awaiter(void 0, void 0, void 0, function* () {
        var _a, _b, _c, _d, _e;
        const { accountsCommentsReplies, accountsDeletedNotifications } = accountsStore.getState();
        if (notificationType) {
            const notificationKey = getModerationNotificationKey(notificationType, notificationCid);
            const index = getAccountCommentIndexByCid(account.id, notificationCid);
            const accountComment = index === undefined
                ? undefined
                : (_a = accountsStore.getState().accountsComments[account.id]) === null || _a === void 0 ? void 0 : _a[index];
            const event = (_b = accountComment === null || accountComment === void 0 ? void 0 : accountComment.moderationNotifications) === null || _b === void 0 ? void 0 : _b[notificationType];
            if (index === undefined ||
                !event ||
                (timestamp !== undefined && timestamp !== event.timestamp) ||
                ((_c = accountsDeletedNotifications[account.id]) === null || _c === void 0 ? void 0 : _c[notificationKey])) {
                return;
            }
            const deleted = yield accountsDatabase.deleteModerationNotification(account.id, index, notificationCid, notificationType, event.timestamp);
            if (!deleted)
                return;
            log("accountsActions.deleteNotification", {
                accountId: account.id,
                notificationCid,
                notificationType,
            });
            addDeletedNotificationsToStore(account.id, [notificationKey]);
            return;
        }
        const reply = (_d = accountsCommentsReplies[account.id]) === null || _d === void 0 ? void 0 : _d[notificationCid];
        if (!reply || ((_e = accountsDeletedNotifications[account.id]) === null || _e === void 0 ? void 0 : _e[notificationCid])) {
            return;
        }
        // Persist the durable deletion marker first (rejects on storage failure so we never hide
        // a notification that failed to persist), then remove the cached reply payload best-effort.
        yield accountsDatabase.addAccountDeletedNotification(account.id, notificationCid);
        try {
            yield accountsDatabase.removeAccountCommentReply(account.id, notificationCid);
        }
        catch (error) {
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
            const nextAccountCommentsReplies = Object.assign({}, accountsCommentsReplies[account.id]);
            delete nextAccountCommentsReplies[notificationCid];
            return {
                accountsCommentsReplies: Object.assign(Object.assign({}, accountsCommentsReplies), { [account.id]: nextAccountCommentsReplies }),
                accountsDeletedNotifications: Object.assign(Object.assign({}, accountsDeletedNotifications), { [account.id]: Object.assign(Object.assign({}, accountsDeletedNotifications[account.id]), { [notificationCid]: true }) }),
            };
        });
    }), { rejectIfBlocked: true });
});
// internal accounts action: delete all notifications locally without affecting protocol comments
export const deleteAllNotifications = (account) => __awaiter(void 0, void 0, void 0, function* () {
    assert(typeof (account === null || account === void 0 ? void 0 : account.id) === "string", `accountsStore.deleteAllNotifications invalid account argument '${account}'`);
    yield queueAccountNotificationsMutation(account.id, () => __awaiter(void 0, void 0, void 0, function* () {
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
        const moderationToDelete = getModerationNotificationTargets(account.id, currentDeletedNotifications);
        if (moderationToDelete.length > 0) {
            const persistedModerationNotificationKeys = [];
            try {
                for (const { index, cid, type, timestamp } of moderationToDelete) {
                    const key = yield accountsDatabase.deleteModerationNotification(account.id, index, cid, type, timestamp);
                    if (key)
                        persistedModerationNotificationKeys.push(key);
                }
            }
            finally {
                addDeletedNotificationsToStore(account.id, persistedModerationNotificationKeys);
            }
        }
        if (replyCidsToDelete.length === 0) {
            return;
        }
        replyCidsToDelete.sort((a, b) => { var _a, _b; return (((_a = accountCommentsReplies[a]) === null || _a === void 0 ? void 0 : _a.timestamp) || 0) - (((_b = accountCommentsReplies[b]) === null || _b === void 0 ? void 0 : _b.timestamp) || 0); });
        const persistedDeletedCids = [];
        try {
            for (const replyCid of replyCidsToDelete) {
                yield accountsDatabase.addAccountDeletedNotification(account.id, replyCid);
                persistedDeletedCids.push(replyCid);
                try {
                    yield accountsDatabase.removeAccountCommentReply(account.id, replyCid);
                }
                catch (error) {
                    log.trace("accountsActions.deleteAllNotifications removeAccountCommentReply error", {
                        accountId: account.id,
                        replyCid,
                        error,
                    });
                }
            }
        }
        finally {
            if (persistedDeletedCids.length > 0) {
                log("accountsActions.deleteAllNotifications", {
                    accountId: account.id,
                    deletedReplyCids: persistedDeletedCids,
                });
                accountsStore.setState(({ accountsCommentsReplies, accountsDeletedNotifications }) => {
                    if (!accountsCommentsReplies[account.id]) {
                        return {};
                    }
                    const nextAccountCommentsReplies = Object.assign({}, accountsCommentsReplies[account.id]);
                    const nextAccountDeletedNotifications = Object.assign({}, accountsDeletedNotifications[account.id]);
                    for (const replyCid of persistedDeletedCids) {
                        delete nextAccountCommentsReplies[replyCid];
                        nextAccountDeletedNotifications[replyCid] = true;
                    }
                    return {
                        accountsCommentsReplies: Object.assign(Object.assign({}, accountsCommentsReplies), { [account.id]: nextAccountCommentsReplies }),
                        accountsDeletedNotifications: Object.assign(Object.assign({}, accountsDeletedNotifications), { [account.id]: nextAccountDeletedNotifications }),
                    };
                });
            }
        }
    }), { rejectIfBlocked: true });
});
const pendingRoleUpdates = new Map();
export const cancelPendingRoleUpdate = (accountId, address) => {
    var _a;
    (_a = pendingRoleUpdates.get(address)) === null || _a === void 0 ? void 0 : _a.delete(accountId);
};
export const addCommunityRoleToAccountsCommunities = (community) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    if (!community)
        return;
    const { accounts } = accountsStore.getState();
    assert(accounts, "can't use accountsStore.accountActions before initialized");
    const address = community.address;
    // A newer update supersedes pending lookups, but it may see a role that only exists
    // in memory. Carry those account IDs forward so the latest update finishes the save.
    const previous = pendingRoleUpdates.get(address);
    const pending = new Map();
    for (const id of Object.keys(accounts))
        pending.set(id, (_a = previous === null || previous === void 0 ? void 0 : previous.get(id)) !== null && _a !== void 0 ? _a : "resolving");
    pendingRoleUpdates.set(address, pending);
    const isPending = (accountId) => pendingRoleUpdates.get(address) === pending && pending.has(accountId);
    const storedCommunity = findLoadedCommentCommunity({ communityAddress: address }, communitiesStore.getState().communities);
    const roles = yield Promise.all(Object.values(accounts).map((account) => __awaiter(void 0, void 0, void 0, function* () {
        return ({
            account,
            role: yield resolveAccountRole(account, community),
        });
    })));
    if (pendingRoleUpdates.get(address) !== pending)
        return;
    if (storedCommunity &&
        !findLoadedCommentCommunity({ communityAddress: address }, communitiesStore.getState().communities)) {
        pendingRoleUpdates.delete(address);
        return;
    }
    const sameIdentity = (a, b) => { var _a, _b, _c, _d; return ((_a = a.author) === null || _a === void 0 ? void 0 : _a.name) === ((_b = b.author) === null || _b === void 0 ? void 0 : _b.name) && ((_c = a.author) === null || _c === void 0 ? void 0 : _c.publicKey) === ((_d = b.author) === null || _d === void 0 ? void 0 : _d.publicKey); };
    const writes = [];
    const persistRole = (_a) => __awaiter(void 0, [_a], void 0, function* ({ account, role }) {
        // Recheck the durable identity inside the transaction. Only resolve a different
        // name outside the transaction, then compare again before committing the role.
        while (isPending(account.id)) {
            const stored = yield accountsDatabase.updateAccount(account.id, (current) => {
                if (!isPending(account.id) || !sameIdentity(account, current))
                    return;
                const communities = Object.assign({}, current.communities);
                if (role)
                    communities[address] = Object.assign(Object.assign({}, communities[address]), { role });
                else
                    delete communities[address];
                return Object.assign(Object.assign({}, current), { communities });
            });
            if (!stored || sameIdentity(account, stored) || !isPending(account.id))
                return;
            account = Object.assign(Object.assign({}, stored), { pkc: account.pkc });
            role = yield resolveAccountRole(account, community);
        }
    });
    accountsStore.setState((state) => {
        var _a;
        const nextAccounts = Object.assign({}, state.accounts);
        let changed = false;
        for (const { account, role } of roles) {
            const current = state.accounts[account.id];
            if (!current || !isPending(account.id) || !sameIdentity(current, account))
                continue;
            const previous = current.communities[address];
            const roleChanged = role ? ((_a = previous === null || previous === void 0 ? void 0 : previous.role) === null || _a === void 0 ? void 0 : _a.role) !== role.role : !!previous;
            if (roleChanged) {
                const communities = Object.assign({}, current.communities);
                if (role)
                    communities[address] = Object.assign(Object.assign({}, previous), { role });
                else
                    delete communities[address];
                changed = true;
                nextAccounts[account.id] = Object.assign(Object.assign({}, current), { communities });
                pending.set(account.id, "saving");
            }
            if (pending.get(account.id) !== "saving")
                continue;
            writes.push(persistRole({ account, role }).catch((error) => log.error("saving account community role failed", {
                accountId: account.id,
                errorCode: getLogErrorCode(error),
            })));
        }
        return changed ? { accounts: nextAccounts } : state;
    });
    yield Promise.all(writes);
    if (pendingRoleUpdates.get(address) === pending)
        pendingRoleUpdates.delete(address);
});
//# sourceMappingURL=accounts-actions-internal.js.map