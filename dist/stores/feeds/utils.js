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
import { getCommunityPages, getCommunityFirstPageCid } from "../communities-pages/index.js";
import accountsStore from "../accounts/index.js";
import feedSorter from "./feed-sorter.js";
import { communityPostsCacheExpired, commentIsValid, removeInvalidComments } from "../../lib/utils/index.js";
import { isOnline } from "../../lib/online-status.js";
import { getCommentCommunityAddress, normalizeCommentCommunityAddress } from "../../lib/pkc-compat.js";
import { doesAddressMatchCommunityRef, doesCommentMatchCommunityRef, getCommunityRefIdentifiers, getCommunityRefKey, getCommunityRefKeys, getMatchingCommunityRefKeys, hasLegacyCommunityAddress, isCommunityRefBlocked, } from "../../lib/community-ref.js";
import Logger from "@pkcprotocol/pkc-logger";
import { getPostPageSortType, getSortTimeframeSeconds, isBuiltInPostSortType, isPinnedFirstPostSortType, isPostSortTypeUnavailable, resolvePostSortType, } from "../../lib/page-sorts.js";
const log = Logger({ namespace: "bitsocial-react-hooks:feeds:stores" });
const getFeedCommunityRefs = (feedOptions) => feedOptions.communities || [];
const getFeedCommunityKeys = (feedOptions) => feedOptions.communityKeys || getCommunityRefKeys(getFeedCommunityRefs(feedOptions));
const getCommentFreshness = (comment) => { var _a, _b; return Math.max((_a = comment === null || comment === void 0 ? void 0 : comment.updatedAt) !== null && _a !== void 0 ? _a : 0, (_b = comment === null || comment === void 0 ? void 0 : comment.timestamp) !== null && _b !== void 0 ? _b : 0, 0); };
const commentMatchesModQueue = (comment, modQueue) => {
    const modQueueName = modQueue === null || modQueue === void 0 ? void 0 : modQueue[0];
    if (!modQueueName) {
        return true;
    }
    if (modQueueName === "pendingApproval") {
        return (comment === null || comment === void 0 ? void 0 : comment.pendingApproval) === true;
    }
    return true;
};
const getFeedPost = (post, communityRef, community, modQueue, freshestComments) => {
    const normalizedPost = normalizeCommentCommunityAddress(post);
    const freshestComment = post.cid
        ? normalizeCommentCommunityAddress(freshestComments === null || freshestComments === void 0 ? void 0 : freshestComments[post.cid])
        : undefined;
    if (!doesCommentMatchCommunityRef(normalizedPost, communityRef, community)) {
        return;
    }
    if (!commentMatchesModQueue(normalizedPost, modQueue)) {
        return;
    }
    if (!freshestComment ||
        getCommentFreshness(freshestComment) <= getCommentFreshness(normalizedPost)) {
        return normalizedPost;
    }
    if (!commentMatchesModQueue(freshestComment, modQueue)) {
        return;
    }
    if (!doesCommentMatchCommunityRef(freshestComment, communityRef, community)) {
        return;
    }
    return freshestComment;
};
const reconcileLoadedModQueueFeed = (feedOptions, loadedFeed, filteredSortedFeed, pkc) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    if (!((_a = feedOptions === null || feedOptions === void 0 ? void 0 : feedOptions.modQueue) === null || _a === void 0 ? void 0 : _a[0]) || !(loadedFeed === null || loadedFeed === void 0 ? void 0 : loadedFeed.length)) {
        return loadedFeed;
    }
    const filteredSortedFeedByCid = new Map();
    for (const post of filteredSortedFeed) {
        if (post.cid) {
            filteredSortedFeedByCid.set(post.cid, post);
        }
    }
    let changed = false;
    const nextLoadedFeed = [];
    for (const post of loadedFeed) {
        if (!post.cid) {
            nextLoadedFeed.push(post);
            continue;
        }
        const sourcePost = filteredSortedFeedByCid.get(post.cid);
        if (!sourcePost) {
            changed = true;
            continue;
        }
        if (getCommentFreshness(sourcePost) > getCommentFreshness(post)) {
            if (!(yield commentIsValid(sourcePost, { validateReplies: false }, pkc))) {
                changed = true;
                continue;
            }
            nextLoadedFeed.push(sourcePost);
            changed = true;
            continue;
        }
        nextLoadedFeed.push(post);
    }
    return changed ? nextLoadedFeed : loadedFeed;
});
export const createTimeWindowCounters = (requests) => {
    var _a;
    const counters = new Map();
    for (const { feedName, windows } of requests) {
        const counter = (_a = counters.get(feedName)) !== null && _a !== void 0 ? _a : {
            complete: true,
            maxCompleteWindow: Infinity,
            windows: new Map(),
        };
        for (const window of windows) {
            counter.windows.set(window, { postCount: 0, communities: new Set() });
        }
        counters.set(feedName, counter);
    }
    return counters;
};
const countTimeWindowPost = (counter, postSources, cid, timestamp, now) => {
    const source = postSources.get(cid);
    if (!source)
        return;
    if (!cid || !Number.isFinite(timestamp)) {
        counter.complete = false;
        return;
    }
    postSources.delete(cid); // Count each CID once, even if multiple pages include it.
    for (const [seconds, window] of counter.windows) {
        if (timestamp > now - seconds) {
            window.postCount++;
            window.communities.add(source);
        }
    }
};
/**
 * Calculate the feeds from all the loaded community pages, filter and sort them
 */
export const getFilteredSortedFeeds = (feedsOptions, communities, communitiesPages, accounts, freshestComments, timeWindowCounters) => {
    var _a, _b, _c, _d;
    // calculate each feed
    let feeds = {};
    const now = Math.floor(Date.now() / 1000);
    for (const feedName in feedsOptions) {
        const communityRefs = getFeedCommunityRefs(feedsOptions[feedName]);
        const communityKeys = getFeedCommunityKeys(feedsOptions[feedName]);
        let { sortType, accountId, filter, newerThan, modQueue, includeBlockedCids } = feedsOptions[feedName];
        const counter = timeWindowCounters === null || timeWindowCounters === void 0 ? void 0 : timeWindowCounters.get(feedName);
        const newerThanTimestamp = newerThan ? now - newerThan : undefined;
        const postSources = counter && new Map();
        if (counter && !accounts[accountId])
            counter.complete = false;
        let pageType = "posts";
        if (modQueue === null || modQueue === void 0 ? void 0 : modQueue[0]) {
            // TODO: allow multiple modQueue at once, fow now only use first in array
            sortType = modQueue[0];
            pageType = "modQueue";
        }
        const resolvedDefaultSortTypes = communityKeys.map((communityKey) => resolvePostSortType(communities[communityKey], feedsOptions[feedName].sortType));
        const uniqueResolvedDefaultSortTypes = new Set(resolvedDefaultSortTypes);
        const originalSortType = feedsOptions[feedName].sortType ||
            (uniqueResolvedDefaultSortTypes.size === 1 ? resolvedDefaultSortTypes[0] : undefined);
        // With different defaults, each community still applies its own time filter.
        // An empty source has no default and must not disable recent replies elsewhere.
        const activePosts = !originalSortType &&
            (counter || newerThanTimestamp) &&
            resolvedDefaultSortTypes.includes("active")
            ? new Set()
            : undefined;
        // find all fetched posts, each community's in the order its pages list them
        const communityFeedPosts = [];
        // add each comment from each page, do not filter at this stage, filter after sorting
        for (const [communityIndex, communityKey] of communityKeys.entries()) {
            const communityRef = communityRefs[communityIndex];
            const community = communities[communityKey];
            if (!community && !counter)
                continue;
            if (isCommunityRefBlocked((_a = accounts[accountId]) === null || _a === void 0 ? void 0 : _a.blockedAddresses, communityRef, community)) {
                continue;
            }
            if (!community || !communityRef) {
                if (counter)
                    counter.complete = false;
                continue;
            }
            // if cache is expired and has internet access, don't use, wait for next community update
            const expired = communityPostsCacheExpired(community);
            if (counter && (expired || !community.updatedAt))
                counter.complete = false;
            if (expired && isOnline()) {
                continue;
            }
            // The last page of a timeframe sort covers only that timeframe. A mixed
            // feed can guarantee coverage only as far back as its shortest source.
            if (counter && pageType === "posts") {
                const seconds = getSortTimeframeSeconds(resolvedDefaultSortTypes[communityIndex]);
                if (seconds)
                    counter.maxCompleteWindow = Math.min(counter.maxCompleteWindow, seconds);
            }
            const communityPosts = [];
            // Different refs (e.g. a name and its key) can read the same community and posts.
            const source = counter &&
                (((_b = community.anchor) === null || _b === void 0 ? void 0 : _b.publicKey) ||
                    community.publicKey ||
                    community.address ||
                    community.name ||
                    communityKey);
            // use community preloaded posts if any
            const preloadedPosts = getPreloadedPosts(community, sortType);
            if (preloadedPosts) {
                const clientTimeframeTimestamp = getClientSortTimeframeTimestamp(community, sortType);
                for (const post of preloadedPosts) {
                    // posts are manually validated, could have fake communityAddress
                    if (!doesCommentMatchCommunityRef(post, communityRef, community)) {
                        if (hasLegacyCommunityAddress(post))
                            continue;
                        if (counter && pageType === "posts")
                            counter.complete = false;
                        break;
                    }
                    const nextPost = getFeedPost(post, communityRef, community, modQueue, freshestComments);
                    if (!nextPost) {
                        continue;
                    }
                    // window the reconciled post: pinned is mutable moderation state, and like the pages a
                    // community windows itself, pinned posts stay regardless of age unless the community
                    // ranks them like any other post
                    if (clientTimeframeTimestamp !== undefined &&
                        !(nextPost.pinned && isPinnedFirstPostSortType(community, sortType)) &&
                        nextPost.timestamp <= clientTimeframeTimestamp) {
                        continue;
                    }
                    communityPosts.push(nextPost);
                    // Mod queues publish only account-scoped page CIDs. A public post sort can share
                    // a queue's name but its preloaded posts do not belong to the queue.
                    if (pageType === "posts")
                        postSources === null || postSources === void 0 ? void 0 : postSources.set(nextPost.cid, source);
                }
            }
            // add all posts from community pages
            const communityPages = getCommunityPages(community, sortType, communitiesPages, pageType, accountId);
            if (counter) {
                const lastPage = communityPages[communityPages.length - 1];
                // A fresh empty community or queue has no page to load. A missing sort on
                // a community with posts cannot establish a complete zero.
                const missingPage = lastPage
                    ? lastPage.nextCid
                    : getCommunityFirstPageCid(community, sortType, pageType);
                if (missingPage ||
                    (pageType === "posts" &&
                        !lastPage &&
                        !preloadedPosts &&
                        isPostSortTypeUnavailable(community, sortType))) {
                    counter.complete = false;
                }
            }
            for (const communityPage of communityPages) {
                if (communityPage === null || communityPage === void 0 ? void 0 : communityPage.comments) {
                    for (const post of communityPage.comments) {
                        // posts are manually validated, could have fake communityAddress
                        if (!doesCommentMatchCommunityRef(post, communityRef, community)) {
                            if (hasLegacyCommunityAddress(post))
                                continue;
                            if (counter)
                                counter.complete = false;
                            break;
                        }
                        const nextPost = getFeedPost(post, communityRef, community, modQueue, freshestComments);
                        if (nextPost) {
                            communityPosts.push(nextPost);
                            postSources === null || postSources === void 0 ? void 0 : postSources.set(nextPost.cid, source);
                        }
                    }
                }
                else if (counter)
                    counter.complete = false;
            }
            if (activePosts && resolvedDefaultSortTypes[communityIndex] === "active") {
                for (const post of communityPosts)
                    activePosts.add(post);
            }
            communityFeedPosts.push({ community, posts: communityPosts });
        }
        // sort the feed before filtering to get more accurate results
        // a community's pages of a sort file already arrive in its order; re-sorting them with the
        // built-in sorter of the same name would undo a sort the client cannot reproduce. A sort served
        // from another sort's complete page still needs the client sort. Feeds over several communities
        // interleave each community's order rather than re-sorting them together.
        //
        // Pinned placement is the community's too (`pinnedFirst`, published per sort): where the client
        // re-sorts a community's posts it puts the pinned ones first unless the community turned that
        // off. A feed over several communities has no single top to pin to, so it leaves out the pinned
        // posts a community puts first, and ranks the ones a community treats like any other post.
        const isMultiCommunityFeed = communityKeys.length > 1;
        const communityFeeds = communityFeedPosts.map(({ community, posts }) => {
            const pinnedFirst = isPinnedFirstPostSortType(community, originalSortType);
            return {
                posts: isMultiCommunityFeed && pinnedFirst ? posts.filter((post) => !post.pinned) : posts,
                pinnedFirst,
                keepOrder: originalSortType !== undefined &&
                    getPostPageSortType(community, originalSortType) === originalSortType &&
                    !isBuiltInPostSortType(community, originalSortType),
            };
        });
        const sortOptions = {
            pinnedFirst: !isMultiCommunityFeed && communityFeeds.every(({ pinnedFirst }) => pinnedFirst),
        };
        const sortedBufferedFeedPosts = communityFeeds.some(({ keepOrder }) => keepOrder)
            ? feedSorter.merge(originalSortType, communityFeeds, sortOptions)
            : feedSorter.sort(originalSortType, communityFeeds.flatMap(({ posts }) => posts), sortOptions);
        // filter the feed
        const filteredSortedBufferedFeedPosts = [];
        for (const post of sortedBufferedFeedPosts) {
            // address is blocked
            if (((_c = accounts[accountId]) === null || _c === void 0 ? void 0 : _c.blockedAddresses[getCommentCommunityAddress(post) || ""]) ||
                authorIsBlocked(post.author, (value) => { var _a; return !!((_a = accounts[accountId]) === null || _a === void 0 ? void 0 : _a.blockedAddresses[value]); })) {
                continue;
            }
            // comment cid is blocked, unless the feed opted out of hiding blocked cids
            if (!includeBlockedCids && ((_d = accounts[accountId]) === null || _d === void 0 ? void 0 : _d.blockedCids[post.cid])) {
                continue;
            }
            // feedOptions filter function
            if (filter && !filter.filter(post)) {
                continue;
            }
            if (newerThanTimestamp || counter) {
                // Alternative windows see the same candidates before applying this feed's cutoff.
                const timestamp = originalSortType === "active" || (activePosts === null || activePosts === void 0 ? void 0 : activePosts.has(post))
                    ? post.lastReplyTimestamp || post.timestamp
                    : post.timestamp;
                if (counter && postSources) {
                    countTimeWindowPost(counter, postSources, post.cid, timestamp, now);
                }
                if (newerThanTimestamp && timestamp <= newerThanTimestamp)
                    continue;
            }
            filteredSortedBufferedFeedPosts.push(post);
        }
        feeds[feedName] = filteredSortedBufferedFeedPosts;
    }
    return feeds;
};
const getPreloadedPosts = (community, sortType) => {
    var _a, _b, _c;
    const pageSortType = getPostPageSortType(community, sortType);
    if (!pageSortType) {
        return;
    }
    return (_c = (_b = (_a = community.posts) === null || _a === void 0 ? void 0 : _a.pages) === null || _b === void 0 ? void 0 : _b[pageSortType]) === null || _c === void 0 ? void 0 : _c.comments;
};
// a timeframe sort computed client-side from a complete preloaded page applies its own window,
// like the pages a community publishes for that sort would
const getClientSortTimeframeTimestamp = (community, sortType) => {
    const timeframeSeconds = getSortTimeframeSeconds(sortType);
    if (!timeframeSeconds || getPostPageSortType(community, sortType) === sortType) {
        return;
    }
    return Math.floor(Date.now() / 1000) - timeframeSeconds;
};
export const getLoadedFeeds = (feedsOptions, filteredSortedFeeds, loadedFeeds, bufferedFeeds, accounts) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    const nextLoadedFeeds = Object.assign({}, loadedFeeds);
    let loadedFeedsChanged = false;
    for (const feedName in feedsOptions) {
        const { pageNumber, postsPerPage, accountId } = feedsOptions[feedName];
        const pkc = (_a = accounts[accountId]) === null || _a === void 0 ? void 0 : _a.pkc;
        // the feed's account was deleted, it can't validate posts, so leave the feed as it was
        if (!pkc) {
            continue;
        }
        const loadedFeedPostCount = pageNumber * postsPerPage;
        const currentLoadedFeed = yield reconcileLoadedModQueueFeed(feedsOptions[feedName], loadedFeeds[feedName] || [], filteredSortedFeeds[feedName] || [], pkc);
        if (currentLoadedFeed !== loadedFeeds[feedName]) {
            nextLoadedFeeds[feedName] = currentLoadedFeed;
            loadedFeedsChanged = true;
        }
        const missingPostsCount = loadedFeedPostCount - currentLoadedFeed.filter((post) => post.index === undefined).length;
        // get new posts from buffered feed
        const bufferedFeed = bufferedFeeds[feedName] || [];
        const missingPosts = [];
        let pendingPosts = [];
        for (const post of bufferedFeed) {
            if (missingPosts.length >= missingPostsCount)
                break;
            pendingPosts.push(post);
            if (missingPosts.length + pendingPosts.length >= missingPostsCount) {
                missingPosts.push(...(yield removeInvalidComments(pendingPosts, { validateReplies: false }, pkc)));
                pendingPosts = [];
            }
        }
        if (pendingPosts.length) {
            missingPosts.push(...(yield removeInvalidComments(pendingPosts, { validateReplies: false }, pkc)));
        }
        // the current loaded feed already exist and doesn't need new posts
        if (missingPosts.length === 0 &&
            loadedFeeds[feedName] &&
            currentLoadedFeed === loadedFeeds[feedName]) {
            continue;
        }
        nextLoadedFeeds[feedName] = [...currentLoadedFeed, ...missingPosts];
        if (missingPosts.length > 0) {
            loadedFeedsChanged = true;
        }
    }
    // add account comments
    const accountCommentsChangedFeeds = addAccountsComments(feedsOptions, nextLoadedFeeds);
    // do nothing if there are no missing posts
    if (!loadedFeedsChanged && !accountCommentsChangedFeeds) {
        return loadedFeeds;
    }
    return nextLoadedFeeds;
});
const getApprovalPublicationKey = (comment) => {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j;
    return [
        (_a = comment.timestamp) !== null && _a !== void 0 ? _a : "",
        (_b = comment.parentCid) !== null && _b !== void 0 ? _b : "",
        (_c = comment.postCid) !== null && _c !== void 0 ? _c : "",
        (_d = getCommentCommunityAddress(comment)) !== null && _d !== void 0 ? _d : "",
        (_f = (_e = comment.author) === null || _e === void 0 ? void 0 : _e.address) !== null && _f !== void 0 ? _f : "",
        (_g = comment.title) !== null && _g !== void 0 ? _g : "",
        (_h = comment.content) !== null && _h !== void 0 ? _h : "",
        (_j = comment.link) !== null && _j !== void 0 ? _j : "",
    ].join("\0");
};
/**
 * Keep the `limit` newest account comments (greatest timestamp, then greatest index), in their
 * original order. No limit keeps them all.
 */
export const getNewestAccountComments = (accountComments, limit) => {
    if (limit === undefined || limit === null || accountComments.length <= limit) {
        return accountComments;
    }
    const newest = new Set([...accountComments]
        .sort((a, b) => { var _a, _b; return b.timestamp - a.timestamp || ((_a = b.index) !== null && _a !== void 0 ? _a : 0) - ((_b = a.index) !== null && _b !== void 0 ? _b : 0); })
        .slice(0, Math.max(limit, 0)));
    return accountComments.filter((accountComment) => newest.has(accountComment));
};
export const addAccountsComments = (feedsOptions, loadedFeeds) => {
    let loadedFeedsChanged = false;
    const accountsComments = accountsStore.getState().accountsComments || {};
    for (const feedName in feedsOptions) {
        const { accountId, accountComments: accountCommentsOptions } = feedsOptions[feedName];
        const communityRefs = getFeedCommunityRefs(feedsOptions[feedName]);
        const { newerThan, append, limit } = accountCommentsOptions || {};
        if (!newerThan) {
            continue;
        }
        const newerThanTimestamp = newerThan === Infinity ? 0 : Math.floor(Date.now() / 1000) - newerThan;
        const isNewerThan = (post) => post.timestamp > newerThanTimestamp;
        const accountComments = accountsComments[accountId] || [];
        const matchingAccountPosts = accountComments.filter((comment) => {
            // is a reply, not a post
            if (comment.parentCid || comment.depth > 0) {
                return false;
            }
            if (!isNewerThan(comment)) {
                return false;
            }
            return (getMatchingCommunityRefKeys(communityRefs, getCommentCommunityAddress(comment)).length > 0);
        });
        // older account posts over the limit are treated like posts that no longer match: they are
        // not added, and removed if a newer account post took their place
        const accountPosts = getNewestAccountComments(matchingAccountPosts, limit);
        const validAccountIndices = new Set(accountPosts.map((p) => p.index));
        const accountCidToPost = new Map();
        for (const p of accountPosts) {
            if (p.cid)
                accountCidToPost.set(p.cid, p);
        }
        let loadedFeed = loadedFeeds[feedName] || [];
        const approvedPublicationKeys = new Set(loadedFeed
            .filter((post) => post.pendingApproval !== true)
            .map((post) => getApprovalPublicationKey(post)));
        // prune stale local-account entries and replace when cid matches but index changed
        const prunedLoadedFeed = [];
        for (const post of loadedFeed) {
            if (post.index === undefined) {
                prunedLoadedFeed.push(post);
                continue;
            }
            if (post.pendingApproval === true &&
                approvedPublicationKeys.has(getApprovalPublicationKey(post))) {
                loadedFeedsChanged = true;
                continue;
            }
            if (!validAccountIndices.has(post.index)) {
                loadedFeedsChanged = true;
                continue;
            }
            if (post.cid) {
                const freshAccountPost = accountCidToPost.get(post.cid);
                if (freshAccountPost && freshAccountPost.index !== post.index) {
                    prunedLoadedFeed.push(freshAccountPost);
                    loadedFeedsChanged = true;
                    continue;
                }
            }
            prunedLoadedFeed.push(post);
        }
        loadedFeed = loadedFeeds[feedName] = prunedLoadedFeed;
        if (!accountPosts.length) {
            continue;
        }
        // if a loaded comment doesn't have a cid, then it's pending
        // and pending account comments should always have unique timestamps
        const loadedFeedMap = new Map();
        loadedFeed.forEach((post, loadedFeedIndex) => {
            if (post.cid)
                loadedFeedMap.set(post.cid, loadedFeedIndex);
            if (typeof post.index === "number")
                loadedFeedMap.set(post.index, loadedFeedIndex);
            if (!post.cid)
                loadedFeedMap.set(post.timestamp, loadedFeedIndex);
            if (post.pendingApproval !== true) {
                loadedFeedMap.set(getApprovalPublicationKey(post), loadedFeedIndex);
            }
        });
        for (const accountPost of accountPosts) {
            // account post with cid already added
            if (accountPost.cid && loadedFeedMap.has(accountPost.cid)) {
                continue;
            }
            if (accountPost.pendingApproval === true &&
                loadedFeedMap.has(getApprovalPublicationKey(accountPost))) {
                continue;
            }
            // account post without cid already added, but now we have the cid
            if (accountPost.cid && loadedFeedMap.has(accountPost.index)) {
                const loadedFeedIndex = loadedFeedMap.get(accountPost.index);
                // update the feed with the accountPost.cid now that we have it
                loadedFeed[loadedFeedIndex] = accountPost;
                loadedFeedsChanged = true;
                continue;
            }
            if (loadedFeedMap.has(accountPost.index)) {
                continue;
            }
            // pending account post without cid already added
            if (!accountPost.cid && loadedFeedMap.has(accountPost.timestamp)) {
                continue;
            }
            if (append) {
                loadedFeed.push(accountPost);
            }
            else {
                loadedFeed.unshift(accountPost);
            }
            loadedFeedsChanged = true;
        }
    }
    return loadedFeedsChanged;
};
export const getBufferedFeedsWithoutLoadedFeeds = (bufferedFeeds, loadedFeeds) => {
    var _a, _b, _c, _d, _e;
    // contruct a list of posts already loaded to remove them from buffered feeds
    const loadedFeedsPosts = {};
    for (const feedName in loadedFeeds) {
        loadedFeedsPosts[feedName] = new Set();
        for (const post of loadedFeeds[feedName]) {
            loadedFeedsPosts[feedName].add(post.cid);
        }
    }
    const newBufferedFeeds = {};
    for (const feedName in bufferedFeeds) {
        newBufferedFeeds[feedName] = [];
        let bufferedFeedPostChanged = false;
        for (const [i, post] of bufferedFeeds[feedName].entries()) {
            if ((_a = loadedFeedsPosts[feedName]) === null || _a === void 0 ? void 0 : _a.has(post.cid)) {
                continue;
            }
            newBufferedFeeds[feedName].push(post);
            if (!bufferedFeedPostChanged &&
                (((_b = newBufferedFeeds[feedName][i]) === null || _b === void 0 ? void 0 : _b.cid) !== ((_c = bufferedFeeds[feedName][i]) === null || _c === void 0 ? void 0 : _c.cid) ||
                    (((_d = newBufferedFeeds[feedName][i]) === null || _d === void 0 ? void 0 : _d.updatedAt) || 0) >
                        (((_e = bufferedFeeds[feedName][i]) === null || _e === void 0 ? void 0 : _e.updatedAt) || 0))) {
                bufferedFeedPostChanged = true;
            }
        }
        if (!bufferedFeedPostChanged &&
            newBufferedFeeds[feedName].length === bufferedFeeds[feedName].length) {
            newBufferedFeeds[feedName] = bufferedFeeds[feedName];
        }
    }
    return newBufferedFeeds;
};
export const getUpdatedFeeds = (feedsOptions, filteredSortedFeeds, updatedFeeds, loadedFeeds, accounts) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c;
    // contruct a list of posts already loaded to remove them from buffered feeds
    const updatedFeedsPosts = {};
    for (const feedName in updatedFeeds) {
        updatedFeedsPosts[feedName] = {};
        for (const [index, updatedPost] of updatedFeeds[feedName].entries()) {
            updatedFeedsPosts[feedName][updatedPost.cid] = { index, updatedPost };
        }
    }
    const newUpdatedFeeds = Object.assign({}, updatedFeeds);
    for (const feedName in filteredSortedFeeds) {
        const pkc = (_b = accounts[(_a = feedsOptions[feedName]) === null || _a === void 0 ? void 0 : _a.accountId]) === null || _b === void 0 ? void 0 : _b.pkc;
        // the feed's account was deleted, it can't validate posts, so leave the feed as it was
        if (!pkc) {
            continue;
        }
        const updatedFeed = [...(updatedFeeds[feedName] || [])];
        const onlyHasNewPosts = updatedFeed.length === 0;
        let updatedFeedChanged = false;
        // add new posts from loadedFeed posts
        while (updatedFeed.length < loadedFeeds[feedName].length) {
            updatedFeed[updatedFeed.length] = loadedFeeds[feedName][updatedFeed.length];
            updatedFeedChanged = true;
        }
        // add updated post from filteredSortedFeed
        if (!onlyHasNewPosts) {
            const promises = [];
            for (const post of filteredSortedFeeds[feedName]) {
                if ((_c = updatedFeedsPosts[feedName]) === null || _c === void 0 ? void 0 : _c[post.cid]) {
                    const { index, updatedPost } = updatedFeedsPosts[feedName][post.cid];
                    // faster to validate comments async
                    promises.push((() => __awaiter(void 0, void 0, void 0, function* () {
                        if ((post.updatedAt || 0) > (updatedPost.updatedAt || 0) &&
                            (yield commentIsValid(post, { validateReplies: false }, pkc))) {
                            updatedFeed[index] = post;
                            updatedFeedChanged = true;
                        }
                    }))());
                }
            }
            yield Promise.all(promises);
        }
        if (updatedFeedChanged) {
            newUpdatedFeeds[feedName] = updatedFeed;
        }
    }
    return newUpdatedFeeds;
});
// find with communities have posts newer (or ranked higher) than the loaded feeds
// can be used to display "new posts in x, y, z subs" alert, like on twitter
export const getFeedsCommunityKeysWithNewerPosts = (feedsOptions, filteredSortedFeeds, loadedFeeds, previousFeedsCommunityKeysWithNewerPosts) => {
    const feedsCommunityKeysWithNewerPosts = {};
    for (const feedName in loadedFeeds) {
        const loadedFeed = loadedFeeds[feedName];
        const cidsInLoadedFeed = new Set();
        for (const post of loadedFeed) {
            cidsInLoadedFeed.add(post.cid);
        }
        const communityKeysWithNewerPostsSet = new Set();
        for (const [i, post] of filteredSortedFeeds[feedName].entries()) {
            if (i >= loadedFeed.length) {
                break;
            }
            // if any post in filteredSortedFeeds ranks higher than the loaded feed count, it's a newer post
            if (!cidsInLoadedFeed.has(post.cid)) {
                const postCommunityAddress = getCommentCommunityAddress(post);
                if (postCommunityAddress) {
                    getMatchingCommunityRefKeys(getFeedCommunityRefs(feedsOptions[feedName] || {}), postCommunityAddress).forEach((communityKey) => communityKeysWithNewerPostsSet.add(communityKey));
                }
            }
        }
        const communityKeysWithNewerPosts = [...communityKeysWithNewerPostsSet];
        // don't update the array if the data is the same to avoid rerenders
        const previousCommunityKeysWithNewerPosts = previousFeedsCommunityKeysWithNewerPosts[feedName] || [];
        if (communityKeysWithNewerPosts.length === previousCommunityKeysWithNewerPosts.length &&
            communityKeysWithNewerPosts.toString() === previousCommunityKeysWithNewerPosts.toString()) {
            feedsCommunityKeysWithNewerPosts[feedName] =
                previousFeedsCommunityKeysWithNewerPosts[feedName];
        }
        else {
            feedsCommunityKeysWithNewerPosts[feedName] = communityKeysWithNewerPosts;
        }
    }
    return feedsCommunityKeysWithNewerPosts;
};
// Count buffered posts by address first so even a shared name needs only one pass over the posts.
export const getFeedsCommunitiesPostCounts = (feedsOptions, feeds) => {
    var _a;
    const feedsCommunitiesPostCounts = {};
    for (const feedName in feedsOptions) {
        const counts = {};
        feedsCommunitiesPostCounts[feedName] = counts;
        for (const key of getFeedCommunityKeys(feedsOptions[feedName]))
            counts[key] = 0;
        const countsByAddress = new Map();
        for (const comment of feeds[feedName] || []) {
            const address = getCommentCommunityAddress(comment);
            if (typeof address === "string" && address) {
                countsByAddress.set(address, (countsByAddress.get(address) || 0) + 1);
            }
        }
        if (!countsByAddress.size)
            continue;
        // A name may match several keys, but repeated aliases of the same key count only once.
        const countedAddresses = new Map();
        for (const ref of getFeedCommunityRefs(feedsOptions[feedName])) {
            const key = getCommunityRefKey(ref);
            const seen = (_a = countedAddresses.get(key)) !== null && _a !== void 0 ? _a : new Set();
            countedAddresses.set(key, seen);
            for (const address of getCommunityRefIdentifiers(ref)) {
                if (!address || seen.has(address))
                    continue;
                const count = countsByAddress.get(address);
                if (!count)
                    continue;
                seen.add(address);
                counts[key] = (counts[key] || 0) + count;
            }
        }
    }
    return feedsCommunitiesPostCounts;
};
const getFeedPageOptions = (feedOptions) => {
    let { sortType, modQueue } = feedOptions;
    let pageType = "posts";
    if (modQueue === null || modQueue === void 0 ? void 0 : modQueue[0]) {
        // TODO: allow multiple modQueue at once, fow now only use first in array
        sortType = modQueue[0];
        pageType = "modQueue";
    }
    return { sortType, pageType };
};
const isFeedCommunityBlocked = (accounts, accountId, communityRef, community) => { var _a; return isCommunityRefBlocked((_a = accounts[accountId]) === null || _a === void 0 ? void 0 : _a.blockedAddresses, communityRef, community); };
// a community has more pages until it has loaded, its posts cache is fresh and its last page has no next page
const communityHasMorePages = (community, sortType, pageType, communitiesPages, accountId) => {
    if (!(community === null || community === void 0 ? void 0 : community.updatedAt) || communityPostsCacheExpired(community)) {
        return true;
    }
    // TODO: if a loaded community doesn't have a first page, it's unclear what we should do
    // should we try to use another sort type by default, like 'hot', or should we just ignore it?
    // ignore it for now
    const firstPageCid = getCommunityFirstPageCid(community, sortType, pageType);
    if (!firstPageCid) {
        return false;
    }
    const pages = getCommunityPages(community, sortType, communitiesPages, pageType, accountId);
    return !pages.length || !!pages[pages.length - 1].nextCid;
};
/**
 * Get which feeds have more posts, i.e. have not reached the final page of all subs
 */
export const getFeedsHaveMore = (feedsOptions, bufferedFeeds, communities, communitiesPages, accounts) => {
    var _a;
    const feedsHaveMore = {};
    for (const feedName in feedsOptions) {
        // if the feed still has buffered posts, then it still has more
        if ((_a = bufferedFeeds[feedName]) === null || _a === void 0 ? void 0 : _a.length) {
            feedsHaveMore[feedName] = true;
            continue;
        }
        const communityRefs = getFeedCommunityRefs(feedsOptions[feedName]);
        const { accountId } = feedsOptions[feedName];
        const { sortType, pageType } = getFeedPageOptions(feedsOptions[feedName]);
        // a blocked community is not considered
        feedsHaveMore[feedName] = getFeedCommunityKeys(feedsOptions[feedName]).some((communityKey, communityIndex) => !isFeedCommunityBlocked(accounts, accountId, communityRefs[communityIndex], communities[communityKey]) &&
            communityHasMorePages(communities[communityKey], sortType, pageType, communitiesPages, accountId));
    }
    return feedsHaveMore;
};
/**
 * Get which communities of each feed still have more posts: buffered posts the feed has not loaded
 * yet, or pages not fetched yet. Blocked communities are left out.
 */
export const getFeedsCommunityKeysWithMore = (feedsOptions, bufferedFeedsCommunitiesPostCounts, communities, communitiesPages, accounts, previousFeedsCommunityKeysWithMore) => {
    const feedsCommunityKeysWithMore = {};
    for (const feedName in feedsOptions) {
        const communityRefs = getFeedCommunityRefs(feedsOptions[feedName]);
        const { accountId } = feedsOptions[feedName];
        const { sortType, pageType } = getFeedPageOptions(feedsOptions[feedName]);
        const communityKeysWithMore = getFeedCommunityKeys(feedsOptions[feedName]).filter((communityKey, communityIndex) => {
            var _a;
            return !isFeedCommunityBlocked(accounts, accountId, communityRefs[communityIndex], communities[communityKey]) &&
                (((_a = bufferedFeedsCommunitiesPostCounts[feedName]) === null || _a === void 0 ? void 0 : _a[communityKey]) > 0 ||
                    communityHasMorePages(communities[communityKey], sortType, pageType, communitiesPages, accountId));
        });
        // keep the previous array when the data is the same to avoid rerenders
        const previousCommunityKeysWithMore = previousFeedsCommunityKeysWithMore[feedName];
        feedsCommunityKeysWithMore[feedName] =
            (previousCommunityKeysWithMore === null || previousCommunityKeysWithMore === void 0 ? void 0 : previousCommunityKeysWithMore.toString()) === communityKeysWithMore.toString()
                ? previousCommunityKeysWithMore
                : communityKeysWithMore;
    }
    return feedsCommunityKeysWithMore;
};
/**
 * Get which loaded communities of each feed do not serve the feed's requested sort: the community
 * publishes sorts, but not this one, and it cannot be computed from a complete preloaded page. Such
 * a community adds nothing to the feed, which is otherwise indistinguishable from one still loading
 * or one without posts. A community that has not loaded yet or has no posts is not listed.
 */
export const getFeedsCommunityKeysWithUnavailableSort = (feedsOptions, communities, previousFeedsCommunityKeysWithUnavailableSort) => {
    const feedsCommunityKeysWithUnavailableSort = {};
    for (const feedName in feedsOptions) {
        const { sortType, pageType } = getFeedPageOptions(feedsOptions[feedName]);
        const communityKeysWithUnavailableSort = pageType === "posts"
            ? getFeedCommunityKeys(feedsOptions[feedName]).filter((communityKey) => isPostSortTypeUnavailable(communities[communityKey], sortType))
            : [];
        // keep the previous array when the data is the same to avoid rerenders
        const previousCommunityKeysWithUnavailableSort = previousFeedsCommunityKeysWithUnavailableSort[feedName];
        feedsCommunityKeysWithUnavailableSort[feedName] =
            (previousCommunityKeysWithUnavailableSort === null || previousCommunityKeysWithUnavailableSort === void 0 ? void 0 : previousCommunityKeysWithUnavailableSort.toString()) ===
                communityKeysWithUnavailableSort.toString()
                ? previousCommunityKeysWithUnavailableSort
                : communityKeysWithUnavailableSort;
    }
    return feedsCommunityKeysWithUnavailableSort;
};
// get all communities pages cids of all feeds, use to check if a communitiesStore change should trigger updateFeeds
export const getFeedsCommunities = (feedsOptions, communities) => {
    // find all feeds communities
    const feedsCommunityAddresses = new Set();
    Object.keys(feedsOptions).forEach((i) => getFeedCommunityKeys(feedsOptions[i]).forEach((a) => feedsCommunityAddresses.add(a)));
    // use map for performance increase when checking size
    const feedsCommunities = new Map();
    for (const communityAddress of feedsCommunityAddresses) {
        feedsCommunities.set(communityAddress, communities[communityAddress]);
    }
    return feedsCommunities;
};
export const feedsCommunitiesChanged = (previousFeedsCommunities, feedsCommunities) => {
    if (previousFeedsCommunities.size !== feedsCommunities.size) {
        return true;
    }
    for (const [key, community] of previousFeedsCommunities) {
        // A subscribed community has an undefined record until it loads. A missing key means the feed changed.
        if (!feedsCommunities.has(key) || feedsCommunities.get(key) !== community) {
            return true;
        }
    }
    return false;
};
// get all communities pages cids of all feeds, use to check if a communitiesStore change should trigger updateFeeds
export const getFeedsCommunitiesFirstPageCids = (feedsCommunities) => {
    var _a, _b, _c;
    // find all the feeds communities first page cids
    const feedsCommunitiesFirstPageCids = new Set();
    for (const community of feedsCommunities.values()) {
        if (!(community === null || community === void 0 ? void 0 : community.posts) && !(community === null || community === void 0 ? void 0 : community.modQueue)) {
            continue;
        }
        // check pages
        if ((_a = community.posts) === null || _a === void 0 ? void 0 : _a.pages) {
            for (const page of Object.values(community.posts.pages)) {
                if (page === null || page === void 0 ? void 0 : page.nextCid) {
                    feedsCommunitiesFirstPageCids.add(page === null || page === void 0 ? void 0 : page.nextCid);
                }
            }
        }
        // check pageCids
        if ((_b = community.posts) === null || _b === void 0 ? void 0 : _b.pageCids) {
            for (const pageCid of Object.values(community.posts.pageCids)) {
                if (pageCid) {
                    feedsCommunitiesFirstPageCids.add(pageCid);
                }
            }
        }
        // TODO: would be more performant to only check modQueue if there's a feedOptions with modQueue
        if ((_c = community.modQueue) === null || _c === void 0 ? void 0 : _c.pageCids) {
            for (const pageCid of Object.values(community.modQueue.pageCids)) {
                if (pageCid) {
                    feedsCommunitiesFirstPageCids.add(pageCid);
                }
            }
        }
    }
    return [...feedsCommunitiesFirstPageCids].sort();
};
// get all communities posts pages post cids and updatedAts, use to check if a communitiesStore change should trigger updateFeeds
// (a post added, removed or updated anywhere in a preloaded page changes it without new page cids)
export const getFeedsCommunitiesPostsPagesFirstUpdatedAts = (feedsCommunities) => {
    var _a, _b;
    let feedsCommunitiesPostsPagesFirstUpdatedAts = "";
    for (const community of feedsCommunities.values()) {
        for (const page of Object.values(((_a = community === null || community === void 0 ? void 0 : community.posts) === null || _a === void 0 ? void 0 : _a.pages) || {})) {
            for (const post of (page === null || page === void 0 ? void 0 : page.comments) || []) {
                feedsCommunitiesPostsPagesFirstUpdatedAts += `${post === null || post === void 0 ? void 0 : post.cid}${(_b = post === null || post === void 0 ? void 0 : post.updatedAt) !== null && _b !== void 0 ? _b : ""};`;
            }
        }
    }
    return feedsCommunitiesPostsPagesFirstUpdatedAts;
};
// get number of feeds community that are loaded
export const getFeedsCommunitiesLoadedCount = (feedsCommunities) => {
    let count = 0;
    for (const community of feedsCommunities.values()) {
        if (community === null || community === void 0 ? void 0 : community.updatedAt) {
            count++;
        }
    }
    return count;
};
export const getAccountsBlockedAddresses = (accounts) => {
    const blockedAddressesSet = new Set();
    for (const { blockedAddresses } of Object.values(accounts)) {
        for (const address in blockedAddresses) {
            if (blockedAddresses[address]) {
                blockedAddressesSet.add(address);
            }
        }
    }
    return [...blockedAddressesSet].sort();
};
export const accountsBlockedAddressesChanged = (previousAccountsBlockedAddresses, accountsBlockedAddresses) => {
    if (previousAccountsBlockedAddresses.length !== accountsBlockedAddresses.length) {
        return true;
    }
    for (const i in previousAccountsBlockedAddresses) {
        // check if the object is still the same
        if (previousAccountsBlockedAddresses[i] !== accountsBlockedAddresses[i]) {
            return true;
        }
    }
    return false;
};
export const feedsHaveChangedBlockedAddresses = (feedsOptions, bufferedFeeds, blockedAddresses, previousBlockedAddresses, communities) => {
    // find the difference between current and previous blocked addresses
    const changedBlockedAddresses = blockedAddresses
        .filter((x) => !previousBlockedAddresses.includes(x))
        .concat(previousBlockedAddresses.filter((x) => !blockedAddresses.includes(x)));
    // if changed blocked addresses arent used in the feeds, do nothing
    for (const address of changedBlockedAddresses) {
        for (const feedName in feedsOptions) {
            const feedOptions = feedsOptions[feedName];
            const communityKeys = getFeedCommunityKeys(feedOptions);
            if (getFeedCommunityRefs(feedOptions).some((communityRef, index) => doesAddressMatchCommunityRef(address, communityRef, communities === null || communities === void 0 ? void 0 : communities[communityKeys[index]]))) {
                return true;
            }
        }
    }
    // feeds posts author addresses have a changed blocked address
    // NOTE: because of this, if an author address is unblocked, feeds won't update until some other event causes a feed update
    // it seems preferable to causing unnecessary rerenders every time an unused block event occurs
    const changedBlockedAddressesSet = new Set(changedBlockedAddresses);
    for (const feedName in bufferedFeeds) {
        for (const post of bufferedFeeds[feedName] || []) {
            if (authorIsBlocked(post === null || post === void 0 ? void 0 : post.author, (value) => changedBlockedAddressesSet.has(value))) {
                return true;
            }
        }
    }
    return false;
};
export const getAccountsBlockedCids = (accounts) => {
    const blockedCidsSet = new Set();
    for (const { blockedCids } of Object.values(accounts)) {
        for (const address in blockedCids) {
            if (blockedCids[address]) {
                blockedCidsSet.add(address);
            }
        }
    }
    return [...blockedCidsSet].sort();
};
export const accountsBlockedCidsChanged = (previousAccountsBlockedCids, accountsBlockedCids) => {
    if (previousAccountsBlockedCids.length !== accountsBlockedCids.length) {
        return true;
    }
    for (const i in previousAccountsBlockedCids) {
        // check if the object is still the same
        if (previousAccountsBlockedCids[i] !== accountsBlockedCids[i]) {
            return true;
        }
    }
    return false;
};
export const feedsHaveChangedBlockedCids = (feedsOptions, bufferedFeeds, blockedCids, previousBlockedCids) => {
    // find the difference between current and previous blocked addresses
    const changedBlockedCids = blockedCids
        .filter((x) => !previousBlockedCids.includes(x))
        .concat(previousBlockedCids.filter((x) => !blockedCids.includes(x)));
    // feeds posts author addresses have a changed blocked address
    // NOTE: because of this, if a cid is unblocked, feeds won't update until some other event causes a feed update
    // it seems preferable to causing unnecessary rerenders every time an unused block event occurs
    const changedBlockedCidsSet = new Set(changedBlockedCids);
    for (const feedName in bufferedFeeds) {
        for (const post of bufferedFeeds[feedName] || []) {
            if ((post === null || post === void 0 ? void 0 : post.cid) && changedBlockedCidsSet.has(post === null || post === void 0 ? void 0 : post.cid)) {
                return true;
            }
        }
    }
    return false;
};
//# sourceMappingURL=utils.js.map