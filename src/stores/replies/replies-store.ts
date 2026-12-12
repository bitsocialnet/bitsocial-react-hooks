import assert from "../../lib/assert";
import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode, withLogTags } from "../../lib/log-tags";
const log = Logger({ namespace: "bitsocial-react-hooks:replies:stores" });
import {
  Feed,
  Feeds,
  Comment,
  Comments,
  Account,
  RepliesFeedOptions,
  RepliesFeedsOptions,
  RepliesPage,
  CommentsFilter,
} from "../../types";
import createStore from "zustand";
import localForageLru from "../../lib/localforage-lru";
import accountsStore from "../accounts";
import communitiesStore from "../communities";
import repliesCommentsStore from "./replies-comments-store";
import repliesPagesStore from "../replies-pages";
import { serializeFeedKey } from "../../lib/serialize-feed-key";
import { getReplyPageSortType } from "../../lib/page-sorts";
import {
  getNotificationReplies,
  hasNotifications,
  notificationInputsChanged,
  notificationRepliesInvalidated,
  reconcileNotificationReplies,
} from "./notification-replies";
import {
  getFeedsCommentsFirstPageCids,
  getLoadedFeeds,
  getBufferedFeedsWithoutLoadedFeeds,
  getUpdatedFeeds,
  getFeedsReplyCounts,
  getFeedsHaveMore,
  feedsCommentsChanged,
  getFeedsComments,
  getFeedsCommentsLoadedCount,
  getFeedsCommentsRepliesPagesFirstUpdatedAts,
  getFilteredSortedFeeds,
  getSortTypeFromComment,
  addAccountsComments,
  resetPreviousPageNumber,
} from "./utils";

// reddit loads approximately 25 posts per page
// while infinite scrolling
export const defaultRepliesPerPage = 25;

// keep large buffer because fetching cids is slow
const commentRepliesLeftBeforeNextPage = 50;

export type RepliesState = {
  feedsOptions: RepliesFeedsOptions;
  bufferedFeeds: Feeds;
  loadedFeeds: Feeds;
  updatedFeeds: Feeds;
  bufferedFeedsReplyCounts: { [feedName: string]: number };
  feedsHaveMore: { [feedName: string]: boolean };
  addFeedsToStore: Function;
  addFeedToStoreOrUpdateComment: Function;
  incrementFeedPageNumber: Function;
  resetFeed: Function;
  updateFeeds: Function;
};

const defaultAccountComments = { newerThan: Infinity, append: false };
const addDefaultFeedOptions = (feedOptions: any) => {
  feedOptions = { ...feedOptions };
  if (feedOptions.flat === undefined || feedOptions.flat === null) {
    feedOptions.flat = false;
  }
  feedOptions.onlyIfCached = feedOptions.onlyIfCached === true;
  if (feedOptions.accountComments === undefined || feedOptions.accountComments === null) {
    feedOptions.accountComments = defaultAccountComments;
  }
  feedOptions.repliesPerPage = feedOptions.repliesPerPage || defaultRepliesPerPage;
  return feedOptions;
};

export const feedOptionsToFeedName = (feedOptions: Partial<RepliesFeedOptions>) => {
  feedOptions = addDefaultFeedOptions(feedOptions);
  const feedKey: unknown[] = [
    feedOptions?.accountId,
    feedOptions?.commentCid,
    feedOptions?.postCid,
    feedOptions?.sortType,
    feedOptions?.flat,
    feedOptions?.onlyIfCached,
    feedOptions?.accountComments?.newerThan,
    feedOptions?.accountComments?.append,
    feedOptions?.repliesPerPage,
    feedOptions?.filter?.key,
    feedOptions?.streamPage,
  ];
  // options added later are only part of the name when set, feeds without them keep their name
  const accountCommentsLimit = feedOptions?.accountComments?.limit ?? undefined;
  if (accountCommentsLimit !== undefined) {
    feedKey.push(accountCommentsLimit);
  }
  return serializeFeedKey(feedKey);
};

const getFeedsUpdatedAts = (feedsOptions: RepliesFeedsOptions, comments: Comments) => {
  const feedsUpdatedAts: { [feedName: string]: number | undefined } = {};
  for (const feedName in feedsOptions) {
    feedsUpdatedAts[feedName] = comments[feedsOptions[feedName].commentCid]?.updatedAt;
  }
  return feedsUpdatedAts;
};

// don't updateFeeds more than once per updateFeedsMinIntervalTime
let updateFeedsPending = false;
let updateFeedsAgain = false;
let hadNotificationReplies = false;
const updateFeedsMinIntervalTime = 100;

const repliesStore = createStore<RepliesState>((setState: Function, getState: Function) => ({
  feedsOptions: {},
  bufferedFeeds: {},
  loadedFeeds: {},
  updatedFeeds: {},
  bufferedFeedsReplyCounts: {},
  feedsHaveMore: {},

  addFeedsToStore(feedOptionsArray: RepliesFeedOptions[]) {
    if (!feedOptionsArray.length) {
      return;
    }
    const { feedsOptions: previousFeedsOptions } = getState();
    const newFeedsOptions: RepliesFeedsOptions = {};

    // get all newFeedsOptions
    for (let feedOptions of feedOptionsArray) {
      const feedName = feedOptionsToFeedName(feedOptions);
      // feed is in store already, do nothing
      // if the feed already exist but is at page 0, reset it to page 1
      if (previousFeedsOptions[feedName] && previousFeedsOptions[feedName].pageNumber !== 0) {
        continue;
      }

      feedOptions = addDefaultFeedOptions(feedOptions);

      // to add a buffered feed, add a feed with pageNumber 0
      feedOptions.pageNumber = 1;
      newFeedsOptions[feedName] = feedOptions;
    }

    // set new feedsOptions state (first loop already skips existing feeds)
    let feedsChanged = false;
    setState(({ feedsOptions }: RepliesState) => {
      if (!Object.keys(newFeedsOptions).length) return {};
      feedsChanged = true;
      return { feedsOptions: { ...feedsOptions, ...newFeedsOptions } };
    });
    if (feedsChanged) {
      log("repliesStore.addFeedsToStore", newFeedsOptions);
    }
    return feedsChanged;
  },

  async addFeedToStoreOrUpdateComment(comment: Comment, feedOptions: RepliesFeedOptions) {
    // init here because must be called after async accounts store finished initializing
    initializeRepliesStore();

    // validate options
    assert(
      comment && comment.cid && typeof comment.cid === "string",
      `repliesStore.addFeedToStoreOrUpdateComment comment.cid '${comment?.cid}' invalid`,
    );
    assert(
      feedOptions.commentCid && typeof feedOptions.commentCid === "string",
      `repliesStore.addFeedToStoreOrUpdateComment feedOptions.commentCid '${feedOptions.commentCid}' invalid`,
    );
    assert(
      feedOptions.sortType === undefined ||
        (typeof feedOptions.sortType === "string" && feedOptions.sortType.length > 0),
      `repliesStore.addFeedToStoreOrUpdateComment feedOptions.sortType '${feedOptions.sortType}' invalid`,
    );
    const account = accountsStore.getState().accounts[feedOptions.accountId];
    assert(
      typeof account?.pkc?.createComment === "function",
      `repliesStore.addFeedToStoreOrUpdateComment feedOptions.accountId '${feedOptions.accountId}' invalid`,
    );
    assert(
      !feedOptions.repliesPerPage || typeof feedOptions.repliesPerPage === "number",
      `repliesStore.addFeedToStoreOrUpdateComment feedOptions.repliesPerPage '${feedOptions.repliesPerPage}' invalid`,
    );
    assert(
      !feedOptions.filter || typeof feedOptions.filter?.filter === "function",
      `repliesStore.addFeedToStoreOrUpdateComment feedOptions.filter.filter '${feedOptions.filter?.filter}' invalid`,
    );
    assert(
      !feedOptions.filter || typeof feedOptions.filter?.key === "string",
      `repliesStore.addFeedToStoreOrUpdateComment feedOptions.filter.key '${feedOptions.filter?.key}' invalid`,
    );

    // if replies feed aren't in store yet, add them recursively
    // TODO: optimize performance by only adding feeds that are in page 1, and add more on each page increase
    const commentsToAddToStoreOrUpdate: Comment[] = [];
    const feedsToAddToStore: RepliesFeedOptions[] = [];

    // use the sort type availabe on the comment when missing
    const sortType = getSortTypeFromComment(comment, feedOptions);

    const addRepliesFeedsToStoreRecursively = (comment: Comment) => {
      // Empty nested feeds need to track the first arrival and explicit streamPage choices.
      commentsToAddToStoreOrUpdate.push(comment);
      feedsToAddToStore.push({
        ...feedOptions,
        commentCid: comment?.cid,
        commentDepth: comment?.depth,
      });

      // flat doesn't need nested feeds
      if (!feedOptions.flat) {
        // each comment serves the sort from its own page, e.g. its preloaded page re-sorted client-side
        const pageSortType = getReplyPageSortType(comment, feedOptions.sortType);
        for (const reply of (pageSortType && comment.replies?.pages?.[pageSortType]?.comments) ||
          []) {
          addRepliesFeedsToStoreRecursively(reply);
        }
      }
    };
    addRepliesFeedsToStoreRecursively(comment);

    // add feeds to store and update feeds
    const { addFeedsToStore, updateFeeds } = getState();
    const feedsChanged = addFeedsToStore(feedsToAddToStore);
    // add comments to store (do it after addFeedsToStore because it can trigger updateFeeds)
    repliesCommentsStore
      .getState()
      .addCommentsToStoreOrUpdateComments(commentsToAddToStoreOrUpdate);
    if (feedsChanged) {
      withLogTags(log, { parentCid: comment.cid, publicKey: comment.communityPublicKey })(
        "repliesStore.addFeedToStoreOrUpdateComment",
        {
          sortType,
          feedCount: feedsToAddToStore.length,
          commentCount: commentsToAddToStoreOrUpdate.length,
        },
      );
      updateFeeds();
    }
  },

  incrementFeedPageNumber(feedName: string) {
    const { feedsOptions, loadedFeeds, bufferedFeeds, updateFeeds } = getState();
    assert(
      feedsOptions[feedName],
      `repliesStore.incrementFeedPageNumber feed name '${feedName}' does not exist in feeds store`,
    );
    withLogTags(log, { parentCid: feedsOptions[feedName].commentCid })(
      "repliesStore.incrementFeedPageNumber",
      { feedName },
    );

    // TODO: fix design issue, pageNumber shouldnt be increased when loadMore is called and repliesPerPage not reached
    // assert(
    //   feedsOptions[feedName].pageNumber * feedsOptions[feedName].repliesPerPage <= loadedFeeds[feedName].length,
    //   `repliesStore.incrementFeedPageNumber cannot increment feed page number before current page has loaded`
    // )
    if (
      feedsOptions[feedName].pageNumber * feedsOptions[feedName].repliesPerPage <=
      loadedFeeds[feedName].length
    ) {
      assert(
        bufferedFeeds[feedName].length > 0,
        `repliesStore.incrementFeedPageNumber cannot increment feed page number before current page has loaded`,
      );
    }

    setState(({ feedsOptions, loadedFeeds }: any) => {
      // don't increment page number before the current page has loaded
      // if (feedsOptions[feedName].pageNumber * feedsOptions[feedName].repliesPerPage > loadedFeeds[feedName].length) {
      //   return {}
      // }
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

  resetFeed(feedName: string) {
    const { feedsOptions, updateFeeds } = getState();
    assert(
      feedsOptions[feedName],
      `repliesStore.resetFeed feed name '${feedName}' does not exist in feeds store`,
    );
    assert(
      feedsOptions[feedName].pageNumber >= 1,
      `repliesStore.resetFeed cannot reset feed page number '${feedsOptions[feedName].pageNumber}' lower than 1`,
    );
    withLogTags(log, { parentCid: feedsOptions[feedName].commentCid })("repliesStore.resetFeed", {
      feedName,
    });

    setState(({ feedsOptions, loadedFeeds, updatedFeeds }: any) => {
      const feedOptions = {
        ...feedsOptions[feedName],
        pageNumber: 1,
      };
      return {
        feedsOptions: { ...feedsOptions, [feedName]: feedOptions },
        loadedFeeds: { ...loadedFeeds, [feedName]: [] },
        updatedFeeds: { ...updatedFeeds, [feedName]: [] },
      };
    });
    resetPreviousPageNumber(feedName);

    updateFeeds();
  },

  // recalculate all feeds using new comments.replies.pages, repliesPagesStore and page numbers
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
      const previousState = getState();
      const { feedsOptions, updateFeeds }: RepliesState = previousState;
      const { comments } = repliesCommentsStore.getState();
      const { repliesPages } = repliesPagesStore.getState();
      const accountState = accountsStore.getState();
      const { accounts } = accountState;
      const notifications = hasNotifications(accountState)
        ? await getNotificationReplies(feedsOptions, comments, accountState)
        : undefined;

      // calculate new feeds
      const filteredSortedFeeds = getFilteredSortedFeeds(
        feedsOptions,
        comments,
        repliesPages,
        accounts,
        communitiesStore.getState().communities,
        notifications,
      );
      const previousLoadedFeeds = hadNotificationReplies
        ? await reconcileNotificationReplies(
            feedsOptions,
            previousState.loadedFeeds,
            filteredSortedFeeds,
            accountState,
          )
        : previousState.loadedFeeds;
      const bufferedFeedsWithoutPreviousLoadedFeeds = getBufferedFeedsWithoutLoadedFeeds(
        filteredSortedFeeds,
        previousLoadedFeeds,
      );
      const canonicalLoadedFeeds = await getLoadedFeeds(
        feedsOptions,
        previousLoadedFeeds,
        bufferedFeedsWithoutPreviousLoadedFeeds,
        accounts,
        { addAccountComments: false },
      );
      const canonicalBufferedFeeds = getBufferedFeedsWithoutLoadedFeeds(
        bufferedFeedsWithoutPreviousLoadedFeeds,
        canonicalLoadedFeeds,
      );
      const canonicalFeedsHaveMore = getFeedsHaveMore(
        feedsOptions,
        canonicalBufferedFeeds,
        comments,
        repliesPages,
        accounts,
      );
      const canonicalFeedsUpdatedAts = getFeedsUpdatedAts(feedsOptions, comments);
      const loadedFeedsWithAccountComments = { ...canonicalLoadedFeeds };
      const accountCommentsChangedFeeds = addAccountsComments(
        feedsOptions,
        loadedFeedsWithAccountComments,
        canonicalFeedsHaveMore,
        canonicalFeedsUpdatedAts,
      );
      const loadedFeeds = accountCommentsChangedFeeds
        ? loadedFeedsWithAccountComments
        : canonicalLoadedFeeds;
      // after loaded feeds are caculated, remove new loaded feeds (again) from buffered feeds
      const bufferedFeeds = getBufferedFeedsWithoutLoadedFeeds(
        bufferedFeedsWithoutPreviousLoadedFeeds,
        loadedFeeds,
      );
      const bufferedFeedsReplyCounts = getFeedsReplyCounts(feedsOptions, bufferedFeeds);
      const feedsHaveMore = getFeedsHaveMore(
        feedsOptions,
        bufferedFeeds,
        comments,
        repliesPages,
        accounts,
      );
      const updatedFeeds = await getUpdatedFeeds(
        feedsOptions,
        filteredSortedFeeds,
        previousState.updatedFeeds,
        loadedFeeds,
        accounts,
      );

      // Validation can outlive a reset, a notification deletion or a block. Discard stale results.
      const currentLoadedFeeds = getState().loadedFeeds;
      const currentAccountState = accountsStore.getState();
      const clientChanged = ({ accountId }: RepliesFeedsOptions[string]) =>
        currentAccountState.accounts[accountId]?.pkc !== accounts[accountId]?.pkc;
      if (
        currentLoadedFeeds !== previousState.loadedFeeds ||
        (currentAccountState.accounts !== accounts &&
          Object.values(feedsOptions).some(clientChanged)) ||
        notificationRepliesInvalidated(notifications, currentAccountState, accountState)
      ) {
        // this pass already remembered the page numbers of the feeds it loaded replies for, and
        // the old page number of a feed reset before the pass reached it, forget them so the next
        // pass loads those replies again
        for (const feedName in feedsOptions) {
          if (
            clientChanged(feedsOptions[feedName]) ||
            canonicalLoadedFeeds[feedName] !== previousLoadedFeeds[feedName] ||
            currentLoadedFeeds[feedName] !== previousState.loadedFeeds[feedName]
          ) {
            resetPreviousPageNumber(feedName);
          }
        }
        updateFeedsPending = false;
        updateFeedsAgain = false;
        updateFeeds();
        return;
      }

      // set new feeds
      hadNotificationReplies = !!notifications?.size;
      setState((state: any) => ({
        bufferedFeeds,
        loadedFeeds,
        bufferedFeedsReplyCounts,
        updatedFeeds,
        feedsHaveMore,
      }));
      log("repliesStore.updateFeeds", { feedsHaveMore, bufferedFeedsReplyCounts });

      updateFeedsPending = false;

      // if updateFeeds was called while updateFeedsPending = true, call updateFeeds again
      if (updateFeedsAgain) {
        updateFeedsAgain = false;
        updateFeeds();
      }
    }, timeUntilNextUpdate);
  },
}));

let repliesStoreInitialized = false;
const initializeRepliesStore = async () => {
  if (repliesStoreInitialized) {
    return;
  }
  repliesStoreInitialized = true;
  // TODO: optimize subscriptions e.g. updateFeedsOnFeedsCommentsChange(comment)
  // subscribe to comments store changes
  repliesCommentsStore.subscribe(updateFeedsOnFeedsCommentsChange);
  // subscribe to bufferedFeedsReplyCounts change
  repliesStore.subscribe(addRepliesPagesOnLowBufferedFeedsReplyCounts);
  // subscribe to replies pages store changes
  repliesPagesStore.subscribe(updateFeedsOnFeedsRepliesPagesChange);
  // subscribe to accounts store changes
  accountsStore.subscribe(updateFeedsOnAccountsCommentsChange);
};

let previousRepliesPages: { [pageCid: string]: RepliesPage } = {};
const updateFeedsOnFeedsRepliesPagesChange = (repliesPagesStoreState: any) => {
  const { repliesPages } = repliesPagesStoreState;

  // no changes, do nothing
  if (repliesPages === previousRepliesPages) {
    return;
  }
  previousRepliesPages = repliesPages;

  // currently only the feeds use repliesPagesStore, so any change must
  // trigger a feed update, if in the future another hook uses the repliesPagesStore
  // we should check if the replies pages changed are actually used by the feeds before
  // triggering an update
  repliesStore.getState().updateFeeds();
};

let previousBufferedFeedsReplyCountsPageCids: string[] = [];
let previousBufferedFeedsComments = new Map<string, Comments>();
let previousBufferedFeedsReplyCounts: { [feedName: string]: number } = {};
const addRepliesPagesOnLowBufferedFeedsReplyCounts = (repliesStoreState: any) => {
  const { bufferedFeedsReplyCounts, feedsOptions } = repliesStore.getState();
  const { comments } = repliesCommentsStore.getState();

  // if feeds comments have changed, we must try adding them even if buffered replies counts haven't changed
  const bufferedFeedsComments = getFeedsComments(feedsOptions, comments);
  const _feedsCommentsChanged = feedsCommentsChanged(
    previousBufferedFeedsComments,
    bufferedFeedsComments,
  );
  const bufferedFeedsReplyCountsChanged =
    previousBufferedFeedsReplyCounts !== bufferedFeedsReplyCounts;

  // if feeds comments havent changed and buffered replies counts also havent changed, do nothing
  if (!_feedsCommentsChanged && !bufferedFeedsReplyCountsChanged) {
    return;
  }
  previousBufferedFeedsComments = bufferedFeedsComments;
  previousBufferedFeedsReplyCounts = bufferedFeedsReplyCounts;

  // in case feeds comments changed, but the first page cids haven't
  const bufferedFeedsReplyCountsPageCids = getFeedsCommentsFirstPageCids(bufferedFeedsComments);
  const bufferedFeedsReplyCountsPageCidsChanged =
    bufferedFeedsReplyCountsPageCids.toString() !==
    previousBufferedFeedsReplyCountsPageCids.toString();
  if (!bufferedFeedsReplyCountsPageCidsChanged && !bufferedFeedsReplyCountsChanged) {
    return;
  }
  previousBufferedFeedsReplyCountsPageCids = bufferedFeedsReplyCountsPageCids;

  const { addNextRepliesPageToStore } = repliesPagesStore.getState();
  const { accounts } = accountsStore.getState();

  // bufferedFeedsReplyCounts have changed, check if any of them are low
  for (const feedName in bufferedFeedsReplyCounts) {
    if (feedsOptions[feedName].onlyIfCached) {
      continue;
    }
    const account = accounts[feedsOptions[feedName].accountId];
    const feedReplyCount = bufferedFeedsReplyCounts[feedName];
    const requestedSortType = feedsOptions[feedName].sortType;
    const commentCid = feedsOptions[feedName].commentCid;

    // TODO: maybe skip if comment community address, comment cid or comment author is blocked?

    // comment hasn't loaded yet
    if (!comments[commentCid]) {
      continue;
    }

    const sortType = getSortTypeFromComment(comments[commentCid], feedsOptions[feedName]);
    if (requestedSortType !== undefined && sortType === undefined) {
      continue;
    }

    // comment replies count is low, fetch next replies page
    if (feedReplyCount <= commentRepliesLeftBeforeNextPage) {
      addNextRepliesPageToStore(comments[commentCid], sortType, account).catch((error: unknown) =>
        withLogTags(log, {
          parentCid: commentCid,
          publicKey: comments[commentCid]?.communityPublicKey,
        }).error("repliesStore repliesPagesStore.addNextRepliesPageToStore error", {
          commentCid,
          sortType,
          errorCode: getLogErrorCode(error),
        }),
      );
    }
  }
};

let previousFeedsCommentsFirstPageCids: string[] = [];
let previousFeedsComments: Map<string, Comments> = new Map();
let previousFeedsCommentsLoadedCount = 0;
let previousFeedsCommentsRepliesPagesFirstUpdatedAts = "";
const updateFeedsOnFeedsCommentsChange = (repliesCommentsStoreState: any) => {
  const { comments } = repliesCommentsStoreState;
  const { feedsOptions, updateFeeds } = repliesStore.getState();

  // feeds comments haven't changed, do nothing
  const feedsComments = getFeedsComments(feedsOptions, comments);
  if (!feedsCommentsChanged(previousFeedsComments, feedsComments)) {
    return;
  }
  previousFeedsComments = feedsComments;

  // decide if feeds comments have changed by looking at all feeds comments page cids
  // (in case that a comment changed, but its first page cid didn't)
  const feedsCommentsFirstPageCids = getFeedsCommentsFirstPageCids(feedsComments);

  // first page cids haven't changed, do nothing
  if (feedsCommentsFirstPageCids.toString() === previousFeedsCommentsFirstPageCids.toString()) {
    // if no new feed comments have loaded, do nothing
    // in case a comment loads with no first page cid and first pages cids don't change, need to trigger hasMore update
    const feedsCommentsLoadedCount = getFeedsCommentsLoadedCount(feedsComments);
    if (feedsCommentsLoadedCount === previousFeedsCommentsLoadedCount) {
      // if comment.replies.pages haven't changed, do nothing
      const feedsCommentsRepliesPagesFirstUpdatedAts =
        getFeedsCommentsRepliesPagesFirstUpdatedAts(feedsComments);
      if (
        feedsCommentsRepliesPagesFirstUpdatedAts ===
        previousFeedsCommentsRepliesPagesFirstUpdatedAts
      ) {
        return;
      }

      previousFeedsCommentsRepliesPagesFirstUpdatedAts = feedsCommentsRepliesPagesFirstUpdatedAts;
    }
    previousFeedsCommentsLoadedCount = feedsCommentsLoadedCount;
  }

  // feeds comments have changed, update feeds
  previousFeedsCommentsFirstPageCids = feedsCommentsFirstPageCids;
  updateFeeds();
};

let previousAccountsCommentsCount = 0;
let previousAccountsCommentsCids = "";
let previousAccountsCommentsPurged = "";
const updateFeedsOnAccountsCommentsChange = (accountsStoreState: any, previous: any) => {
  const { accountsComments } = accountsStoreState;
  const accountCommentsArrays = Object.values(accountsComments as Comment[][]);
  const accountsCommentsCount = accountCommentsArrays.reduce(
    (count, accountComments) => count + accountComments.length,
    0,
  );
  const accountsCommentsCids = accountCommentsArrays.reduce(
    (cids, accountComments) => cids + String(accountComments.map((comment) => comment.cid || "")),
    "",
  );
  const accountsCommentsPurged = accountCommentsArrays.reduce(
    (purged, accountComments) =>
      purged + String(accountComments.map((comment) => comment.purged === true)),
    "",
  );

  // no changes, do nothing
  if (
    accountsCommentsCount === previousAccountsCommentsCount &&
    accountsCommentsCids === previousAccountsCommentsCids &&
    accountsCommentsPurged === previousAccountsCommentsPurged &&
    !notificationInputsChanged(accountsStoreState, previous)
  ) {
    return;
  }
  previousAccountsCommentsCount = accountsCommentsCount;
  previousAccountsCommentsCids = accountsCommentsCids;
  previousAccountsCommentsPurged = accountsCommentsPurged;

  // TODO: only update the feeds that are relevant to the new accountComment.parentCid/postCid
  repliesStore.getState().updateFeeds();
};

// needed to view replies instantly without waiting for zustant store react rerenders. must be synchronous
export const getRepliesFirstPageSkipValidation = (
  comment: Comment,
  feedOptions: Partial<RepliesFeedOptions>,
) => {
  const feedName = `firstPageSkipValidation-${comment?.cid}`;
  const feedsOptions: any = { [feedName]: feedOptions };
  const { accounts } = accountsStore.getState();

  // don't use comments store, only use preloaded comment.replies.pages
  const comments = { [comment.cid]: comment };

  // don't use any reply pages, they can't provide instant loading like preloaded comment.replies.pages
  const repliesPages = {};

  const filteredSortedFeeds = getFilteredSortedFeeds(
    feedsOptions,
    comments,
    repliesPages,
    accounts,
    communitiesStore.getState().communities,
  );

  // only get first page and put next page in buffered
  const bufferedFeeds: Feeds = { [feedName]: [] };
  const repliesPerPage = feedOptions.repliesPerPage || defaultRepliesPerPage;
  if (filteredSortedFeeds[feedName].length > repliesPerPage) {
    bufferedFeeds[feedName] = filteredSortedFeeds[feedName].splice(repliesPerPage);
  }
  const feedsHaveMore = getFeedsHaveMore(
    feedsOptions,
    bufferedFeeds,
    comments,
    repliesPages,
    accounts,
  );
  addAccountsComments(feedsOptions, filteredSortedFeeds, feedsHaveMore, {
    [feedName]: comment.updatedAt,
  });
  return { replies: filteredSortedFeeds[feedName], hasMore: feedsHaveMore[feedName] };
};

// reset store in between tests
const originalState = repliesStore.getState();
// async function because some stores have async init
export const resetRepliesStore = async () => {
  previousBufferedFeedsReplyCounts = {};
  previousBufferedFeedsReplyCountsPageCids = [];
  previousBufferedFeedsComments = new Map();
  previousFeedsCommentsFirstPageCids = [];
  previousFeedsComments = new Map();
  previousFeedsCommentsLoadedCount = 0;
  previousFeedsCommentsRepliesPagesFirstUpdatedAts = "";
  previousRepliesPages = {};
  previousAccountsCommentsCount = 0;
  previousAccountsCommentsCids = "";
  previousAccountsCommentsPurged = "";
  hadNotificationReplies = false;
  updateFeedsPending = false;
  // destroy all component subscriptions to the store
  repliesStore.destroy();
  // restore original state
  repliesStore.setState(originalState);
  repliesCommentsStore.setState({ ...repliesCommentsStore.getState(), comments: {} });
  repliesStoreInitialized = false;
};

// reset database and store in between tests
export const resetRepliesDatabaseAndStore = async () => {
  await localForageLru.createInstance({ name: "bitsocialReactHooks-repliesPages" }).clear();
  await resetRepliesStore();
};

export default repliesStore;
