var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { authorIsBlocked } from "../../lib/author-identity.js";
import { useMemo, useState, useEffect } from "react";
import memoize from "../../lib/memoize.js";
import PkcJs from "../../lib/pkc-js/index.js";
import Logger from "@pkcprotocol/pkc-logger";
import { getModerationNotificationKey, moderationNotificationTypes, } from "../../stores/accounts/utils.js";
const log = Logger({ namespace: "bitsocial-react-hooks:accounts:hooks" });
export const useCalculatedNotifications = (account, accountCommentsReplies, accountDeletedNotifications, accountComments) => {
    const moderationNotifications = getModerationNotifications(accountComments);
    return useMemo(() => {
        if (!account || !accountCommentsReplies) {
            return [];
        }
        // TODO: at some point we should also add upvote notifications like 'your post has gotten 10 upvotes'
        return getNotifications(accountCommentsReplies, moderationNotifications, account === null || account === void 0 ? void 0 : account.blockedAddresses, account === null || account === void 0 ? void 0 : account.blockedCids, accountDeletedNotifications);
    }, [
        accountCommentsReplies,
        moderationNotifications,
        account === null || account === void 0 ? void 0 : account.blockedAddresses,
        account === null || account === void 0 ? void 0 : account.blockedCids,
        accountDeletedNotifications,
    ]);
};
// accountsBlockedAddresses must be cached to prevent rerenders
// TODO: add accountsBlockedAddresses as an object in the store that can easily be === checked for equality
const getAccountsBlockedAddressesNoCache = (...args) => {
    const accountsBlockedAddresses = {};
    const separator = Math.ceil(args.length / 2);
    for (const [i] of args.entries()) {
        const accountId = args[i];
        const accountBlockedAddresses = args[i + separator];
        if (accountBlockedAddresses) {
            accountsBlockedAddresses[accountId] = accountBlockedAddresses;
        }
    }
    return accountsBlockedAddresses;
};
const getAccountsBlockedAddressesCached = memoize(getAccountsBlockedAddressesNoCache, { max: 100 });
// accountsBlockedCids must be cached to prevent rerenders
// TODO: add accountsBlockedCids as an object in the store that can easily be === checked for equality
const getAccountsBlockedCidsNoCache = (...args) => {
    const accountsBlockedCids = {};
    const separator = Math.ceil(args.length / 2);
    for (const [i] of args.entries()) {
        const accountId = args[i];
        const accountBlockedCids = args[i + separator];
        if (accountBlockedCids) {
            accountsBlockedCids[accountId] = accountBlockedCids;
        }
    }
    return accountsBlockedCids;
};
const getAccountsBlockedCidsCached = memoize(getAccountsBlockedCidsNoCache, { max: 100 });
export const useCalculatedAccountsNotifications = (accounts, accountsCommentsReplies, accountsDeletedNotifications, accountsComments) => {
    // accountsBlockedAddresses and accountsBlockedCids must be cached to prevent rerenders
    // TODO: add accountsBlockedAddresses and accountsBlockedCids as objects in the store that can easily be === checked for equality
    let accountsBlockedAddresses;
    let accountsBlockedCids;
    if (accounts && accountsCommentsReplies) {
        const accountIds = Object.keys(accountsCommentsReplies);
        const accountsBlockedAddressesArray = accountIds.map((accountId) => { var _a; return (_a = accounts[accountId]) === null || _a === void 0 ? void 0 : _a.blockedAddresses; });
        accountsBlockedAddresses = getAccountsBlockedAddressesCached(...accountIds, ...accountsBlockedAddressesArray);
        const accountsBlockedCidsArray = accountIds.map((accountId) => { var _a; return (_a = accounts[accountId]) === null || _a === void 0 ? void 0 : _a.blockedCids; });
        accountsBlockedCids = getAccountsBlockedCidsCached(...accountIds, ...accountsBlockedCidsArray);
    }
    // cached, so updates to the account's other comments keep the same arrays
    const accountsModerationNotifications = {};
    for (const accountId in accountsCommentsReplies) {
        accountsModerationNotifications[accountId] = getModerationNotifications(accountsComments === null || accountsComments === void 0 ? void 0 : accountsComments[accountId]);
    }
    const accountsModerationNotificationsCached = getAccountsModerationNotificationsCached(...Object.keys(accountsModerationNotifications), ...Object.values(accountsModerationNotifications));
    return useMemo(() => {
        const accountsNotifications = {};
        if (!accountsCommentsReplies) {
            return accountsNotifications;
        }
        for (const accountId in accountsCommentsReplies) {
            // TODO: at some point we should also add upvote notifications like 'your post has gotten 10 upvotes'
            accountsNotifications[accountId] = getNotifications(accountsCommentsReplies[accountId], accountsModerationNotificationsCached[accountId] || [], accountsBlockedAddresses[accountId], accountsBlockedCids[accountId], accountsDeletedNotifications === null || accountsDeletedNotifications === void 0 ? void 0 : accountsDeletedNotifications[accountId]);
        }
        return accountsNotifications;
    }, [
        accountsCommentsReplies,
        accountsModerationNotificationsCached,
        accountsBlockedAddresses,
        accountsBlockedCids,
        accountsDeletedNotifications,
    ]);
};
// accountsModerationNotifications must be cached to prevent rerenders
const getAccountsModerationNotificationsNoCache = (...args) => {
    const accountsModerationNotifications = {};
    const separator = Math.ceil(args.length / 2);
    for (let i = 0; i < separator; i++) {
        accountsModerationNotifications[args[i]] = args[i + separator];
    }
    return accountsModerationNotifications;
};
const getAccountsModerationNotificationsCached = memoize(getAccountsModerationNotificationsNoCache, { max: 100 });
const getNotifications = (accountCommentsReplies, moderationNotifications, accountBlockedAddresses, accountBlockedCids, accountDeletedNotifications) => {
    const notifications = getReplyNotificationsFromAccountCommentsReplies(accountCommentsReplies, accountBlockedAddresses, accountBlockedCids, accountDeletedNotifications);
    for (const moderationNotification of moderationNotifications) {
        if ((accountDeletedNotifications === null || accountDeletedNotifications === void 0 ? void 0 : accountDeletedNotifications[getModerationNotificationKey(moderationNotification.type, moderationNotification.cid)]) ||
            (accountBlockedAddresses === null || accountBlockedAddresses === void 0 ? void 0 : accountBlockedAddresses[moderationNotification.communityAddress]) ||
            (accountBlockedCids === null || accountBlockedCids === void 0 ? void 0 : accountBlockedCids[moderationNotification.cid]) ||
            (accountBlockedCids === null || accountBlockedCids === void 0 ? void 0 : accountBlockedCids[moderationNotification.postCid])) {
            continue;
        }
        notifications.push(moderationNotification);
    }
    return notifications.sort((a, b) => b.timestamp - a.timestamp);
};
// the store replaces an account comment when the comment or its moderation notifications change, so
// they are rebuilt from that object only, and `comment` is always the account's current comment
const accountCommentModerationNotificationsCache = new WeakMap();
const getAccountCommentModerationNotifications = (accountComment) => {
    let moderationNotifications = accountCommentModerationNotificationsCache.get(accountComment);
    if (!moderationNotifications) {
        moderationNotifications = [];
        for (const type of moderationNotificationTypes) {
            const moderationNotification = accountComment.moderationNotifications[type];
            if (!moderationNotification) {
                continue;
            }
            moderationNotifications.push({
                type: type,
                cid: accountComment.cid,
                postCid: accountComment.postCid,
                parentCid: accountComment.parentCid,
                communityAddress: accountComment.communityAddress,
                shortCommunityAddress: accountComment.shortCommunityAddress,
                reason: moderationNotification.reason,
                timestamp: moderationNotification.timestamp,
                markedAsRead: moderationNotification.markedAsRead,
                comment: accountComment,
            });
        }
        accountCommentModerationNotificationsCache.set(accountComment, moderationNotifications);
    }
    return moderationNotifications;
};
// the account's other comments change on every vote or reply update, so the previous array is kept
// while it has the same notification objects, which keeps the notifications array stable
const previousModerationNotifications = new Map();
const emptyModerationNotifications = [];
const getModerationNotifications = (accountComments) => {
    var _a;
    const moderationNotifications = [];
    let accountId = "";
    for (const accountComment of accountComments || []) {
        if (!(accountComment === null || accountComment === void 0 ? void 0 : accountComment.moderationNotifications) || !accountComment.cid) {
            continue;
        }
        accountId = (_a = accountComment.accountId) !== null && _a !== void 0 ? _a : accountId;
        moderationNotifications.push(...getAccountCommentModerationNotifications(accountComment));
    }
    if (moderationNotifications.length === 0) {
        return emptyModerationNotifications;
    }
    const previous = previousModerationNotifications.get(accountId);
    if ((previous === null || previous === void 0 ? void 0 : previous.length) === moderationNotifications.length &&
        previous.every((moderationNotification, i) => moderationNotification === moderationNotifications[i])) {
        return previous;
    }
    previousModerationNotifications.set(accountId, moderationNotifications);
    return moderationNotifications;
};
const getReplyNotificationsFromAccountCommentsReplies = (accountCommentsReplies, accountBlockedAddresses, accountBlockedCids, accountDeletedNotifications) => {
    // get reply notifications
    const replyNotifications = [];
    for (const replyCid in accountCommentsReplies) {
        const reply = accountCommentsReplies[replyCid];
        if (!reply || (accountDeletedNotifications === null || accountDeletedNotifications === void 0 ? void 0 : accountDeletedNotifications[reply.cid || replyCid])) {
            continue;
        }
        if ((accountBlockedAddresses === null || accountBlockedAddresses === void 0 ? void 0 : accountBlockedAddresses[reply.communityAddress]) ||
            authorIsBlocked(reply.author, (value) => !!(accountBlockedAddresses === null || accountBlockedAddresses === void 0 ? void 0 : accountBlockedAddresses[value]))) {
            continue;
        }
        if ((accountBlockedCids === null || accountBlockedCids === void 0 ? void 0 : accountBlockedCids[reply.cid]) ||
            (accountBlockedCids === null || accountBlockedCids === void 0 ? void 0 : accountBlockedCids[reply.parentCid]) ||
            (accountBlockedCids === null || accountBlockedCids === void 0 ? void 0 : accountBlockedCids[reply.postCid])) {
            continue;
        }
        replyNotifications.push(Object.assign(Object.assign({}, reply), { type: "reply" }));
    }
    return replyNotifications;
};
// add calculated properties to accounts, like karma and unreadNotificationCount
const useAccountCalculatedProperties = (account, accountComments, accountCommentsReplies, accountDeletedNotifications) => {
    const notifications = useCalculatedNotifications(account, accountCommentsReplies, accountDeletedNotifications, accountComments);
    return useMemo(() => {
        return getAccountCalculatedProperties(accountComments, notifications);
    }, [accountComments, notifications]);
};
export const useAccountWithCalculatedProperties = (account, accountComments, accountCommentsReplies, accountDeletedNotifications) => {
    var _a, _b;
    const accountCalculatedProperties = useAccountCalculatedProperties(account, accountComments, accountCommentsReplies, accountDeletedNotifications);
    const shortAddress = ((_a = account === null || account === void 0 ? void 0 : account.author) === null || _a === void 0 ? void 0 : _a.address) && PkcJs.PKC.getShortAddress({ address: (_b = account === null || account === void 0 ? void 0 : account.author) === null || _b === void 0 ? void 0 : _b.address });
    return useMemo(() => {
        if (!account) {
            return;
        }
        if (shortAddress) {
            account = Object.assign(Object.assign({}, account), { author: Object.assign(Object.assign({}, account.author), { shortAddress }) });
        }
        return Object.assign(Object.assign({}, account), accountCalculatedProperties);
    }, [account, accountCalculatedProperties, shortAddress]);
};
// add calculated properties to accounts, like karma and unreadNotificationCount
export const useAccountsWithCalculatedProperties = (accounts, accountsComments, accountsCommentsReplies, accountsDeletedNotifications) => {
    const accountsNotifications = useCalculatedAccountsNotifications(accounts, accountsCommentsReplies, accountsDeletedNotifications, accountsComments);
    const accountsShortAuthorAddresses = useAccountsAuthorShortAddresses(accounts);
    return useMemo(() => {
        if (!accounts) {
            return;
        }
        if (!accountsComments) {
            return accounts;
        }
        const accountsWithCalculatedProperties = {};
        for (const accountId in accounts) {
            // must cache getAccountCalculatedProperties() or it recalculates every account, instead of only the one changed
            const accountCalculatedProperties = getAccountCalculatedProperties(accountsComments[accountId], accountsNotifications[accountId]);
            const account = Object.assign(Object.assign({}, accounts[accountId]), accountCalculatedProperties);
            if (account.author) {
                const shortAddr = accountsShortAuthorAddresses[accountId];
                if (shortAddr !== undefined || !account.author.shortAddress) {
                    account.author = Object.assign(Object.assign({}, account.author), { shortAddress: shortAddr });
                }
            }
            accountsWithCalculatedProperties[accountId] = account;
        }
        return accountsWithCalculatedProperties;
    }, [accounts, accountsComments, accountsNotifications, accountsShortAuthorAddresses]);
};
const getAccountCalculatedPropertiesNoCache = (accountComments, notifications) => {
    const accountCalculatedProperties = {};
    // add karma
    const karma = {
        replyUpvoteCount: 0,
        replyDownvoteCount: 0,
        replyScore: 0,
        postUpvoteCount: 0,
        postDownvoteCount: 0,
        postScore: 0,
        upvoteCount: 0,
        downvoteCount: 0,
        score: 0,
    };
    const comments = accountComments !== null && accountComments !== void 0 ? accountComments : [];
    for (const comment of comments) {
        if (comment.parentCid && comment.upvoteCount) {
            karma.replyUpvoteCount += comment.upvoteCount;
        }
        if (comment.parentCid && comment.downvoteCount) {
            karma.replyDownvoteCount += comment.downvoteCount;
        }
        if (!comment.parentCid && comment.upvoteCount) {
            karma.postUpvoteCount += comment.upvoteCount;
        }
        if (!comment.parentCid && comment.downvoteCount) {
            karma.postDownvoteCount += comment.downvoteCount;
        }
    }
    karma.replyScore = karma.replyUpvoteCount - karma.replyDownvoteCount;
    karma.postScore = karma.postUpvoteCount - karma.postDownvoteCount;
    karma.upvoteCount = karma.replyUpvoteCount + karma.postUpvoteCount;
    karma.downvoteCount = karma.replyDownvoteCount + karma.postDownvoteCount;
    karma.score = karma.upvoteCount - karma.downvoteCount;
    accountCalculatedProperties.karma = karma;
    // add unreadNotificationCount
    let unreadNotificationCount = 0;
    const notifs = notifications !== null && notifications !== void 0 ? notifications : [];
    for (const notification of notifs) {
        if (!notification.markedAsRead) {
            unreadNotificationCount++;
        }
    }
    accountCalculatedProperties.unreadNotificationCount = unreadNotificationCount;
    return accountCalculatedProperties;
};
const getAccountCalculatedProperties = memoize(getAccountCalculatedPropertiesNoCache, { max: 100 });
const useAccountsAuthorShortAddresses = (accounts) => {
    const [shortAddresses, setShortAddresses] = useState({});
    useEffect(() => {
        (() => __awaiter(void 0, void 0, void 0, function* () {
            var _a, _b;
            const newShortAddresses = {};
            let shouldUpdate = false;
            for (const accountId in accounts || {}) {
                const address = (_b = (_a = accounts === null || accounts === void 0 ? void 0 : accounts[accountId]) === null || _a === void 0 ? void 0 : _a.author) === null || _b === void 0 ? void 0 : _b.address;
                if (!address)
                    continue;
                newShortAddresses[accountId] = PkcJs.PKC.getShortAddress({ address });
                if (shortAddresses[accountId] !== newShortAddresses[accountId]) {
                    shouldUpdate = true;
                }
            }
            if (shouldUpdate) {
                setShortAddresses(newShortAddresses);
            }
        }))();
    }, [accounts]);
    return shortAddresses;
};
//# sourceMappingURL=utils.js.map