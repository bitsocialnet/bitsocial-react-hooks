var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { useEffect, useMemo, useRef, useState } from "react";
import { useAccount } from "../accounts/index.js";
import validator from "../../lib/validator.js";
import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode, withLogTags } from "../../lib/log-tags.js";
const log = Logger({ namespace: "bitsocial-react-hooks:feeds:hooks" });
import assert from "../../lib/assert.js";
import useFeedsStore from "../../stores/feeds/index.js";
import useCommunitiesStore, { getCommunityFirstLoadFailure } from "../../stores/communities/index.js";
import useAccountsStore from "../../stores/accounts/index.js";
import { addCommentModerationToComments } from "../../lib/utils/comment-moderation.js";
import { addOptimisticVoteCountsToComments } from "../../lib/utils/optimistic-vote-counts.js";
import shallow from "zustand/shallow";
import { getCommunityRefKeys, getUniqueSortedCommunityRefs, isCommunityRefBlocked, } from "../../lib/community-ref.js";
import { serializeFeedKey } from "../../lib/serialize-feed-key.js";
let feedAutoUpdateSubscriptionCount = 0;
const emptyErrors = [];
const emptyCommunityKeys = [];
/**
 * @param communities - The communities to fetch, e.g. [{name: 'memes.bso'}, {publicKey: '12D3KooW...'}]
 * @param sortType - A sort name published by the community, or a standard sort computed client-side
 * when every post fits in the preloaded page. Omit it to use the preloaded sort.
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export function useFeed(options) {
    assert(!options || typeof options === "object", `useFeed options argument '${options}' not an object`);
    const opts = options || {};
    let { communities, sortType, accountName, postsPerPage, filter, newerThan, timeWindows, accountComments, modQueue, includeBlockedCids, } = opts;
    validator.validateUseFeedArguments({
        communities,
        communityRefs: opts.communityRefs,
        communityAddresses: opts.communityAddresses,
        sortType,
        accountName,
        postsPerPage,
        filter,
        newerThan,
        timeWindows,
        accountComments,
        includeBlockedCids,
    });
    const account = useAccount({ accountName });
    const accountVotes = useAccountsStore((state) => (account === null || account === void 0 ? void 0 : account.id) ? state.accountsVotes[account.id] : undefined);
    const addFeedToStore = useFeedsStore((state) => state.addFeedToStore);
    const startFeedAutoUpdate = useFeedsStore((state) => state.startFeedAutoUpdate);
    const stopFeedAutoUpdate = useFeedsStore((state) => state.stopFeedAutoUpdate);
    const autoUpdateSubscriptionId = useRef(`useFeed-${++feedAutoUpdateSubscriptionCount}`);
    const incrementFeedPageNumber = useFeedsStore((state) => state.incrementFeedPageNumber);
    const expandFeedTimeWindow = useFeedsStore((state) => state.expandFeedTimeWindow);
    const resetFeed = useFeedsStore((state) => state.resetFeed);
    const normalizedCommunityRefs = useMemo(() => communities || [], [communities]);
    const uniqueCommunityRefs = useUniqueSortedCommunityRefs(normalizedCommunityRefs);
    const publicKey = uniqueCommunityRefs.length === 1 ? uniqueCommunityRefs[0].publicKey : undefined;
    const feedLog = useMemo(() => withLogTags(log, { publicKey }), [publicKey]);
    const uniqueCommunityKeys = useMemo(() => getCommunityRefKeys(uniqueCommunityRefs), [uniqueCommunityRefs]);
    const feedName = useFeedName(account === null || account === void 0 ? void 0 : account.id, sortType, uniqueCommunityKeys, postsPerPage, filter, newerThan, accountComments, modQueue, includeBlockedCids);
    // errors belong to the feed they happened in, another feed starts without them. Drop them when
    // the feed changes (or when one lands after it changed) so they don't return with the old feed
    const [feedErrors, setFeedErrors] = useState();
    if (feedErrors && feedErrors.feedName !== feedName) {
        setFeedErrors(undefined);
    }
    const errors = (feedErrors === null || feedErrors === void 0 ? void 0 : feedErrors.feedName) === feedName ? feedErrors.errors : emptyErrors;
    const addError = (error) => setFeedErrors((previous) => ({
        feedName,
        errors: (previous === null || previous === void 0 ? void 0 : previous.feedName) === feedName ? [...previous.errors, error] : [error],
    }));
    const communityKeysWithNewerPosts = useFeedsStore((state) => state.feedsCommunityKeysWithNewerPosts[feedName]);
    const feedCommunityKeysWithMore = useFeedsStore((state) => state.feedsCommunityKeysWithMore[feedName]);
    const communityKeysWithUnavailableSort = useFeedsStore((state) => state.feedsCommunityKeysWithUnavailableSort[feedName]);
    // Keep the subscription stable for an inline array with the same durations.
    const windows = useMemo(() => ((timeWindows === null || timeWindows === void 0 ? void 0 : timeWindows.length) ? [...timeWindows] : undefined), [timeWindows === null || timeWindows === void 0 ? void 0 : timeWindows.join(",")]);
    const subscriptionId = autoUpdateSubscriptionId.current;
    const windowCounts = useFeedsStore((state) => {
        // As with communityKeysWithMore, wait for the first calculation after a reset or expansion.
        if (!windows || !state.feedsCommunityKeysWithMore[feedName])
            return;
        const request = state.timeWindowRequests[subscriptionId];
        return (request === null || request === void 0 ? void 0 : request.feedName) === feedName && request.windows === windows
            ? request.counts
            : undefined;
    });
    const timeWindowCounts = useMemo(() => windowCounts !== null && windowCounts !== void 0 ? windowCounts : windows === null || windows === void 0 ? void 0 : windows.map((newerThan) => ({
        newerThan,
        postCount: 0,
        communityCount: 0,
        complete: !uniqueCommunityRefs.length,
    })), [windowCounts, windows, uniqueCommunityRefs.length]);
    // add feed to store
    useEffect(() => {
        if (!uniqueCommunityRefs.length || !account) {
            return;
        }
        const isBufferedFeed = false;
        addFeedToStore(feedName, uniqueCommunityRefs, uniqueCommunityKeys, sortType, account, isBufferedFeed, postsPerPage, filter, newerThan, accountComments, modQueue, includeBlockedCids).catch((error) => feedLog.error("useFeed addFeedToStore error", {
            feedName,
            errorCode: getLogErrorCode(error),
        }));
    }, [feedName]);
    // keep the feed's communities updating while mounted, after the feed was added above
    useEffect(() => {
        if (!uniqueCommunityRefs.length || !account) {
            return;
        }
        startFeedAutoUpdate(feedName, subscriptionId);
        return () => stopFeedAutoUpdate(feedName, subscriptionId);
    }, [feedName]);
    // A window can count posts outside the buffer watched for block changes by the feed store.
    useEffect(() => {
        if (windows && uniqueCommunityRefs.length && account) {
            return useFeedsStore.getState().watchTimeWindows(subscriptionId, feedName, windows);
        }
    }, [
        feedName,
        windows,
        subscriptionId,
        account === null || account === void 0 ? void 0 : account.blockedAddresses,
        includeBlockedCids ? undefined : account === null || account === void 0 ? void 0 : account.blockedCids,
    ]);
    const feedKey = feedName;
    const feed = useFeedsStore((state) => state.loadedFeeds[feedKey]);
    const updatedFeed = useFeedsStore((state) => state.updatedFeeds[feedKey]);
    const bufferedFeed = useFeedsStore((state) => state.bufferedFeeds[feedKey]);
    let hasMore = useFeedsStore((state) => state.feedsHaveMore[feedKey]);
    if (!feedName || typeof hasMore !== "boolean") {
        hasMore = true;
    }
    if (!normalizedCommunityRefs.length) {
        hasMore = false;
    }
    const loadMore = () => __awaiter(this, void 0, void 0, function* () {
        try {
            if (!uniqueCommunityRefs.length || !account) {
                throw Error("useFeed cannot load more feed not initalized yet");
            }
            try {
                incrementFeedPageNumber(feedName);
            }
            catch (error) {
                // infinite scroll calls loadMore before the feed or its current page has loaded, the
                // store refuses the page increment and that isn't a feed error
                feedLog("useFeed loadMore before the feed page loaded", {
                    feedName,
                    errorCode: getLogErrorCode(error),
                });
                yield new Promise((r) => setTimeout(r, 50));
            }
        }
        catch (e) {
            // wait 100 ms so infinite scroll doesn't spam this function
            yield new Promise((r) => setTimeout(r, 50));
            addError(e);
        }
    });
    const reset = () => __awaiter(this, void 0, void 0, function* () {
        try {
            if (!uniqueCommunityRefs.length || !account) {
                throw Error("useFeed cannot reset feed not initalized yet");
            }
            yield resetFeed(feedName);
        }
        catch (e) {
            // wait 100 ms so infinite scroll doesn't spam this function
            yield new Promise((r) => setTimeout(r, 50));
            addError(e);
        }
    });
    const expandTimeWindow = (nextNewerThan) => __awaiter(this, void 0, void 0, function* () {
        try {
            if (!uniqueCommunityRefs.length || !account) {
                throw Error("useFeed cannot expand time window before feed initialized yet");
            }
            expandFeedTimeWindow(feedName, nextNewerThan);
        }
        catch (e) {
            yield new Promise((r) => setTimeout(r, 50));
            addError(e);
        }
    });
    if (account && normalizedCommunityRefs.length) {
        feedLog("useFeed", {
            feedLength: (feed === null || feed === void 0 ? void 0 : feed.length) || 0,
            hasMore,
            communityKeys: uniqueCommunityKeys,
            sortType,
        });
    }
    // until the feed is first calculated, every community still has more
    let communityKeysWithMore = feedCommunityKeysWithMore || uniqueCommunityKeys;
    if (!normalizedCommunityRefs.length) {
        communityKeysWithMore = [];
    }
    // every community of the feed that isn't blocked failed to load a record with a non-retriable
    // failure, which makes useCommunity().state "failed". A community that is retrying, still loading
    // or has a record may still add posts.
    const blockedAddresses = account === null || account === void 0 ? void 0 : account.blockedAddresses;
    const communitiesFailedToLoad = useCommunitiesStore((state) => {
        let hasUnblockedCommunity = false;
        for (const [index, communityKey] of uniqueCommunityKeys.entries()) {
            const community = state.communities[communityKey];
            if (isCommunityRefBlocked(blockedAddresses, uniqueCommunityRefs[index], community)) {
                continue;
            }
            const syncStatus = state.syncStatuses[communityKey];
            if (getCommunityFirstLoadFailure(syncStatus, community) !== "non-retriable") {
                return false;
            }
            hasUnblockedCommunity = true;
        }
        return hasUnblockedCommunity;
    });
    let state = !hasMore ? "succeeded" : "fetching-ipns";
    // an empty feed that can't get posts from any of its communities
    if (hasMore && !(feed === null || feed === void 0 ? void 0 : feed.length) && communitiesFailedToLoad) {
        state = "failed";
    }
    // apply the account's pending votes like useComment/useComments/useReplies do, so voting from a
    // feed updates the score immediately instead of only once the community publishes the new counts
    const normalizedFeed = useMemo(() => addOptimisticVoteCountsToComments(addCommentModerationToComments(feed), accountVotes), [feed, accountVotes]);
    const normalizedBufferedFeed = useMemo(() => addOptimisticVoteCountsToComments(addCommentModerationToComments(bufferedFeed), accountVotes), [bufferedFeed, accountVotes]);
    const normalizedUpdatedFeed = useMemo(() => addOptimisticVoteCountsToComments(addCommentModerationToComments(updatedFeed), accountVotes), [updatedFeed, accountVotes]);
    return useMemo(() => (Object.assign(Object.assign({ feed: normalizedFeed, bufferedFeed: normalizedBufferedFeed }, (timeWindowCounts && { timeWindowCounts })), { updatedFeed: normalizedUpdatedFeed, hasMore, communityKeysWithNewerPosts: communityKeysWithNewerPosts || [], communityKeysWithMore, communityKeysWithUnavailableSort: communityKeysWithUnavailableSort || emptyCommunityKeys, loadMore,
        expandTimeWindow,
        reset,
        state, error: errors[errors.length - 1], errors })), [
        normalizedFeed,
        normalizedBufferedFeed,
        timeWindowCounts,
        normalizedUpdatedFeed,
        feedName,
        hasMore,
        state,
        errors,
        communityKeysWithNewerPosts,
        communityKeysWithMore,
        communityKeysWithUnavailableSort,
    ]);
}
/**
 * Use useBufferedFeeds to buffer multiple feeds in the background so what when
 * they are called by useFeed later, they are already preloaded.
 *
 * @param feedOptions - The options of the feed
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export function useBufferedFeeds(options) {
    assert(!options || typeof options === "object", `useBufferedFeeds options argument '${options}' not an object`);
    const opts = options !== null && options !== void 0 ? options : {};
    const { feedsOptions = [], accountName } = opts;
    validator.validateUseBufferedFeedsArguments({ feedsOptions, accountName });
    const account = useAccount({ accountName });
    const addFeedToStore = useFeedsStore((state) => state.addFeedToStore);
    const startFeedAutoUpdate = useFeedsStore((state) => state.startFeedAutoUpdate);
    const stopFeedAutoUpdate = useFeedsStore((state) => state.stopFeedAutoUpdate);
    const autoUpdateSubscriptionId = useRef(`useBufferedFeeds-${++feedAutoUpdateSubscriptionCount}`);
    // do a bunch of calculations to get feedsOptionsFlattened and feedNames
    const feedsOpts = feedsOptions;
    const { communityRefsArrays, communityKeysArrays, sortTypes, postsPerPages, filters, newerThans, } = useMemo(() => {
        const communityRefsArrays = [];
        const communityKeysArrays = [];
        const sortTypes = [];
        const postsPerPages = [];
        const filters = [];
        const newerThans = [];
        for (const feedOptions of feedsOpts) {
            validator.validateUseFeedArguments({
                communities: feedOptions.communities,
                communityRefs: feedOptions.communityRefs,
                communityAddresses: feedOptions.communityAddresses,
                sortType: feedOptions.sortType,
                accountName,
                postsPerPage: feedOptions.postsPerPage,
                filter: feedOptions.filter,
                newerThan: feedOptions.newerThan,
                accountComments: feedOptions.accountComments,
            });
            const normalizedCommunityRefs = getUniqueSortedCommunityRefs(feedOptions.communities || []);
            communityRefsArrays.push(normalizedCommunityRefs);
            communityKeysArrays.push(getCommunityRefKeys(normalizedCommunityRefs));
            sortTypes.push(feedOptions.sortType);
            postsPerPages.push(feedOptions.postsPerPage);
            filters.push(feedOptions.filter);
            newerThans.push(feedOptions.newerThan);
        }
        return {
            communityRefsArrays,
            communityKeysArrays,
            sortTypes,
            postsPerPages,
            filters,
            newerThans,
        };
    }, [feedsOpts]);
    const feedNames = useFeedNames(account === null || account === void 0 ? void 0 : account.id, sortTypes, communityKeysArrays, postsPerPages, filters, newerThans);
    const bufferedFeeds = useFeedsStore((state) => {
        const bufferedFeeds = {};
        for (const feedName of feedNames) {
            bufferedFeeds[feedName] = state.bufferedFeeds[feedName];
        }
        return bufferedFeeds;
    }, shallow);
    // add feed to store
    useEffect(() => {
        for (const [i] of communityRefsArrays.entries()) {
            const sortType = sortTypes[i];
            const uniqueCommunityRefs = communityRefsArrays[i];
            const uniqueCommunityKeys = communityKeysArrays[i];
            validator.validateFeedSortType(sortType);
            const feedName = feedNames[i];
            if (!account || !uniqueCommunityRefs.length) {
                continue;
            }
            if (!bufferedFeeds[feedName]) {
                const isBufferedFeed = true;
                addFeedToStore(feedName, uniqueCommunityRefs, uniqueCommunityKeys, sortType, account, isBufferedFeed, undefined, undefined, undefined, undefined, undefined).catch((error) => withLogTags(log, {
                    publicKey: uniqueCommunityRefs.length === 1 ? uniqueCommunityRefs[0].publicKey : undefined,
                }).error("useBufferedFeeds addFeedToStore error", {
                    feedName,
                    errorCode: getLogErrorCode(error),
                }));
            }
        }
    }, [feedNames]);
    // keep the buffered feeds' communities updating while mounted, keyed by the names so
    // inline options recreated on every render do not resubscribe
    useEffect(() => {
        if (!account) {
            return;
        }
        const subscriberId = autoUpdateSubscriptionId.current;
        const subscribedFeedNames = feedNames.filter((_, i) => { var _a; return (_a = communityRefsArrays[i]) === null || _a === void 0 ? void 0 : _a.length; });
        for (const feedName of subscribedFeedNames) {
            startFeedAutoUpdate(feedName, subscriberId);
        }
        return () => {
            for (const feedName of subscribedFeedNames) {
                stopFeedAutoUpdate(feedName, subscriberId);
            }
        };
    }, [JSON.stringify(feedNames), account === null || account === void 0 ? void 0 : account.id]);
    // only give to the user the buffered feeds he requested
    const bufferedFeedsArray = useMemo(() => {
        const bufferedFeedsArray = [];
        for (const feedName of feedNames) {
            bufferedFeedsArray.push(addCommentModerationToComments(bufferedFeeds[feedName]));
        }
        return bufferedFeedsArray;
    }, [bufferedFeeds, feedNames]);
    if (account && (feedsOptions === null || feedsOptions === void 0 ? void 0 : feedsOptions.length)) {
        log("useBufferedFeeds", { feedNames });
    }
    const state = "fetching-ipns";
    return useMemo(() => ({
        bufferedFeeds: bufferedFeedsArray,
        state,
        error: undefined,
        errors: [],
    }), [bufferedFeedsArray, feedsOptions]);
}
function useUniqueSortedCommunityRefs(communityRefs) {
    return useMemo(() => {
        return getUniqueSortedCommunityRefs(communityRefs);
    }, [communityRefs]);
}
function useFeedName(accountId, sortType, uniqueCommunityKeys, postsPerPage, filter, newerThan, accountComments, modQueue, includeBlockedCids) {
    var _a;
    const filterKey = filter === null || filter === void 0 ? void 0 : filter.key;
    const accountCommentsNewerThan = accountComments === null || accountComments === void 0 ? void 0 : accountComments.newerThan;
    const accountCommentsAppend = accountComments === null || accountComments === void 0 ? void 0 : accountComments.append;
    const accountCommentsLimit = (_a = accountComments === null || accountComments === void 0 ? void 0 : accountComments.limit) !== null && _a !== void 0 ? _a : undefined;
    return useMemo(() => {
        const feedKey = [
            accountId,
            sortType,
            uniqueCommunityKeys,
            postsPerPage,
            filterKey,
            newerThan,
            accountCommentsNewerThan,
            accountCommentsAppend,
            modQueue,
        ];
        // options added later are only part of the name when set, feeds without them keep their name
        if (accountCommentsLimit !== undefined) {
            feedKey.push(accountCommentsLimit);
        }
        if (includeBlockedCids === true) {
            feedKey.push(includeBlockedCids);
        }
        return serializeFeedKey(feedKey);
    }, [
        accountId,
        sortType,
        uniqueCommunityKeys,
        postsPerPage,
        filterKey,
        newerThan,
        accountCommentsNewerThan,
        accountCommentsAppend,
        accountCommentsLimit,
        modQueue === null || modQueue === void 0 ? void 0 : modQueue.toString(),
        includeBlockedCids,
    ]);
}
function useFeedNames(accountId, sortTypes, uniqueCommunityKeysArrays, postsPerPages, filters, newerThans) {
    return useMemo(() => {
        var _a;
        const feedNames = [];
        for (const [i] of sortTypes.entries()) {
            feedNames.push(serializeFeedKey([
                accountId,
                sortTypes[i],
                uniqueCommunityKeysArrays[i],
                postsPerPages[i],
                (_a = filters[i]) === null || _a === void 0 ? void 0 : _a.key,
                newerThans[i],
            ]));
        }
        return feedNames;
    }, [accountId, sortTypes, uniqueCommunityKeysArrays, postsPerPages, filters, newerThans]);
}
//# sourceMappingURL=feeds.js.map