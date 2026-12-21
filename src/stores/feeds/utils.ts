import { authorIsBlocked } from "../../lib/author-identity";
import assert from "../../lib/assert";
import {
  Comment,
  Feed,
  Feeds,
  FeedOptions,
  FeedsOptions,
  Community,
  Communities,
  Account,
  Accounts,
  CommunityPage,
  CommunitiesPages,
  FeedCommunitiesPostCounts,
  FeedsCommunitiesPostCounts,
} from "../../types";
import { getCommunityPages, getCommunityFirstPageCid } from "../communities-pages";
import accountsStore from "../accounts";
import feedSorter from "./feed-sorter";
import { communityPostsCacheExpired, commentIsValid, removeInvalidComments } from "../../lib/utils";
import { isOnline } from "../../lib/online-status";
import { getCommentCommunityAddress, normalizeCommentCommunityAddress } from "../../lib/pkc-compat";
import {
  CommunityLookupRef,
  doesAddressMatchCommunityRef,
  doesCommentMatchCommunityRef,
  getCommunityRefIdentifiers,
  getCommunityRefKey,
  getCommunityRefKeys,
  getMatchingCommunityRefKeys,
  hasLegacyCommunityAddress,
  isCommunityRefBlocked,
} from "../../lib/community-ref";
import Logger from "@pkcprotocol/pkc-logger";
import {
  getPostPageSortType,
  getSortTimeframeSeconds,
  isBuiltInPostSortType,
  isPinnedFirstPostSortType,
  isPostSortTypeUnavailable,
  resolvePostSortType,
} from "../../lib/page-sorts";
const log = Logger({ namespace: "bitsocial-react-hooks:feeds:stores" });

const getFeedCommunityRefs = (feedOptions: Partial<FeedOptions>): CommunityLookupRef[] =>
  feedOptions.communities || [];

const getFeedCommunityKeys = (feedOptions: Partial<FeedOptions>) =>
  feedOptions.communityKeys || getCommunityRefKeys(getFeedCommunityRefs(feedOptions));

const getCommentFreshness = (comment: Comment | undefined) =>
  Math.max(comment?.updatedAt ?? 0, comment?.timestamp ?? 0, 0);

const commentMatchesModQueue = (comment: Comment | undefined, modQueue?: string[]) => {
  const modQueueName = modQueue?.[0];
  if (!modQueueName) {
    return true;
  }
  if (modQueueName === "pendingApproval") {
    return comment?.pendingApproval === true;
  }
  return true;
};

const getFeedPost = (
  post: Comment,
  communityRef: CommunityLookupRef,
  community: Community,
  modQueue?: string[],
  freshestComments?: { [commentCid: string]: Comment },
) => {
  const normalizedPost = normalizeCommentCommunityAddress(post) as Comment;
  const freshestComment = post.cid
    ? normalizeCommentCommunityAddress(freshestComments?.[post.cid])
    : undefined;
  if (!doesCommentMatchCommunityRef(normalizedPost, communityRef, community)) {
    return;
  }
  if (!commentMatchesModQueue(normalizedPost, modQueue)) {
    return;
  }
  if (
    !freshestComment ||
    getCommentFreshness(freshestComment) <= getCommentFreshness(normalizedPost)
  ) {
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

const reconcileLoadedModQueueFeed = async (
  feedOptions: FeedOptions,
  loadedFeed: Feed,
  filteredSortedFeed: Feed,
  pkc: any,
) => {
  if (!feedOptions?.modQueue?.[0] || !loadedFeed?.length) {
    return loadedFeed;
  }

  const filteredSortedFeedByCid = new Map<string, Comment>();
  for (const post of filteredSortedFeed) {
    if (post.cid) {
      filteredSortedFeedByCid.set(post.cid, post);
    }
  }

  let changed = false;
  const nextLoadedFeed: Comment[] = [];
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
      if (!(await commentIsValid(sourcePost, { validateReplies: false }, pkc))) {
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
};

// Share counters across callers requesting the same windows, only for the current calculation.
export type TimeWindowCounter = {
  complete: boolean;
  maxCompleteWindow: number;
  windows: Map<number, { postCount: number; communities: Set<string> }>;
};
export const createTimeWindowCounters = (
  requests: { feedName: string; windows: readonly number[] }[],
) => {
  const counters = new Map<string, TimeWindowCounter>();
  for (const { feedName, windows } of requests) {
    const counter = counters.get(feedName) ?? {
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

const countTimeWindowPost = (
  counter: TimeWindowCounter,
  postSources: Map<string, string>,
  cid: string,
  timestamp: number,
  now: number,
) => {
  const source = postSources.get(cid);
  if (!source) return;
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
export const getFilteredSortedFeeds = (
  feedsOptions: FeedsOptions,
  communities: Communities,
  communitiesPages: CommunitiesPages,
  accounts: Accounts,
  freshestComments?: { [commentCid: string]: Comment },
  timeWindowCounters?: Map<string, TimeWindowCounter>,
) => {
  // calculate each feed
  let feeds: Feeds = {};
  const now = Math.floor(Date.now() / 1000);
  for (const feedName in feedsOptions) {
    const communityRefs = getFeedCommunityRefs(feedsOptions[feedName]);
    const communityKeys = getFeedCommunityKeys(feedsOptions[feedName]);
    let { sortType, accountId, filter, newerThan, modQueue, includeBlockedCids } =
      feedsOptions[feedName];
    const counter = timeWindowCounters?.get(feedName);
    const newerThanTimestamp = newerThan ? now - newerThan : undefined;
    const postSources = counter && new Map<string, string>();
    if (counter && !accounts[accountId]) counter.complete = false;

    let pageType = "posts";
    if (modQueue?.[0]) {
      // TODO: allow multiple modQueue at once, fow now only use first in array
      sortType = modQueue[0];
      pageType = "modQueue";
    }

    const resolvedDefaultSortTypes = communityKeys.map((communityKey) =>
      resolvePostSortType(communities[communityKey], feedsOptions[feedName].sortType),
    );
    const uniqueResolvedDefaultSortTypes = new Set(resolvedDefaultSortTypes);
    const originalSortType =
      feedsOptions[feedName].sortType ||
      (uniqueResolvedDefaultSortTypes.size === 1 ? resolvedDefaultSortTypes[0] : undefined);
    // With different defaults, each community still applies its own time filter.
    // An empty source has no default and must not disable recent replies elsewhere.
    const activePosts =
      !originalSortType &&
      (counter || newerThanTimestamp) &&
      resolvedDefaultSortTypes.includes("active")
        ? new Set<Comment>()
        : undefined;

    // find all fetched posts, each community's in the order its pages list them
    const communityFeedPosts: { community: Community; posts: any[] }[] = [];

    // add each comment from each page, do not filter at this stage, filter after sorting
    for (const [communityIndex, communityKey] of communityKeys.entries()) {
      const communityRef = communityRefs[communityIndex];
      const community = communities[communityKey];
      if (!community && !counter) continue;
      if (isCommunityRefBlocked(accounts[accountId]?.blockedAddresses, communityRef, community)) {
        continue;
      }
      if (!community || !communityRef) {
        if (counter) counter.complete = false;
        continue;
      }

      // if cache is expired and has internet access, don't use, wait for next community update
      const expired = communityPostsCacheExpired(community);
      if (counter && (expired || !community.updatedAt)) counter.complete = false;
      if (expired && isOnline()) {
        continue;
      }

      // The last page of a timeframe sort covers only that timeframe. A mixed
      // feed can guarantee coverage only as far back as its shortest source.
      if (counter && pageType === "posts") {
        const seconds = getSortTimeframeSeconds(resolvedDefaultSortTypes[communityIndex]);
        if (seconds) counter.maxCompleteWindow = Math.min(counter.maxCompleteWindow, seconds);
      }
      const communityPosts = [];
      // Different refs (e.g. a name and its key) can read the same community and posts.
      const source =
        counter &&
        (community.anchor?.publicKey ||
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
            if (hasLegacyCommunityAddress(post)) continue;
            if (counter && pageType === "posts") counter.complete = false;
            break;
          }
          const nextPost = getFeedPost(post, communityRef, community, modQueue, freshestComments);
          if (!nextPost) {
            continue;
          }
          // window the reconciled post: pinned is mutable moderation state, and like the pages a
          // community windows itself, pinned posts stay regardless of age unless the community
          // ranks them like any other post
          if (
            clientTimeframeTimestamp !== undefined &&
            !(nextPost.pinned && isPinnedFirstPostSortType(community, sortType)) &&
            nextPost.timestamp <= clientTimeframeTimestamp
          ) {
            continue;
          }
          communityPosts.push(nextPost);
          // Mod queues publish only account-scoped page CIDs. A public post sort can share
          // a queue's name but its preloaded posts do not belong to the queue.
          if (pageType === "posts") postSources?.set(nextPost.cid, source);
        }
      }

      // add all posts from community pages
      const communityPages = getCommunityPages(
        community,
        sortType,
        communitiesPages,
        pageType,
        accountId,
      );
      if (counter) {
        const lastPage = communityPages[communityPages.length - 1];
        // A fresh empty community or queue has no page to load. A missing sort on
        // a community with posts cannot establish a complete zero.
        const missingPage = lastPage
          ? lastPage.nextCid
          : getCommunityFirstPageCid(community, sortType, pageType);
        if (
          missingPage ||
          (pageType === "posts" &&
            !lastPage &&
            !preloadedPosts &&
            isPostSortTypeUnavailable(community, sortType))
        ) {
          counter.complete = false;
        }
      }
      for (const communityPage of communityPages) {
        if (communityPage?.comments) {
          for (const post of communityPage.comments) {
            // posts are manually validated, could have fake communityAddress
            if (!doesCommentMatchCommunityRef(post, communityRef, community)) {
              if (hasLegacyCommunityAddress(post)) continue;
              if (counter) counter.complete = false;
              break;
            }
            const nextPost = getFeedPost(post, communityRef, community, modQueue, freshestComments);
            if (nextPost) {
              communityPosts.push(nextPost);
              postSources?.set(nextPost.cid, source);
            }
          }
        } else if (counter) counter.complete = false;
      }
      if (activePosts && resolvedDefaultSortTypes[communityIndex] === "active") {
        for (const post of communityPosts) activePosts.add(post);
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
        keepOrder:
          originalSortType !== undefined &&
          getPostPageSortType(community, originalSortType) === originalSortType &&
          !isBuiltInPostSortType(community, originalSortType),
      };
    });
    const sortOptions = {
      pinnedFirst: !isMultiCommunityFeed && communityFeeds.every(({ pinnedFirst }) => pinnedFirst),
    };
    const sortedBufferedFeedPosts = communityFeeds.some(({ keepOrder }) => keepOrder)
      ? feedSorter.merge(originalSortType, communityFeeds, sortOptions)
      : feedSorter.sort(
          originalSortType,
          communityFeeds.flatMap(({ posts }) => posts),
          sortOptions,
        );

    // filter the feed
    const filteredSortedBufferedFeedPosts = [];
    for (const post of sortedBufferedFeedPosts) {
      // address is blocked
      if (
        accounts[accountId]?.blockedAddresses[getCommentCommunityAddress(post) || ""] ||
        authorIsBlocked(post.author, (value) => !!accounts[accountId]?.blockedAddresses[value])
      ) {
        continue;
      }

      // comment cid is blocked, unless the feed opted out of hiding blocked cids
      if (!includeBlockedCids && accounts[accountId]?.blockedCids[post.cid]) {
        continue;
      }

      // feedOptions filter function
      if (filter && !filter.filter(post)) {
        continue;
      }

      if (newerThanTimestamp || counter) {
        // Alternative windows see the same candidates before applying this feed's cutoff.
        const timestamp =
          originalSortType === "active" || activePosts?.has(post)
            ? post.lastReplyTimestamp || post.timestamp
            : post.timestamp;
        if (counter && postSources) {
          countTimeWindowPost(counter, postSources, post.cid, timestamp, now);
        }
        if (newerThanTimestamp && timestamp <= newerThanTimestamp) continue;
      }

      filteredSortedBufferedFeedPosts.push(post);
    }

    feeds[feedName] = filteredSortedBufferedFeedPosts;
  }
  return feeds;
};

const getPreloadedPosts = (community: Community, sortType?: string) => {
  const pageSortType = getPostPageSortType(community, sortType);
  if (!pageSortType) {
    return;
  }
  return community.posts?.pages?.[pageSortType]?.comments;
};

// a timeframe sort computed client-side from a complete preloaded page applies its own window,
// like the pages a community publishes for that sort would
const getClientSortTimeframeTimestamp = (community: Community, sortType?: string) => {
  const timeframeSeconds = getSortTimeframeSeconds(sortType);
  if (!timeframeSeconds || getPostPageSortType(community, sortType) === sortType) {
    return;
  }
  return Math.floor(Date.now() / 1000) - timeframeSeconds;
};

export const getLoadedFeeds = async (
  feedsOptions: FeedsOptions,
  filteredSortedFeeds: Feeds,
  loadedFeeds: Feeds,
  bufferedFeeds: Feeds,
  accounts: Accounts,
) => {
  const nextLoadedFeeds: Feeds = { ...loadedFeeds };
  let loadedFeedsChanged = false;
  for (const feedName in feedsOptions) {
    const { pageNumber, postsPerPage, accountId } = feedsOptions[feedName];
    const pkc = accounts[accountId]?.pkc;
    // the feed's account was deleted, it can't validate posts, so leave the feed as it was
    if (!pkc) {
      continue;
    }
    const loadedFeedPostCount = pageNumber * postsPerPage;
    const currentLoadedFeed = await reconcileLoadedModQueueFeed(
      feedsOptions[feedName],
      loadedFeeds[feedName] || [],
      filteredSortedFeeds[feedName] || [],
      pkc,
    );
    if (currentLoadedFeed !== loadedFeeds[feedName]) {
      nextLoadedFeeds[feedName] = currentLoadedFeed;
      loadedFeedsChanged = true;
    }
    const missingPostsCount =
      loadedFeedPostCount - currentLoadedFeed.filter((post) => post.index === undefined).length;

    // get new posts from buffered feed
    const bufferedFeed = bufferedFeeds[feedName] || [];

    const missingPosts: Comment[] = [];
    let pendingPosts: Comment[] = [];
    for (const post of bufferedFeed) {
      if (missingPosts.length >= missingPostsCount) break;
      pendingPosts.push(post);
      if (missingPosts.length + pendingPosts.length >= missingPostsCount) {
        missingPosts.push(
          ...(await removeInvalidComments(pendingPosts, { validateReplies: false }, pkc)),
        );
        pendingPosts = [];
      }
    }
    if (pendingPosts.length) {
      missingPosts.push(
        ...(await removeInvalidComments(pendingPosts, { validateReplies: false }, pkc)),
      );
    }

    // the current loaded feed already exist and doesn't need new posts
    if (
      missingPosts.length === 0 &&
      loadedFeeds[feedName] &&
      currentLoadedFeed === loadedFeeds[feedName]
    ) {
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
};

const getApprovalPublicationKey = (comment: Comment) =>
  [
    comment.timestamp ?? "",
    comment.parentCid ?? "",
    comment.postCid ?? "",
    getCommentCommunityAddress(comment) ?? "",
    comment.author?.address ?? "",
    comment.title ?? "",
    comment.content ?? "",
    comment.link ?? "",
  ].join("\0");

/**
 * Keep the `limit` newest account comments (greatest timestamp, then greatest index), in their
 * original order. No limit keeps them all.
 */
export const getNewestAccountComments = (
  accountComments: Comment[],
  limit?: number | null,
): Comment[] => {
  if (limit === undefined || limit === null || accountComments.length <= limit) {
    return accountComments;
  }
  const newest = new Set(
    [...accountComments]
      .sort((a, b) => b.timestamp - a.timestamp || (b.index ?? 0) - (a.index ?? 0))
      .slice(0, Math.max(limit, 0)),
  );
  return accountComments.filter((accountComment) => newest.has(accountComment));
};

export const addAccountsComments = (feedsOptions: FeedsOptions, loadedFeeds: Feeds) => {
  let loadedFeedsChanged = false;
  const accountsComments = accountsStore.getState().accountsComments || {};
  for (const feedName in feedsOptions) {
    const { accountId, accountComments: accountCommentsOptions } = feedsOptions[feedName];
    const communityRefs = getFeedCommunityRefs(feedsOptions[feedName]);
    const { newerThan, append, limit } = accountCommentsOptions || {};
    if (!newerThan) {
      continue;
    }
    const newerThanTimestamp =
      newerThan === Infinity ? 0 : Math.floor(Date.now() / 1000) - newerThan;
    const isNewerThan = (post: Comment) => post.timestamp > newerThanTimestamp;

    const accountComments = accountsComments[accountId] || [];
    const matchingAccountPosts = accountComments.filter((comment) => {
      // is a reply, not a post
      if (comment.parentCid || comment.depth > 0) {
        return false;
      }
      if (!isNewerThan(comment)) {
        return false;
      }
      return (
        getMatchingCommunityRefKeys(communityRefs, getCommentCommunityAddress(comment)).length > 0
      );
    });
    // older account posts over the limit are treated like posts that no longer match: they are
    // not added, and removed if a newer account post took their place
    const accountPosts = getNewestAccountComments(matchingAccountPosts, limit);
    const validAccountIndices = new Set(accountPosts.map((p) => p.index));
    const accountCidToPost = new Map<string, Comment>();
    for (const p of accountPosts) {
      if (p.cid) accountCidToPost.set(p.cid, p);
    }

    let loadedFeed = loadedFeeds[feedName] || [];
    const approvedPublicationKeys = new Set(
      loadedFeed
        .filter((post) => post.pendingApproval !== true)
        .map((post) => getApprovalPublicationKey(post)),
    );
    // prune stale local-account entries and replace when cid matches but index changed
    const prunedLoadedFeed: Comment[] = [];
    for (const post of loadedFeed) {
      if (post.index === undefined) {
        prunedLoadedFeed.push(post);
        continue;
      }
      if (
        post.pendingApproval === true &&
        approvedPublicationKeys.has(getApprovalPublicationKey(post))
      ) {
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
      if (post.cid) loadedFeedMap.set(post.cid, loadedFeedIndex);
      if (typeof post.index === "number") loadedFeedMap.set(post.index, loadedFeedIndex);
      if (!post.cid) loadedFeedMap.set(post.timestamp, loadedFeedIndex);
      if (post.pendingApproval !== true) {
        loadedFeedMap.set(getApprovalPublicationKey(post), loadedFeedIndex);
      }
    });
    for (const accountPost of accountPosts) {
      // account post with cid already added
      if (accountPost.cid && loadedFeedMap.has(accountPost.cid)) {
        continue;
      }
      if (
        accountPost.pendingApproval === true &&
        loadedFeedMap.has(getApprovalPublicationKey(accountPost))
      ) {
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
      } else {
        loadedFeed.unshift(accountPost);
      }
      loadedFeedsChanged = true;
    }
  }
  return loadedFeedsChanged;
};

export const getBufferedFeedsWithoutLoadedFeeds = (bufferedFeeds: Feeds, loadedFeeds: Feeds) => {
  // contruct a list of posts already loaded to remove them from buffered feeds
  const loadedFeedsPosts: { [key: string]: Set<string> } = {};
  for (const feedName in loadedFeeds) {
    loadedFeedsPosts[feedName] = new Set();
    for (const post of loadedFeeds[feedName]) {
      loadedFeedsPosts[feedName].add(post.cid);
    }
  }

  const newBufferedFeeds: Feeds = {};
  for (const feedName in bufferedFeeds) {
    newBufferedFeeds[feedName] = [];
    let bufferedFeedPostChanged = false;
    for (const [i, post] of bufferedFeeds[feedName].entries()) {
      if (loadedFeedsPosts[feedName]?.has(post.cid)) {
        continue;
      }
      newBufferedFeeds[feedName].push(post);
      if (
        !bufferedFeedPostChanged &&
        (newBufferedFeeds[feedName][i]?.cid !== bufferedFeeds[feedName][i]?.cid ||
          (newBufferedFeeds[feedName][i]?.updatedAt || 0) >
            (bufferedFeeds[feedName][i]?.updatedAt || 0))
      ) {
        bufferedFeedPostChanged = true;
      }
    }
    if (
      !bufferedFeedPostChanged &&
      newBufferedFeeds[feedName].length === bufferedFeeds[feedName].length
    ) {
      newBufferedFeeds[feedName] = bufferedFeeds[feedName];
    }
  }
  return newBufferedFeeds;
};

export const getUpdatedFeeds = async (
  feedsOptions: FeedsOptions,
  filteredSortedFeeds: Feeds,
  updatedFeeds: Feeds,
  loadedFeeds: Feeds,
  accounts: Accounts,
) => {
  // contruct a list of posts already loaded to remove them from buffered feeds
  const updatedFeedsPosts: { [feedName: string]: { [postCid: string]: any } } = {};
  for (const feedName in updatedFeeds) {
    updatedFeedsPosts[feedName] = {};
    for (const [index, updatedPost] of updatedFeeds[feedName].entries()) {
      updatedFeedsPosts[feedName][updatedPost.cid] = { index, updatedPost };
    }
  }

  const newUpdatedFeeds: Feeds = { ...updatedFeeds };
  for (const feedName in filteredSortedFeeds) {
    const pkc = accounts[feedsOptions[feedName]?.accountId]?.pkc;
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
        if (updatedFeedsPosts[feedName]?.[post.cid]) {
          const { index, updatedPost } = updatedFeedsPosts[feedName][post.cid];
          // faster to validate comments async
          promises.push(
            (async () => {
              if (
                (post.updatedAt || 0) > (updatedPost.updatedAt || 0) &&
                (await commentIsValid(post, { validateReplies: false }, pkc))
              ) {
                updatedFeed[index] = post;
                updatedFeedChanged = true;
              }
            })(),
          );
        }
      }
      await Promise.all(promises);
    }

    if (updatedFeedChanged) {
      newUpdatedFeeds[feedName] = updatedFeed;
    }
  }
  return newUpdatedFeeds;
};

// find with communities have posts newer (or ranked higher) than the loaded feeds
// can be used to display "new posts in x, y, z subs" alert, like on twitter
export const getFeedsCommunityKeysWithNewerPosts = (
  feedsOptions: FeedsOptions,
  filteredSortedFeeds: Feeds,
  loadedFeeds: Feeds,
  previousFeedsCommunityKeysWithNewerPosts: { [feedName: string]: string[] },
) => {
  const feedsCommunityKeysWithNewerPosts: { [feedName: string]: string[] } = {};
  for (const feedName in loadedFeeds) {
    const loadedFeed = loadedFeeds[feedName];
    const cidsInLoadedFeed = new Set();
    for (const post of loadedFeed) {
      cidsInLoadedFeed.add(post.cid);
    }
    const communityKeysWithNewerPostsSet = new Set<string>();
    for (const [i, post] of filteredSortedFeeds[feedName].entries()) {
      if (i >= loadedFeed.length) {
        break;
      }
      // if any post in filteredSortedFeeds ranks higher than the loaded feed count, it's a newer post
      if (!cidsInLoadedFeed.has(post.cid)) {
        const postCommunityAddress = getCommentCommunityAddress(post);
        if (postCommunityAddress) {
          getMatchingCommunityRefKeys(
            getFeedCommunityRefs(feedsOptions[feedName] || {}),
            postCommunityAddress,
          ).forEach((communityKey) => communityKeysWithNewerPostsSet.add(communityKey));
        }
      }
    }
    const communityKeysWithNewerPosts = [...communityKeysWithNewerPostsSet];

    // don't update the array if the data is the same to avoid rerenders
    const previousCommunityKeysWithNewerPosts =
      previousFeedsCommunityKeysWithNewerPosts[feedName] || [];
    if (
      communityKeysWithNewerPosts.length === previousCommunityKeysWithNewerPosts.length &&
      communityKeysWithNewerPosts.toString() === previousCommunityKeysWithNewerPosts.toString()
    ) {
      feedsCommunityKeysWithNewerPosts[feedName] =
        previousFeedsCommunityKeysWithNewerPosts[feedName];
    } else {
      feedsCommunityKeysWithNewerPosts[feedName] = communityKeysWithNewerPosts;
    }
  }
  return feedsCommunityKeysWithNewerPosts;
};

// Count buffered posts by address first so even a shared name needs only one pass over the posts.
export const getFeedsCommunitiesPostCounts = (feedsOptions: FeedsOptions, feeds: Feeds) => {
  const feedsCommunitiesPostCounts: FeedsCommunitiesPostCounts = {};
  for (const feedName in feedsOptions) {
    const counts: FeedCommunitiesPostCounts = {};
    feedsCommunitiesPostCounts[feedName] = counts;
    for (const key of getFeedCommunityKeys(feedsOptions[feedName])) counts[key] = 0;
    const countsByAddress = new Map<string, number>();
    for (const comment of feeds[feedName] || []) {
      const address = getCommentCommunityAddress(comment);
      if (typeof address === "string" && address) {
        countsByAddress.set(address, (countsByAddress.get(address) || 0) + 1);
      }
    }
    if (!countsByAddress.size) continue;

    // A name may match several keys, but repeated aliases of the same key count only once.
    const countedAddresses = new Map<string, Set<string>>();
    for (const ref of getFeedCommunityRefs(feedsOptions[feedName])) {
      const key = getCommunityRefKey(ref);
      const seen = countedAddresses.get(key) ?? new Set<string>();
      countedAddresses.set(key, seen);
      for (const address of getCommunityRefIdentifiers(ref)) {
        if (!address || seen.has(address)) continue;
        const count = countsByAddress.get(address);
        if (!count) continue;
        seen.add(address);
        counts[key] = (counts[key] || 0) + count;
      }
    }
  }
  return feedsCommunitiesPostCounts;
};

const getFeedPageOptions = (feedOptions: FeedOptions) => {
  let { sortType, modQueue } = feedOptions;
  let pageType = "posts";
  if (modQueue?.[0]) {
    // TODO: allow multiple modQueue at once, fow now only use first in array
    sortType = modQueue[0];
    pageType = "modQueue";
  }
  return { sortType, pageType };
};

const isFeedCommunityBlocked = (
  accounts: Accounts,
  accountId: string,
  communityRef: CommunityLookupRef | undefined,
  community: Community | undefined,
) => isCommunityRefBlocked(accounts[accountId]?.blockedAddresses, communityRef, community);

// a community has more pages until it has loaded, its posts cache is fresh and its last page has no next page
const communityHasMorePages = (
  community: Community | undefined,
  sortType: string | undefined,
  pageType: string,
  communitiesPages: CommunitiesPages,
  accountId: string,
) => {
  if (!community?.updatedAt || communityPostsCacheExpired(community)) {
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
export const getFeedsHaveMore = (
  feedsOptions: FeedsOptions,
  bufferedFeeds: Feeds,
  communities: Communities,
  communitiesPages: CommunitiesPages,
  accounts: Accounts,
) => {
  const feedsHaveMore: { [feedName: string]: boolean } = {};
  for (const feedName in feedsOptions) {
    // if the feed still has buffered posts, then it still has more
    if (bufferedFeeds[feedName]?.length) {
      feedsHaveMore[feedName] = true;
      continue;
    }

    const communityRefs = getFeedCommunityRefs(feedsOptions[feedName]);
    const { accountId } = feedsOptions[feedName];
    const { sortType, pageType } = getFeedPageOptions(feedsOptions[feedName]);
    // a blocked community is not considered
    feedsHaveMore[feedName] = getFeedCommunityKeys(feedsOptions[feedName]).some(
      (communityKey, communityIndex) =>
        !isFeedCommunityBlocked(
          accounts,
          accountId,
          communityRefs[communityIndex],
          communities[communityKey],
        ) &&
        communityHasMorePages(
          communities[communityKey],
          sortType,
          pageType,
          communitiesPages,
          accountId,
        ),
    );
  }
  return feedsHaveMore;
};

/**
 * Get which communities of each feed still have more posts: buffered posts the feed has not loaded
 * yet, or pages not fetched yet. Blocked communities are left out.
 */
export const getFeedsCommunityKeysWithMore = (
  feedsOptions: FeedsOptions,
  bufferedFeedsCommunitiesPostCounts: FeedsCommunitiesPostCounts,
  communities: Communities,
  communitiesPages: CommunitiesPages,
  accounts: Accounts,
  previousFeedsCommunityKeysWithMore: { [feedName: string]: string[] },
) => {
  const feedsCommunityKeysWithMore: { [feedName: string]: string[] } = {};
  for (const feedName in feedsOptions) {
    const communityRefs = getFeedCommunityRefs(feedsOptions[feedName]);
    const { accountId } = feedsOptions[feedName];
    const { sortType, pageType } = getFeedPageOptions(feedsOptions[feedName]);
    const communityKeysWithMore = getFeedCommunityKeys(feedsOptions[feedName]).filter(
      (communityKey, communityIndex) =>
        !isFeedCommunityBlocked(
          accounts,
          accountId,
          communityRefs[communityIndex],
          communities[communityKey],
        ) &&
        (bufferedFeedsCommunitiesPostCounts[feedName]?.[communityKey] > 0 ||
          communityHasMorePages(
            communities[communityKey],
            sortType,
            pageType,
            communitiesPages,
            accountId,
          )),
    );
    // keep the previous array when the data is the same to avoid rerenders
    const previousCommunityKeysWithMore = previousFeedsCommunityKeysWithMore[feedName];
    feedsCommunityKeysWithMore[feedName] =
      previousCommunityKeysWithMore?.toString() === communityKeysWithMore.toString()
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
export const getFeedsCommunityKeysWithUnavailableSort = (
  feedsOptions: FeedsOptions,
  communities: Communities,
  previousFeedsCommunityKeysWithUnavailableSort: { [feedName: string]: string[] },
) => {
  const feedsCommunityKeysWithUnavailableSort: { [feedName: string]: string[] } = {};
  for (const feedName in feedsOptions) {
    const { sortType, pageType } = getFeedPageOptions(feedsOptions[feedName]);
    const communityKeysWithUnavailableSort =
      pageType === "posts"
        ? getFeedCommunityKeys(feedsOptions[feedName]).filter((communityKey) =>
            isPostSortTypeUnavailable(communities[communityKey], sortType),
          )
        : [];
    // keep the previous array when the data is the same to avoid rerenders
    const previousCommunityKeysWithUnavailableSort =
      previousFeedsCommunityKeysWithUnavailableSort[feedName];
    feedsCommunityKeysWithUnavailableSort[feedName] =
      previousCommunityKeysWithUnavailableSort?.toString() ===
      communityKeysWithUnavailableSort.toString()
        ? previousCommunityKeysWithUnavailableSort
        : communityKeysWithUnavailableSort;
  }
  return feedsCommunityKeysWithUnavailableSort;
};

// get all communities pages cids of all feeds, use to check if a communitiesStore change should trigger updateFeeds
export const getFeedsCommunities = (feedsOptions: FeedsOptions, communities: Communities) => {
  // find all feeds communities
  const feedsCommunityAddresses = new Set<string>();
  Object.keys(feedsOptions).forEach((i) =>
    getFeedCommunityKeys(feedsOptions[i]).forEach((a) => feedsCommunityAddresses.add(a)),
  );

  // use map for performance increase when checking size
  const feedsCommunities = new Map<string, Community>();
  for (const communityAddress of feedsCommunityAddresses) {
    feedsCommunities.set(communityAddress, communities[communityAddress]);
  }
  return feedsCommunities;
};

export const feedsCommunitiesChanged = (
  previousFeedsCommunities: Map<string, Community>,
  feedsCommunities: Map<string, Community>,
) => {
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
export const getFeedsCommunitiesFirstPageCids = (
  feedsCommunities: Map<string, Community>,
): string[] => {
  // find all the feeds communities first page cids
  const feedsCommunitiesFirstPageCids = new Set<string>();
  for (const community of feedsCommunities.values()) {
    if (!community?.posts && !community?.modQueue) {
      continue;
    }

    // check pages
    if (community.posts?.pages) {
      for (const page of Object.values<CommunityPage>(community.posts.pages)) {
        if (page?.nextCid) {
          feedsCommunitiesFirstPageCids.add(page?.nextCid);
        }
      }
    }

    // check pageCids
    if (community.posts?.pageCids) {
      for (const pageCid of Object.values<string>(community.posts.pageCids)) {
        if (pageCid) {
          feedsCommunitiesFirstPageCids.add(pageCid);
        }
      }
    }

    // TODO: would be more performant to only check modQueue if there's a feedOptions with modQueue
    if (community.modQueue?.pageCids) {
      for (const pageCid of Object.values<string>(community.modQueue.pageCids)) {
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
export const getFeedsCommunitiesPostsPagesFirstUpdatedAts = (
  feedsCommunities: Map<string, Community>,
): string => {
  let feedsCommunitiesPostsPagesFirstUpdatedAts = "";
  for (const community of feedsCommunities.values()) {
    for (const page of Object.values<CommunityPage>(community?.posts?.pages || {})) {
      for (const post of page?.comments || []) {
        feedsCommunitiesPostsPagesFirstUpdatedAts += `${post?.cid}${post?.updatedAt ?? ""};`;
      }
    }
  }
  return feedsCommunitiesPostsPagesFirstUpdatedAts;
};

// get number of feeds community that are loaded
export const getFeedsCommunitiesLoadedCount = (
  feedsCommunities: Map<string, Community>,
): number => {
  let count = 0;
  for (const community of feedsCommunities.values()) {
    if (community?.updatedAt) {
      count++;
    }
  }
  return count;
};

export const getAccountsBlockedAddresses = (accounts: Accounts) => {
  const blockedAddressesSet = new Set<string>();
  for (const { blockedAddresses } of Object.values(accounts)) {
    for (const address in blockedAddresses) {
      if (blockedAddresses[address]) {
        blockedAddressesSet.add(address);
      }
    }
  }
  return [...blockedAddressesSet].sort();
};

export const accountsBlockedAddressesChanged = (
  previousAccountsBlockedAddresses: { [address: string]: boolean }[],
  accountsBlockedAddresses: { [address: string]: boolean }[],
) => {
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

export const feedsHaveChangedBlockedAddresses = (
  feedsOptions: FeedsOptions,
  bufferedFeeds: Feeds,
  blockedAddresses: string[],
  previousBlockedAddresses: string[],
  communities?: Communities,
) => {
  // find the difference between current and previous blocked addresses
  const changedBlockedAddresses = blockedAddresses
    .filter((x) => !previousBlockedAddresses.includes(x))
    .concat(previousBlockedAddresses.filter((x) => !blockedAddresses.includes(x)));

  // if changed blocked addresses arent used in the feeds, do nothing
  for (const address of changedBlockedAddresses) {
    for (const feedName in feedsOptions) {
      const feedOptions = feedsOptions[feedName];
      const communityKeys = getFeedCommunityKeys(feedOptions);
      if (
        getFeedCommunityRefs(feedOptions).some((communityRef, index) =>
          doesAddressMatchCommunityRef(address, communityRef, communities?.[communityKeys[index]]),
        )
      ) {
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
      if (authorIsBlocked(post?.author, (value) => changedBlockedAddressesSet.has(value))) {
        return true;
      }
    }
  }

  return false;
};

export const getAccountsBlockedCids = (accounts: Accounts) => {
  const blockedCidsSet = new Set<string>();
  for (const { blockedCids } of Object.values(accounts)) {
    for (const address in blockedCids) {
      if (blockedCids[address]) {
        blockedCidsSet.add(address);
      }
    }
  }
  return [...blockedCidsSet].sort();
};

export const accountsBlockedCidsChanged = (
  previousAccountsBlockedCids: { [address: string]: boolean }[],
  accountsBlockedCids: { [address: string]: boolean }[],
) => {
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

export const feedsHaveChangedBlockedCids = (
  feedsOptions: FeedsOptions,
  bufferedFeeds: Feeds,
  blockedCids: string[],
  previousBlockedCids: string[],
) => {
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
      if (post?.cid && changedBlockedCidsSet.has(post?.cid)) {
        return true;
      }
    }
  }

  return false;
};
