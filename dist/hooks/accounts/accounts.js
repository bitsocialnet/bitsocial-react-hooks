var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { useCallback, useMemo, useState, useEffect } from "react";
import isEqual from "../../lib/is-equal.js";
import useAccountsStore from "../../stores/accounts/index.js";
import useCommunitiesStore from "../../stores/communities/index.js";
import Logger from "@pkcprotocol/pkc-logger";
const log = Logger("bitsocial-react-hooks:accounts:hooks");
import assert from "../../lib/assert.js";
import { useListCommunities, useCommunities } from "../communities.js";
import { useAccountsWithCalculatedProperties, useAccountWithCalculatedProperties, useCalculatedNotifications, } from "./utils.js";
import { COMMENT_MODERATION_AUTHOR_SUMMARY_KEY, getAccountEditPropertySummary, addShortCommunityAddressToAccountPublication, } from "../../stores/accounts/utils.js";
import { getCanonicalCommunityAddress, getEquivalentCommunityAddressGroupKey, pickPreferredEquivalentCommunityAddress, } from "../../lib/community-address.js";
import { addCommentModeration } from "../../lib/utils/comment-moderation.js";
import { isCommentBySigner, useAuthorTagCheckStore } from "../../lib/author-tag-check.js";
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
    const accountId = useAccountsStore((state) => state.accountNamesToAccountIds[accountName || ""]);
    // don't consider active account if account name is defined
    const activeAccountId = useAccountsStore((state) => !accountName && state.activeAccountId);
    const accountIdToUse = accountName ? accountId : activeAccountId;
    return accountIdToUse;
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
    const accountCommentsReplies = useAccountsStore((state) => state.accountsCommentsReplies[accountId || ""]);
    const accountDeletedNotifications = useAccountsStore((state) => state.accountsDeletedNotifications[accountId || ""]);
    const account = useAccountWithCalculatedProperties(accountStore, accountComments, accountCommentsReplies, accountDeletedNotifications);
    log("useAccount", { accountId, account, accountName });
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
    log("useAccounts", { accounts, accountIds });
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
    // get all unique account community addresses
    const ownerCommunityAddresses = useListCommunities(accountName);
    const groupedCommunityAddresses = useMemo(() => {
        const accountCommunityAddresses = [];
        if (accountsStoreAccountCommunities) {
            for (const communityAddress in accountsStoreAccountCommunities) {
                accountCommunityAddresses.push(communityAddress);
            }
        }
        const allCommunityAddresses = [
            ...new Set([...ownerCommunityAddresses, ...accountCommunityAddresses]),
        ].sort();
        const groupedAddresses = new Map();
        for (const communityAddress of allCommunityAddresses) {
            const groupKey = getEquivalentCommunityAddressGroupKey(communityAddress);
            const addresses = groupedAddresses.get(groupKey);
            if (addresses) {
                addresses.push(communityAddress);
            }
            else {
                groupedAddresses.set(groupKey, [communityAddress]);
            }
        }
        return [...groupedAddresses.entries()].map(([groupKey, addresses]) => ({
            groupKey,
            addresses,
            preferredAddress: pickPreferredEquivalentCommunityAddress(addresses),
        }));
    }, [accountsStoreAccountCommunities, ownerCommunityAddresses]);
    const uniqueCommunityAddresses = useMemo(() => groupedCommunityAddresses.map(({ preferredAddress }) => preferredAddress), [groupedCommunityAddresses]);
    // fetch all community data
    const { communities: communitiesArray, state: communitiesState, error: communitiesError, errors: communitiesErrors, } = useCommunities({
        communities: uniqueCommunityAddresses.map((communityAddress) => ({ name: communityAddress })),
        accountName,
        onlyIfCached,
    });
    const communityFetchErrors = useCommunitiesStore((state) => uniqueCommunityAddresses.flatMap((communityAddress) => state.errors[communityAddress] || []));
    const canonicalAddressByGroupKey = useMemo(() => {
        var _a;
        const canonicalAddresses = {};
        for (const [i, { groupKey, preferredAddress }] of groupedCommunityAddresses.entries()) {
            const fetchedAddress = (_a = communitiesArray[i]) === null || _a === void 0 ? void 0 : _a.address;
            canonicalAddresses[groupKey] = getCanonicalCommunityAddress(fetchedAddress || preferredAddress);
        }
        return canonicalAddresses;
    }, [groupedCommunityAddresses, communitiesArray]);
    const communities = useMemo(() => {
        const communities = {};
        for (const [i, community] of communitiesArray.entries()) {
            const { groupKey, preferredAddress } = groupedCommunityAddresses[i];
            const canonicalAddress = canonicalAddressByGroupKey[groupKey];
            communities[canonicalAddress] = Object.assign(Object.assign(Object.assign({}, communities[canonicalAddress]), community), { 
                // make sure the canonical address is defined even if the community hasn't fetched yet
                address: canonicalAddress });
        }
        return communities;
    }, [communitiesArray, groupedCommunityAddresses, canonicalAddressByGroupKey]);
    // merged community data with account.communities data
    const accountCommunities = useMemo(() => {
        const accountCommunities = Object.assign({}, communities);
        if (accountsStoreAccountCommunities) {
            for (const communityAddress in accountsStoreAccountCommunities) {
                const groupKey = getEquivalentCommunityAddressGroupKey(communityAddress);
                const canonicalAddress = canonicalAddressByGroupKey[groupKey];
                accountCommunities[canonicalAddress] = Object.assign(Object.assign(Object.assign({}, accountCommunities[canonicalAddress]), accountsStoreAccountCommunities[communityAddress]), { address: canonicalAddress });
            }
        }
        // add pkc.communities data
        for (const communityAddress of ownerCommunityAddresses) {
            const groupKey = getEquivalentCommunityAddressGroupKey(communityAddress);
            const canonicalAddress = canonicalAddressByGroupKey[groupKey];
            accountCommunities[canonicalAddress] = Object.assign(Object.assign({}, accountCommunities[canonicalAddress]), { address: canonicalAddress, role: { role: "owner" } });
        }
        return accountCommunities;
    }, [
        accountsStoreAccountCommunities,
        ownerCommunityAddresses,
        communities,
        canonicalAddressByGroupKey,
    ]);
    if (accountId) {
        log("useAccountCommunities", { accountCommunities });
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
const assertNotificationCid = (notification, actionName) => {
    if (typeof notification === "string") {
        assert(notification.length > 0, `useNotifications.${actionName} notification argument is an empty string`);
        return notification;
    }
    if (notification &&
        typeof notification === "object" &&
        typeof notification.cid === "string" &&
        notification.cid.length > 0) {
        return notification.cid;
    }
    throw Error(`useNotifications.${actionName} invalid notification argument '${notification}', expected a notification object with a cid or a notification cid string`);
};
/**
 * Returns an account's notifications in an array along with actions to mark notifications read or
 * unread and remove them locally from the account's inbox. Unread notifications have
 * `markedAsRead: false`.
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
    const accountsActionsInternal = useAccountsStore((state) => state.accountsActionsInternal);
    const notifications = useCalculatedNotifications(account, accountCommentsReplies, accountDeletedNotifications);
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
                const notificationCid = assertNotificationCid(notification, "markAsRead");
                yield accountsActionsInternal.markNotificationAsRead(account, notificationCid);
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
            const notificationCid = assertNotificationCid(notification, "markAsUnread");
            yield accountsActionsInternal.markNotificationAsUnread(account, notificationCid);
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
            const notificationCid = assertNotificationCid(notification, "deleteNotification");
            yield accountsActionsInternal.deleteNotification(account, notificationCid);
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
        log("useNotifications", { notifications });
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
// a pending comment or edit that nothing resolved within this time is considered failed
const pendingExpirySeconds = 60 * 20;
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
    // has no cid only until its cid is saved.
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
            if (resolvedPublishFailed) {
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
            filteredAccountCommentsWithStates,
            accountComments,
            commentCid,
            commentIndices,
            communityAddress,
            filter,
            newerThan,
            sortType: accountHistorySortType,
            page,
            pageSize,
            parentCid,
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
    useTimeoutAt(state === "pending" ? storedAccountComment.timestamp + pendingExpirySeconds : undefined, () => setPendingExpiryRerenders((rerenders) => rerenders + 1));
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
 * Whether the account published a loaded comment: it is in the account's local history (pending
 * comments included), it is signed by the account's key, or the community that aliased it on a
 * pseudonymous board tagged it as the account's (`pseudonymityAuthorTag`). The last two work on any
 * device holding the account key. Defaults to the active account. Use it outside React, e.g. to
 * check every reply of a thread.
 *
 * The signature and the tag are read, not verified: pass comments loaded through the hooks or
 * pkc-js, which verify them, or a comment from another source only after validateComment.
 *
 * The tag check loads the first time a comment needs it. Until then a comment recognized only by
 * its tag returns false; useIsAccountComment rerenders once it has loaded.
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
    const authorTagCheckLoaded = useAuthorTagCheckStore((state) => state.loaded);
    const bySigner = useMemo(() => isCommentBySigner(comment, signer), 
    // a tagged comment reads as not the account's until the author tag check loads
    [comment, signer, authorTagCheckLoaded]);
    return inAccountComments || bySigner;
}
/**
 * Returns the own user's votes stored locally, even those not yet published by the community owner.
 * Check UseAccountCommentsOptions type in types.tsx to filter them, e.g. filter = {communityAddresses: ['memes.eth']}.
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
            filteredAccountVotesArray,
            accountVotes,
            commentCid,
            communityAddress,
            filter,
            newerThan,
            sortType: accountHistorySortType,
            page,
            pageSize,
            vote,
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
        const propertyNameEdits = (commentEdits === null || commentEdits === void 0 ? void 0 : commentEdits.length) > 0 ? getAccountEditPropertySummary(commentEdits) : commentEditSummary;
        if (!propertyNameEdits || Object.keys(propertyNameEdits).length === 0) {
            return { editedResult, pendingEditsExpireAt };
        }
        const now = Math.round(Date.now() / 1000);
        // no longer consider an edit pending ater an expiry time of 20 minutes
        const expiryTime = pendingExpirySeconds;
        const expirePendingEditLater = (propertyNameEdit) => {
            const expireAt = propertyNameEdit.timestamp + expiryTime;
            pendingEditsExpireAt = Math.min(pendingEditsExpireAt !== null && pendingEditsExpireAt !== void 0 ? pendingEditsExpireAt : expireAt, expireAt);
        };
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
            // Without a newer update we can only treat recent edits as pending. Older edits that never
            // produced any update are effectively stale and should stop shadowing the live comment.
            if (!(comment === null || comment === void 0 ? void 0 : comment.updatedAt)) {
                if (isCommentEditPropertyApplied(comment, propertyName, propertyNameEdit.value)) {
                    setPropertyNameEditState("succeeded");
                }
                else if (propertyNameEdit.timestamp > now - expiryTime) {
                    setPropertyNameEditState("pending");
                    expirePendingEditLater(propertyNameEdit);
                }
                else {
                    setPropertyNameEditState("failed");
                }
                continue;
            }
            // comment.updatedAt is older than propertyNameEdit, propertyNameEdit is pending
            // because we haven't received the update yet and can't evaluate
            if (comment.updatedAt < propertyNameEdit.timestamp) {
                setPropertyNameEditState("pending");
                continue;
            }
            // comment.updatedAt is newer than propertyNameEdit, a comment update
            // has been received after the edit was published so we can evaluate
            else {
                // comment has propertyNameEdit, propertyNameEdit succeeded
                if (isCommentEditPropertyApplied(comment, propertyName, propertyNameEdit.value)) {
                    setPropertyNameEditState("succeeded");
                    continue;
                }
                // comment does not have propertyNameEdit
                else {
                    // propertyNameEdit is newer than 20min, it is too recent to evaluate
                    // so we should assume pending
                    if (propertyNameEdit.timestamp > now - expiryTime) {
                        setPropertyNameEditState("pending");
                        expirePendingEditLater(propertyNameEdit);
                        continue;
                    }
                    // propertyNameEdit is older than 20min, we can evaluate it
                    else {
                        // comment update was received too shortly after propertyNameEdit was
                        // published, assume pending until a more recent comment update is received
                        const timeSinceUpdate = comment.updatedAt - propertyNameEdit.timestamp;
                        if (timeSinceUpdate < expiryTime) {
                            setPropertyNameEditState("pending");
                            continue;
                        }
                        // comment update time is sufficiently distanced from propertyNameEdit
                        // and comment doesn't have propertyNameEdit, assume failed
                        else {
                            setPropertyNameEditState("failed");
                            continue;
                        }
                    }
                }
            }
        }
        // define editedComment
        editedResult.editedComment = Object.assign({}, comment);
        // add pending and succeeded props so the editor can see his changes right away
        // don't add failed edits to reflect the current state of the edited comment
        for (const propertyName in editedResult.pendingEdits) {
            applyEditedCommentProperty(editedResult.editedComment, propertyName, editedResult.pendingEdits[propertyName]);
        }
        for (const propertyName in editedResult.succeededEdits) {
            applyEditedCommentProperty(editedResult.editedComment, propertyName, editedResult.succeededEdits[propertyName]);
        }
        editedResult.editedComment = addCommentModeration(editedResult.editedComment);
        return { editedResult, pendingEditsExpireAt };
    }, [comment, commentEditSummary, commentEdits, pendingExpiryRerenders]);
    useTimeoutAt(pendingEditsExpireAt, () => setPendingExpiryRerenders((rerenders) => rerenders + 1));
    return useMemo(() => (Object.assign(Object.assign({}, editedResult), { state: editedResult.state || initialState, error: undefined, errors: [] })), [editedResult, initialState]);
}
/**
 * This hook should be added to pages where the user is likely to publish something, i,e. the
 * submit page and the /c/<commentCid> page, it improves the speed of publishing to the pubsub
 * by subscribing to the pubsub right away.
 *
 * @param accountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'.
 * @param communityAddress - The community address to subscribe to, e.g. 'news.eth'.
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
        if (!(account === null || account === void 0 ? void 0 : account.pkc) || !communityAddress) {
            return;
        }
        setState("subscribing");
        account.pkc
            .pubsubSubscribe(communityAddress)
            .then(() => setState("succeeded"))
            .catch((error) => {
            setErrors([...errors, error]);
            setState("failed");
            log.error("usePubsubSubscribe pkc.pubsubSubscribe error", { communityAddress, error });
        });
        // unsub on component unmount
        return function () {
            account.pkc.pubsubUnsubscribe(communityAddress).catch((error) => {
                setErrors([...errors, error]);
                log.error("usePubsubSubscribe pkc.pubsubUnsubscribe error", {
                    communityAddress,
                    error,
                });
            });
        };
    }, [account === null || account === void 0 ? void 0 : account.pkc, communityAddress]);
    return useMemo(() => ({
        state,
        error: errors[errors.length - 1],
        errors,
    }), [state, errors]);
}
//# sourceMappingURL=accounts.js.map