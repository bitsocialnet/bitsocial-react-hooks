var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import utils from "../../lib/utils/index.js";
import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode, withLogTags } from "../../lib/log-tags.js";
// include replies pages store with feeds for debugging
export const log = Logger({ namespace: "bitsocial-react-hooks:replies:stores" });
import accountsStore from "../accounts/index.js";
import { isClientRetired, onClientRetired, withClient } from "../accounts/client-lifecycle.js";
import commentsStore from "../comments/index.js";
import { addChildrenRepliesFeedsToAddToStore } from "./utils.js";
import localForageLru from "../../lib/localforage-lru/index.js";
import createStore from "zustand";
import assert from "../../lib/assert.js";
import { getReplyPageSortType, resolveReplySortType } from "../../lib/page-sorts.js";
const repliesPagesDatabase = localForageLru.createInstance({
    name: "bitsocialReactHooks-repliesPages",
    size: 500,
});
const repliesPagesStore = createStore((setState, getState) => ({
    // TODO: eventually clear old pages and comments from memory
    repliesPages: {},
    comments: {},
    addNextRepliesPageToStore: (comment, sortType, account) => __awaiter(void 0, void 0, void 0, function* () {
        var _a, _b, _c, _d;
        assert((comment === null || comment === void 0 ? void 0 : comment.cid) && typeof (comment === null || comment === void 0 ? void 0 : comment.cid) === "string", `repliesPagesStore.addNextRepliesPageToStore comment '${comment}' invalid`);
        assert(sortType === undefined || (typeof sortType === "string" && sortType.length > 0), `repliesPagesStore.addNextRepliesPageToStore sortType '${sortType}' invalid`);
        const resolvedSortType = resolveReplySortType(comment, sortType);
        if (!resolvedSortType) {
            return;
        }
        sortType = resolvedSortType;
        assert(typeof ((_a = account === null || account === void 0 ? void 0 : account.pkc) === null || _a === void 0 ? void 0 : _a.createComment) === "function", `repliesPagesStore.addNextRepliesPageToStore account '${account}' invalid`);
        // check the preloaded replies on comment.replies.pages first, then the comment.replies.pageCids
        const repliesLog = withLogTags(log, {
            parentCid: comment.cid,
            publicKey: comment.communityPublicKey,
        });
        const repliesFirstPageCid = getRepliesFirstPageCid(comment, sortType);
        if (!repliesFirstPageCid) {
            repliesLog(`repliesPagesStore.addNextRepliesPageToStore comment '${comment === null || comment === void 0 ? void 0 : comment.cid}' sortType '${sortType}' no repliesFirstPageCid`);
            return;
        }
        // all replies pages in store
        const repliesPagesStore = getState();
        // only specific pages of the comment+sortType
        const repliesPages = getRepliesPages(comment, sortType, repliesPagesStore.repliesPages);
        // if no pages exist yet, add the first page
        let pageCidToAdd;
        if (!repliesPages.length) {
            pageCidToAdd = repliesFirstPageCid;
        }
        else {
            const nextCid = (_b = repliesPages[repliesPages.length - 1]) === null || _b === void 0 ? void 0 : _b.nextCid;
            // if last nextCid is undefined, reached end of pages
            if (!nextCid) {
                repliesLog.trace("repliesPagesStore.addNextRepliesPageToStore no more pages", {
                    commentCid: comment.cid,
                    sortType,
                });
                return;
            }
            pageCidToAdd = nextCid;
        }
        // page is already added or pending
        const pendingKey = account.id + pageCidToAdd;
        if (repliesPagesStore.repliesPages[pageCidToAdd] ||
            pageFetchIsPending(pendingKey, account.pkc)) {
            return;
        }
        const pendingFetch = { pkc: account.pkc, failed: false };
        fetchPagePending[pendingKey] = [...(fetchPagePending[pendingKey] || []), pendingFetch];
        let page;
        try {
            page = yield fetchPage(pageCidToAdd, comment, account, pendingFetch);
            repliesLog.trace("repliesPagesStore.addNextRepliesPageToStore comment.replies.getPage", {
                pageCid: pageCidToAdd,
                commentCid: comment.cid,
                communityAddress: comment.communityAddress,
            });
        }
        catch (e) {
            throw e;
        }
        finally {
            fetchPagePending[pendingKey] = (_c = fetchPagePending[pendingKey]) === null || _c === void 0 ? void 0 : _c.filter((fetch) => fetch !== pendingFetch);
        }
        // find new comments in the page (missing-or-fresher: insert when absent or incoming is fresher)
        const flattenedComments = utils.flattenCommentsPages(page);
        const { comments } = getState();
        let hasNewComments = false;
        const newComments = {};
        for (const comment of flattenedComments) {
            if (!comment.cid)
                continue;
            const existing = comments[comment.cid];
            const incomingFresh = Math.max(comment.updatedAt || 0, comment.timestamp || 0, 0);
            const existingFresh = existing
                ? Math.max(existing.updatedAt || 0, existing.timestamp || 0, 0)
                : -1;
            if (!existing || incomingFresh > existingFresh) {
                // don't clone the comment to save memory, comments remain a pointer to the page object
                newComments[comment.cid] = comment;
                hasNewComments = true;
            }
        }
        // add missing children replies feeds
        addChildrenRepliesFeedsToAddToStore(page, comment);
        setState(({ repliesPages, comments }) => {
            const newState = { repliesPages: Object.assign(Object.assign({}, repliesPages), { [pageCidToAdd]: page }) };
            if (hasNewComments) {
                newState.comments = Object.assign(Object.assign({}, comments), newComments);
            }
            return newState;
        });
        repliesLog("repliesPagesStore.addNextRepliesPageToStore", {
            pageCid: pageCidToAdd,
            commentCid: comment.cid,
            sortType,
            commentCount: (_d = page.comments) === null || _d === void 0 ? void 0 : _d.length,
        });
        // when publishing a comment, you don't yet know its CID
        // so when a new comment is fetched, check to see if it's your own
        // comment, and if yes, add the CID to your account comments database
        for (const comment of flattenedComments) {
            accountsStore
                .getState()
                .accountsActionsInternal.addCidToAccountComment(comment)
                .catch((error) => withLogTags(log, {
                cid: comment === null || comment === void 0 ? void 0 : comment.cid,
                parentCid: comment === null || comment === void 0 ? void 0 : comment.parentCid,
                publicKey: comment === null || comment === void 0 ? void 0 : comment.communityPublicKey,
            }).error("repliesPagesStore.addNextRepliesPageToStore addCidToAccountComment error", {
                commentCid: comment.cid,
                errorCode: getLogErrorCode(error),
            }));
        }
    }),
    // comments contain preloaded pages, those page comments must be added separately
    addRepliesPageCommentsToStore: (comment) => {
        var _a;
        if (!((_a = comment.replies) === null || _a === void 0 ? void 0 : _a.pages)) {
            return;
        }
        // find new comments in the page (missing-or-fresher: insert when absent or incoming is fresher)
        const flattenedComments = utils.flattenCommentsPages(comment.replies.pages);
        const { comments } = getState();
        let hasNewComments = false;
        const newComments = {};
        for (const c of flattenedComments) {
            if (!c.cid)
                continue;
            const existing = comments[c.cid];
            const incomingFresh = Math.max(c.updatedAt || 0, c.timestamp || 0, 0);
            const existingFresh = existing
                ? Math.max(existing.updatedAt || 0, existing.timestamp || 0, 0)
                : -1;
            if (!existing || incomingFresh > existingFresh) {
                // don't clone the comment to save memory, comments remain a pointer to the page object
                newComments[c.cid] = c;
                hasNewComments = true;
            }
        }
        if (!hasNewComments) {
            return;
        }
        setState(({ comments }) => {
            return { comments: Object.assign(Object.assign({}, comments), newComments) };
        });
        withLogTags(log, { parentCid: comment.cid, publicKey: comment.communityPublicKey })("repliesPagesStore.addRepliesPageCommentsToStore", { commentCid: comment.cid, commentCount: flattenedComments.length });
    },
}));
// set clients states on comments store so the frontend can display it, dont persist in db because a reload cancels updating
const onCommentRepliesClientsStateChange = (commentCid) => {
    const project = (clientState, clientType, sortType, clientUrl, retiring) => {
        const client = { state: clientState };
        commentsStore.setState((state) => {
            var _a, _b, _c, _d;
            // make sure not undefined, sometimes happens in e2e tests
            if (!state.comments[commentCid]) {
                return {};
            }
            const comment = Object.assign({}, state.comments[commentCid]);
            // Another account may now own the same projection.
            if (retiring && ((_d = (_c = (_b = (_a = comment.replies) === null || _a === void 0 ? void 0 : _a.clients) === null || _b === void 0 ? void 0 : _b[clientType]) === null || _c === void 0 ? void 0 : _c[sortType]) === null || _d === void 0 ? void 0 : _d[clientUrl]) !== retiring)
                return state;
            comment.replies = Object.assign({}, comment.replies);
            comment.replies.clients = Object.assign({}, comment.replies.clients);
            comment.replies.clients[clientType] = Object.assign({}, comment.replies.clients[clientType]);
            comment.replies.clients[clientType][sortType] = Object.assign({}, comment.replies.clients[clientType][sortType]);
            comment.replies.clients[clientType][sortType][clientUrl] = client;
            return { comments: Object.assign(Object.assign({}, state.comments), { [commentCid]: comment }) };
        });
        if (clientState !== "stopped") {
            return () => project("stopped", clientType, sortType, clientUrl, client);
        }
    };
    return project;
};
const fetchPageComments = new Map();
const clearPageComments = (accountId) => {
    const cache = fetchPageComments.get(accountId);
    if (!cache)
        return;
    fetchPageComments.delete(accountId);
    cache.off();
    for (const { subscriptions } of cache.comments.values()) {
        for (const unsubscribe of subscriptions.values())
            unsubscribe();
    }
};
const getPageFetchComment = (comment, account) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    let cache = fetchPageComments.get(account.id);
    if (!cache || cache.pkc !== account.pkc) {
        clearPageComments(account.id);
        cache = {
            pkc: account.pkc,
            comments: new Map(),
            off: onClientRetired(account.pkc, () => clearPageComments(account.id)),
        };
        fetchPageComments.set(account.id, cache);
    }
    const cached = cache.comments.get(comment.cid);
    if (cached)
        return cached.instance;
    const instance = yield account.pkc.createComment({
        cid: comment.cid,
        postCid: comment.postCid,
        communityAddress: comment.communityAddress,
        depth: comment.depth,
    });
    // A concurrent page read may have populated or retired the cache during createComment.
    if (fetchPageComments.get(account.id) === cache) {
        const stored = cache.comments.get(comment.cid);
        if (stored)
            return stored.instance;
        const subscriptions = new Map();
        cache.comments.set(comment.cid, { instance, subscriptions });
        utils.pageClientsOnStateChange((_a = instance.replies) === null || _a === void 0 ? void 0 : _a.clients, onCommentRepliesClientsStateChange(comment.cid), subscriptions);
    }
    return instance;
});
let fetchPagePending = {};
const pageFetchIsPending = (key, pkc) => { var _a; return Boolean((_a = fetchPagePending[key]) === null || _a === void 0 ? void 0 : _a.some((fetch) => fetch.pkc === pkc || !fetch.failed)); };
// a page fetch stops retrying with its pkc client once its account was deleted, or setAccount gave
// the account another client. An account the accounts store didn't hold when the fetch started
// keeps retrying
const getShouldRetryPageFetch = (account) => {
    var _a;
    const accountWasStored = Boolean((_a = accountsStore.getState().accounts) === null || _a === void 0 ? void 0 : _a[account.id]);
    return () => {
        var _a;
        if (isClientRetired(account.pkc))
            return false;
        const storedAccount = (_a = accountsStore.getState().accounts) === null || _a === void 0 ? void 0 : _a[account.id];
        return storedAccount ? storedAccount.pkc === account.pkc : !accountWasStored;
    };
};
// When setAccount changes the protocol options, continue with the same account's new client
// unless another fetch of the page already uses it.
const getAccountWithNewPkc = (account, pendingKey, pendingFetch) => {
    var _a, _b;
    const storedAccount = (_a = accountsStore.getState().accounts) === null || _a === void 0 ? void 0 : _a[account.id];
    if (!storedAccount ||
        storedAccount.pkc === account.pkc ||
        ((_b = fetchPagePending[pendingKey]) === null || _b === void 0 ? void 0 : _b.some((fetch) => fetch !== pendingFetch && fetch.pkc === storedAccount.pkc))) {
        return;
    }
    return storedAccount;
};
const fetchPage = (pageCid, comment, account, pendingFetch) => __awaiter(void 0, void 0, void 0, function* () {
    const shouldRetry = getShouldRetryPageFetch(account);
    // replies page is cached
    const cachedRepliesPage = yield repliesPagesDatabase.getItem(pageCid);
    if (cachedRepliesPage) {
        return cachedRepliesPage;
    }
    const onError = (error) => {
        if (pendingFetch) {
            pendingFetch.failed = true;
        }
        withLogTags(log, { parentCid: comment.cid, publicKey: comment.communityPublicKey }).error(`repliesPagesStore comment '${comment.cid}' failed comment.replies.getPage page cid '${pageCid}':`, { errorCode: getLogErrorCode(error) });
    };
    let fetchedRepliesPage;
    try {
        if (isClientRetired(account.pkc))
            throw Error("Replies page client retired");
        const instance = yield withClient(account.pkc, () => getPageFetchComment(comment, account));
        if (isClientRetired(account.pkc))
            throw Error("Replies page client retired");
        fetchedRepliesPage = yield utils.retryInfinity(() => withClient(account.pkc, () => instance.replies.getPage({ cid: pageCid })), { onError, shouldRetry });
    }
    catch (error) {
        const accountWithNewPkc = getAccountWithNewPkc(account, account.id + pageCid, pendingFetch);
        if (!accountWithNewPkc) {
            throw error;
        }
        // the fetch continues as a new fetch with the new client, starting from the page cache
        if (pendingFetch) {
            pendingFetch.pkc = accountWithNewPkc.pkc;
            pendingFetch.failed = false;
        }
        return fetchPage(pageCid, comment, accountWithNewPkc, pendingFetch);
    }
    yield repliesPagesDatabase.setItem(pageCid, utils.clone(fetchedRepliesPage));
    return fetchedRepliesPage;
});
/**
 * Util function to get all pages in the store for a
 * specific comment+sortType using `RepliesPage.nextCid`
 */
export const getRepliesPages = (comment, sortType, repliesPages) => {
    var _a;
    assert(repliesPages && typeof repliesPages === "object", `getRepliesPages repliesPages '${repliesPages}' invalid`);
    const pages = [];
    const firstPageCid = getRepliesFirstPageCid(comment, sortType);
    // comment has no pages
    // TODO: if a loaded comment doesn't have a first page, it's unclear what we should do
    // should we try to use another sort type by default, like 'best', or should we just ignore it?
    // 'return pages' to ignore it for now
    if (!firstPageCid) {
        return pages;
    }
    const firstPage = repliesPages[firstPageCid];
    if (!firstPage) {
        return pages;
    }
    pages.push(firstPage);
    while (true) {
        const nextCid = (_a = pages[pages.length - 1]) === null || _a === void 0 ? void 0 : _a.nextCid;
        const repliesPage = nextCid && repliesPages[nextCid];
        if (!repliesPage) {
            return pages;
        }
        pages.push(repliesPage);
    }
};
export const getRepliesFirstPageCid = (comment, sortType) => {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    assert(comment === null || comment === void 0 ? void 0 : comment.cid, `getRepliesFirstPageCid comment '${comment}' invalid`);
    assert(sortType === undefined || (typeof sortType === "string" && sortType.length > 0), `getRepliesFirstPageCid sortType '${sortType}' invalid`);
    // replies served client-side from a complete preloaded page read that page instead of their own
    const pageSortType = getReplyPageSortType(comment, sortType);
    if (!pageSortType) {
        return;
    }
    // comment has preloaded replies for sort type
    if ((_c = (_b = (_a = comment.replies) === null || _a === void 0 ? void 0 : _a.pages) === null || _b === void 0 ? void 0 : _b[pageSortType]) === null || _c === void 0 ? void 0 : _c.comments) {
        return (_f = (_e = (_d = comment.replies) === null || _d === void 0 ? void 0 : _d.pages) === null || _e === void 0 ? void 0 : _e[pageSortType]) === null || _f === void 0 ? void 0 : _f.nextCid;
    }
    return (_h = (_g = comment.replies) === null || _g === void 0 ? void 0 : _g.pageCids) === null || _h === void 0 ? void 0 : _h[pageSortType];
    // TODO: if a loaded comment doesn't have a first page, it's unclear what we should do
    // should we try to use another sort type by default, like 'best', or should we just ignore it?
};
// reset store in between tests
const originalState = repliesPagesStore.getState();
// async function because some stores have async init
export const resetRepliesPagesStore = () => __awaiter(void 0, void 0, void 0, function* () {
    fetchPagePending = {};
    for (const accountId of fetchPageComments.keys())
        clearPageComments(accountId);
    // destroy all component subscriptions to the store
    repliesPagesStore.destroy();
    // restore original state
    repliesPagesStore.setState(originalState);
});
// reset database and store in between tests
export const resetRepliesPagesDatabaseAndStore = () => __awaiter(void 0, void 0, void 0, function* () {
    yield localForageLru.createInstance({ name: "bitsocialReactHooks-repliesPages" }).clear();
    yield resetRepliesPagesStore();
});
export default repliesPagesStore;
//# sourceMappingURL=replies-pages-store.js.map