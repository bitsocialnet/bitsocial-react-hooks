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
import isEqual from "../../lib/is-equal.js";
import { authorIsBlocked } from "../../lib/author-identity.js";
import { isFlatSortType, resolveReplySortType } from "../../lib/page-sorts.js";
import { commentIsValid } from "../../lib/utils/index.js";
// The account store replaces a notification on updates. Keep the validated thread copy
// separate so neither inbox metadata nor its provisional status leaks into page records.
const validated = new WeakMap();
const provisional = new WeakSet();
export const isNotificationReply = (reply) => provisional.has(reply);
const validateReply = (source, pkc) => __awaiter(void 0, void 0, void 0, function* () {
    let cache = validated.get(pkc);
    if (!cache) {
        cache = new WeakMap();
        validated.set(pkc, cache);
    }
    if (cache.has(source))
        return cache.get(source);
    const { markedAsRead: _markedAsRead } = source, reply = __rest(source, ["markedAsRead"]);
    // An invalid inbox entry must not disqualify the community's actual pages.
    if (!(yield commentIsValid(reply, { validateReplies: false, blockCommunity: false }, pkc)))
        return;
    provisional.add(reply);
    cache.set(source, reply);
    return reply;
});
// With no inbox entries a feed update needs neither a parent index nor any key checks.
export const hasNotifications = ({ accountsCommentsReplies }) => Object.values(accountsCommentsReplies !== null && accountsCommentsReplies !== void 0 ? accountsCommentsReplies : {}).some((inbox) => Object.keys(inbox).length > 0);
// Index each selected account's inbox once per pass for all its nested feeds.
export const getNotificationReplies = (feedsOptions_1, comments_1, _a) => __awaiter(void 0, [feedsOptions_1, comments_1, _a], void 0, function* (feedsOptions, comments, { accounts, accountsCommentsReplies, accountsDeletedNotifications }) {
    const replies = new Map();
    if (!accountsCommentsReplies)
        return replies;
    const parents = new Map();
    for (const { accountId, commentCid, flat, postCid, sortType } of Object.values(feedsOptions)) {
        if (!accountsCommentsReplies[accountId])
            continue;
        if (!parents.has(accountId))
            parents.set(accountId, { direct: new Set(), flatPosts: new Set() });
        const { direct, flatPosts } = parents.get(accountId);
        direct.add(commentCid);
        if (flat || isFlatSortType(sortType !== null && sortType !== void 0 ? sortType : resolveReplySortType(comments[commentCid])))
            flatPosts.add(postCid !== null && postCid !== void 0 ? postCid : commentCid);
    }
    for (const [accountId, { direct, flatPosts }] of parents) {
        const account = accounts[accountId];
        if (!(account === null || account === void 0 ? void 0 : account.pkc))
            continue;
        const { blockedAddresses, blockedCids } = account;
        const candidates = Object.entries(accountsCommentsReplies[accountId]).filter(([cid, reply]) => {
            var _a, _b, _c, _d, _e, _f, _g;
            return cid &&
                (reply === null || reply === void 0 ? void 0 : reply.cid) === cid &&
                reply.parentCid &&
                reply.cid !== reply.parentCid &&
                (direct.has(reply.parentCid) || flatPosts.has(reply.postCid)) &&
                !((_a = accountsDeletedNotifications === null || accountsDeletedNotifications === void 0 ? void 0 : accountsDeletedNotifications[accountId]) === null || _a === void 0 ? void 0 : _a[cid]) &&
                !(blockedAddresses === null || blockedAddresses === void 0 ? void 0 : blockedAddresses[reply.communityAddress]) &&
                !(blockedAddresses === null || blockedAddresses === void 0 ? void 0 : blockedAddresses[(_d = (_c = (_b = reply.raw) === null || _b === void 0 ? void 0 : _b.comment) === null || _c === void 0 ? void 0 : _c.communityPublicKey) !== null && _d !== void 0 ? _d : reply.communityPublicKey]) &&
                !(blockedAddresses === null || blockedAddresses === void 0 ? void 0 : blockedAddresses[(_g = (_f = (_e = reply.raw) === null || _e === void 0 ? void 0 : _e.comment) === null || _f === void 0 ? void 0 : _f.communityName) !== null && _g !== void 0 ? _g : reply.communityName]) &&
                !authorIsBlocked(reply.author, (value) => !!(blockedAddresses === null || blockedAddresses === void 0 ? void 0 : blockedAddresses[value])) &&
                !(blockedCids === null || blockedCids === void 0 ? void 0 : blockedCids[cid]) &&
                !(blockedCids === null || blockedCids === void 0 ? void 0 : blockedCids[reply.parentCid]) &&
                !(blockedCids === null || blockedCids === void 0 ? void 0 : blockedCids[reply.postCid]) &&
                !reply.pendingApproval &&
                reply.approved !== false &&
                !reply.removed &&
                !reply.deleted &&
                !reply.purged;
        });
        if (!candidates.length)
            continue;
        const byParent = new Map();
        const checked = yield Promise.all(candidates.map(([, reply]) => validateReply(reply, account.pkc)));
        for (const reply of checked) {
            if (!reply)
                continue;
            if (!byParent.has(reply.parentCid))
                byParent.set(reply.parentCid, []);
            byParent.get(reply.parentCid).push(reply);
        }
        replies.set(accountId, byParent);
    }
    return replies;
});
// Loaded feeds normally keep their original objects and order. An inbox-only reply
// instead follows its notification until the actual page can take over its slot.
export const reconcileNotificationReplies = (feedsOptions_1, loadedFeeds_1, filteredSortedFeeds_1, _a) => __awaiter(void 0, [feedsOptions_1, loadedFeeds_1, filteredSortedFeeds_1, _a], void 0, function* (feedsOptions, loadedFeeds, filteredSortedFeeds, { accounts }) {
    var _b, _c;
    let next = loadedFeeds;
    for (const [feedName, feed] of Object.entries(loadedFeeds)) {
        if (!feed.some(isNotificationReply))
            continue;
        const byCid = new Map((_b = filteredSortedFeeds[feedName]) === null || _b === void 0 ? void 0 : _b.map((reply) => [reply.cid, reply]));
        const updated = [];
        for (const entry of feed) {
            if (!isNotificationReply(entry)) {
                updated.push(entry);
                continue;
            }
            const reply = byCid.get(entry.cid);
            if (!reply)
                continue;
            if (isNotificationReply(reply) ||
                (yield commentIsValid(reply, { validateReplies: false }, (_c = accounts[feedsOptions[feedName].accountId]) === null || _c === void 0 ? void 0 : _c.pkc))) {
                updated.push(reply);
            }
        }
        if (updated.length === feed.length && updated.every((reply, i) => reply === feed[i]))
            continue;
        if (next === loadedFeeds)
            next = Object.assign({}, loadedFeeds);
        next[feedName] = updated;
    }
    return next;
});
const visibilityChanged = (current, previous, id) => {
    var _a, _b, _c, _d, _e, _f;
    return ((_a = current.accounts[id]) === null || _a === void 0 ? void 0 : _a.blockedAddresses) !== ((_b = previous.accounts[id]) === null || _b === void 0 ? void 0 : _b.blockedAddresses) ||
        ((_c = current.accounts[id]) === null || _c === void 0 ? void 0 : _c.blockedCids) !== ((_d = previous.accounts[id]) === null || _d === void 0 ? void 0 : _d.blockedCids) ||
        ((_e = current.accounts[id]) === null || _e === void 0 ? void 0 : _e.pkc) !== ((_f = previous.accounts[id]) === null || _f === void 0 ? void 0 : _f.pkc);
};
export const notificationInputsChanged = (current, previous) => {
    var _a;
    return current.accountsCommentsReplies !== previous.accountsCommentsReplies ||
        current.accountsDeletedNotifications !== previous.accountsDeletedNotifications ||
        (current.accounts !== previous.accounts &&
            Object.keys((_a = previous.accountsCommentsReplies) !== null && _a !== void 0 ? _a : {}).some((id) => visibilityChanged(current, previous, id)));
};
// Inbox writes already schedule a follow-up pass. Only discard completed validation
// when a row this pass could show changed or is no longer visible to its account.
export const notificationRepliesInvalidated = (replies, current, previous) => {
    var _a, _b, _c, _d;
    if (!(replies === null || replies === void 0 ? void 0 : replies.size) || !notificationInputsChanged(current, previous))
        return false;
    for (const [id, byParent] of replies) {
        if (!byParent.size)
            continue;
        if (visibilityChanged(current, previous, id))
            return true;
        for (const rows of byParent.values()) {
            for (const reply of rows) {
                const source = (_a = current.accountsCommentsReplies[id]) === null || _a === void 0 ? void 0 : _a[reply.cid];
                if (!source || ((_c = (_b = current.accountsDeletedNotifications) === null || _b === void 0 ? void 0 : _b[id]) === null || _c === void 0 ? void 0 : _c[reply.cid]))
                    return true;
                if (source === ((_d = previous.accountsCommentsReplies[id]) === null || _d === void 0 ? void 0 : _d[reply.cid]))
                    continue;
                const { markedAsRead: _markedAsRead } = source, updated = __rest(source, ["markedAsRead"]);
                if (!isEqual(updated, reply))
                    return true;
            }
        }
    }
    return false;
};
//# sourceMappingURL=notification-replies.js.map