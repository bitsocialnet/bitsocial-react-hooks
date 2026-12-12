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
// include communities pages store with feeds for debugging
export const log = Logger({ namespace: "bitsocial-react-hooks:feeds:stores" });
import accountsStore from "../accounts/index.js";
import { isClientRetired, onClientRetired, withClient } from "../accounts/client-lifecycle.js";
import communitiesStore from "../communities/index.js";
import localForageLru from "../../lib/localforage-lru/index.js";
import createStore from "zustand";
import assert from "../../lib/assert.js";
import { createPkcCommunity, getPkcCreateCommunity, normalizeCommentCommunityAddress, } from "../../lib/pkc-compat.js";
import { getPostPageSortType } from "../../lib/page-sorts.js";
const communitiesPagesDatabase = localForageLru.createInstance({
    name: "bitsocialReactHooks-communitiesPages",
    size: 500,
});
const getCommunityPageStoreKey = (pageCid, pageType, accountId) => {
    if (pageType === "modQueue") {
        assert(accountId && typeof accountId === "string", `getCommunityPageStoreKey accountId '${accountId}' invalid for modQueue`);
        return `${accountId}:${pageCid}`;
    }
    return pageCid;
};
/** Freshness for comparison: max(updatedAt, timestamp, 0). Used to decide add vs replace per CID. Exported for coverage. */
export const getCommentFreshness = (comment) => { var _a, _b; return Math.max((_a = comment === null || comment === void 0 ? void 0 : comment.updatedAt) !== null && _a !== void 0 ? _a : 0, (_b = comment === null || comment === void 0 ? void 0 : comment.timestamp) !== null && _b !== void 0 ? _b : 0, 0); };
let storedCommunityPageKeys = {};
// The page keys community records link to: the first page cids of every sort, followed through the
// stored pages' nextCid. A superset of the chain getCommunityPages walks for one sort.
const getLinkedCommunityPageKeys = (communityRecords, communitiesPages, pageType, accountId) => {
    var _a;
    const linkedPageKeys = new Set();
    for (const communityRecord of communityRecords) {
        const pages = communityRecord === null || communityRecord === void 0 ? void 0 : communityRecord[pageType];
        const firstPageCids = [
            ...Object.values((pages === null || pages === void 0 ? void 0 : pages.pageCids) || {}),
            ...Object.values((pages === null || pages === void 0 ? void 0 : pages.pages) || {}).map((page) => page === null || page === void 0 ? void 0 : page.nextCid),
        ];
        for (let pageCid of firstPageCids) {
            while (typeof pageCid === "string" && pageCid) {
                const pageKey = getCommunityPageStoreKey(pageCid, pageType, accountId);
                if (linkedPageKeys.has(pageKey)) {
                    break;
                }
                linkedPageKeys.add(pageKey);
                pageCid = (_a = communitiesPages[pageKey]) === null || _a === void 0 ? void 0 : _a.nextCid;
            }
        }
    }
    return linkedPageKeys;
};
// A community update replaces its page cids, and getCommunityPages only walks from the current ones,
// so the previous page chains are never read again. Without dropping them, a feed left open keeps a
// copy of its communities' pages for every update it fetched pages after. Only pages of this
// community are checked, against its stored records and the record the caller fetched with, so a
// page fetched with a record that was replaced meanwhile doesn't drop the current chain. A later
// page shared by the old and new chains is dropped until the new chain reaches it again, and is then
// read back from the pages database.
const removeUnlinkedCommunityPages = (communitiesPages, community) => {
    var _a;
    const storedPageKeys = storedCommunityPageKeys[community.address];
    if (!storedPageKeys) {
        return;
    }
    const communityRecords = [
        community,
        ...Object.values(((_a = communitiesStore.getState()) === null || _a === void 0 ? void 0 : _a.communities) || {}).filter((communityRecord) => (communityRecord === null || communityRecord === void 0 ? void 0 : communityRecord.address) === community.address),
    ];
    const linkedPageKeys = {};
    const unlinkedPageKeys = [];
    for (const pageKey in storedPageKeys) {
        if (!communitiesPages[pageKey]) {
            // already removed, e.g. by invalidateCommunityPages
            delete storedPageKeys[pageKey];
            continue;
        }
        const { pageType, accountId } = storedPageKeys[pageKey];
        const pageTypeAndAccount = `${pageType}:${accountId}`;
        if (!linkedPageKeys[pageTypeAndAccount]) {
            linkedPageKeys[pageTypeAndAccount] = getLinkedCommunityPageKeys(communityRecords, communitiesPages, pageType, accountId);
        }
        if (!linkedPageKeys[pageTypeAndAccount].has(pageKey)) {
            unlinkedPageKeys.push(pageKey);
        }
    }
    for (const pageKey of unlinkedPageKeys) {
        delete communitiesPages[pageKey];
        delete storedPageKeys[pageKey];
    }
};
const communitiesPagesStore = createStore((setState, getState) => ({
    // pages a community no longer links to are dropped when one of its pages is added
    // TODO: eventually clear old comments from memory
    communitiesPages: {},
    comments: {},
    addNextCommunityPageToStore: (community, sortType, account, modQueue) => __awaiter(void 0, void 0, void 0, function* () {
        var _a, _b, _c;
        assert((community === null || community === void 0 ? void 0 : community.address) && typeof (community === null || community === void 0 ? void 0 : community.address) === "string", `communitiesPagesStore.addNextCommunityPageToStore community '${community}' invalid`);
        assert(sortType === undefined || (typeof sortType === "string" && sortType.length > 0), `communitiesPagesStore.addNextCommunityPageToStore sortType '${sortType}' invalid`);
        assert(typeof getPkcCreateCommunity(account === null || account === void 0 ? void 0 : account.pkc) === "function", `communitiesPagesStore.addNextCommunityPageToStore account '${account}' invalid`);
        assert(!modQueue || Array.isArray(modQueue), `communitiesPagesStore.addNextCommunityPageToStore modQueue '${modQueue}' invalid`);
        const communityLog = withLogTags(log, { publicKey: community.publicKey });
        let pageType = "posts";
        if (modQueue === null || modQueue === void 0 ? void 0 : modQueue[0]) {
            // TODO: allow multiple modQueue at once, fow now only use first in array
            // TODO: fix 'sortType' is not accurate variable name when pageType is 'modQueue'
            sortType = modQueue[0];
            pageType = "modQueue";
        }
        // check the preloaded posts on community.posts.pages first, then the community.posts.pageCids
        const communityFirstPageCid = getCommunityFirstPageCid(community, sortType, pageType);
        if (!communityFirstPageCid) {
            communityLog(`communitiesPagesStore.addNextCommunityPageToStore community '${community === null || community === void 0 ? void 0 : community.address}' sortType '${sortType}' no communityFirstPageCid`);
            return;
        }
        // all communities pages in store
        const { communitiesPages } = getState();
        // only specific pages of the community+sortType
        const communityPages = getCommunityPages(community, sortType, communitiesPages, pageType, account.id);
        // if no pages exist yet, add the first page
        let pageCidToAdd;
        if (!communityPages.length) {
            pageCidToAdd = communityFirstPageCid;
        }
        else {
            const nextCid = (_a = communityPages[communityPages.length - 1]) === null || _a === void 0 ? void 0 : _a.nextCid;
            // if last nextCid is undefined, reached end of pages
            if (!nextCid) {
                communityLog.trace("communitiesPagesStore.addNextCommunityPageToStore no more pages", {
                    communityAddress: community.address,
                    sortType,
                });
                return;
            }
            pageCidToAdd = nextCid;
        }
        // page is already added or pending
        const pageStoreKeyToAdd = getCommunityPageStoreKey(pageCidToAdd, pageType, account.id);
        if (communitiesPages[pageStoreKeyToAdd] ||
            pageFetchIsPending(pageStoreKeyToAdd, account.pkc)) {
            return;
        }
        const pendingFetch = { pkc: account.pkc, failed: false };
        fetchPagePending[pageStoreKeyToAdd] = [
            ...(fetchPagePending[pageStoreKeyToAdd] || []),
            pendingFetch,
        ];
        let page;
        try {
            page = yield fetchPage(pageCidToAdd, community, account, pageType, pendingFetch);
            communityLog.trace("communitiesPagesStore.addNextCommunityPageToStore community.posts.getPage", {
                pageCid: pageCidToAdd,
                communityAddress: community.address,
            });
        }
        catch (e) {
            throw e;
        }
        finally {
            fetchPagePending[pageStoreKeyToAdd] = (_b = fetchPagePending[pageStoreKeyToAdd]) === null || _b === void 0 ? void 0 : _b.filter((fetch) => fetch !== pendingFetch);
        }
        // find new comments in the page
        const flattenedComments = utils.flattenCommentsPages(page);
        const { comments } = getState();
        let hasNewComments = false;
        const newComments = {};
        if (pageType !== "modQueue") {
            for (const comment of flattenedComments) {
                const normalizedComment = normalizeCommentCommunityAddress(comment);
                const existing = comments[normalizedComment.cid];
                if (normalizedComment.cid &&
                    (!existing || getCommentFreshness(normalizedComment) > getCommentFreshness(existing))) {
                    // don't clone the comment to save memory, comments remain a pointer to the page object
                    newComments[normalizedComment.cid] = normalizedComment;
                    hasNewComments = true;
                }
            }
        }
        storedCommunityPageKeys[community.address] = Object.assign(Object.assign({}, storedCommunityPageKeys[community.address]), { [pageStoreKeyToAdd]: { pageType, accountId: account.id } });
        setState(({ communitiesPages, comments }) => {
            const nextCommunitiesPages = Object.assign(Object.assign({}, communitiesPages), { [pageStoreKeyToAdd]: page });
            removeUnlinkedCommunityPages(nextCommunitiesPages, community);
            const newState = { communitiesPages: nextCommunitiesPages };
            if (hasNewComments) {
                newState.comments = Object.assign(Object.assign({}, comments), newComments);
            }
            return newState;
        });
        communityLog("communitiesPagesStore.addNextCommunityPageToStore", {
            pageCid: pageCidToAdd,
            communityAddress: community.address,
            sortType,
            commentCount: (_c = page.comments) === null || _c === void 0 ? void 0 : _c.length,
        });
        // when publishing a comment, you don't yet know its CID
        // so when a new comment is fetched, check to see if it's your own
        // comment, and if yes, add the CID to your account comments database
        for (const comment of flattenedComments) {
            accountsStore
                .getState()
                .accountsActionsInternal.addCidToAccountComment(normalizeCommentCommunityAddress(comment))
                .catch((error) => withLogTags(log, {
                publicKey: community.publicKey,
                cid: comment.cid,
                parentCid: comment.parentCid,
            }).error("communitiesPagesStore.addNextCommunityPageToStore addCidToAccountComment error", { commentCid: comment.cid, errorCode: getLogErrorCode(error) }));
        }
    }),
    invalidateCommunityPages: (community, sortType, modQueue, accountId) => __awaiter(void 0, void 0, void 0, function* () {
        var _a, _b;
        assert((community === null || community === void 0 ? void 0 : community.address) && typeof (community === null || community === void 0 ? void 0 : community.address) === "string", `communitiesPagesStore.invalidateCommunityPages community '${community}' invalid`);
        assert(sortType === undefined || (typeof sortType === "string" && sortType.length > 0), `communitiesPagesStore.invalidateCommunityPages sortType '${sortType}' invalid`);
        assert(!modQueue || Array.isArray(modQueue), `communitiesPagesStore.invalidateCommunityPages modQueue '${modQueue}' invalid`);
        let pageType = "posts";
        if (modQueue === null || modQueue === void 0 ? void 0 : modQueue[0]) {
            // TODO: allow multiple modQueue at once, for now only use first in array
            // TODO: fix 'sortType' is not accurate variable name when pageType is 'modQueue'
            sortType = modQueue[0];
            pageType = "modQueue";
        }
        const firstPageCid = getCommunityFirstPageCid(community, sortType, pageType);
        if (!firstPageCid) {
            return;
        }
        const { communitiesPages } = getState();
        const firstPageKey = getCommunityPageStoreKey(firstPageCid, pageType, accountId);
        const pageKeysToInvalidate = new Set([firstPageKey]);
        let nextPageCid = (_a = communitiesPages[firstPageKey]) === null || _a === void 0 ? void 0 : _a.nextCid;
        while (nextPageCid) {
            const nextPageKey = getCommunityPageStoreKey(nextPageCid, pageType, accountId);
            pageKeysToInvalidate.add(nextPageKey);
            nextPageCid = (_b = communitiesPages[nextPageKey]) === null || _b === void 0 ? void 0 : _b.nextCid;
        }
        yield Promise.all([...pageKeysToInvalidate].map((pageKey) => communitiesPagesDatabase.removeItem(pageKey)));
        setState(({ communitiesPages }) => {
            const nextCommunitiesPages = Object.assign({}, communitiesPages);
            for (const pageKey of pageKeysToInvalidate) {
                delete nextCommunitiesPages[pageKey];
            }
            return { communitiesPages: nextCommunitiesPages };
        });
    }),
    // communities contain preloaded pages, those page comments must be added separately
    addCommunityPageCommentsToStore: (community) => {
        var _a;
        if (!((_a = community.posts) === null || _a === void 0 ? void 0 : _a.pages)) {
            return;
        }
        // find new comments in the page
        const flattenedComments = utils.flattenCommentsPages(community.posts.pages);
        const { comments } = getState();
        let hasNewComments = false;
        const newComments = {};
        for (const comment of flattenedComments) {
            const existing = comments[comment.cid];
            if (comment.cid &&
                (!existing || getCommentFreshness(comment) > getCommentFreshness(existing))) {
                // don't clone the comment to save memory, comments remain a pointer to the page object
                newComments[comment.cid] = comment;
                hasNewComments = true;
            }
        }
        if (!hasNewComments) {
            return;
        }
        setState(({ comments }) => {
            return { comments: Object.assign(Object.assign({}, comments), newComments) };
        });
        withLogTags(log, { publicKey: community === null || community === void 0 ? void 0 : community.publicKey })("communitiesPagesStore.addCommunityPageCommentsToStore", { communityAddress: community.address, commentCount: flattenedComments.length });
    },
}));
// set clients states on communities store so the frontend can display it, dont persist in db because a reload cancels updating
const onCommunityPageClientStateChange = (community, pageType) => {
    var _a;
    // A named community can be stored under its name or the key used to look it up.
    const { address, publicKey } = community;
    const keys = new Set([address, publicKey, (_a = community.anchor) === null || _a === void 0 ? void 0 : _a.publicKey]);
    const project = (clientState, clientType, sortType, clientUrl, retiring) => {
        const projection = { state: clientState };
        communitiesStore.setState((state) => {
            var _a, _b, _c;
            let communities = state.communities;
            for (const key of keys) {
                const stored = key && communities[key];
                if (!stored ||
                    stored.address !== address ||
                    (stored.publicKey && publicKey && publicKey !== stored.publicKey))
                    continue;
                const pages = stored[pageType];
                const clients = pages === null || pages === void 0 ? void 0 : pages.clients;
                // Another account or replacement client can own the same sort and URL.
                if (retiring && ((_b = (_a = clients === null || clients === void 0 ? void 0 : clients[clientType]) === null || _a === void 0 ? void 0 : _a[sortType]) === null || _b === void 0 ? void 0 : _b[clientUrl]) !== retiring)
                    continue;
                if (communities === state.communities)
                    communities = Object.assign({}, communities);
                communities[key] = Object.assign(Object.assign({}, stored), { [pageType]: Object.assign(Object.assign({}, pages), { clients: Object.assign(Object.assign({}, clients), { [clientType]: Object.assign(Object.assign({}, clients === null || clients === void 0 ? void 0 : clients[clientType]), { [sortType]: Object.assign(Object.assign({}, (_c = clients === null || clients === void 0 ? void 0 : clients[clientType]) === null || _c === void 0 ? void 0 : _c[sortType]), { [clientUrl]: projection }) }) }) }) });
            }
            return communities === state.communities ? state : { communities };
        });
        if (clientState !== "stopped") {
            return () => project("stopped", clientType, sortType, clientUrl, projection);
        }
    };
    return project;
};
const fetchPageCommunities = new Map();
const clearPageClientListeners = (entry) => {
    for (const unsubscribe of entry.subscriptions.values())
        unsubscribe();
    entry.subscriptions.clear();
};
const clearPageCommunities = (accountId) => {
    const cache = fetchPageCommunities.get(accountId);
    if (!cache)
        return;
    fetchPageCommunities.delete(accountId);
    cache.off();
    cache.communities.forEach(clearPageClientListeners);
};
const getPageCommunityRecord = (community) => { var _a, _b, _c; return (_b = (_a = community.raw) === null || _a === void 0 ? void 0 : _a.communityIpfs) !== null && _b !== void 0 ? _b : (_c = community.raw) === null || _c === void 0 ? void 0 : _c.localCommunity; };
// A retry can start with just a ref and receive the full record while the page is still pending.
const getPageCommunitySnapshot = (community) => {
    if (getPageCommunityRecord(community))
        return community;
    const stored = communitiesStore.getState().communities;
    for (const key of [community.address, community.publicKey]) {
        const candidate = key && stored[key];
        if ((candidate === null || candidate === void 0 ? void 0 : candidate.address) === community.address &&
            (!community.publicKey || community.publicKey === candidate.publicKey) &&
            getPageCommunityRecord(candidate))
            return candidate;
    }
    return community;
};
const getPageFetchCommunity = (community, account) => {
    var _a, _b, _c;
    let cache = fetchPageCommunities.get(account.id);
    if (!cache || cache.pkc !== account.pkc) {
        clearPageCommunities(account.id);
        cache = {
            pkc: account.pkc,
            communities: new Map(),
            off: onClientRetired(account.pkc, () => clearPageCommunities(account.id)),
        };
        fetchPageCommunities.set(account.id, cache);
    }
    const { communities } = cache;
    const record = getPageCommunityRecord(community);
    const recordId = record && ((_c = (_a = community.updateCid) !== null && _a !== void 0 ? _a : (_b = community.signature) === null || _b === void 0 ? void 0 : _b.signature) !== null && _c !== void 0 ? _c : record);
    const cached = communities.get(community.address);
    if (cached &&
        (!record || recordId === cached.recordId) &&
        (!community.publicKey || community.publicKey === cached.publicKey))
        return cached;
    if (cached)
        clearPageClientListeners(cached);
    // A cloned record gives pkc-js the IPNS topic, page CIDs and custom sorts on a cold start.
    // Partial records can still identify a named community by its public key.
    // pkc-js computes address as name || publicKey and recognizes a name by its dot.
    const addressIsName = community.address.includes(".");
    const name = (typeof community.name === "string" && community.name) ||
        (addressIsName ? community.address : undefined);
    const publicKey = (typeof community.publicKey === "string" && community.publicKey) ||
        (addressIsName ? undefined : community.address);
    const lookup = Object.assign(Object.assign({}, (name && { name })), (publicKey && { publicKey }));
    const createInstance = () => __awaiter(void 0, void 0, void 0, function* () {
        var _a;
        if (record) {
            try {
                const options = utils.clone(community);
                delete options.fetchedAt;
                const instance = yield createPkcCommunity(account.pkc, options);
                // A daemon can return an uninitialized local instance when given another account's remote snapshot.
                if (instance.address || !Object.keys(((_a = account.pkc.clients) === null || _a === void 0 ? void 0 : _a.pkcRpcClients) || {}).length)
                    return instance;
            }
            catch (error) {
                // Older cached records can contain embedded pages the current client cannot hydrate.
                withLogTags(log, { publicKey }).trace("failed to hydrate community for page fetch", {
                    errorCode: getLogErrorCode(error),
                });
            }
        }
        return createPkcCommunity(account.pkc, lookup);
    });
    const entry = {
        recordId,
        publicKey: community.publicKey,
        instance: withClient(account.pkc, createInstance).catch((error) => {
            if (communities.get(community.address) === entry)
                communities.delete(community.address);
            throw error;
        }),
        subscriptions: new Map(),
    };
    communities.set(community.address, entry);
    return entry;
};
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
const fetchPage = (pageCid, community, account, pageType, pendingFetch) => __awaiter(void 0, void 0, void 0, function* () {
    const communityAddress = community.address;
    const shouldRetry = getShouldRetryPageFetch(account);
    // community page is cached
    const pageStoreKey = getCommunityPageStoreKey(pageCid, pageType, account.id);
    const cachedCommunityPage = yield communitiesPagesDatabase.getItem(pageStoreKey);
    if (cachedCommunityPage) {
        return cachedCommunityPage;
    }
    let fetchedCommunityPage;
    try {
        // The account may have changed while reading the database or hydrating the community.
        if (isClientRetired(account.pkc))
            throw Error("Community page client retired");
        let snapshot = getPageCommunitySnapshot(community);
        let entry = getPageFetchCommunity(snapshot, account);
        let pages = (yield entry.instance)[pageType];
        if (isClientRetired(account.pkc))
            throw Error("Community page client retired");
        const fetchWithCurrentRecord = () => __awaiter(void 0, void 0, void 0, function* () {
            // A second request for this CID is deduplicated while the failed attempt is retrying.
            if (!getPageCommunityRecord(snapshot)) {
                const stored = getPageCommunitySnapshot(community);
                if (getPageCommunityRecord(stored)) {
                    entry = getPageFetchCommunity(stored, account);
                    pages = (yield entry.instance)[pageType];
                    snapshot = stored;
                }
            }
            const onStateChange = onCommunityPageClientStateChange(snapshot, pageType);
            const subscribe = () => {
                var _a;
                if (((_a = fetchPageCommunities.get(account.id)) === null || _a === void 0 ? void 0 : _a.communities.get(communityAddress)) === entry) {
                    utils.pageClientsOnStateChange(pages === null || pages === void 0 ? void 0 : pages.clients, onStateChange, entry.subscriptions);
                }
            };
            subscribe();
            const result = pages.getPage({ cid: pageCid });
            subscribe(); // pkc-js allocates some sort clients as the fetch starts
            return result;
        });
        const onError = (error) => {
            if (pendingFetch) {
                pendingFetch.failed = true;
            }
            withLogTags(log, { publicKey: community === null || community === void 0 ? void 0 : community.publicKey }).error(`communitiesPagesStore community '${communityAddress}' failed community.posts.getPage page cid '${pageCid}':`, { errorCode: getLogErrorCode(error) });
        };
        fetchedCommunityPage = yield utils.retryInfinity(() => withClient(account.pkc, fetchWithCurrentRecord), {
            onError,
            shouldRetry,
        });
    }
    catch (error) {
        const accountWithNewPkc = getAccountWithNewPkc(account, pageStoreKey, pendingFetch);
        if (!accountWithNewPkc) {
            throw error;
        }
        // the fetch continues as a new fetch with the new client, starting from the page cache
        if (pendingFetch) {
            pendingFetch.pkc = accountWithNewPkc.pkc;
            pendingFetch.failed = false;
        }
        return fetchPage(pageCid, community, accountWithNewPkc, pageType, pendingFetch);
    }
    yield communitiesPagesDatabase.setItem(pageStoreKey, utils.clone(fetchedCommunityPage));
    return fetchedCommunityPage;
});
/**
 * Util function to get all pages in the store for a
 * specific community+sortType using `CommunityPage.nextCid`
 */
export const getCommunityPages = (community, sortType, communitiesPages, pageType, accountId) => {
    var _a;
    assert(communitiesPages && typeof communitiesPages === "object", `getCommunityPages communitiesPages '${communitiesPages}' invalid`);
    const pages = [];
    const firstPageCid = getCommunityFirstPageCid(community, sortType, pageType);
    // community has no pages
    // TODO: if a loaded community doesn't have a first page, it's unclear what we should do
    // should we try to use another sort type by default, like 'hot', or should we just ignore it?
    // 'return pages' to ignore it for now
    if (!firstPageCid) {
        return pages;
    }
    const firstPage = communitiesPages[getCommunityPageStoreKey(firstPageCid, pageType, accountId)];
    if (!firstPage) {
        return pages;
    }
    pages.push(firstPage);
    while (true) {
        const nextCid = (_a = pages[pages.length - 1]) === null || _a === void 0 ? void 0 : _a.nextCid;
        const nextPageKey = nextCid && getCommunityPageStoreKey(nextCid, pageType, accountId);
        const communityPage = nextPageKey && communitiesPages[nextPageKey];
        if (!communityPage) {
            return pages;
        }
        pages.push(communityPage);
    }
};
export const getCommunityFirstPageCid = (community, sortType, pageType = "posts") => {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    assert(community && typeof community === "object", `getCommunityFirstPageCid community '${community}' invalid`);
    assert(sortType === undefined || (typeof sortType === "string" && sortType.length > 0), `getCommunityFirstPageCid sortType '${sortType}' invalid`);
    // posts served client-side from a complete preloaded page read that page instead of their own
    const pageSortType = pageType === "posts" ? getPostPageSortType(community, sortType) : sortType;
    if (!pageSortType) {
        return;
    }
    // community has preloaded posts for sort type
    if ((_c = (_b = (_a = community[pageType]) === null || _a === void 0 ? void 0 : _a.pages) === null || _b === void 0 ? void 0 : _b[pageSortType]) === null || _c === void 0 ? void 0 : _c.comments) {
        return (_f = (_e = (_d = community[pageType]) === null || _d === void 0 ? void 0 : _d.pages) === null || _e === void 0 ? void 0 : _e[pageSortType]) === null || _f === void 0 ? void 0 : _f.nextCid;
    }
    return (_h = (_g = community[pageType]) === null || _g === void 0 ? void 0 : _g.pageCids) === null || _h === void 0 ? void 0 : _h[pageSortType];
    // TODO: if a loaded community doesn't have a first page, it's unclear what we should do
    // should we try to use another sort type by default, like 'hot', or should we just ignore it?
};
// reset store in between tests
const originalState = communitiesPagesStore.getState();
// async function because some stores have async init
export const resetCommunitiesPagesStore = () => __awaiter(void 0, void 0, void 0, function* () {
    fetchPagePending = {};
    storedCommunityPageKeys = {};
    for (const accountId of fetchPageCommunities.keys())
        clearPageCommunities(accountId);
    // destroy all component subscriptions to the store
    communitiesPagesStore.destroy();
    // restore original state
    communitiesPagesStore.setState(originalState);
});
// reset database and store in between tests
export const resetCommunitiesPagesDatabaseAndStore = () => __awaiter(void 0, void 0, void 0, function* () {
    yield localForageLru.createInstance({ name: "bitsocialReactHooks-communitiesPages" }).clear();
    yield resetCommunitiesPagesStore();
});
export default communitiesPagesStore;
//# sourceMappingURL=communities-pages-store.js.map