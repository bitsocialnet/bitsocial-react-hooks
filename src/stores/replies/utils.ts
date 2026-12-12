import assert from "../../lib/assert";
import {
  Feed,
  Feeds,
  RepliesFeedOptions,
  RepliesFeedsOptions,
  Comment,
  Comments,
  Communities,
  Account,
  Accounts,
  RepliesPage,
  RepliesPages,
} from "../../types";
import { getRepliesPages, getRepliesFirstPageCid } from "../replies-pages";
import repliesSorter from "../feeds/feed-sorter";
import { getNewestAccountComments } from "../feeds/utils";
import accountsStore from "../accounts";
import { flattenCommentsPages, commentIsValid } from "../../lib/utils";
import { isNotificationReply, type NotificationReplies } from "./notification-replies";
import {
  doesReplyMatchParentCommunity,
  findLoadedCommentCommunity,
  hasLegacyCommunityAddress,
} from "../../lib/community-ref";
import Logger from "@pkcprotocol/pkc-logger";
import {
  getReplyPageSortType,
  isFlatSortType,
  isPinnedFirstReplySortType,
  isReplySortTypeUnavailable,
  resolveReplySortType,
} from "../../lib/page-sorts";
const log = Logger({ namespace: "bitsocial-react-hooks:replies:stores" });

/**
 * Calculate the feeds from all the loaded replies pages, filter and sort them
 */
export const getFilteredSortedFeeds = (
  feedsOptions: RepliesFeedsOptions,
  comments: Comments,
  repliesPages: RepliesPages,
  accounts: Accounts,
  communities?: Communities,
  notifications?: NotificationReplies,
) => {
  // calculate each feed
  let feeds: Feeds = {};
  for (const feedName in feedsOptions) {
    const {
      commentCid,
      sortType: requestedSortType,
      accountId,
      filter,
      flat,
    } = feedsOptions[feedName];

    // find all fetched replies
    let bufferedFeedReplies = [];
    const comment = comments[commentCid];

    const community = findLoadedCommentCommunity(comment, communities);
    const replyMatchesCommunity = (reply: Comment) =>
      doesReplyMatchParentCommunity(reply, comment, community);
    const sortType = getSortTypeFromComment(comment, feedsOptions[feedName]);
    const requestedSortIsUnavailable = requestedSortType !== undefined && sortType === undefined;
    // the page serving the sort, re-sorted client-side when the comment preloads all of its replies
    const pageSortType = comment ? getReplyPageSortType(comment, sortType) : undefined;

    // comment has loaded and cache not expired
    if (comment && !requestedSortIsUnavailable) {
      // use comment preloaded replies if any
      const preloadedReplies = getPreloadedReplies(comment, pageSortType);
      if (preloadedReplies) {
        for (const reply of preloadedReplies) {
          // replies are manually validated, could have fake communityAddress
          if (!replyMatchesCommunity(reply)) {
            if (hasLegacyCommunityAddress(reply)) continue;
            break;
          }
          bufferedFeedReplies.push(reply);
        }
      }

      // add all replies from comment replies pages
      const _repliesPages = getRepliesPages(comment, sortType, repliesPages);
      for (const repliesPage of _repliesPages) {
        if (repliesPage?.comments) {
          for (const reply of repliesPage.comments) {
            // replies are manually validated, could have fake communityAddress
            if (!replyMatchesCommunity(reply)) {
              if (hasLegacyCommunityAddress(reply)) continue;
              break;
            }
            bufferedFeedReplies.push(reply);
          }
        }
      }
    }

    // a flat sort served from a hierarchical page is flattened like the flat page pkc-js would publish
    if (flat || (isFlatSortType(sortType) && pageSortType !== sortType)) {
      bufferedFeedReplies = flattenCommentsPages({ comments: bufferedFeedReplies });
    }

    // A notification can precede even the first published reply page. An explicitly
    // unavailable sort still stays empty. Never substitute an inbox copy for a page row.
    const byParent = notifications?.get(accountId);
    const includeDescendants = flat || isFlatSortType(sortType ?? requestedSortType);
    if (
      comment &&
      byParent?.size &&
      (includeDescendants || byParent.has(comment.cid)) &&
      !isReplySortTypeUnavailable(comment, requestedSortType)
    ) {
      const known = new Set(bufferedFeedReplies.map((reply) => reply.cid));
      const parentKey = comment.raw?.comment?.communityPublicKey ?? comment.communityPublicKey;
      const parents = includeDescendants ? [comment, ...bufferedFeedReplies] : [comment];
      for (const parent of parents) {
        for (const reply of byParent.get(parent.cid) ?? []) {
          const replyKey = reply.raw?.comment?.communityPublicKey ?? reply.communityPublicKey;
          if (
            known.has(reply.cid) ||
            reply.depth !== parent.depth + 1 ||
            (reply.postCid && reply.postCid !== (comment.postCid ?? comment.cid)) ||
            (parentKey && replyKey && parentKey !== replyKey) ||
            !replyMatchesCommunity(reply)
          )
            continue;
          known.add(reply.cid);
          bufferedFeedReplies.push(reply);
          if (includeDescendants) parents.push(reply);
        }
      }
    }

    // sort the feed before filtering to get more accurate results
    // pinned replies go first unless the community's record says this sort ranks them like any
    // other reply; without the community record the pkc-js default (pinned first) applies
    const sortedBufferedFeedReplies = repliesSorter.sort(
      sortType ?? requestedSortType,
      bufferedFeedReplies,
      {
        pinnedFirst: isPinnedFirstReplySortType(community, comment, sortType ?? requestedSortType),
      },
    );

    // filter the feed
    const filteredSortedBufferedFeedReplies = [];
    for (const reply of sortedBufferedFeedReplies) {
      if (!replyMatchesCommunity(reply)) {
        continue;
      }
      // TODO: maybe skip if comment community address, comment cid or comment author is blocked?

      // feedOptions filter function
      if (filter && !filter.filter(reply)) {
        continue;
      }

      filteredSortedBufferedFeedReplies.push(reply);
    }

    feeds[feedName] = filteredSortedBufferedFeedReplies;
  }
  return feeds;
};

const getPreloadedReplies = (comment: Comment, pageSortType?: string) => {
  if (!pageSortType) {
    return;
  }
  return comment.replies?.pages?.[pageSortType]?.comments;
};

const previousPageNumbers: { [feedName: string]: number } = {};
const pageNumberIncreased = (
  feedName: string,
  pageNumber: number,
  loadedFeed: Comment[],
  bufferedFeed: Comment[],
) => {
  const isFirstPage = !loadedFeed && bufferedFeed?.length;
  // first page should always update
  // pageNumber has changed should always update
  if (isFirstPage || previousPageNumbers[feedName] !== pageNumber) {
    previousPageNumbers[feedName] = pageNumber;
    return true;
  }
  return false;
};

// a reset feed loads its first page again, even when its page number was already 1
export const resetPreviousPageNumber = (feedName: string) => {
  delete previousPageNumbers[feedName];
};

const alwaysStreamPage = (feedOptions: RepliesFeedOptions) => {
  // feedOptions.streamPage set to true means always stream page
  if (feedOptions.streamPage) {
    return true;
  }
  // always stream top level replies and/or flat
  return feedOptions.commentDepth > 0 && !feedOptions.flat ? false : true;
};

const getApprovalPublicationKey = (comment: Comment) =>
  [
    comment.timestamp ?? "",
    comment.parentCid ?? "",
    comment.postCid ?? "",
    comment.communityAddress ?? "",
    comment.author?.address ?? "",
    comment.title ?? "",
    comment.content ?? "",
    comment.link ?? "",
  ].join("\0");

const isPurgedAccountReply = (reply: Comment) =>
  typeof reply?.index === "number" && !!reply.cid && reply.purged === true;

const canonicalFeedRefreshedAfterReply = (reply: Comment, feedUpdatedAt?: number) =>
  typeof feedUpdatedAt !== "number" ||
  typeof reply.timestamp !== "number" ||
  feedUpdatedAt > reply.timestamp;

const shouldHidePurgedAccountReply = (
  reply: Comment,
  hidePurgedAccountReplies: boolean,
  feedUpdatedAt?: number,
) =>
  hidePurgedAccountReplies &&
  isPurgedAccountReply(reply) &&
  canonicalFeedRefreshedAfterReply(reply, feedUpdatedAt);

type GetLoadedFeedsOptions = {
  addAccountComments?: boolean;
  feedsHaveMore?: { [feedName: string]: boolean };
  feedsUpdatedAts?: { [feedName: string]: number | undefined };
};

// Inbox replies were validated before they could enter the buffer.
const validateReplies = async (replies: Comment[], pkc: any) => {
  const valid = await Promise.all(
    replies.map(
      (reply) =>
        isNotificationReply(reply) || commentIsValid(reply, { validateReplies: false }, pkc),
    ),
  );
  return replies.filter((_, index) => valid[index]);
};

export const getLoadedFeeds = async (
  feedsOptions: RepliesFeedsOptions,
  loadedFeeds: Feeds,
  bufferedFeeds: Feeds,
  accounts: Accounts,
  options: GetLoadedFeedsOptions = {},
) => {
  const loadedFeedsMissingReplies: Feeds = {};
  for (const feedName in feedsOptions) {
    const { pageNumber, repliesPerPage, accountId, streamPage } = feedsOptions[feedName];

    // TODO: fix design issue, pageNumber shouldnt be increased when loadMore is called and repliesPerPage not reached
    // An empty nested list can take its first replies without moving any displayed children.
    // Always record the page number so that later arrivals wait for loadMore.
    if (
      !alwaysStreamPage(feedsOptions[feedName]) &&
      !pageNumberIncreased(feedName, pageNumber, loadedFeeds[feedName], bufferedFeeds[feedName]) &&
      (streamPage === false || loadedFeeds[feedName]?.length)
    ) {
      continue;
    }

    const pkc = accounts[accountId]?.pkc;
    // the feed's account was deleted, it can't validate replies, so leave the feed as it was
    if (!pkc) {
      continue;
    }
    const loadedFeedReplyCount = pageNumber * repliesPerPage;
    const currentLoadedFeed = loadedFeeds[feedName] || [];
    // don't count account replies
    const missingRepliesCount =
      loadedFeedReplyCount - currentLoadedFeed.filter((reply) => reply.index === undefined).length;

    // get new replies from buffered feed
    const bufferedFeed = bufferedFeeds[feedName] || [];

    const missingReplies: Comment[] = [];
    let pendingReplies: Comment[] = [];
    for (const reply of bufferedFeed) {
      if (missingReplies.length >= missingRepliesCount) break;
      pendingReplies.push(reply);
      if (missingReplies.length + pendingReplies.length >= missingRepliesCount) {
        missingReplies.push(...(await validateReplies(pendingReplies, pkc)));
        pendingReplies = [];
      }
    }
    if (pendingReplies.length) {
      missingReplies.push(...(await validateReplies(pendingReplies, pkc)));
    }

    // the current loaded feed already exist and doesn't need new replies
    if (missingReplies.length === 0 && loadedFeeds[feedName]) {
      continue;
    }
    loadedFeedsMissingReplies[feedName] = missingReplies;
  }

  let newLoadedFeeds: Feeds = {};
  for (const feedName in loadedFeedsMissingReplies) {
    newLoadedFeeds[feedName] = [
      ...(loadedFeeds[feedName] || []),
      ...loadedFeedsMissingReplies[feedName],
    ];
  }

  // add account comments
  newLoadedFeeds = { ...loadedFeeds, ...newLoadedFeeds };
  const accountCommentsChangedFeeds =
    options.addAccountComments === false
      ? false
      : addAccountsComments(
          feedsOptions,
          newLoadedFeeds,
          options.feedsHaveMore,
          options.feedsUpdatedAts,
        );

  // do nothing if there are no missing replies
  if (Object.keys(loadedFeedsMissingReplies).length === 0 && !accountCommentsChangedFeeds) {
    return loadedFeeds;
  }
  return newLoadedFeeds;
};

export const addAccountsComments = (
  feedsOptions: RepliesFeedsOptions,
  loadedFeeds: Feeds,
  feedsHaveMore?: { [feedName: string]: boolean },
  feedsUpdatedAts?: { [feedName: string]: number | undefined },
) => {
  let loadedFeedsChanged = false;
  const accountsComments = accountsStore.getState().accountsComments || {};
  for (const feedName in feedsOptions) {
    const {
      accountId,
      accountComments: accountCommentsOptions,
      commentCid,
      postCid,
      commentDepth,
      flat,
    } = feedsOptions[feedName];
    const { newerThan, append, limit } = accountCommentsOptions || {};
    if (!newerThan) {
      continue;
    }
    const newerThanTimestamp =
      newerThan === Infinity ? 0 : Math.floor(Date.now() / 1000) - newerThan;
    const isNewerThan = (reply: Comment) => reply.timestamp > newerThanTimestamp;
    const hidePurgedAccountReplies = feedsHaveMore?.[feedName] === false;
    const feedUpdatedAt = feedsUpdatedAts?.[feedName];

    const accountComments = accountsComments[accountId] || [];
    const matchingAccountReplies = accountComments.filter((reply) => {
      if (shouldHidePurgedAccountReply(reply, hidePurgedAccountReplies, feedUpdatedAt)) {
        return false;
      }
      if (!isNewerThan(reply)) {
        return false;
      }
      if (flat) {
        // if flat, add all account replies with greater comment depth
        return reply.postCid === postCid && reply.depth > commentDepth;
      }
      return reply.parentCid === commentCid;
    });
    // older account replies over the limit are treated like replies that no longer match: they
    // are not added, and removed if a newer account reply took their place
    const accountReplies = getNewestAccountComments(matchingAccountReplies, limit);
    const validAccountIndices = new Set(accountReplies.map((r) => r.index));
    const accountCidToReply = new Map<string, Comment>();
    for (const r of accountReplies) {
      if (r.cid) accountCidToReply.set(r.cid, r);
    }

    let loadedFeed = loadedFeeds[feedName] || [];
    const approvedPublicationKeys = new Set(
      loadedFeed
        .filter((reply) => reply.pendingApproval !== true)
        .map((reply) => getApprovalPublicationKey(reply)),
    );
    // prune stale local-account entries and replace when cid matches but index changed
    const prunedLoadedFeed: Comment[] = [];
    for (const reply of loadedFeed) {
      if (reply.index === undefined) {
        prunedLoadedFeed.push(reply);
        continue;
      }
      if (shouldHidePurgedAccountReply(reply, hidePurgedAccountReplies, feedUpdatedAt)) {
        loadedFeedsChanged = true;
        continue;
      }
      if (
        reply.pendingApproval === true &&
        approvedPublicationKeys.has(getApprovalPublicationKey(reply))
      ) {
        loadedFeedsChanged = true;
        continue;
      }
      if (reply.cid) {
        const freshAccountReply = accountCidToReply.get(reply.cid);
        if (freshAccountReply && freshAccountReply.index !== reply.index) {
          prunedLoadedFeed.push(freshAccountReply);
          loadedFeedsChanged = true;
          continue;
        }
      }
      if (!validAccountIndices.has(reply.index)) {
        loadedFeedsChanged = true;
        continue;
      }
      prunedLoadedFeed.push(reply);
    }
    loadedFeed = loadedFeeds[feedName] = prunedLoadedFeed;

    if (!accountReplies.length) {
      continue;
    }
    // if a loaded comment doesn't have a cid, then it's pending
    // and pending account comments should always have unique timestamps
    const loadedFeedMap = new Map();
    loadedFeed.forEach((reply, loadedFeedIndex) => {
      if (reply.cid) loadedFeedMap.set(reply.cid, loadedFeedIndex);
      if (typeof reply.index === "number") loadedFeedMap.set(reply.index, loadedFeedIndex);
      if (!reply.cid) loadedFeedMap.set(reply.timestamp, loadedFeedIndex);
      if (reply.pendingApproval !== true) {
        loadedFeedMap.set(getApprovalPublicationKey(reply), loadedFeedIndex);
      }
    });
    for (const accountReply of accountReplies) {
      // account reply with cid already added
      if (accountReply.cid && loadedFeedMap.has(accountReply.cid)) {
        continue;
      }
      if (
        accountReply.pendingApproval === true &&
        loadedFeedMap.has(getApprovalPublicationKey(accountReply))
      ) {
        continue;
      }
      // account reply without cid already added, but now we have the cid
      if (accountReply.cid && loadedFeedMap.has(accountReply.index)) {
        const loadedFeedIndex = loadedFeedMap.get(accountReply.index);
        // update the feed with the accountReply.cid now that we have it
        loadedFeed[loadedFeedIndex] = accountReply;
        loadedFeedsChanged = true;
        continue;
      }
      if (loadedFeedMap.has(accountReply.index)) {
        continue;
      }
      // pending account reply without cid already added
      if (!accountReply.cid && loadedFeedMap.has(accountReply.timestamp)) {
        continue;
      }
      if (append) {
        loadedFeed.push(accountReply);
      } else {
        loadedFeed.unshift(accountReply);
      }
      loadedFeedsChanged = true;
    }
  }
  return loadedFeedsChanged;
};

export const getBufferedFeedsWithoutLoadedFeeds = (bufferedFeeds: Feeds, loadedFeeds: Feeds) => {
  // contruct a list of replies already loaded to remove them from buffered feeds
  const loadedFeedsReplies: { [key: string]: Set<string> } = {};
  for (const feedName in loadedFeeds) {
    loadedFeedsReplies[feedName] = new Set();
    for (const reply of loadedFeeds[feedName]) {
      loadedFeedsReplies[feedName].add(reply.cid);
    }
  }

  const newBufferedFeeds: Feeds = {};
  for (const feedName in bufferedFeeds) {
    newBufferedFeeds[feedName] = [];
    let bufferedFeedReplyChanged = false;
    for (const [i, reply] of bufferedFeeds[feedName].entries()) {
      if (loadedFeedsReplies[feedName]?.has(reply.cid)) {
        continue;
      }
      newBufferedFeeds[feedName].push(reply);
      if (
        !bufferedFeedReplyChanged &&
        (newBufferedFeeds[feedName][i]?.cid !== bufferedFeeds[feedName][i]?.cid ||
          (newBufferedFeeds[feedName][i]?.updatedAt || 0) >
            (bufferedFeeds[feedName][i]?.updatedAt || 0))
      ) {
        bufferedFeedReplyChanged = true;
      }
    }
    if (
      !bufferedFeedReplyChanged &&
      newBufferedFeeds[feedName].length === bufferedFeeds[feedName].length
    ) {
      newBufferedFeeds[feedName] = bufferedFeeds[feedName];
    }
  }
  return newBufferedFeeds;
};

export const getUpdatedFeeds = async (
  feedsOptions: RepliesFeedsOptions,
  filteredSortedFeeds: Feeds,
  updatedFeeds: Feeds,
  loadedFeeds: Feeds,
  accounts: Accounts,
) => {
  const newUpdatedFeeds: Feeds = { ...updatedFeeds };
  const feedNames = new Set([
    ...Object.keys(filteredSortedFeeds || {}),
    ...Object.keys(loadedFeeds || {}),
    ...Object.keys(updatedFeeds || {}),
  ]);
  for (const feedName of feedNames) {
    const pkc = accounts[feedsOptions[feedName]?.accountId]?.pkc;
    // the feed's account was deleted, it can't validate replies, so leave the feed as it was
    if (!pkc) {
      continue;
    }
    const loadedFeed = loadedFeeds[feedName] || [];
    const previousUpdatedFeed = updatedFeeds[feedName] || [];
    const updatedFeed = [...loadedFeed];
    let updatedFeedChanged = false;

    // Keep updated feeds in lock-step with loaded feeds so local deletions
    // (e.g. abandoned pending replies) disappear without requiring a feed reset.
    if (previousUpdatedFeed.length !== updatedFeed.length) {
      updatedFeedChanged = true;
    }

    const filteredRepliesByCid = new Map<string, Comment>();
    for (const reply of filteredSortedFeeds[feedName] || []) {
      if (reply?.cid) {
        filteredRepliesByCid.set(reply.cid, reply);
      }
    }

    for (let i = 0; i < updatedFeed.length; i++) {
      const loadedReply = updatedFeed[i];
      const previousUpdatedReply = previousUpdatedFeed[i];
      const sameCid = previousUpdatedReply?.cid === loadedReply?.cid;
      // Dismissing a notification can refill its slot without changing page length.
      if (!sameCid) updatedFeedChanged = true;
      if (!loadedReply?.cid) {
        continue;
      }

      if (
        sameCid &&
        previousUpdatedReply !== loadedReply &&
        (isNotificationReply(previousUpdatedReply) || isNotificationReply(loadedReply))
      ) {
        updatedFeedChanged = true;
        continue;
      }
      if (sameCid && (previousUpdatedReply.updatedAt || 0) > (loadedReply.updatedAt || 0)) {
        updatedFeed[i] = previousUpdatedReply;
        updatedFeedChanged = true;
      }

      const candidateReply = filteredRepliesByCid.get(loadedReply.cid);
      if (!candidateReply || isNotificationReply(candidateReply)) {
        continue;
      }
      if ((candidateReply.updatedAt || 0) <= (updatedFeed[i]?.updatedAt || 0)) {
        continue;
      }
      if (!(await commentIsValid(candidateReply, { validateReplies: false }, pkc))) {
        continue;
      }
      updatedFeed[i] = candidateReply;
      updatedFeedChanged = true;
    }

    if (updatedFeedChanged) {
      newUpdatedFeeds[feedName] = updatedFeed;
      continue;
    }

    if (!updatedFeeds[feedName]) {
      newUpdatedFeeds[feedName] = updatedFeed;
    }
  }
  return newUpdatedFeeds;
};

// find how many replies are in each comments in a buffereds feeds
// NOTE: not useful, could use feed.length, copied over from useFeed and easier to keep it
export const getFeedsReplyCounts = (feedsOptions: RepliesFeedsOptions, feeds: Feeds) => {
  const feedsReplyCounts: { [feedName: string]: number } = {};
  for (const feedName in feedsOptions) {
    feedsReplyCounts[feedName] = feeds[feedName]?.length || 0;
  }
  return feedsReplyCounts;
};

/**
 * Get which feeds have more replies, i.e. have not reached the final page of all comments
 */
export const getFeedsHaveMore = (
  feedsOptions: RepliesFeedsOptions,
  bufferedFeeds: Feeds,
  comments: Comments,
  repliesPages: RepliesPages,
  accounts: Accounts,
) => {
  const feedsHaveMore: { [feedName: string]: boolean } = {};
  for (const feedName in feedsOptions) {
    // if the feed still has buffered replies, then it still has more
    if (bufferedFeeds[feedName]?.length) {
      feedsHaveMore[feedName] = true;
      continue;
    }

    const { commentCid, sortType: requestedSortType, onlyIfCached } = feedsOptions[feedName];

    // TODO: maybe skip if comment cid is blocked?

    const comment = comments[commentCid];
    // if at least comment hasn't loaded yet, then the feed still has more
    if (!comment?.updatedAt) {
      feedsHaveMore[feedName] = !onlyIfCached;
      continue;
    }

    const sortType = getSortTypeFromComment(comment, feedsOptions[feedName]);
    if (requestedSortType !== undefined && sortType === undefined) {
      feedsHaveMore[feedName] = false;
      continue;
    }

    const firstPageCid = getRepliesFirstPageCid(comment, sortType);
    // TODO: if a loaded comment doesn't have a first page, it's unclear what we should do
    // should we try to use another sort type by default, like 'best', or should we just ignore it?
    // 'continue' to ignore it for now
    if (!firstPageCid) {
      feedsHaveMore[feedName] = false;
      continue;
    }
    const pages = getRepliesPages(comment, sortType, repliesPages);
    // if first page isn't loaded yet, then the feed still has more
    if (!pages.length) {
      feedsHaveMore[feedName] = !onlyIfCached;
      continue;
    }
    const lastPage = pages[pages.length - 1];
    if (lastPage.nextCid) {
      feedsHaveMore[feedName] = !onlyIfCached;
      continue;
    }

    // if buffered feeds are empty and no last page of any comment has a next page, then has more is false
    feedsHaveMore[feedName] = false;
  }
  return feedsHaveMore;
};

// get all comments replies pages cids of all feeds, use to check if a commentsStore change should trigger updateFeeds
export const getFeedsComments = (feedsOptions: RepliesFeedsOptions, comments: Comments) => {
  const feedsComments = new Map<string, Comment>();
  for (const feedName in feedsOptions) {
    feedsComments.set(
      feedsOptions[feedName].commentCid,
      comments[feedsOptions[feedName].commentCid],
    );
  }
  return feedsComments;
};

export const feedsCommentsChanged = (
  previousFeedsComments: Map<string, Comment>,
  feedsComments: Map<string, Comment>,
) => {
  if (previousFeedsComments.size !== feedsComments.size) {
    return true;
  }
  for (let commentCid of previousFeedsComments.keys()) {
    // check if the object is still the same
    if (previousFeedsComments.get(commentCid) !== feedsComments.get(commentCid)) {
      return true;
    }
  }
  return false;
};

// get all comments replies pages cids of all feeds, use to check if a commentsStore change should trigger updateFeeds
export const getFeedsCommentsFirstPageCids = (feedsComments: Map<string, Comment>): string[] => {
  // find all the feeds comments first page cids
  const feedsCommentsFirstPageCids = new Set<string>();
  for (const comment of feedsComments.values()) {
    if (!comment?.replies) {
      continue;
    }

    // check pages
    if (comment.replies.pages) {
      for (const page of Object.values<RepliesPage>(comment.replies.pages)) {
        if (page?.nextCid) {
          feedsCommentsFirstPageCids.add(page?.nextCid);
        }
      }
    }

    // check pageCids
    if (comment.replies.pageCids) {
      for (const pageCid of Object.values<string>(comment.replies.pageCids)) {
        if (pageCid) {
          feedsCommentsFirstPageCids.add(pageCid);
        }
      }
    }
  }

  return [...feedsCommentsFirstPageCids].sort();
};

// get all comments replies pages first reply updatedAts, use to check if a commentsStore change should trigger updateFeeds
export const getFeedsCommentsRepliesPagesFirstUpdatedAts = (
  feedsComments: Map<string, Comment>,
): string => {
  let feedsCommentsRepliesPagesFirstUpdatedAts = "";
  for (const comment of feedsComments.values()) {
    for (const page of Object.values<RepliesPage>(comment?.replies?.pages || {})) {
      if (page?.comments?.[0]?.updatedAt) {
        feedsCommentsRepliesPagesFirstUpdatedAts +=
          page.comments[0].cid + page.comments[0].updatedAt;
      }
      // a reply added or removed past the first one changes a preloaded page without new page cids
      if (page?.comments?.length) {
        feedsCommentsRepliesPagesFirstUpdatedAts += `:${page.comments.length};`;
      }
    }
  }
  return feedsCommentsRepliesPagesFirstUpdatedAts;
};

// get number of feeds comments that are loaded
export const getFeedsCommentsLoadedCount = (feedsComments: Map<string, Comment>): number => {
  let count = 0;
  for (const comment of feedsComments.values()) {
    if (comment?.updatedAt) {
      count++;
    }
  }
  return count;
};

// selected sort type could be missing from comment, or not optimized
export const getSortTypeFromComment = (comment: Comment, feedOptions: RepliesFeedOptions) =>
  resolveReplySortType(comment, feedOptions.sortType);
