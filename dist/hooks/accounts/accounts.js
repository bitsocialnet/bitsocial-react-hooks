var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { pendingExpirySeconds } from "../../stores/accounts/publish-with-recovery.js";
import { isClientRetired, retainClient } from "../../stores/accounts/client-lifecycle.js";
import { getLogErrorCode } from "../../lib/log-tags.js";
import { useCallback, useMemo, useState, useEffect } from "react";
import isEqual from "../../lib/is-equal.js";
import useAccountsStore from "../../stores/accounts/index.js";
import useCommunitiesStore from "../../stores/communities/index.js";
import Logger from "@pkcprotocol/pkc-logger";
const log = Logger({ namespace: "bitsocial-react-hooks:accounts:hooks" });
import assert from "../../lib/assert.js";
import { useListCommunities, useCommunities } from "../communities.js";
import { useAccountsWithCalculatedProperties, getAccountId, getUnreadNotificationCount, useAccountWithKarma, useCalculatedNotifications, } from "./utils.js";
import { COMMENT_MODERATION_AUTHOR_SUMMARY_KEY, compactStoredOriginalComment, getAccountEditPropertySummary, addShortCommunityAddressToAccountPublication, isModerationNotificationType, } from "../../stores/accounts/utils.js";
import { addCommentModeration } from "../../lib/utils/comment-moderation.js";
import { isCommentBySigner, useSignerKeyStore } from "../../lib/comment-signer.js";
import useInterval from "../utils/use-interval.js";
import PkcJs from "../../lib/pkc-js/index.js";
const getCommentEditPropertyValue = (comment, propertyName) => {
    var _a, _b;
    if (propertyName !== COMMENT_MODERATION_AUTHOR_SUMMARY_KEY) {
        return comment === null || comment === void 0 ? void 0 : comment[propertyName];
    }
    const commentModeration = comment === null || comment === void 0 ? void 0 : comment.commentModeration;
    if (commentModeration &&
        typeof commentModeration === "object" &&
        Object.prototype.hasOwnProperty.call(commentModeration, "author")) {
        return commentModeration.author;
    }
    return ((_b = (_a = comment === null || comment === void 0 ? void 0 : comment.author) === null || _a === void 0 ? void 0 : _a.community) === null || _b === void 0 ? void 0 : _b.banExpiresAt) !== undefined
        ? { banExpiresAt: comment.author.community.banExpiresAt }
        : undefined;
};
// A commentModeration.author.banExpiresAt of 0 only removes the ban mark (authorBanExpiresAt) from the comment it
// is published on (pkc-js 0.0.158+), so it is applied once that comment has no mark
const isCommentEditPropertyApplied = (comment, propertyName, value) => propertyName === COMMENT_MODERATION_AUTHOR_SUMMARY_KEY && (value === null || value === void 0 ? void 0 : value.banExpiresAt) === 0
    ? (comment === null || comment === void 0 ? void 0 : comment.authorBanExpiresAt) === undefined
    : isEqual(getCommentEditPropertyValue(comment, propertyName), value);
const applyEditedCommentProperty = (comment, propertyName, value) => {
    if (propertyName !== COMMENT_MODERATION_AUTHOR_SUMMARY_KEY) {
        comment[propertyName] = value;
        return;
    }
    comment.commentModeration = comment.commentModeration ? Object.assign({}, comment.commentModeration) : {};
    if (value === undefined) {
        delete comment.commentModeration.author;
    }
    else {
        comment.commentModeration.author = value;
    }
    // 0 removes this comment's ban mark and leaves the author's ban as it is
    if ((value === null || value === void 0 ? void 0 : value.banExpiresAt) === 0) {
        delete comment.authorBanExpiresAt;
        return;
    }
    comment.author = comment.author ? Object.assign({}, comment.author) : {};
    comment.author.community = comment.author.community ? Object.assign({}, comment.author.community) : {};
    if ((value === null || value === void 0 ? void 0 : value.banExpiresAt) === undefined) {
        delete comment.author.community.banExpiresAt;
    }
    else {
        comment.author.community.banExpiresAt = value.banExpiresAt;
    }
    // pkc-js marks the comment a ban was published on with authorBanExpiresAt, and keeps the mark after an unban
    if (typeof (value === null || value === void 0 ? void 0 : value.banExpiresAt) === "number" && value.banExpiresAt > 0) {
        comment.authorBanExpiresAt = value.banExpiresAt;
    }
};
/**
 * @param accountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, return
 * the active account id.
 */
export function useAccountId(accountName) {
    return useAccountsStore((state) => getAccountId(state, accountName));
}
/**
 * @param accountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, return
 * the active account.
 */
export function useAccount(options) {
    assert(!options || typeof options === "object", `useAccount options argument '${options}' not an object`);
    const { accountName } = options || {};
    // get state
    const accountId = useAccountId(accountName);
    const accountStore = useAccountsStore((state) => state.accounts[accountId || ""]);
    const accountComments = useAccountsStore((state) => state.accountsComments[accountId || ""]);
    // An inbox change with the same unread count doesn't change the account.
    const unreadNotificationCount = useAccountsStore((state) => {
        const id = accountId || "";
        return getUnreadNotificationCount(state.accounts[id], state.accountsCommentsReplies[id], state.accountsDeletedNotifications[id], state.accountsComments[id]);
    });
    const account = useAccountWithKarma(accountStore, accountComments, unreadNotificationCount);
    log("useAccount", { accountId, accountName });
    // Preserve the existing public signature while accounts initialize.
    return account;
}
/**
 * Return all accounts in the order of `accountsStore.accountIds`. To reorder, use `accountsActions.setAccountsOrder(accountNames)`.
 */
export function useAccounts() {
    const accountIds = useAccountsStore((state) => state.accountIds);
    const accountsStore = useAccountsStore((state) => state.accounts);
    const accountsComments = useAccountsStore((state) => state.accountsComments);
    const accountsCommentsReplies = useAccountsStore((state) => state.accountsCommentsReplies);
    const accountsDeletedNotifications = useAccountsStore((state) => state.accountsDeletedNotifications);
    const accounts = useAccountsWithCalculatedProperties(accountsStore, accountsComments, accountsCommentsReplies, accountsDeletedNotifications);
    const accountsArray = useMemo(() => {
        const accountsArray = [];
        if ((accountIds === null || accountIds === void 0 ? void 0 : accountIds.length) && accounts) {
            for (const accountId of accountIds) {
                accountsArray.push(accounts[accountId]);
            }
        }
        return accountsArray;
    }, [accounts, accountIds]);
    log("useAccounts", { accountIds });
    const state = (accountsArray === null || accountsArray === void 0 ? void 0 : accountsArray.length) ? "succeeded" : "initializing";
    return useMemo(() => ({
        accounts: accountsArray,
        state,
        error: undefined,
        errors: [],
    }), [accountsArray, state]);
}
/**
 * Returns all communities where the account is a creator or moderator
 */
export function useAccountCommunities(options) {
    assert(!options || typeof options === "object", `useAccountCommunities options argument '${options}' not an object`);
    const opts = options !== null && options !== void 0 ? options : {};
    const { accountName, onlyIfCached } = opts;
    const accountId = useAccountId(accountName);
    const accountIdKey = accountId || "";
    const accountsStoreAccountCommunities = useAccountsStore((state) => { var _a; return (_a = state.accounts[accountIdKey]) === null || _a === void 0 ? void 0 : _a.communities; });
    const ownerCommunityAddresses = useListCommunities(accountName);
    const uniqueCommunityAddresses = useMemo(() => [
        ...new Set([
            ...ownerCommunityAddresses,
            ...Object.keys(accountsStoreAccountCommunities || {}),
        ]),
    ].sort(), [accountsStoreAccountCommunities, ownerCommunityAddresses]);
    // fetch all community data
    const { communities: communitiesArray, state: communitiesState, error: communitiesError, errors: communitiesErrors, } = useCommunities({
        communities: uniqueCommunityAddresses.map((communityAddress) => ({ name: communityAddress })),
        accountName,
        onlyIfCached,
    });
    const communityFetchErrors = useCommunitiesStore((state) => uniqueCommunityAddresses.flatMap((communityAddress) => state.errors[communityAddress] || []));
    const accountCommunities = useMemo(() => {
        const ownerAddresses = new Set(ownerCommunityAddresses);
        return Object.fromEntries(uniqueCommunityAddresses.map((address, i) => [
            address,
            Object.assign(Object.assign(Object.assign(Object.assign({}, communitiesArray[i]), accountsStoreAccountCommunities === null || accountsStoreAccountCommunities === void 0 ? void 0 : accountsStoreAccountCommunities[address]), (ownerAddresses.has(address) ? { role: { role: "owner" } } : {})), { address }),
        ]));
    }, [
        accountsStoreAccountCommunities,
        ownerCommunityAddresses,
        communitiesArray,
        uniqueCommunityAddresses,
    ]);
    if (accountId) {
        log("useAccountCommunities", { communityCount: Object.keys(accountCommunities).length });
    }
    const pendingAccountCommunities = Object.values(accountCommunities).some((community) => (community === null || community === void 0 ? void 0 : community.address) && !(community === null || community === void 0 ? void 0 : community.updatedAt));
    const errors = communityFetchErrors.length ? communityFetchErrors : communitiesErrors;
    const error = communitiesError || errors[errors.length - 1];
    const state = !accountId
        ? "initializing"
        : error
            ? "failed"
            : pendingAccountCommunities
                ? "fetching-ipns"
                : communitiesState;
    return useMemo(() => ({
        accountCommunities,
        state,
        error,
        errors,
    }), [accountCommunities, state, error, errors]);
}
const EMPTY_NOTIFICATION_ERRORS = [];
// Passing markAsRead directly as an event handler (e.g. `<button onClick={markAsRead}>`)
// delivers a DOM Event (possibly from another realm/iframe) or React SyntheticEvent.
// Treat those like a zero-argument mark-all call.
const isUiEvent = (value) => {
    if (!value || typeof value !== "object") {
        return false;
    }
    if (typeof Event !== "undefined" && value instanceof Event) {
        return true;
    }
    const candidate = value;
    // Cross-realm native DOM Event (e.g. click inside a same-origin iframe)
    if (/^\[object .*Event\]$/.test(Object.prototype.toString.call(value)) &&
        typeof candidate.preventDefault === "function" &&
        typeof candidate.type === "string" &&
        typeof candidate.isTrusted === "boolean") {
        return true;
    }
    if (typeof candidate.cid === "string") {
        return false;
    }
    return (typeof candidate.preventDefault === "function" &&
        typeof candidate.stopPropagation === "function" &&
        typeof candidate.isDefaultPrevented === "function" &&
        typeof candidate.isPropagationStopped === "function" &&
        typeof candidate.nativeEvent === "object" &&
        candidate.nativeEvent !== null);
};
// a notification cid string is a reply notification's cid, a moderation notification must be
// passed as the notification object because it has the cid of the account's own comment
const assertNotificationTarget = (notification, actionName) => {
    if (typeof notification === "string") {
        assert(notification.length > 0, `useNotifications.${actionName} notification argument is an empty string`);
        return { notificationCid: notification };
    }
    if (notification &&
        typeof notification === "object" &&
        typeof notification.cid === "string" &&
        notification.cid.length > 0) {
        const { cid, type, timestamp } = notification;
        return isModerationNotificationType(type)
            ? {
                notificationCid: cid,
                notificationType: type,
                timestamp: typeof timestamp === "number" ? timestamp : undefined,
            }
            : { notificationCid: cid };
    }
    throw Error(`useNotifications.${actionName} invalid notification argument '${notification}', expected a notification object with a cid or a notification cid string`);
};
/**
 * Returns an account's notifications in an array along with actions to mark notifications read or
 * unread and remove them locally from the account's inbox. Unread notifications have
 * `markedAsRead: false`. Each notification has a `type`: 'reply' (the reply comment), or
 * 'commentApproved', 'commentDisapproved' or 'commentRemoved' when mods review one of the account's
 * comments (the account comment is in `comment`, the mod's reason in `reason`).
 *
 * @param accountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, return
 * the active account's notifications.
 */
export function useNotifications(options) {
    assert(!options || typeof options === "object", `useNotifications options argument '${options}' not an object`);
    const { accountName, onError } = options || {};
    // get state
    const accountId = useAccountId(accountName);
    const account = useAccountsStore((state) => state.accounts[accountId || ""]);
    const accountCommentsReplies = useAccountsStore((state) => state.accountsCommentsReplies[accountId || ""]);
    const accountDeletedNotifications = useAccountsStore((state) => state.accountsDeletedNotifications[accountId || ""]);
    const accountComments = useAccountsStore((state) => state.accountsComments[accountId || ""]);
    const accountsActionsInternal = useAccountsStore((state) => state.accountsActionsInternal);
    const notifications = useCalculatedNotifications(account, accountCommentsReplies, accountDeletedNotifications, accountComments);
    const errorAccountKey = accountId ? `id:${accountId}` : `name:${accountName || ""}`;
    const [errorsByAccountKey, setErrorsByAccountKey] = useState({});
    const errors = errorsByAccountKey[errorAccountKey] || EMPTY_NOTIFICATION_ERRORS;
    const recordError = useCallback((targetAccountKey, error) => {
        setErrorsByAccountKey((current) => (Object.assign(Object.assign({}, current), { [targetAccountKey]: [...(current[targetAccountKey] || []), error] })));
    }, []);
    const markAsRead = useCallback((notification) => __awaiter(this, void 0, void 0, function* () {
        const actionAccountKey = errorAccountKey;
        try {
            if (!account) {
                throw Error("useNotifications cannot mark as read accounts not initalized yet");
            }
            if (notification === undefined || isUiEvent(notification)) {
                yield accountsActionsInternal.markNotificationsAsRead(account);
            }
            else {
                const { notificationCid, notificationType, timestamp } = assertNotificationTarget(notification, "markAsRead");
                yield accountsActionsInternal.markNotificationAsRead(account, notificationCid, notificationType, timestamp);
            }
        }
        catch (e) {
            recordError(actionAccountKey, e);
            onError === null || onError === void 0 ? void 0 : onError(e);
        }
    }), [account, accountsActionsInternal, errorAccountKey, onError, recordError]);
    const markAsUnread = useCallback((notification) => __awaiter(this, void 0, void 0, function* () {
        const actionAccountKey = errorAccountKey;
        try {
            if (!account) {
                throw Error("useNotifications cannot mark as unread, account not initialized yet");
            }
            const { notificationCid, notificationType, timestamp } = assertNotificationTarget(notification, "markAsUnread");
            yield accountsActionsInternal.markNotificationAsUnread(account, notificationCid, notificationType, timestamp);
        }
        catch (e) {
            recordError(actionAccountKey, e);
            onError === null || onError === void 0 ? void 0 : onError(e);
        }
    }), [account, accountsActionsInternal, errorAccountKey, onError, recordError]);
    const deleteNotification = useCallback((notification) => __awaiter(this, void 0, void 0, function* () {
        const actionAccountKey = errorAccountKey;
        try {
            if (!account) {
                throw Error("useNotifications cannot delete notification, account not initialized yet");
            }
            const { notificationCid, notificationType, timestamp } = assertNotificationTarget(notification, "deleteNotification");
            yield accountsActionsInternal.deleteNotification(account, notificationCid, notificationType, timestamp);
        }
        catch (e) {
            recordError(actionAccountKey, e);
            onError === null || onError === void 0 ? void 0 : onError(e);
        }
    }), [account, accountsActionsInternal, errorAccountKey, onError, recordError]);
    const deleteAllNotifications = useCallback(() => __awaiter(this, void 0, void 0, function* () {
        const actionAccountKey = errorAccountKey;
        try {
            if (!account) {
                throw Error("useNotifications cannot delete all notifications, account not initialized yet");
            }
            yield accountsActionsInternal.deleteAllNotifications(account);
        }
        catch (e) {
            recordError(actionAccountKey, e);
            onError === null || onError === void 0 ? void 0 : onError(e);
        }
    }), [account, accountsActionsInternal, errorAccountKey, onError, recordError]);
    if (account) {
        log("useNotifications", { notificationCount: notifications.length });
    }
    const state = accountId ? "succeeded" : "initializing";
    return useMemo(() => ({
        notifications,
        markAsRead,
        markAsUnread,
        deleteNotification,
        deleteAllNotifications,
        state,
        error: errors[errors.length - 1],
        errors,
    }), [
        notifications,
        markAsRead,
        markAsUnread,
        deleteNotification,
        deleteAllNotifications,
        state,
        errors,
    ]);
}
/** Calls onTime once Date.now() reaches time (in seconds), for states derived from the clock. */
const useTimeoutAt = (time, onTime) => {
    useEffect(() => {
        if (time === undefined)
            return;
        const timeout = setTimeout(onTime, Math.max(time * 1000 - Date.now(), 0));
        return () => clearTimeout(timeout);
    }, [time]);
};
const getAccountCommentsStates = (accountComments) => {
    // Without a cid, the account comment is still a local pending publish. It failed once its
    // publication stopped with `publishingState === "failed"`, or stopped without succeeding after a
    // publish error. pkc-js also emits errors it recovers from, while the publication keeps
    // publishing, so a recorded error alone does not make it failed. A final error that pkc-js left
    // publishing, like a rejected publish(), is recorded with state "stopped". A succeeded comment
    // normally has no cid only until its cid is saved. A duplicate-only replay verdict confirms
    // acceptance even when the community returned no cid.
    const now = Math.round(Date.now() / 1000);
    const expiryTime = now - pendingExpirySeconds;
    const states = [];
    for (const accountComment of accountComments) {
        let state = "succeeded";
        if (!accountComment.cid) {
            const ac = accountComment;
            const hasPublishError = ac.error != null || (Array.isArray(ac.errors) && ac.errors.length > 0);
            const resolvedPublishFailed = ac.state === "stopped" &&
                (ac.publishingState === "failed" ||
                    (hasPublishError && ac.publishingState !== "succeeded"));
            if (ac.publishingState === "already-published") {
                state = "succeeded";
            }
            else if (ac.publishingState === "unconfirmed") {
                state = "unconfirmed";
            }
            else if (ac.publishingState === "cancellation-pending") {
                // A recoverable error before cancellation is not a durable failure.
                state = "pending";
            }
            else if (resolvedPublishFailed) {
                state = "failed";
            }
            else if (accountComment.timestamp > expiryTime) {
                state = "pending";
            }
            else {
                state = "failed";
            }
        }
        states.push(state);
    }
    return states;
};
export const haveAccountCommentStatesChanged = (nextStates, previousStates) => nextStates.toString() !== previousStates.toString();
const getAccountHistorySortType = (sortType, order) => {
    if (sortType === "new" || sortType === "old") {
        return sortType;
    }
    return order === "desc" ? "new" : "old";
};
const getAccountCommentWithAccountAuthor = (accountComment, account, accountId) => {
    var _a;
    const accountAuthor = account === null || account === void 0 ? void 0 : account.author;
    if (!accountId ||
        accountComment.accountId !== accountId ||
        !(accountAuthor === null || accountAuthor === void 0 ? void 0 : accountAuthor.address) ||
        ((_a = accountComment.author) === null || _a === void 0 ? void 0 : _a.address) ||
        // a pseudonymous community published the comment under an alias, never the account identity
        accountComment.pseudonymityMode) {
        return accountComment;
    }
    const accountShortAddress = accountAuthor.shortAddress || PkcJs.PKC.getShortAddress({ address: accountAuthor.address });
    return Object.assign(Object.assign({}, accountComment), { author: Object.assign(Object.assign(Object.assign(Object.assign({}, accountAuthor), accountComment.author), { address: accountAuthor.address }), (accountShortAddress ? { shortAddress: accountShortAddress } : {})) });
};
export function useAccountComments(options) {
    assert(!options || typeof options === "object", `useAccountComments options argument '${options}' not an object`);
    const { accountName, filter, commentCid, commentIndices, communityAddress, parentCid, newerThan, page, pageSize, sortType, order, } = options || {};
    assert(!filter || typeof filter === "function", `useAccountComments options.filter argument '${filter}' not an function`);
    const accountId = useAccountId(accountName);
    const accountCommentsIndexes = useAccountsStore((state) => state.accountsCommentsIndexes[accountId || ""]);
    const commentCidToAccountComment = useAccountsStore((state) => state.commentCidsToAccountsComments[commentCid || ""]);
    const account = useAccountsStore((state) => state.accounts[accountId || ""]);
    const accountComments = useAccountsStore((state) => state.accountsComments[accountId || ""]);
    const [accountCommentStates, setAccountCommentStates] = useState([]);
    const accountHistorySortType = getAccountHistorySortType(sortType, order);
    const filteredAccountComments = useMemo(() => {
        var _a, _b;
        if (!accountComments) {
            return [];
        }
        let scopedAccountComments = accountComments;
        if (Array.isArray(commentIndices) && commentIndices.length > 0) {
            const normalizedCommentIndices = commentIndices
                .map((commentIndex) => Number(commentIndex))
                .filter((commentIndex) => Number.isInteger(commentIndex) && commentIndex >= 0);
            scopedAccountComments = normalizedCommentIndices
                .map((commentIndex) => accountComments[commentIndex])
                .filter(Boolean);
        }
        else if (commentCid) {
            const mappedIndex = (commentCidToAccountComment === null || commentCidToAccountComment === void 0 ? void 0 : commentCidToAccountComment.accountId) === accountId
                ? commentCidToAccountComment.accountCommentIndex
                : undefined;
            scopedAccountComments =
                typeof mappedIndex === "number" ? [accountComments[mappedIndex]].filter(Boolean) : [];
        }
        else if (parentCid) {
            const parentIndexes = (_a = accountCommentsIndexes === null || accountCommentsIndexes === void 0 ? void 0 : accountCommentsIndexes.byParentCid) === null || _a === void 0 ? void 0 : _a[parentCid];
            scopedAccountComments = (parentIndexes === null || parentIndexes === void 0 ? void 0 : parentIndexes.length)
                ? parentIndexes.map((index) => accountComments[index]).filter(Boolean)
                : accountComments.filter((accountComment) => accountComment.parentCid === parentCid);
        }
        else if (communityAddress) {
            const communityIndexes = (_b = accountCommentsIndexes === null || accountCommentsIndexes === void 0 ? void 0 : accountCommentsIndexes.byCommunityAddress) === null || _b === void 0 ? void 0 : _b[communityAddress];
            scopedAccountComments = (communityIndexes === null || communityIndexes === void 0 ? void 0 : communityIndexes.length)
                ? communityIndexes.map((index) => accountComments[index]).filter(Boolean)
                : accountComments.filter((accountComment) => accountComment.communityAddress === communityAddress);
        }
        if (typeof newerThan === "number") {
            const newerThanTimestamp = newerThan === Infinity ? 0 : Math.floor(Date.now() / 1000) - newerThan;
            scopedAccountComments = scopedAccountComments.filter((accountComment) => accountComment.timestamp > newerThanTimestamp);
        }
        if (filter) {
            scopedAccountComments = scopedAccountComments.filter(filter);
        }
        // comments merged from a backup of the account are appended after newer ones, so the history
        // is ordered by time; the sort is stable, so comments with the same timestamp keep their order
        if (!(Array.isArray(commentIndices) && commentIndices.length > 0)) {
            scopedAccountComments = [...scopedAccountComments].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
        }
        if (accountHistorySortType === "new") {
            scopedAccountComments = [...scopedAccountComments].reverse();
        }
        if (typeof pageSize === "number" && pageSize > 0) {
            const pageNumber = Math.max(page || 0, 0);
            const startIndex = pageNumber * pageSize;
            return scopedAccountComments.slice(startIndex, startIndex + pageSize);
        }
        return scopedAccountComments;
    }, [
        accountComments,
        accountCommentsIndexes,
        accountId,
        commentCid,
        commentIndices,
        commentCidToAccountComment,
        communityAddress,
        filter,
        newerThan,
        accountHistorySortType,
        page,
        pageSize,
        parentCid,
    ]);
    // Recheck periodically so the 20-minute “stale pending → failed” transition updates without other store events
    const delay = 60000;
    const immediate = false;
    useInterval(() => {
        const states = getAccountCommentsStates(filteredAccountComments);
        if (haveAccountCommentStatesChanged(states, accountCommentStates)) {
            setAccountCommentStates(states);
        }
    }, delay, immediate);
    const filteredAccountCommentsWithStates = useMemo(() => {
        const states = getAccountCommentsStates(filteredAccountComments);
        return filteredAccountComments.map((comment, i) => (Object.assign(Object.assign({}, getAccountCommentWithAccountAuthor(comment, account, accountId || undefined)), { state: states[i] })));
    }, [filteredAccountComments, accountCommentStates, account, accountId]);
    if (options) {
        log("useAccountComments", {
            accountId,
            commentCid,
            communityAddress,
            parentCid,
            page,
            pageSize,
            resultCount: filteredAccountCommentsWithStates.length,
        });
    }
    const state = accountId ? "succeeded" : "initializing";
    return useMemo(() => ({
        accountComments: filteredAccountCommentsWithStates,
        state,
        error: undefined,
        errors: [],
    }), [filteredAccountCommentsWithStates, state]);
}
/**
 * Returns an account's single comment, e.g. a pending comment they published.
 */
export function useAccountComment(options) {
    assert(!options || typeof options === "object", `useAccountComment options argument '${options}' not an object`);
    const opts = options !== null && options !== void 0 ? options : {};
    const { commentIndex, commentCid, accountName } = opts;
    const accountId = useAccountId(accountName);
    const commentCidToAccountComment = useAccountsStore((state) => state.commentCidsToAccountsComments[commentCid || ""]);
    const account = useAccountsStore((state) => state.accounts[accountId || ""]);
    const accountComments = useAccountsStore((state) => state.accountsComments[accountId || ""]);
    const normalizedCommentIndex = commentIndex === undefined ? undefined : Number(commentIndex);
    const resolvedCommentIndex = typeof normalizedCommentIndex === "number" &&
        Number.isInteger(normalizedCommentIndex) &&
        normalizedCommentIndex >= 0
        ? normalizedCommentIndex
        : commentCidToAccountComment && commentCidToAccountComment.accountId === accountId
            ? commentCidToAccountComment.accountCommentIndex
            : undefined;
    const storedAccountComment = useMemo(() => {
        if (typeof resolvedCommentIndex !== "number") {
            return undefined;
        }
        return accountComments === null || accountComments === void 0 ? void 0 : accountComments[resolvedCommentIndex];
    }, [accountComments, resolvedCommentIndex]);
    const state = storedAccountComment
        ? getAccountCommentsStates([storedAccountComment])[0]
        : "initializing";
    // rerender when a pending comment expires, even if no store update rerenders the hook
    const [, setPendingExpiryRerenders] = useState(0);
    useTimeoutAt(state === "pending" &&
        storedAccountComment &&
        storedAccountComment.publishingState !== "cancellation-pending"
        ? storedAccountComment.timestamp + pendingExpirySeconds
        : undefined, () => setPendingExpiryRerenders((rerenders) => rerenders + 1));
    return useMemo(() => {
        const accountComment = (storedAccountComment
            ? getAccountCommentWithAccountAuthor(storedAccountComment, account, accountId || undefined)
            : {});
        return Object.assign(Object.assign({}, accountComment), { state, error: accountComment.error, errors: accountComment.errors || [] });
    }, [storedAccountComment, account, accountId, state]);
}
// A pending account comment has no cid yet, only its index in the account's history. For a cid,
// commentCidsToAccountsComments names only the last account holding the comment, so the history
// is scanned only when another account holds the same cid, e.g. a backup imported next to the
// account it was exported from. A cid nobody holds costs one lookup.
const isInAccountComments = (state, accountId, comment) => {
    var _a, _b;
    if (!accountId || !comment) {
        return false;
    }
    const commentCid = comment.cid;
    if (typeof commentCid !== "string") {
        return (typeof comment.index === "number" &&
            comment.accountId === accountId &&
            ((_b = (_a = state.accountsComments[accountId]) === null || _a === void 0 ? void 0 : _a[comment.index]) === null || _b === void 0 ? void 0 : _b.accountId) === accountId);
    }
    const mapping = state.commentCidsToAccountsComments[commentCid];
    if (!mapping) {
        return false;
    }
    return (mapping.accountId === accountId ||
        (state.accountsComments[accountId] || []).some((accountComment) => (accountComment === null || accountComment === void 0 ? void 0 : accountComment.cid) === commentCid));
};
/**
 * A comment belongs to the account if it appears in its local history (including pending comments)
 * or bears its signing key. A community that re-signs a comment under an alias replaces the
 * account's signature, so recognizing that comment requires the account's history.
 * Defaults to the active account. Use this outside React to check the replies in a thread.
 *
 * Pass comments loaded through the hooks or pkc-js. Verify comments from other sources with
 * validateComment first.
 *
 * Older backups missing signer.publicKey require a lazy Ed25519 lookup. A signature match returns
 * false until the lookup loads. useIsAccountComment rerenders when it is ready.
 */
export function isAccountComment(comment, options) {
    const state = useAccountsStore.getState();
    const accountId = (options === null || options === void 0 ? void 0 : options.accountName)
        ? state.accountNamesToAccountIds[options.accountName]
        : state.activeAccountId;
    const account = state.accounts[accountId || ""];
    if (!comment || !account) {
        return false;
    }
    return (isInAccountComments(state, accountId, comment) || isCommentBySigner(comment, account.signer));
}
/**
 * Whether the account published `comment`, see isAccountComment. Rerenders when the account or
 * its history changes whether the comment is the account's.
 */
export function useIsAccountComment(options) {
    assert(!options || typeof options === "object", `useIsAccountComment options argument '${options}' not an object`);
    const { comment, accountName } = options !== null && options !== void 0 ? options : {};
    const accountId = useAccountId(accountName) || undefined;
    const signer = useAccountsStore((state) => { var _a; return (_a = state.accounts[accountId || ""]) === null || _a === void 0 ? void 0 : _a.signer; });
    const inAccountComments = useAccountsStore((state) => isInAccountComments(state, accountId, comment));
    const derivePublicKey = useSignerKeyStore((state) => state.derivePublicKey);
    return inAccountComments || isCommentBySigner(comment, signer, derivePublicKey);
}
/**
 * Returns the own user's votes stored locally, even those not yet published by the community owner.
 * Check UseAccountCommentsOptions type in types.tsx to filter them, e.g. filter = {communityAddresses: ['memes.bso']}.
 */
export function useAccountVotes(options) {
    assert(!options || typeof options === "object", `useAccountVotes options argument '${options}' not an object`);
    const opts = options !== null && options !== void 0 ? options : {};
    const { accountName, filter, vote, commentCid, communityAddress, newerThan, page, pageSize, sortType, order, } = opts;
    assert(!filter || typeof filter === "function", `useAccountVotes options.filter argument '${filter}' not an function`);
    const accountId = useAccountId(accountName);
    const accountVotes = useAccountsStore((state) => state.accountsVotes[accountId || ""]);
    const accountHistorySortType = getAccountHistorySortType(sortType, order);
    const filteredAccountVotesArray = useMemo(() => {
        let accountVotesArray = [];
        if (!accountVotes) {
            return accountVotesArray;
        }
        for (const i in accountVotes) {
            accountVotesArray.push(addShortCommunityAddressToAccountPublication(accountVotes[i]));
        }
        if (typeof vote === "number") {
            accountVotesArray = accountVotesArray.filter((accountVote) => accountVote.vote === vote);
        }
        if (commentCid) {
            accountVotesArray = accountVotesArray.filter((accountVote) => accountVote.commentCid === commentCid);
        }
        if (communityAddress) {
            accountVotesArray = accountVotesArray.filter((accountVote) => accountVote.communityAddress === communityAddress);
        }
        if (typeof newerThan === "number") {
            const newerThanTimestamp = newerThan === Infinity ? 0 : Math.floor(Date.now() / 1000) - newerThan;
            accountVotesArray = accountVotesArray.filter((accountVote) => accountVote.timestamp > newerThanTimestamp);
        }
        if (filter) {
            accountVotesArray = accountVotesArray.filter(filter);
        }
        accountVotesArray = [...accountVotesArray].sort((firstVote, secondVote) => (firstVote.timestamp || 0) - (secondVote.timestamp || 0));
        if (accountHistorySortType === "new") {
            accountVotesArray = [...accountVotesArray].reverse();
        }
        if (typeof pageSize === "number" && pageSize > 0) {
            const pageNumber = Math.max(page || 0, 0);
            const startIndex = pageNumber * pageSize;
            accountVotesArray = accountVotesArray.slice(startIndex, startIndex + pageSize);
        }
        return accountVotesArray;
    }, [
        accountVotes,
        accountHistorySortType,
        commentCid,
        communityAddress,
        filter,
        newerThan,
        page,
        pageSize,
        vote,
    ]);
    if (accountVotes && options) {
        log("useAccountVotes", {
            accountId,
            commentCid,
            communityAddress,
            page,
            pageSize,
            resultCount: filteredAccountVotesArray.length,
        });
    }
    // TODO: add failed / pending states
    const state = accountId ? "succeeded" : "initializing";
    return useMemo(() => ({
        accountVotes: filteredAccountVotesArray,
        state,
        error: undefined,
        errors: [],
    }), [filteredAccountVotesArray, state]);
}
/**
 * Returns an account's single vote on a comment, e.g. to know if you already voted on a comment.
 */
export function useAccountVote(options) {
    assert(!options || typeof options === "object", `useAccountVote options argument '${options}' not an object`);
    const opts = options !== null && options !== void 0 ? options : {};
    const { commentCid, accountName } = opts;
    const accountId = useAccountId(accountName);
    const accountIdKey = accountId || "";
    const commentCidKey = commentCid || "";
    const accountVotes = useAccountsStore((state) => state.accountsVotes[accountIdKey]);
    const accountVote = addShortCommunityAddressToAccountPublication(accountVotes === null || accountVotes === void 0 ? void 0 : accountVotes[commentCidKey]);
    const state = accountId && commentCid ? "succeeded" : "initializing";
    // TODO: add failed / pending state
    return useMemo(() => (Object.assign(Object.assign({}, accountVote), { state, error: undefined, errors: [] })), [accountVote, state]);
}
/**
 * Returns all the comment and community edits published by an account.
 */
export function useAccountEdits(options) {
    assert(!options || typeof options === "object", `useAccountEdits options argument '${options}' not an object`);
    const opts = options !== null && options !== void 0 ? options : {};
    const { filter, accountName } = opts;
    assert(!filter || typeof filter === "function", `useAccountEdits options.filter argument '${filter}' not an function`);
    const accountId = useAccountId(accountName);
    const ensureAccountEditsLoaded = useAccountsStore((state) => state.accountsActionsInternal.ensureAccountEditsLoaded);
    const accountEdits = useAccountsStore((state) => state.accountsEdits[accountId || ""]);
    const accountEditsLoaded = useAccountsStore((state) => state.accountsEditsLoaded[accountId || ""]);
    // the edit history of this account failed to load from the database
    const [loadError, setLoadError] = useState();
    // another account loads its own edits, and coming back to this one loads them again
    if (loadError && loadError.accountId !== accountId) {
        setLoadError(undefined);
    }
    useEffect(() => {
        if (!accountId || accountEditsLoaded) {
            return;
        }
        // a new load replaces the failure of the previous one
        setLoadError(undefined);
        // a load the hook moved on from, e.g. of the previous account, doesn't report its failure
        let isCurrentLoad = true;
        ensureAccountEditsLoaded(accountId).catch((error) => {
            log.error("useAccountEdits ensureAccountEditsLoaded error", { accountId, error });
            if (isCurrentLoad) {
                setLoadError({ accountId, error: error instanceof Error ? error : Error(String(error)) });
            }
        });
        return () => {
            isCurrentLoad = false;
        };
    }, [accountEditsLoaded, accountId, ensureAccountEditsLoaded]);
    const accountEditsArray = useMemo(() => {
        const accountEditsArray = [];
        for (const i in accountEdits || {}) {
            accountEditsArray.push(...accountEdits[i].map(addShortCommunityAddressToAccountPublication));
        }
        // sort by oldest first
        return accountEditsArray.sort((a, b) => a.timestamp - b.timestamp);
    }, [accountEdits]);
    const filteredAccountEditsArray = useMemo(() => {
        if (!filter) {
            return accountEditsArray;
        }
        return accountEditsArray.filter(filter);
    }, [accountEditsArray, filter]);
    // TODO: add the pending and failed publishing states of each edit, see docs/TODO.md
    const error = accountId && !accountEditsLoaded && (loadError === null || loadError === void 0 ? void 0 : loadError.accountId) === accountId
        ? loadError.error
        : undefined;
    const state = !accountId
        ? "initializing"
        : accountEditsLoaded
            ? "succeeded"
            : error
                ? "failed"
                : "initializing";
    return useMemo(() => ({
        accountEdits: filteredAccountEditsArray,
        state,
        error,
        errors: error ? [error] : [],
    }), [filteredAccountEditsArray, state, error]);
}
/**
 * Returns the comment edited (if has any edits), as well as the pending, succeeded or failed state of the edit.
 */
export function useEditedComment(options) {
    assert(!options || typeof options === "object", `useEditedComment options argument '${options}' not an object`);
    const opts = options !== null && options !== void 0 ? options : {};
    const { comment, accountName } = opts;
    const accountId = useAccountId(accountName);
    const accountIdKey = accountId || "";
    const commentCidKey = (comment && comment.cid) || "";
    const commentEdits = useAccountsStore((state) => { var _a; return (_a = state.accountsEdits[accountIdKey]) === null || _a === void 0 ? void 0 : _a[commentCidKey]; });
    const commentEditSummary = useAccountsStore((state) => { var _a; return (_a = state.accountsEditsSummaries[accountIdKey]) === null || _a === void 0 ? void 0 : _a[commentCidKey]; });
    let initialState = "initializing";
    if (accountId && comment && comment.cid) {
        initialState = "unedited";
    }
    // bumped when an edit stops being too recent to evaluate, so the memo below evaluates it again
    const [pendingExpiryRerenders, setPendingExpiryRerenders] = useState(0);
    const { editedResult, pendingEditsExpireAt } = useMemo(() => {
        var _a, _b, _c, _d, _e;
        const editedResult = {
            editedComment: undefined,
            succeededEdits: {},
            pendingEdits: {},
            failedEdits: {},
            state: undefined,
        };
        // when the earliest edit that is pending only because it is recent expires
        let pendingEditsExpireAt;
        // there are no edits
        const propertyNameEdits = commentEditSummary !== null && commentEditSummary !== void 0 ? commentEditSummary : getAccountEditPropertySummary(commentEdits);
        if (!propertyNameEdits || Object.keys(propertyNameEdits).length === 0) {
            return { editedResult, pendingEditsExpireAt };
        }
        const now = Date.now() / 1000;
        let pendingAuthorEdit;
        // iterate over propertyNameEdits and find if succeeded, pending or failed
        for (const propertyName in propertyNameEdits) {
            const propertyNameEdit = propertyNameEdits[propertyName];
            const setPropertyNameEditState = (state) => {
                // set propertyNameEdit e.g. editedResult.succeededEdits.removed = true
                editedResult[`${state}Edits`][propertyName] = propertyNameEdit.value;
                // if any propertyNameEdit failed, consider the commentEdit failed
                if (state === "failed") {
                    editedResult.state = "failed";
                }
                // if all propertyNameEdit succeeded, consider the commentEdit succeeded
                if (state === "succeeded" && !editedResult.state) {
                    editedResult.state = "succeeded";
                }
                // if any propertyNameEdit are pending, and none have failed, consider the commentEdit pending
                if (state === "pending" && editedResult.state !== "failed") {
                    editedResult.state = "pending";
                }
            };
            // An older update cannot confirm an edit. A missing or non-matching update
            // must not extend the deadline either. Later protocol updates still win.
            const { authorEdit, timestamp, value } = propertyNameEdit;
            const canConfirm = !(comment === null || comment === void 0 ? void 0 : comment.updatedAt) || comment.updatedAt >= timestamp;
            const expiresAt = timestamp + pendingExpirySeconds;
            // pkc-js keeps the author's reason in edit.reason. The top-level reason is the moderator's.
            const applied = authorEdit && propertyName === "reason"
                ? ((_a = comment === null || comment === void 0 ? void 0 : comment.edit) === null || _a === void 0 ? void 0 : _a.reason) === value
                : isCommentEditPropertyApplied(comment, propertyName, value);
            if (canConfirm && applied) {
                setPropertyNameEditState("succeeded");
            }
            else if (expiresAt > now) {
                setPropertyNameEditState("pending");
                pendingEditsExpireAt = Math.min(pendingEditsExpireAt !== null && pendingEditsExpireAt !== void 0 ? pendingEditsExpireAt : expiresAt, expiresAt);
                if (authorEdit && (!pendingAuthorEdit || timestamp >= pendingAuthorEdit.timestamp)) {
                    pendingAuthorEdit = authorEdit;
                }
            }
            else {
                setPropertyNameEditState("failed");
            }
        }
        // define editedComment
        editedResult.editedComment = Object.assign({}, comment);
        // Flat properties can come from different edits. Like pkc-js, edit describes
        // just the most recent applicable author publication, never a moderation.
        if (pendingAuthorEdit && !(((_b = comment === null || comment === void 0 ? void 0 : comment.edit) === null || _b === void 0 ? void 0 : _b.timestamp) > pendingAuthorEdit.timestamp)) {
            editedResult.editedComment.edit = Object.assign({}, pendingAuthorEdit);
            // A previously edited display value isn't proof of the signed original.
            editedResult.editedComment.original =
                (_e = (_c = comment === null || comment === void 0 ? void 0 : comment.original) !== null && _c !== void 0 ? _c : (_d = comment === null || comment === void 0 ? void 0 : comment.raw) === null || _d === void 0 ? void 0 : _d.comment) !== null && _e !== void 0 ? _e : ((comment === null || comment === void 0 ? void 0 : comment.edit) ? undefined : compactStoredOriginalComment(comment));
        }
        // add pending and succeeded props so the editor can see his changes right away
        // don't add failed edits to reflect the current state of the edited comment
        for (const propertyName in editedResult.pendingEdits) {
            if (propertyName === "reason" && propertyNameEdits[propertyName].authorEdit)
                continue;
            applyEditedCommentProperty(editedResult.editedComment, propertyName, editedResult.pendingEdits[propertyName]);
        }
        for (const propertyName in editedResult.succeededEdits) {
            if (propertyName === "reason" && propertyNameEdits[propertyName].authorEdit)
                continue;
            applyEditedCommentProperty(editedResult.editedComment, propertyName, editedResult.succeededEdits[propertyName]);
        }
        editedResult.editedComment = addCommentModeration(editedResult.editedComment);
        return { editedResult, pendingEditsExpireAt };
    }, [comment, commentEditSummary, commentEdits, pendingExpiryRerenders]);
    useTimeoutAt(pendingEditsExpireAt, () => setPendingExpiryRerenders((rerenders) => rerenders + 1));
    return useMemo(() => (Object.assign(Object.assign({}, editedResult), { state: editedResult.state || initialState, error: undefined, errors: [] })), [editedResult, initialState]);
}
const topicSubscriptions = new WeakMap();
// pkc-js keeps a single handler per topic, even if several hooks need it. Share both
// the pending subscribe and its client lease, including across a Strict Mode remount.
const joinTopic = (client, communityAddress) => {
    var _a;
    const topics = (_a = topicSubscriptions.get(client)) !== null && _a !== void 0 ? _a : new Map();
    const previous = topics.get(communityAddress);
    const subscribe = () => __awaiter(void 0, void 0, void 0, function* () {
        // A late unsubscribe must not remove a newly mounted hook's subscription.
        if (previous === null || previous === void 0 ? void 0 : previous.closing)
            yield previous.closing;
        yield client.pubsubSubscribe(communityAddress);
    });
    const topic = previous && !previous.closing
        ? previous
        : { users: 0, release: retainClient(client), ready: subscribe() };
    const release = () => {
        if (topics.get(communityAddress) === topic)
            topics.delete(communityAddress);
        topic.release();
    };
    if (topic !== previous) {
        topicSubscriptions.set(client, topics);
        topics.set(communityAddress, topic);
        void topic.ready.catch(release);
    }
    topic.users++;
    const unsubscribe = () => __awaiter(void 0, void 0, void 0, function* () {
        try {
            yield client.pubsubUnsubscribe(communityAddress);
        }
        catch (error) {
            log.error("usePubsubSubscribe pkc.pubsubUnsubscribe error", {
                communityAddress,
                errorCode: getLogErrorCode(error),
            });
        }
        finally {
            release();
        }
    });
    const leave = () => __awaiter(void 0, void 0, void 0, function* () {
        topic.users--;
        if (topic.users)
            return;
        try {
            yield topic.ready;
        }
        catch (_a) {
            return; // subscribe failed and already released its client
        }
        if (!topic.users && !topic.closing)
            topic.closing = unsubscribe();
    });
    return { ready: topic.ready, leave };
};
/**
 * This hook should be added to pages where the user is likely to publish something, i,e. the
 * submit page and the /c/<commentCid> page, it improves the speed of publishing to the pubsub
 * by subscribing to the pubsub right away.
 *
 * @param accountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'.
 * @param communityAddress - The community address to subscribe to, e.g. 'news.bso'.
 */
export function usePubsubSubscribe(options) {
    assert(!options || typeof options === "object", `usePubsubSubscribe options argument '${options}' not an object`);
    const opts = options !== null && options !== void 0 ? options : {};
    const { accountName, communityAddress } = opts;
    const accountId = useAccountId(accountName);
    const accountIdKey = accountId || "";
    const account = useAccountsStore((state) => state.accounts[accountIdKey]);
    const [state, setState] = useState("initializing");
    const [errors, setErrors] = useState([]);
    useEffect(() => {
        const client = account === null || account === void 0 ? void 0 : account.pkc;
        if (!client || !communityAddress || isClientRetired(client))
            return;
        // pkc-js can unsubscribe every topic on its Kubo client during destroy if even
        // one pre-subscription remains. Finish unsubscribing before releasing this client.
        const { ready, leave } = joinTopic(client, communityAddress);
        let disposed = false;
        setState("subscribing");
        void ready
            .then(() => {
            if (!disposed)
                setState("succeeded");
        })
            .catch((error) => {
            if (disposed)
                return;
            setErrors((previous) => [...previous, error]);
            setState("failed");
            log.error("usePubsubSubscribe pkc.pubsubSubscribe error", {
                communityAddress,
                errorCode: getLogErrorCode(error),
            });
        });
        return () => {
            disposed = true;
            void leave();
        };
    }, [account === null || account === void 0 ? void 0 : account.pkc, communityAddress]);
    return useMemo(() => ({
        state,
        error: errors[errors.length - 1],
        errors,
    }), [state, errors]);
}
//# sourceMappingURL=accounts.js.map