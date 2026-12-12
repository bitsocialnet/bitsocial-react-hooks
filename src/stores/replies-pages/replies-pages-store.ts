import utils from "../../lib/utils";
import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode, withLogTags } from "../../lib/log-tags";
// include replies pages store with feeds for debugging
export const log = Logger({ namespace: "bitsocial-react-hooks:replies:stores" });
import { RepliesPage, RepliesPages, Account, Comment, Comments } from "../../types";
import accountsStore from "../accounts";
import { isClientRetired, onClientRetired, withClient } from "../accounts/client-lifecycle";
import commentsStore, { CommentsState } from "../comments";
import { addChildrenRepliesFeedsToAddToStore } from "./utils";
import localForageLru from "../../lib/localforage-lru";
import createStore from "zustand";
import assert from "../../lib/assert";
import { getReplyPageSortType, resolveReplySortType } from "../../lib/page-sorts";

const repliesPagesDatabase = localForageLru.createInstance({
  name: "bitsocialReactHooks-repliesPages",
  size: 500,
});

type RepliesPagesState = {
  repliesPages: RepliesPages;
  comments: Comments;
  addNextRepliesPageToStore: Function;
  addRepliesPageCommentsToStore: Function;
};

const repliesPagesStore = createStore<RepliesPagesState>(
  (setState: Function, getState: Function) => ({
    // TODO: eventually clear old pages and comments from memory
    repliesPages: {},
    comments: {},

    addNextRepliesPageToStore: async (
      comment: Comment,
      sortType: string | undefined,
      account: Account,
    ) => {
      assert(
        comment?.cid && typeof comment?.cid === "string",
        `repliesPagesStore.addNextRepliesPageToStore comment '${comment}' invalid`,
      );
      assert(
        sortType === undefined || (typeof sortType === "string" && sortType.length > 0),
        `repliesPagesStore.addNextRepliesPageToStore sortType '${sortType}' invalid`,
      );
      const resolvedSortType = resolveReplySortType(comment, sortType);
      if (!resolvedSortType) {
        return;
      }
      sortType = resolvedSortType;
      assert(
        typeof account?.pkc?.createComment === "function",
        `repliesPagesStore.addNextRepliesPageToStore account '${account}' invalid`,
      );

      // check the preloaded replies on comment.replies.pages first, then the comment.replies.pageCids
      const repliesLog = withLogTags(log, {
        parentCid: comment.cid,
        publicKey: comment.communityPublicKey,
      });
      const repliesFirstPageCid = getRepliesFirstPageCid(comment, sortType);
      if (!repliesFirstPageCid) {
        repliesLog(
          `repliesPagesStore.addNextRepliesPageToStore comment '${comment?.cid}' sortType '${sortType}' no repliesFirstPageCid`,
        );
        return;
      }

      // all replies pages in store
      const repliesPagesStore = getState();
      // only specific pages of the comment+sortType
      const repliesPages = getRepliesPages(comment, sortType, repliesPagesStore.repliesPages);

      // if no pages exist yet, add the first page
      let pageCidToAdd: string;
      if (!repliesPages.length) {
        pageCidToAdd = repliesFirstPageCid;
      } else {
        const nextCid = repliesPages[repliesPages.length - 1]?.nextCid;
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
      if (
        repliesPagesStore.repliesPages[pageCidToAdd] ||
        pageFetchIsPending(pendingKey, account.pkc)
      ) {
        return;
      }

      const pendingFetch: PendingPageFetch = { pkc: account.pkc, failed: false };
      fetchPagePending[pendingKey] = [...(fetchPagePending[pendingKey] || []), pendingFetch];
      let page: RepliesPage;
      try {
        page = await fetchPage(pageCidToAdd, comment, account, pendingFetch);
        repliesLog.trace("repliesPagesStore.addNextRepliesPageToStore comment.replies.getPage", {
          pageCid: pageCidToAdd,
          commentCid: comment.cid,
          communityAddress: comment.communityAddress,
        });
      } catch (e) {
        throw e;
      } finally {
        fetchPagePending[pendingKey] = fetchPagePending[pendingKey]?.filter(
          (fetch) => fetch !== pendingFetch,
        );
      }

      // find new comments in the page (missing-or-fresher: insert when absent or incoming is fresher)
      const flattenedComments = utils.flattenCommentsPages(page);
      const { comments } = getState();
      let hasNewComments = false;
      const newComments: Comments = {};
      for (const comment of flattenedComments) {
        if (!comment.cid) continue;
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

      setState(({ repliesPages, comments }: any) => {
        const newState: any = { repliesPages: { ...repliesPages, [pageCidToAdd]: page } };
        if (hasNewComments) {
          newState.comments = { ...comments, ...newComments };
        }
        return newState;
      });
      repliesLog("repliesPagesStore.addNextRepliesPageToStore", {
        pageCid: pageCidToAdd,
        commentCid: comment.cid,
        sortType,
        commentCount: page.comments?.length,
      });

      // when publishing a comment, you don't yet know its CID
      // so when a new comment is fetched, check to see if it's your own
      // comment, and if yes, add the CID to your account comments database
      for (const comment of flattenedComments) {
        accountsStore
          .getState()
          .accountsActionsInternal.addCidToAccountComment(comment)
          .catch((error: unknown) =>
            withLogTags(log, {
              cid: comment?.cid,
              parentCid: comment?.parentCid,
              publicKey: comment?.communityPublicKey,
            }).error("repliesPagesStore.addNextRepliesPageToStore addCidToAccountComment error", {
              commentCid: comment.cid,
              errorCode: getLogErrorCode(error),
            }),
          );
      }
    },

    // comments contain preloaded pages, those page comments must be added separately
    addRepliesPageCommentsToStore: (comment: Comment) => {
      if (!comment.replies?.pages) {
        return;
      }

      // find new comments in the page (missing-or-fresher: insert when absent or incoming is fresher)
      const flattenedComments = utils.flattenCommentsPages(comment.replies.pages);
      const { comments } = getState();
      let hasNewComments = false;
      const newComments: Comments = {};
      for (const c of flattenedComments) {
        if (!c.cid) continue;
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

      setState(({ comments }: any) => {
        return { comments: { ...comments, ...newComments } };
      });
      withLogTags(log, { parentCid: comment.cid, publicKey: comment.communityPublicKey })(
        "repliesPagesStore.addRepliesPageCommentsToStore",
        { commentCid: comment.cid, commentCount: flattenedComments.length },
      );
    },
  }),
);

// set clients states on comments store so the frontend can display it, dont persist in db because a reload cancels updating
const onCommentRepliesClientsStateChange = (commentCid: string) => {
  const project = (
    clientState: string,
    clientType: string,
    sortType: string,
    clientUrl: string,
    retiring?: { state: string },
  ): (() => void) | undefined => {
    const client = { state: clientState };
    commentsStore.setState((state: CommentsState) => {
      // make sure not undefined, sometimes happens in e2e tests
      if (!state.comments[commentCid]) {
        return {};
      }
      const comment = { ...state.comments[commentCid] };
      // Another account may now own the same projection.
      if (retiring && comment.replies?.clients?.[clientType]?.[sortType]?.[clientUrl] !== retiring)
        return state;
      comment.replies = { ...comment.replies };
      comment.replies.clients = { ...comment.replies.clients };
      comment.replies.clients[clientType] = { ...comment.replies.clients[clientType] };
      comment.replies.clients[clientType][sortType] = {
        ...comment.replies.clients[clientType][sortType],
      };
      comment.replies.clients[clientType][sortType][clientUrl] = client;
      return { comments: { ...state.comments, [commentCid]: comment } };
    });
    if (clientState !== "stopped") {
      return () => project("stopped", clientType, sortType, clientUrl, client);
    }
  };
  return project;
};

// cache pkc.createComment per account because sometimes it's slow, recreated when the account's pkc
// client changes, so page fetches don't keep using a replaced client
type PageFetchComment = { instance: any; subscriptions: Map<object, () => void> };
const fetchPageComments = new Map<
  string,
  { pkc: any; comments: Map<string, PageFetchComment>; off: () => void }
>();
const clearPageComments = (accountId: string) => {
  const cache = fetchPageComments.get(accountId);
  if (!cache) return;
  fetchPageComments.delete(accountId);
  cache.off();
  for (const { subscriptions } of cache.comments.values()) {
    for (const unsubscribe of subscriptions.values()) unsubscribe();
  }
};

const getPageFetchComment = async (comment: Comment, account: Account) => {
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
  if (cached) return cached.instance;
  const instance = await account.pkc.createComment({
    cid: comment.cid,
    postCid: comment.postCid,
    communityAddress: comment.communityAddress,
    depth: comment.depth,
  });
  // A concurrent page read may have populated or retired the cache during createComment.
  if (fetchPageComments.get(account.id) === cache) {
    const stored = cache.comments.get(comment.cid);
    if (stored) return stored.instance;
    const subscriptions = new Map<object, () => void>();
    cache.comments.set(comment.cid, { instance, subscriptions });
    utils.pageClientsOnStateChange(
      instance.replies?.clients,
      onCommentRepliesClientsStateChange(comment.cid),
      subscriptions,
    );
  }
  return instance;
};
// the page fetches in progress per account and page cid, with the pkc client each uses. A new fetch
// waits for one with the same client, or with another client until that one fails, so a replaced
// client doesn't wait for the old client's retries
type PendingPageFetch = { pkc: any; failed: boolean };
let fetchPagePending: { [key: string]: PendingPageFetch[] | undefined } = {};
const pageFetchIsPending = (key: string, pkc: any) =>
  Boolean(fetchPagePending[key]?.some((fetch) => fetch.pkc === pkc || !fetch.failed));
// a page fetch stops retrying with its pkc client once its account was deleted, or setAccount gave
// the account another client. An account the accounts store didn't hold when the fetch started
// keeps retrying
const getShouldRetryPageFetch = (account: Account) => {
  const accountWasStored = Boolean(accountsStore.getState().accounts?.[account.id]);
  return () => {
    if (isClientRetired(account.pkc)) return false;
    const storedAccount = accountsStore.getState().accounts?.[account.id];
    return storedAccount ? storedAccount.pkc === account.pkc : !accountWasStored;
  };
};
// When setAccount changes the protocol options, continue with the same account's new client
// unless another fetch of the page already uses it.
const getAccountWithNewPkc = (
  account: Account,
  pendingKey: string,
  pendingFetch?: PendingPageFetch,
): Account | undefined => {
  const storedAccount = accountsStore.getState().accounts?.[account.id];
  if (
    !storedAccount ||
    storedAccount.pkc === account.pkc ||
    fetchPagePending[pendingKey]?.some(
      (fetch) => fetch !== pendingFetch && fetch.pkc === storedAccount.pkc,
    )
  ) {
    return;
  }
  return storedAccount;
};
const fetchPage = async (
  pageCid: string,
  comment: Comment,
  account: Account,
  pendingFetch?: PendingPageFetch,
): Promise<RepliesPage> => {
  const shouldRetry = getShouldRetryPageFetch(account);
  // replies page is cached
  const cachedRepliesPage = await repliesPagesDatabase.getItem(pageCid);
  if (cachedRepliesPage) {
    return cachedRepliesPage;
  }
  const onError = (error: any) => {
    if (pendingFetch) {
      pendingFetch.failed = true;
    }
    withLogTags(log, { parentCid: comment.cid, publicKey: comment.communityPublicKey }).error(
      `repliesPagesStore comment '${comment.cid}' failed comment.replies.getPage page cid '${pageCid}':`,
      { errorCode: getLogErrorCode(error) },
    );
  };
  let fetchedRepliesPage: RepliesPage;
  try {
    if (isClientRetired(account.pkc)) throw Error("Replies page client retired");
    const instance = await withClient(account.pkc, () => getPageFetchComment(comment, account));
    if (isClientRetired(account.pkc)) throw Error("Replies page client retired");
    fetchedRepliesPage = await utils.retryInfinity(
      () => withClient(account.pkc, () => instance.replies.getPage({ cid: pageCid })),
      { onError, shouldRetry },
    );
  } catch (error) {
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
  await repliesPagesDatabase.setItem(pageCid, utils.clone(fetchedRepliesPage));
  return fetchedRepliesPage;
};

/**
 * Util function to get all pages in the store for a
 * specific comment+sortType using `RepliesPage.nextCid`
 */
export const getRepliesPages = (
  comment: Comment,
  sortType: string | undefined,
  repliesPages: RepliesPages,
) => {
  assert(
    repliesPages && typeof repliesPages === "object",
    `getRepliesPages repliesPages '${repliesPages}' invalid`,
  );
  const pages: RepliesPage[] = [];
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
    const nextCid = pages[pages.length - 1]?.nextCid;
    const repliesPage = nextCid && repliesPages[nextCid];
    if (!repliesPage) {
      return pages;
    }
    pages.push(repliesPage);
  }
};

export const getRepliesFirstPageCid = (comment: Comment, sortType?: string) => {
  assert(comment?.cid, `getRepliesFirstPageCid comment '${comment}' invalid`);
  assert(
    sortType === undefined || (typeof sortType === "string" && sortType.length > 0),
    `getRepliesFirstPageCid sortType '${sortType}' invalid`,
  );
  // replies served client-side from a complete preloaded page read that page instead of their own
  const pageSortType = getReplyPageSortType(comment, sortType);
  if (!pageSortType) {
    return;
  }
  // comment has preloaded replies for sort type
  if (comment.replies?.pages?.[pageSortType]?.comments) {
    return comment.replies?.pages?.[pageSortType]?.nextCid;
  }
  return comment.replies?.pageCids?.[pageSortType];

  // TODO: if a loaded comment doesn't have a first page, it's unclear what we should do
  // should we try to use another sort type by default, like 'best', or should we just ignore it?
};

// reset store in between tests
const originalState = repliesPagesStore.getState();
// async function because some stores have async init
export const resetRepliesPagesStore = async () => {
  fetchPagePending = {};
  for (const accountId of fetchPageComments.keys()) clearPageComments(accountId);
  // destroy all component subscriptions to the store
  repliesPagesStore.destroy();
  // restore original state
  repliesPagesStore.setState(originalState);
};

// reset database and store in between tests
export const resetRepliesPagesDatabaseAndStore = async () => {
  await localForageLru.createInstance({ name: "bitsocialReactHooks-repliesPages" }).clear();
  await resetRepliesPagesStore();
};

export default repliesPagesStore;
