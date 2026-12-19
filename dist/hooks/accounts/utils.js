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
import useAccountsStore from "../../stores/accounts/index.js";
import { getModerationNotificationKey, moderationNotificationTypes, } from "../../stores/accounts/utils.js";
export const getAccountId = (state, accountName) => (accountName ? state.accountNamesToAccountIds[accountName] : state.activeAccountId);
// Internal readers that only need stored fields shouldn't subscribe to history or inbox changes.
export const useStoredAccount = (accountName) => useAccountsStore((state) => state.accounts[getAccountId(state, accountName) || ""]);
const notificationCache = new WeakMap();
const noNotifications = {
    replies: [],
    moderation: [],
    unreadNotificationCount: 0,
};
const getNotificationSummary = (account, replies, deleted, comments) => {
    if (!account || !replies)
        return noNotifications;
    const { blockedAddresses, blockedCids } = account;
    const cached = notificationCache.get(replies);
    const moderation = getModerationNotifications(comments, cached === null || cached === void 0 ? void 0 : cached.moderation);
    if (cached &&
        cached.blockedAddresses === blockedAddresses &&
        cached.blockedCids === blockedCids &&
        cached.deleted === deleted &&
        cached.moderation === moderation) {
        return cached.summary;
    }
    const visibleReplies = getVisibleReplies(replies, blockedAddresses, blockedCids, deleted);
    const visibleModeration = moderation.filter((item) => !(deleted === null || deleted === void 0 ? void 0 : deleted[getModerationNotificationKey(item.type, item.cid)]) &&
        !(blockedAddresses === null || blockedAddresses === void 0 ? void 0 : blockedAddresses[item.communityAddress]) &&
        !(blockedCids === null || blockedCids === void 0 ? void 0 : blockedCids[item.cid]) &&
        !(blockedCids === null || blockedCids === void 0 ? void 0 : blockedCids[item.postCid]));
    let unreadNotificationCount = 0;
    for (const item of visibleReplies)
        if (!item.markedAsRead)
            unreadNotificationCount++;
    for (const item of visibleModeration)
        if (!item.markedAsRead)
            unreadNotificationCount++;
    const summary = {
        replies: visibleReplies,
        moderation: visibleModeration,
        unreadNotificationCount,
    };
    notificationCache.set(replies, { blockedAddresses, blockedCids, deleted, moderation, summary });
    return summary;
};
// Only inboxes need sorted notification objects. Keep each hook's mutable wrappers private
// and reuse them until the store replaces the underlying reply or moderation event.
const useNotificationList = () => useMemo(() => {
    const items = new WeakMap();
    const notification = (source, type) => {
        let item = items.get(source);
        if (!item) {
            item = Object.assign(Object.assign({}, source), { type });
            items.set(source, item);
        }
        return item;
    };
    return ({ replies, moderation }) => {
        const result = replies.map((reply) => notification(reply, "reply"));
        for (const item of moderation)
            result.push(notification(item, item.type));
        return result.sort((a, b) => b.timestamp - a.timestamp);
    };
}, []);
export const getUnreadNotificationCount = (account, replies, deleted, comments) => getNotificationSummary(account, replies, deleted, comments).unreadNotificationCount;
export const useCalculatedNotifications = (account, accountCommentsReplies, accountDeletedNotifications, accountComments) => {
    const summary = getNotificationSummary(account, accountCommentsReplies, accountDeletedNotifications, accountComments);
    const list = useNotificationList();
    return useMemo(() => list(summary), [list, summary]);
};
export const useCalculatedAccountsNotifications = (accounts, accountsCommentsReplies, accountsDeletedNotifications, accountsComments) => {
    var _a;
    const list = useNotificationList();
    // Preserve this hook's result when unrelated comments or account settings change.
    const assemble = useMemo(() => memoize((...entries) => {
        const result = {};
        for (let i = 0; i < entries.length; i += 2) {
            result[entries[i]] = list(entries[i + 1]);
        }
        return result;
    }, { max: 1 }), [list]);
    const entries = [];
    for (const id in accountsCommentsReplies) {
        entries.push(id, getNotificationSummary(
        // A partial accounts map can lack block lists for replies that are already loaded.
        accounts && ((_a = accounts[id]) !== null && _a !== void 0 ? _a : {}), accountsCommentsReplies[id], accountsDeletedNotifications === null || accountsDeletedNotifications === void 0 ? void 0 : accountsDeletedNotifications[id], accountsComments === null || accountsComments === void 0 ? void 0 : accountsComments[id]));
    }
    return assemble(...entries);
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
const emptyModerationNotifications = [];
const moderationByHistory = new WeakMap();
const getModerationNotifications = (comments, previous) => {
    if (!comments)
        return emptyModerationNotifications;
    const cached = moderationByHistory.get(comments);
    if (cached)
        return cached;
    const notifications = [];
    for (const comment of comments) {
        if ((comment === null || comment === void 0 ? void 0 : comment.moderationNotifications) && comment.cid) {
            notifications.push(...getAccountCommentModerationNotifications(comment));
        }
    }
    // A vote on an unrelated comment shouldn't rebuild the inbox.
    const result = !notifications.length
        ? emptyModerationNotifications
        : (previous === null || previous === void 0 ? void 0 : previous.length) === notifications.length &&
            previous.every((item, i) => item === notifications[i])
            ? previous
            : notifications;
    moderationByHistory.set(comments, result);
    return result;
};
const getVisibleReplies = (accountCommentsReplies, accountBlockedAddresses, accountBlockedCids, accountDeletedNotifications) => {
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
        replyNotifications.push(reply);
    }
    return replyNotifications;
};
export const useAccountWithCalculatedProperties = (account, accountComments, accountCommentsReplies, accountDeletedNotifications) => useAccountWithKarma(account, accountComments, getUnreadNotificationCount(account, accountCommentsReplies, accountDeletedNotifications, accountComments));
export const useAccountWithKarma = (account, accountComments, unreadNotificationCount) => {
    var _a, _b;
    const scores = useMemo(() => copyAccountKarma(accountComments), [accountComments]);
    const shortAddress = ((_a = account === null || account === void 0 ? void 0 : account.author) === null || _a === void 0 ? void 0 : _a.address) && PkcJs.PKC.getShortAddress({ address: (_b = account === null || account === void 0 ? void 0 : account.author) === null || _b === void 0 ? void 0 : _b.address });
    return useMemo(() => {
        if (!account) {
            return;
        }
        if (shortAddress) {
            account = Object.assign(Object.assign({}, account), { author: Object.assign(Object.assign({}, account.author), { shortAddress }) });
        }
        return Object.assign(Object.assign(Object.assign({}, account), scores), { unreadNotificationCount });
    }, [account, scores, unreadNotificationCount, shortAddress]);
};
// add calculated properties to accounts, like karma and unreadNotificationCount
export const useAccountsWithCalculatedProperties = (accounts, accountsComments, accountsCommentsReplies, accountsDeletedNotifications) => {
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
            const account = Object.assign(Object.assign(Object.assign({}, accounts[accountId]), copyAccountKarma(accountsComments[accountId])), { unreadNotificationCount: getUnreadNotificationCount(accounts[accountId], accountsCommentsReplies === null || accountsCommentsReplies === void 0 ? void 0 : accountsCommentsReplies[accountId], accountsDeletedNotifications === null || accountsDeletedNotifications === void 0 ? void 0 : accountsDeletedNotifications[accountId], accountsComments[accountId]) });
            if (account.author) {
                const shortAddr = accountsShortAuthorAddresses[accountId];
                if (shortAddr !== undefined || !account.author.shortAddress) {
                    account.author = Object.assign(Object.assign({}, account.author), { shortAddress: shortAddr });
                }
            }
            accountsWithCalculatedProperties[accountId] = account;
        }
        return accountsWithCalculatedProperties;
    }, [
        accounts,
        accountsComments,
        accountsCommentsReplies,
        accountsDeletedNotifications,
        accountsShortAuthorAddresses,
    ]);
};
const emptyKarma = () => ({
    replyUpvoteCount: 0,
    replyDownvoteCount: 0,
    replyScore: 0,
    postUpvoteCount: 0,
    postDownvoteCount: 0,
    postScore: 0,
    upvoteCount: 0,
    downvoteCount: 0,
    score: 0,
});
const addCommentKarma = (karma, comment) => {
    const up = comment.upvoteCount || 0;
    const down = comment.downvoteCount || 0;
    if (comment.parentCid) {
        karma.replyUpvoteCount += up;
        karma.replyDownvoteCount += down;
        karma.replyScore += up - down;
    }
    else {
        karma.postUpvoteCount += up;
        karma.postDownvoteCount += down;
        karma.postScore += up - down;
    }
    karma.upvoteCount += up;
    karma.downvoteCount += down;
    karma.score += up - down;
};
const karmaByHistory = new WeakMap();
const getAccountKarma = (accountComments) => {
    var _a;
    const cached = accountComments && karmaByHistory.get(accountComments);
    if (cached)
        return cached;
    const karma = emptyKarma();
    const karmaByCommunity = Object.create(null);
    for (const comment of accountComments !== null && accountComments !== void 0 ? accountComments : []) {
        addCommentKarma(karma, comment);
        const address = comment.communityAddress;
        if (typeof address === "string" && address) {
            addCommentKarma(((_a = karmaByCommunity[address]) !== null && _a !== void 0 ? _a : (karmaByCommunity[address] = emptyKarma())), comment);
        }
    }
    const result = { karma, karmaByCommunity };
    if (accountComments)
        karmaByHistory.set(accountComments, result);
    return result;
};
// Account results are mutable. Share the history scan, never another consumer's score objects.
const copyAccountKarma = (comments) => {
    const scores = getAccountKarma(comments);
    const karmaByCommunity = Object.create(null);
    for (const address in scores.karmaByCommunity) {
        karmaByCommunity[address] = Object.assign({}, scores.karmaByCommunity[address]);
    }
    return { karma: Object.assign({}, scores.karma), karmaByCommunity };
};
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