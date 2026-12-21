import assert from "../../lib/assert";
import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode, withLogTags } from "../../lib/log-tags";
const log = Logger({ namespace: "bitsocial-react-hooks:feeds:stores" });
import {
  Feed,
  Feeds,
  FeedTimeWindowCount,
  Community,
  Communities,
  Account,
  FeedsOptions,
  CommunityPage,
  FeedsCommunitiesPostCounts,
  CommentsFilter,
  FeedOptionsAccountComments,
  Comment,
} from "../../types";
import createStore from "zustand";
import localForageLru from "../../lib/localforage-lru";
import { communityPostsCacheExpired } from "../../lib/utils";
import { subscribeToOnlineStatus } from "../../lib/online-status";
import { getPkcGetCommunity } from "../../lib/pkc-compat";
import {
  CommunityLookupRef,
  getCommunityRefKey,
  getCommunityRefKeys,
  isCommunityRefBlocked,
} from "../../lib/community-ref";
import accountsStore from "../accounts";
import communitiesStore, { COMMUNITY_UPDATE_STOP_GRACE_MS } from "../communities";
import communitiesPagesStore from "../communities-pages";
import {
  getFeedsCommunitiesFirstPageCids,
  getLoadedFeeds,
  getUpdatedFeeds,
  getBufferedFeedsWithoutLoadedFeeds,
  getFeedsCommunitiesPostCounts,
  getFeedsHaveMore,
  getAccountsBlockedAddresses,
  feedsHaveChangedBlockedAddresses,
  accountsBlockedAddressesChanged,
  getAccountsBlockedCids,
  feedsHaveChangedBlockedCids,
  accountsBlockedCidsChanged,
  feedsCommunitiesChanged,
  getFeedsCommunities,
  getFeedsCommunitiesLoadedCount,
  getFeedsCommunitiesPostsPagesFirstUpdatedAts,
  getFilteredSortedFeeds,
  createTimeWindowCounters,
  type TimeWindowCounter,
  getFeedsCommunityKeysWithNewerPosts,
  getFeedsCommunityKeysWithMore,
  getFeedsCommunityKeysWithUnavailableSort,
} from "./utils";

// reddit loads approximately 25 posts per page
// while infinite scrolling
export const defaultPostsPerPage = 25;

// keep large buffer because fetching cids is slow
const communityPostsLeftBeforeNextPage = 50;

type TimeWindowRequest = {
  feedName: string;
  windows: readonly number[];
  counts?: FeedTimeWindowCount[];
};

const withWindowCounts = (
  request: TimeWindowRequest,
  counter: TimeWindowCounter,
): TimeWindowRequest => {
  const counts = request.windows.map((newerThan, index) => {
    const { postCount, communities } = counter.windows.get(newerThan)!;
    const complete = counter.complete && newerThan <= counter.maxCompleteWindow;
    const previous = request.counts?.[index];
    if (
      previous &&
      previous.postCount === postCount &&
      previous.communityCount === communities.size &&
      previous.complete === complete
    ) {
      return previous;
    }
    return {
      newerThan,
      postCount,
      communityCount: communities.size,
      complete,
    };
  });
  return counts.some((count, index) => count !== request.counts?.[index])
    ? { ...request, counts }
    : request;
};

type FeedsState = {
  feedsOptions: FeedsOptions;
  bufferedFeeds: Feeds;
  loadedFeeds: Feeds;
  updatedFeeds: Feeds;
  bufferedFeedsCommunitiesPostCounts: FeedsCommunitiesPostCounts;
  feedsHaveMore: { [feedName: string]: boolean };
  feedsCommunityKeysWithNewerPosts: { [feedName: string]: string[] };
  feedsCommunityKeysWithMore: { [feedName: string]: string[] };
  feedsCommunityKeysWithUnavailableSort: { [feedName: string]: string[] };
  timeWindowRequests: Record<string, TimeWindowRequest>;
  watchTimeWindows: (id: string, feedName: string, windows: readonly number[]) => () => void;
  addFeedToStore: Function;
  startFeedAutoUpdate: Function;
  stopFeedAutoUpdate: Function;
  incrementFeedPageNumber: Function;
  expandFeedTimeWindow: Function;
  resetFeed: Function;
  updateFeeds: Function;
};

// don't updateFeeds more than once per updateFeedsMinIntervalTime
let updateFeedsPending = false;
let updateFeedsAgain = false;
const updateFeedsMinIntervalTime = 100;

// hooks that show a feed. A feed keeps its communities updating while it has subscribers, and
// fetches more community pages while it has subscribers or was used by a store-level caller
// within the grace period. Its loaded posts stay in the store either way.
const feedSubscribers: { [feedName: string]: Set<string> } = {};
const feedsActiveUntil: { [feedName: string]: number } = {};
// The network grace period also covers recently unmounted feeds. Stop deriving their
// results immediately, while keeping the last snapshot for back navigation.
const pausedFeeds = new Set<string>();

const withoutPausedFeeds = <T>(feeds: Record<string, T>) => {
  if (!pausedFeeds.size) return feeds;
  const current: Record<string, T> = {};
  for (const name in feeds) {
    if (!pausedFeeds.has(name)) current[name] = feeds[name];
  }
  return current;
};

// inactive feeds that skipped a page fetch, checked again when a subscriber returns
const feedsWithSkippedPageFetches = new Set<string>();
// the communities each feed subscribed to, released with the same refs
const feedsCommunitySubscriptions: { [feedName: string]: CommunityLookupRef[] } = {};

const getFeedCommunitySubscriberId = (feedName: string) => `feed:${feedName}`;

const hasFeedSubscribers = (feedName: string) => (feedSubscribers[feedName]?.size || 0) > 0;

const isFeedActive = (feedName: string) =>
  hasFeedSubscribers(feedName) || Date.now() < (feedsActiveUntil[feedName] || 0);

// a store-level caller using a feed without a subscriber keeps it active for the grace period
const touchFeed = (feedName: string) => {
  if (!hasFeedSubscribers(feedName)) {
    feedsActiveUntil[feedName] = Date.now() + COMMUNITY_UPDATE_STOP_GRACE_MS;
  }
  return pausedFeeds.delete(feedName);
};

const subscribeFeedCommunities = (feedName: string, feedOptions: any) => {
  if (feedsCommunitySubscriptions[feedName] || !hasFeedSubscribers(feedName) || !feedOptions) {
    return;
  }
  const account = accountsStore.getState().accounts[feedOptions.accountId];
  if (!account) {
    return;
  }
  const { communities } = feedOptions;
  feedsCommunitySubscriptions[feedName] = communities;
  const { startCommunityAutoUpdate } = communitiesStore.getState();
  for (const communityRef of communities) {
    startCommunityAutoUpdate(communityRef, getFeedCommunitySubscriberId(feedName), account).catch(
      (error: unknown) =>
        withLogTags(log, { publicKey: communityRef.publicKey }).error(
          "feedsStore startCommunityAutoUpdate error",
          { communityKey: getCommunityRefKey(communityRef), errorCode: getLogErrorCode(error) },
        ),
    );
  }
};

const unsubscribeFeedCommunities = (feedName: string) => {
  const communities = feedsCommunitySubscriptions[feedName];
  if (!communities) {
    return;
  }
  delete feedsCommunitySubscriptions[feedName];
  const { stopCommunityAutoUpdate } = communitiesStore.getState();
  for (const communityRef of communities) {
    stopCommunityAutoUpdate(communityRef, getFeedCommunitySubscriberId(feedName)).catch(
      (error: unknown) =>
        withLogTags(log, { publicKey: communityRef.publicKey }).error(
          "feedsStore stopCommunityAutoUpdate error",
          { communityKey: getCommunityRefKey(communityRef), errorCode: getLogErrorCode(error) },
        ),
    );
  }
};

const withoutFeed = <T>(feeds: Record<string, T>, feedName: string) => {
  const { [feedName]: _removed, ...remaining } = feeds;
  return remaining;
};

const feedsStore = createStore<FeedsState>((setState: Function, getState: Function) => ({
  feedsOptions: {},
  bufferedFeeds: {},
  loadedFeeds: {},
  updatedFeeds: {},
  bufferedFeedsCommunitiesPostCounts: {},
  feedsHaveMore: {},
  feedsCommunityKeysWithNewerPosts: {},
  feedsCommunityKeysWithMore: {},
  feedsCommunityKeysWithUnavailableSort: {},
  timeWindowRequests: {},

  // Windows belong to a mounted hook, independently of shared feed pagination and auto-updates.
  watchTimeWindows(id, feedName, windows) {
    // A change to the requested windows alone must not age the buffer or trigger prefetch.
    // Read just this feed's cached candidates. Subsequent feed updates share the normal pass.
    const options = getState().feedsOptions[feedName];
    if (!options) return () => {};
    const request = { feedName, windows };
    const counters = createTimeWindowCounters([request]);
    const { communitiesPages, comments } = communitiesPagesStore.getState();
    getFilteredSortedFeeds(
      { [feedName]: options },
      communitiesStore.getState().communities,
      communitiesPages,
      accountsStore.getState().accounts,
      comments,
      counters,
    );
    const counted = withWindowCounts(request, counters.get(feedName)!);
    setState(({ timeWindowRequests }: FeedsState) => ({
      timeWindowRequests: { ...timeWindowRequests, [id]: counted },
    }));
    return () =>
      setState(({ timeWindowRequests }: FeedsState) => ({
        timeWindowRequests: withoutFeed(timeWindowRequests, id),
      }));
  },

  async addFeedToStore(
    feedName: string,
    communities: CommunityLookupRef[],
    communityKeys: string[],
    sortType: string | undefined,
    account: Account,
    isBufferedFeed?: boolean,
    postsPerPage?: number,
    filter?: CommentsFilter,
    newerThan?: number,
    accountComments?: FeedOptionsAccountComments,
    modQueue?: string[],
    includeBlockedCids?: boolean,
  ) {
    // init here because must be called after async accounts store finished initializing
    initializeFeedsStore();

    assert(
      feedName && typeof feedName === "string",
      `feedsStore.addFeedToStore feedName '${feedName}' invalid`,
    );
    assert(
      Array.isArray(communities),
      `addFeedToStore.addFeedToStore communities '${communities}' invalid`,
    );
    assert(
      Array.isArray(communityKeys),
      `addFeedToStore.addFeedToStore communityKeys '${communityKeys}' invalid`,
    );
    const derivedCommunityKeys = getCommunityRefKeys(communities);
    assert(
      communityKeys.length === derivedCommunityKeys.length &&
        communityKeys.every((communityKey, index) => communityKey === derivedCommunityKeys[index]),
      `addFeedToStore.addFeedToStore communityKeys '${communityKeys}' do not match communities`,
    );
    assert(
      sortType === undefined || (typeof sortType === "string" && sortType.length > 0),
      `addFeedToStore.addFeedToStore sortType '${sortType}' invalid`,
    );
    assert(
      typeof getPkcGetCommunity(account?.pkc) === "function",
      `addFeedToStore.addFeedToStore account '${account}' invalid`,
    );
    assert(
      typeof isBufferedFeed === "boolean" ||
        isBufferedFeed === undefined ||
        isBufferedFeed === null,
      `addFeedToStore.addFeedToStore isBufferedFeed '${isBufferedFeed}' invalid`,
    );
    assert(
      !filter || typeof filter?.filter === "function",
      `addFeedToStore.addFeedToStore filter.filter '${filter?.filter}' invalid`,
    );
    assert(
      !filter || typeof filter?.key === "string",
      `addFeedToStore.addFeedToStore filter.key '${filter?.key}' invalid`,
    );
    assert(
      !newerThan || typeof newerThan === "number",
      `addFeedToStore.addFeedToStore newerThan '${newerThan}' invalid`,
    );
    postsPerPage = postsPerPage || defaultPostsPerPage;
    assert(
      typeof postsPerPage === "number",
      `addFeedToStore.addFeedToStore postsPerPage '${postsPerPage}' invalid`,
    );
    assert(
      !accountComments || typeof accountComments?.newerThan === "number",
      `addFeedToStore.addFeedToStore accountComments.newerThan '${accountComments?.newerThan}' invalid`,
    );
    assert(
      accountComments?.limit === undefined ||
        accountComments?.limit === null ||
        (Number.isInteger(accountComments.limit) && accountComments.limit >= 0),
      `addFeedToStore.addFeedToStore accountComments.limit '${accountComments?.limit}' invalid`,
    );
    assert(
      !modQueue || Array.isArray(modQueue),
      `addFeedToStore.addFeedToStore modQueue '${modQueue}' invalid`,
    );
    assert(
      includeBlockedCids === undefined ||
        includeBlockedCids === null ||
        typeof includeBlockedCids === "boolean",
      `addFeedToStore.addFeedToStore includeBlockedCids '${includeBlockedCids}' invalid`,
    );

    const { feedsOptions, updateFeeds } = getState();
    const resumed = touchFeed(feedName);
    // A cached feed may have missed updates while it had no subscribers.
    // Page zero still needs promotion from a buffered feed to a visible one.
    if (feedsOptions[feedName] && feedsOptions[feedName].pageNumber !== 0) {
      if (resumed) updateFeeds();
      return;
    }
    // to add a buffered feed, add a feed with pageNumber 0
    const feedOptions = {
      communities,
      communityKeys,
      sortType,
      accountId: account.id,
      pageNumber: isBufferedFeed === true ? 0 : 1,
      postsPerPage,
      newerThan,
      filter,
      accountComments,
      // TODO: allow multiple modQueue at once, fow now only use first in array
      modQueue,
      // only set when enabled, feeds without the option keep the same options as before it existed
      ...(includeBlockedCids === true ? { includeBlockedCids } : undefined),
    };
    log("feedsActions.addFeedToStore", feedOptions);
    setState(({ feedsOptions }: any) => ({
      feedsOptions: { ...feedsOptions, [feedName]: feedOptions },
    }));

    addCommunitiesToCommunitiesStore(communities, account);
    subscribeFeedCommunities(feedName, feedOptions);

    // update feeds right away to use the already loaded communities and pages
    // if no new communities are added by the feed, like for a sort type change,
    // a feed update will never be triggered, so must be triggered it manually
    updateFeeds();
  },

  // keep a feed's communities updating and its pages loading while a subscriber shows it
  startFeedAutoUpdate(feedName: string, subscriberId: string) {
    assert(
      feedName && typeof feedName === "string",
      `feedsStore.startFeedAutoUpdate feedName '${feedName}' invalid`,
    );
    assert(
      subscriberId && typeof subscriberId === "string",
      `feedsStore.startFeedAutoUpdate subscriberId '${subscriberId}' invalid`,
    );
    if (!feedSubscribers[feedName]) {
      feedSubscribers[feedName] = new Set();
    }
    feedSubscribers[feedName].add(subscriberId);
    delete feedsActiveUntil[feedName];
    subscribeFeedCommunities(feedName, getState().feedsOptions[feedName]);
    // useBufferedFeeds may subscribe to a cached feed without calling addFeedToStore.
    if (pausedFeeds.delete(feedName)) getState().updateFeeds();
    // pages skipped while the feed was inactive are fetched now
    if (feedsWithSkippedPageFetches.delete(feedName) && getState().feedsOptions[feedName]) {
      // Retry this feed without invalidating the saved counts of other paused feeds.
      previousBufferedFeedsCommunitiesPostCounts = withoutFeed(
        previousBufferedFeedsCommunitiesPostCounts,
        feedName,
      );
      addCommunitiesPagesOnLowBufferedFeedsCommunitiesPostCounts();
    }
  },

  // a feed releases its communities when its last subscriber leaves, they stop updating a grace
  // period later, and it stops fetching pages after the same grace period
  stopFeedAutoUpdate(feedName: string, subscriberId: string) {
    const subscribers = feedSubscribers[feedName];
    if (!subscribers?.delete(subscriberId) || subscribers.size > 0) {
      return;
    }
    delete feedSubscribers[feedName];
    pausedFeeds.add(feedName);
    feedsActiveUntil[feedName] = Date.now() + COMMUNITY_UPDATE_STOP_GRACE_MS;
    unsubscribeFeedCommunities(feedName);
  },

  incrementFeedPageNumber(feedName: string) {
    const { feedsOptions, loadedFeeds, updateFeeds } = getState();
    assert(
      feedsOptions[feedName],
      `feedsActions.incrementFeedPageNumber feed name '${feedName}' does not exist in feeds store`,
    );
    log("feedsActions.incrementFeedPageNumber", { feedName });
    assert(
      feedsOptions[feedName].pageNumber * feedsOptions[feedName].postsPerPage <=
        loadedFeeds[feedName].length,
      `feedsActions.incrementFeedPageNumber cannot increment feed page number before current page has loaded`,
    );
    touchFeed(feedName);
    setState(({ feedsOptions, loadedFeeds }: any) => {
      const feedOptions = {
        ...feedsOptions[feedName],
        pageNumber: feedsOptions[feedName].pageNumber + 1,
      };
      return { feedsOptions: { ...feedsOptions, [feedName]: feedOptions } };
    });

    // do not update feed at the same time as increment a page number or it might cause
    // a race condition, rather schedule a feed update
    updateFeeds();
  },

  expandFeedTimeWindow(feedName: string, newerThan?: number) {
    const { feedsOptions, loadedFeeds, updateFeeds } = getState();
    assert(
      feedsOptions[feedName],
      `feedsActions.expandFeedTimeWindow feed name '${feedName}' does not exist in feeds store`,
    );
    assert(
      newerThan === undefined || typeof newerThan === "number",
      `feedsActions.expandFeedTimeWindow newerThan '${newerThan}' invalid`,
    );

    const currentFeedOptions = feedsOptions[feedName];
    const currentNewerThan = currentFeedOptions.newerThan;

    if (currentNewerThan === newerThan) {
      return;
    }

    const isExpandedTimeWindow =
      typeof currentNewerThan === "number" &&
      (newerThan === undefined || newerThan > currentNewerThan);
    assert(
      isExpandedTimeWindow,
      `feedsActions.expandFeedTimeWindow newerThan '${newerThan}' must broaden the current window '${currentNewerThan}'`,
    );

    touchFeed(feedName);
    const loadedFeed = loadedFeeds[feedName] || [];
    const shouldPrefetchExpandedPage =
      currentFeedOptions.pageNumber > 0 &&
      loadedFeed.length >= currentFeedOptions.pageNumber * currentFeedOptions.postsPerPage;

    // Report all communities as loading until the new options have been calculated.
    setState(({ feedsOptions, feedsCommunityKeysWithMore }: any) => ({
      feedsOptions: {
        ...feedsOptions,
        [feedName]: {
          ...currentFeedOptions,
          newerThan,
          pageNumber: shouldPrefetchExpandedPage
            ? currentFeedOptions.pageNumber + 1
            : currentFeedOptions.pageNumber,
        },
      },
      feedsCommunityKeysWithMore: withoutFeed(feedsCommunityKeysWithMore, feedName),
    }));

    updateFeeds();
  },

  async resetFeed(feedName: string) {
    const { feedsOptions, updateFeeds } = getState();
    assert(
      feedsOptions[feedName],
      `feedsActions.resetFeed feed name '${feedName}' does not exist in feeds store`,
    );
    assert(
      feedsOptions[feedName].pageNumber >= 1,
      `feedsActions.resetFeed cannot reset feed page number '${feedsOptions[feedName].pageNumber}' lower than 1`,
    );
    log("feedsActions.resetFeed", { feedName });

    const { modQueue, sortType, communities, communityKeys, accountId } = feedsOptions[feedName];
    const account = accountsStore.getState().accounts[accountId];
    assert(
      account,
      `feedsActions.resetFeed account id '${accountId}' does not exist in accounts store`,
    );

    touchFeed(feedName);
    setState(({ feedsOptions, loadedFeeds, updatedFeeds, feedsCommunityKeysWithMore }: any) => {
      const feedOptions = {
        ...feedsOptions[feedName],
        pageNumber: 1,
      };
      return {
        feedsOptions: { ...feedsOptions, [feedName]: feedOptions },
        loadedFeeds: { ...loadedFeeds, [feedName]: [] },
        updatedFeeds: { ...updatedFeeds, [feedName]: [] },
        feedsCommunityKeysWithMore: withoutFeed(feedsCommunityKeysWithMore, feedName),
      };
    });

    if (modQueue?.[0]) {
      const { communities } = communitiesStore.getState();
      const { invalidateCommunityPages } = communitiesPagesStore.getState();
      const loadedCommunities = communityKeys
        .map((communityKey: string) => communities[communityKey])
        .filter((community: Community | undefined): community is Community => Boolean(community));
      await Promise.all(
        loadedCommunities.map((community: Community) =>
          invalidateCommunityPages(community, sortType, modQueue, account.id),
        ),
      );
    }

    await Promise.all(
      communities.map((communityRef: CommunityLookupRef) =>
        communitiesStore
          .getState()
          .refreshCommunity(communityRef, account)
          .catch((error: unknown) =>
            withLogTags(log, { publicKey: communityRef.publicKey }).error(
              "feedsStore.resetFeed refreshCommunity error",
              { communityKey: getCommunityRefKey(communityRef), errorCode: getLogErrorCode(error) },
            ),
          ),
      ),
    );

    updateFeeds();
  },

  // recalculate the current feeds using new communities.post.pages, communitiesPagesStore and page numbers
  updateFeeds() {
    if (updateFeedsPending) {
      updateFeedsAgain = true;
      return;
    }
    updateFeedsPending = true;

    // don't update feeds more than once per updateFeedsMinIntervalTime
    const timeUntilNextUpdate = Date.now() % updateFeedsMinIntervalTime;

    setTimeout(async () => {
      // get state from all stores
      const previousState: FeedsState = getState();
      const { updateFeeds } = previousState;
      const feedsOptions = withoutPausedFeeds(previousState.feedsOptions);
      if (!Object.keys(feedsOptions).length) {
        updateFeedsPending = false;
        updateFeedsAgain = false;
        return;
      }
      // The buffer and update helpers also iterate the previous results by feed name.
      const previousLoaded = withoutPausedFeeds(previousState.loadedFeeds);
      const previousUpdated = withoutPausedFeeds(previousState.updatedFeeds);
      const { communities } = communitiesStore.getState();
      const { communitiesPages } = communitiesPagesStore.getState();
      const { accounts } = accountsStore.getState();

      // calculate new feeds
      const counters = createTimeWindowCounters(Object.values(previousState.timeWindowRequests));
      const filteredSortedFeeds = getFilteredSortedFeeds(
        feedsOptions,
        communities,
        communitiesPages,
        accounts,
        communitiesPagesStore.getState().comments,
        counters,
      );
      const bufferedFeedsWithoutPreviousLoadedFeeds = getBufferedFeedsWithoutLoadedFeeds(
        filteredSortedFeeds,
        previousLoaded,
      );
      const loadedFeeds = await getLoadedFeeds(
        feedsOptions,
        filteredSortedFeeds,
        previousLoaded,
        bufferedFeedsWithoutPreviousLoadedFeeds,
        accounts,
      );
      // after loaded feeds are caculated, remove new loaded feeds (again) from buffered feeds
      const bufferedFeeds = getBufferedFeedsWithoutLoadedFeeds(
        bufferedFeedsWithoutPreviousLoadedFeeds,
        loadedFeeds,
      );
      const bufferedFeedsCommunitiesPostCounts = getFeedsCommunitiesPostCounts(
        feedsOptions,
        bufferedFeeds,
      );
      const feedsHaveMore = getFeedsHaveMore(
        feedsOptions,
        bufferedFeeds,
        communities,
        communitiesPages,
        accounts,
      );
      const feedsCommunityKeysWithMore = getFeedsCommunityKeysWithMore(
        feedsOptions,
        bufferedFeedsCommunitiesPostCounts,
        communities,
        communitiesPages,
        accounts,
        previousState.feedsCommunityKeysWithMore,
      );
      const feedsCommunityKeysWithUnavailableSort = getFeedsCommunityKeysWithUnavailableSort(
        feedsOptions,
        communities,
        previousState.feedsCommunityKeysWithUnavailableSort,
      );
      const feedsCommunityKeysWithNewerPosts = getFeedsCommunityKeysWithNewerPosts(
        feedsOptions,
        filteredSortedFeeds,
        loadedFeeds,
        previousState.feedsCommunityKeysWithNewerPosts,
      );
      const updatedFeeds = await getUpdatedFeeds(
        feedsOptions,
        filteredSortedFeeds,
        previousUpdated,
        loadedFeeds,
        accounts,
      );

      // A reset must not restore old posts, and validation interrupted by client retirement
      // must not prune valid posts from a moderation queue. If a subscriber left while we
      // awaited validation, retry without publishing over its paused snapshot.
      const currentAccounts = accountsStore.getState().accounts;
      if (
        getState().loadedFeeds !== previousState.loadedFeeds ||
        Object.keys(feedsOptions).some((name) => pausedFeeds.has(name)) ||
        (currentAccounts !== accounts &&
          Object.values(feedsOptions).some(
            ({ accountId }) => currentAccounts[accountId]?.pkc !== accounts[accountId]?.pkc,
          ))
      ) {
        updateFeedsPending = false;
        updateFeedsAgain = false;
        updateFeeds();
        return;
      }

      // Publish only the calculated entries. Paused feeds keep their arrays and pagination.
      const merge = <T>(previous: Record<string, T>, next: Record<string, T>) =>
        feedsOptions === previousState.feedsOptions ? next : { ...previous, ...next };
      // A subscriber can switch windows or leave while posts are being validated.
      const timeWindowRequests = { ...getState().timeWindowRequests };
      for (const [id, request] of Object.entries(previousState.timeWindowRequests)) {
        const counter = counters.get(request.feedName);
        if (!counter || request !== timeWindowRequests[id] || !feedsOptions[request.feedName])
          continue;
        timeWindowRequests[id] = withWindowCounts(request, counter);
      }
      setState((state: FeedsState) => ({
        timeWindowRequests,
        bufferedFeeds: merge(state.bufferedFeeds, bufferedFeeds),
        loadedFeeds:
          loadedFeeds === previousLoaded
            ? state.loadedFeeds
            : merge(state.loadedFeeds, loadedFeeds),
        updatedFeeds: merge(state.updatedFeeds, updatedFeeds),
        bufferedFeedsCommunitiesPostCounts: merge(
          state.bufferedFeedsCommunitiesPostCounts,
          bufferedFeedsCommunitiesPostCounts,
        ),
        feedsHaveMore: merge(state.feedsHaveMore, feedsHaveMore),
        feedsCommunityKeysWithNewerPosts: merge(
          state.feedsCommunityKeysWithNewerPosts,
          feedsCommunityKeysWithNewerPosts,
        ),
        feedsCommunityKeysWithMore: merge(
          state.feedsCommunityKeysWithMore,
          feedsCommunityKeysWithMore,
        ),
        feedsCommunityKeysWithUnavailableSort: merge(
          state.feedsCommunityKeysWithUnavailableSort,
          feedsCommunityKeysWithUnavailableSort,
        ),
      }));
      log.trace("feedsStore.updateFeeds", {
        feedsHaveMore,
        feedsCommunityKeysWithMore,
        feedsCommunityKeysWithNewerPosts,
      });

      updateFeedsPending = false;

      // If a community/page update arrived during this calculation, run one
      // more pass so feedsHaveMore and loadedFeeds cannot stay on stale input.
      if (updateFeedsAgain) {
        updateFeedsAgain = false;
        updateFeeds();
      }
    }, timeUntilNextUpdate);
  },
}));

let feedsStoreInitialized = false;
let unsubscribeFromOnlineStatus: (() => void) | undefined;
const initializeFeedsStore = async () => {
  if (feedsStoreInitialized) {
    return;
  }
  // TODO: optimize subscriptions e.g. updateFeedsOnFeedsCommunitiesChange(communities)
  // subscribe to communities store changes
  communitiesStore.subscribe(updateFeedsOnFeedsCommunitiesChange);
  // subscribe to bufferedFeedsCommunitiesPostCounts change
  feedsStore.subscribe((state, previous) => {
    // A count subscription starting or stopping does not change the feed buffers.
    if (
      state.timeWindowRequests !== previous.timeWindowRequests &&
      state.bufferedFeedsCommunitiesPostCounts === previous.bufferedFeedsCommunitiesPostCounts
    )
      return;
    addCommunitiesPagesOnLowBufferedFeedsCommunitiesPostCounts();
  });
  // subscribe to communities pages store changes
  communitiesPagesStore.subscribe(updateFeedsOnFeedsCommunitiesPagesChange);
  // subscribe to accounts store change (for blocked addresses)
  accountsStore.subscribe(updateFeedsOnAccountsBlockedAddressesChange);
  // subscribe to accounts store change (for blocked cids)
  accountsStore.subscribe(updateFeedsOnAccountsBlockedCidsChange);
  // subscribe to accounts store changes (for account comments)
  accountsStore.subscribe(updateFeedsOnAccountsCommentsChange);
  // whether an expired community cache may be used depends on the online status
  unsubscribeFromOnlineStatus = subscribeToOnlineStatus(() => feedsStore.getState().updateFeeds());
  feedsStoreInitialized = true;
};

let previousBlockedAddresses: string[] = [];
let previousAccountsBlockedAddresses: { [address: string]: boolean }[] = [];
const updateFeedsOnAccountsBlockedAddressesChange = (accountsStoreState: any) => {
  const { accounts } = accountsStoreState;

  // blocked addresses haven't changed, do nothing
  const accountsBlockedAddresses = [];
  for (const i in accounts) {
    accountsBlockedAddresses.push(accounts[i].blockedAddresses);
  }
  if (
    !accountsBlockedAddressesChanged(previousAccountsBlockedAddresses, accountsBlockedAddresses)
  ) {
    return;
  }
  previousAccountsBlockedAddresses = accountsBlockedAddresses;

  const blockedAddresses = getAccountsBlockedAddresses(accounts);

  // blocked addresses haven't changed, do nothing
  if (blockedAddresses.toString() === previousBlockedAddresses.toString()) {
    return;
  }

  const { feedsOptions, updateFeeds, bufferedFeeds } = feedsStore.getState();
  const _feedsHaveChangedBlockedAddresses = feedsHaveChangedBlockedAddresses(
    withoutPausedFeeds(feedsOptions),
    withoutPausedFeeds(bufferedFeeds),
    blockedAddresses,
    previousBlockedAddresses,
    communitiesStore.getState().communities,
  );
  previousBlockedAddresses = blockedAddresses;

  // if changed blocked addresses arent used in the feeds, do nothing
  // NOTE: because of this, if an author address is unblocked, feeds won't update until some other event causes a feed update
  if (!_feedsHaveChangedBlockedAddresses) {
    return;
  }

  updateFeeds();
};

let previousBlockedCids: string[] = [];
let previousAccountsBlockedCids: { [cid: string]: boolean }[] = [];
const updateFeedsOnAccountsBlockedCidsChange = (accountsStoreState: any) => {
  const { accounts } = accountsStoreState;

  // blocked cids haven't changed, do nothing
  const accountsBlockedCids = [];
  for (const i in accounts) {
    accountsBlockedCids.push(accounts[i].blockedCids);
  }
  if (!accountsBlockedCidsChanged(previousAccountsBlockedCids, accountsBlockedCids)) {
    return;
  }
  previousAccountsBlockedCids = accountsBlockedCids;

  const blockedCids = getAccountsBlockedCids(accounts);

  // blocked cids haven't changed, do nothing
  if (blockedCids.toString() === previousBlockedCids.toString()) {
    return;
  }

  const { feedsOptions, updateFeeds, bufferedFeeds } = feedsStore.getState();
  const _feedsHaveChangedBlockedCids = feedsHaveChangedBlockedCids(
    withoutPausedFeeds(feedsOptions),
    withoutPausedFeeds(bufferedFeeds),
    blockedCids,
    previousBlockedCids,
  );
  previousBlockedCids = blockedCids;

  // if changed blocked cids arent used in the feeds, do nothing
  // NOTE: because of this, if a cid is unblocked, feeds won't update until some other event causes a feed update
  if (!_feedsHaveChangedBlockedCids) {
    return;
  }

  updateFeeds();
};

let previousCommunitiesPages: { [pageCid: string]: CommunityPage } = {};
const updateFeedsOnFeedsCommunitiesPagesChange = (communitiesPagesStoreState: any) => {
  const { communitiesPages } = communitiesPagesStoreState;

  // no changes, do nothing
  if (communitiesPages === previousCommunitiesPages) {
    return;
  }
  previousCommunitiesPages = communitiesPages;

  // currently only the feeds use communitiesPagesStore, so any change must
  // trigger a feed update, if in the future another hook uses the communitiesPagesStore
  // we should check if the communities pages changed are actually used by the feeds before
  // triggering an update
  feedsStore.getState().updateFeeds();
};

let previousBufferedFeedsCommunitiesPostCountsPageCids: string[] = [];
let previousBufferedFeedsCommunities = new Map<string, Community>();
let previousBufferedFeedsCommunitiesPostCounts: FeedsCommunitiesPostCounts = {};
const addCommunitiesPagesOnLowBufferedFeedsCommunitiesPostCounts = () => {
  const { bufferedFeedsCommunitiesPostCounts, feedsOptions } = feedsStore.getState();
  const { communities } = communitiesStore.getState();

  // if feeds communities have changed, we must try adding them even if buffered posts counts haven't changed
  const bufferedFeedsCommunities = getFeedsCommunities(
    withoutPausedFeeds(feedsOptions),
    communities,
  );
  const _feedsCommunitiesChanged = feedsCommunitiesChanged(
    previousBufferedFeedsCommunities,
    bufferedFeedsCommunities,
  );
  const bufferedFeedsCommunitiesPostCountsChanged =
    previousBufferedFeedsCommunitiesPostCounts !== bufferedFeedsCommunitiesPostCounts;

  // if feeds communities havent changed and buffered posts counts also havent changed, do nothing
  if (!_feedsCommunitiesChanged && !bufferedFeedsCommunitiesPostCountsChanged) {
    return;
  }
  previousBufferedFeedsCommunities = bufferedFeedsCommunities;
  const previousCounts = previousBufferedFeedsCommunitiesPostCounts;
  previousBufferedFeedsCommunitiesPostCounts = bufferedFeedsCommunitiesPostCounts;

  // in case feeds community changed, but the first page cids haven't
  const bufferedFeedsCommunitiesPostCountsPageCids =
    getFeedsCommunitiesFirstPageCids(bufferedFeedsCommunities);
  const bufferedFeedsCommunitiesPostCountsPageCidsChanged =
    bufferedFeedsCommunitiesPostCountsPageCids.toString() !==
    previousBufferedFeedsCommunitiesPostCountsPageCids.toString();
  if (
    !bufferedFeedsCommunitiesPostCountsPageCidsChanged &&
    !bufferedFeedsCommunitiesPostCountsChanged
  ) {
    return;
  }
  previousBufferedFeedsCommunitiesPostCountsPageCids = bufferedFeedsCommunitiesPostCountsPageCids;

  const { addNextCommunityPageToStore } = communitiesPagesStore.getState();
  const { accounts } = accountsStore.getState();

  // bufferedFeedsCommunitiesPostCounts have changed, check if any of them are low
  for (const feedName in bufferedFeedsCommunitiesPostCounts) {
    // a feed nothing shows doesn't need more pages, it fetches them again once shown
    if (!isFeedActive(feedName)) {
      feedsWithSkippedPageFetches.add(feedName);
      continue;
    }
    const communitiesPostCounts = bufferedFeedsCommunitiesPostCounts[feedName];
    // Reusing a paused feed's last low count on every update would fetch page after
    // page during the grace period, even after the first fetch filled the buffer.
    if (pausedFeeds.has(feedName) && previousCounts[feedName] === communitiesPostCounts) continue;
    const account = accounts[feedsOptions[feedName].accountId];
    const {
      sortType,
      modQueue,
      communityKeys,
      communities: communityRefs,
    } = feedsOptions[feedName];
    for (const [index, communityAddress] of communityKeys.entries()) {
      const community = communities[communityAddress];
      if (
        !community ||
        isCommunityRefBlocked(account?.blockedAddresses, communityRefs[index], community)
      ) {
        continue;
      }

      // if community posts cache is expired, don't use, wait for next community update
      if (communityPostsCacheExpired(community)) {
        continue;
      }

      // community post count is low, fetch next community page
      if (communitiesPostCounts[communityAddress] <= communityPostsLeftBeforeNextPage) {
        addNextCommunityPageToStore(community, sortType, account, modQueue).catch(
          (error: unknown) =>
            withLogTags(log, { publicKey: community?.publicKey }).error(
              "feedsStore communitiesActions.addNextCommunityPageToStore error",
              { communityAddress, sortType, errorCode: getLogErrorCode(error) },
            ),
        );
      }
    }
  }
};

let previousFeedsCommunitiesFirstPageCids: string[] = [];
let previousFeedsCommunities: Map<string, Community> = new Map();
let previousFeedsCommunitiesLoadedCount = 0;
let previousFeedsCommunitiesPostsPagesFirstUpdatedAts = "";
const updateFeedsOnFeedsCommunitiesChange = (communitiesStoreState: any) => {
  const { communities } = communitiesStoreState;
  const { feedsOptions, updateFeeds } = feedsStore.getState();

  // feeds communities haven't changed, do nothing
  const feedsCommunities = getFeedsCommunities(withoutPausedFeeds(feedsOptions), communities);
  if (!feedsCommunitiesChanged(previousFeedsCommunities, feedsCommunities)) {
    return;
  }
  const previous = previousFeedsCommunities;
  previousFeedsCommunities = feedsCommunities;

  // decide if feeds communities have changed by looking at all feeds communities page cids
  // (in case that a community changed, but its first page cid didn't)
  const feedsCommunitiesFirstPageCids = getFeedsCommunitiesFirstPageCids(feedsCommunities);
  // in case a sub loads with no first page cid and first pages cids don't change, need to trigger hasMore update
  const feedsCommunitiesLoadedCount = getFeedsCommunitiesLoadedCount(feedsCommunities);
  // in case community.posts.pages changed without new page cids
  const feedsCommunitiesPostsPagesFirstUpdatedAts =
    getFeedsCommunitiesPostsPagesFirstUpdatedAts(feedsCommunities);
  const feedsCommunitiesPostsChanged =
    feedsCommunitiesFirstPageCids.toString() !== previousFeedsCommunitiesFirstPageCids.toString() ||
    feedsCommunitiesLoadedCount !== previousFeedsCommunitiesLoadedCount ||
    feedsCommunitiesPostsPagesFirstUpdatedAts !== previousFeedsCommunitiesPostsPagesFirstUpdatedAts;
  // remember all of them on every pass, so the next change is compared with this one
  previousFeedsCommunitiesFirstPageCids = feedsCommunitiesFirstPageCids;
  previousFeedsCommunitiesLoadedCount = feedsCommunitiesLoadedCount;
  previousFeedsCommunitiesPostsPagesFirstUpdatedAts = feedsCommunitiesPostsPagesFirstUpdatedAts;

  // Replaying a cached record may only refresh fetchedAt. Recalculate watched windows
  // when this changes whether we can include a community or report complete counts.
  if (!feedsCommunitiesPostsChanged) {
    const changedFreshness = Object.values(feedsStore.getState().timeWindowRequests).some(
      ({ feedName }) =>
        feedsOptions[feedName]?.communityKeys.some((key) => {
          const before = previous.get(key);
          const after = feedsCommunities.get(key);
          return (
            before !== after &&
            communityPostsCacheExpired(before) !== communityPostsCacheExpired(after)
          );
        }),
    );
    if (!changedFreshness) return;
  }
  updateFeeds();
};

let previousAccountsCommentsCount = 0;
let previousAccountsCommentsCids = "";
const updateFeedsOnAccountsCommentsChange = (accountsStoreState: any) => {
  const { accountsComments } = accountsStoreState;
  const accountsCommentsCount = Object.values(accountsComments as Comment[][]).reduce(
    (count, accountComments) => count + accountComments.length,
    0,
  );

  // no changes, do nothing
  if (accountsCommentsCount === previousAccountsCommentsCount) {
    // if cids haven't changed (account comments receive cids after pending), do nothing
    const accountsCommentsCids = Object.values(accountsComments as Comment[][]).reduce(
      (cids, accountComments) => cids + String(accountComments.map((comment) => comment.cid || "")),
      "",
    );
    if (accountsCommentsCids === previousAccountsCommentsCids) {
      return;
    }
    previousAccountsCommentsCids = accountsCommentsCids;
  }
  previousAccountsCommentsCount = accountsCommentsCount;

  // TODO: only update the feeds that are relevant to the new accountComment.parentCid/postCid
  feedsStore.getState().updateFeeds();
};

const addCommunitiesToCommunitiesStore = (
  communityRefs: CommunityLookupRef[],
  account: Account,
) => {
  const addCommunityToStore = communitiesStore.getState().addCommunityToStore;
  for (const communityRef of communityRefs) {
    addCommunityToStore(communityRef, account).catch((error: unknown) =>
      withLogTags(log, { publicKey: communityRef.publicKey }).error(
        "feedsStore communitiesActions.addCommunityToStore error",
        { communityKey: getCommunityRefKey(communityRef), errorCode: getLogErrorCode(error) },
      ),
    );
  }
};

// reset store in between tests
const originalState = feedsStore.getState();
// async function because some stores have async init
export const resetFeedsStore = async () => {
  previousBufferedFeedsCommunitiesPostCounts = {};
  previousBufferedFeedsCommunitiesPostCountsPageCids = [];
  previousBufferedFeedsCommunities = new Map();
  previousBlockedAddresses = [];
  previousAccountsBlockedAddresses = [];
  previousBlockedCids = [];
  previousAccountsBlockedCids = [];
  previousFeedsCommunitiesFirstPageCids = [];
  previousFeedsCommunities = new Map();
  previousFeedsCommunitiesLoadedCount = 0;
  previousFeedsCommunitiesPostsPagesFirstUpdatedAts = "";
  previousCommunitiesPages = {};
  previousAccountsCommentsCount = 0;
  previousAccountsCommentsCids = "";
  updateFeedsPending = false;
  updateFeedsAgain = false;
  for (const feedName in feedSubscribers) {
    delete feedSubscribers[feedName];
  }
  for (const feedName in feedsActiveUntil) {
    delete feedsActiveUntil[feedName];
  }
  for (const feedName in feedsCommunitySubscriptions) {
    delete feedsCommunitySubscriptions[feedName];
  }
  pausedFeeds.clear();
  feedsWithSkippedPageFetches.clear();
  unsubscribeFromOnlineStatus?.();
  unsubscribeFromOnlineStatus = undefined;
  // destroy all component subscriptions to the store
  feedsStore.destroy();
  // restore original state
  feedsStore.setState(originalState);
  feedsStoreInitialized = false;
};

// reset database and store in between tests
export const resetFeedsDatabaseAndStore = async () => {
  await localForageLru.createInstance({ name: "bitsocialReactHooks-communitiesPages" }).clear();
  await resetFeedsStore();
};

export default feedsStore;
