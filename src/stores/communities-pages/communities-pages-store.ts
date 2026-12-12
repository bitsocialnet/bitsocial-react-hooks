import utils from "../../lib/utils";
import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode, withLogTags } from "../../lib/log-tags";
// include communities pages store with feeds for debugging
export const log = Logger({ namespace: "bitsocial-react-hooks:feeds:stores" });
import {
  Community,
  CommunityPage,
  CommunitiesPages,
  Account,
  Comment,
  Comments,
} from "../../types";
import accountsStore from "../accounts";
import { isClientRetired, onClientRetired, withClient } from "../accounts/client-lifecycle";
import communitiesStore, { CommunitiesState } from "../communities";
import localForageLru from "../../lib/localforage-lru";
import createStore from "zustand";
import assert from "../../lib/assert";
import {
  createPkcCommunity,
  getPkcCreateCommunity,
  normalizeCommentCommunityAddress,
} from "../../lib/pkc-compat";
import { getPostPageSortType } from "../../lib/page-sorts";

const communitiesPagesDatabase = localForageLru.createInstance({
  name: "bitsocialReactHooks-communitiesPages",
  size: 500,
});

const getCommunityPageStoreKey = (pageCid: string, pageType: string, accountId?: string) => {
  if (pageType === "modQueue") {
    assert(
      accountId && typeof accountId === "string",
      `getCommunityPageStoreKey accountId '${accountId}' invalid for modQueue`,
    );
    return `${accountId}:${pageCid}`;
  }
  return pageCid;
};

/** Freshness for comparison: max(updatedAt, timestamp, 0). Used to decide add vs replace per CID. Exported for coverage. */
export const getCommentFreshness = (comment: Comment | undefined): number =>
  Math.max(comment?.updatedAt ?? 0, comment?.timestamp ?? 0, 0);

// the page keys stored for each community address, with the page type and account each was
// fetched for, to find the pages a community no longer links to
type StoredCommunityPage = { pageType: string; accountId: string };
let storedCommunityPageKeys: {
  [communityAddress: string]: { [pageStoreKey: string]: StoredCommunityPage };
} = {};

// The page keys community records link to: the first page cids of every sort, followed through the
// stored pages' nextCid. A superset of the chain getCommunityPages walks for one sort.
const getLinkedCommunityPageKeys = (
  communityRecords: Community[],
  communitiesPages: CommunitiesPages,
  pageType: string,
  accountId: string,
) => {
  const linkedPageKeys = new Set<string>();
  for (const communityRecord of communityRecords) {
    const pages = communityRecord?.[pageType];
    const firstPageCids = [
      ...Object.values(pages?.pageCids || {}),
      ...Object.values(pages?.pages || {}).map((page: any) => page?.nextCid),
    ];
    for (let pageCid of firstPageCids) {
      while (typeof pageCid === "string" && pageCid) {
        const pageKey = getCommunityPageStoreKey(pageCid, pageType, accountId);
        if (linkedPageKeys.has(pageKey)) {
          break;
        }
        linkedPageKeys.add(pageKey);
        pageCid = communitiesPages[pageKey]?.nextCid;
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
const removeUnlinkedCommunityPages = (communitiesPages: CommunitiesPages, community: Community) => {
  const storedPageKeys = storedCommunityPageKeys[community.address];
  if (!storedPageKeys) {
    return;
  }
  const communityRecords = [
    community,
    ...Object.values(communitiesStore.getState()?.communities || {}).filter(
      (communityRecord: any) => communityRecord?.address === community.address,
    ),
  ];
  const linkedPageKeys: { [pageTypeAndAccount: string]: Set<string> } = {};
  const unlinkedPageKeys: string[] = [];
  for (const pageKey in storedPageKeys) {
    if (!communitiesPages[pageKey]) {
      // already removed, e.g. by invalidateCommunityPages
      delete storedPageKeys[pageKey];
      continue;
    }
    const { pageType, accountId } = storedPageKeys[pageKey];
    const pageTypeAndAccount = `${pageType}:${accountId}`;
    if (!linkedPageKeys[pageTypeAndAccount]) {
      linkedPageKeys[pageTypeAndAccount] = getLinkedCommunityPageKeys(
        communityRecords,
        communitiesPages,
        pageType,
        accountId,
      );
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

type CommunitiesPagesState = {
  communitiesPages: CommunitiesPages;
  comments: Comments;
  addNextCommunityPageToStore: Function;
  invalidateCommunityPages: Function;
  addCommunityPageCommentsToStore: Function;
};

const communitiesPagesStore = createStore<CommunitiesPagesState>(
  (setState: Function, getState: Function) => ({
    // pages a community no longer links to are dropped when one of its pages is added
    // TODO: eventually clear old comments from memory
    communitiesPages: {},
    comments: {},

    addNextCommunityPageToStore: async (
      community: Community,
      sortType: string | undefined,
      account: Account,
      modQueue?: string[],
    ) => {
      assert(
        community?.address && typeof community?.address === "string",
        `communitiesPagesStore.addNextCommunityPageToStore community '${community}' invalid`,
      );
      assert(
        sortType === undefined || (typeof sortType === "string" && sortType.length > 0),
        `communitiesPagesStore.addNextCommunityPageToStore sortType '${sortType}' invalid`,
      );
      assert(
        typeof getPkcCreateCommunity(account?.pkc) === "function",
        `communitiesPagesStore.addNextCommunityPageToStore account '${account}' invalid`,
      );
      assert(
        !modQueue || Array.isArray(modQueue),
        `communitiesPagesStore.addNextCommunityPageToStore modQueue '${modQueue}' invalid`,
      );

      const communityLog = withLogTags(log, { publicKey: community.publicKey });
      let pageType = "posts";
      if (modQueue?.[0]) {
        // TODO: allow multiple modQueue at once, fow now only use first in array
        // TODO: fix 'sortType' is not accurate variable name when pageType is 'modQueue'
        sortType = modQueue[0];
        pageType = "modQueue";
      }

      // check the preloaded posts on community.posts.pages first, then the community.posts.pageCids
      const communityFirstPageCid = getCommunityFirstPageCid(community, sortType, pageType);
      if (!communityFirstPageCid) {
        communityLog(
          `communitiesPagesStore.addNextCommunityPageToStore community '${community?.address}' sortType '${sortType}' no communityFirstPageCid`,
        );
        return;
      }

      // all communities pages in store
      const { communitiesPages } = getState();
      // only specific pages of the community+sortType
      const communityPages = getCommunityPages(
        community,
        sortType,
        communitiesPages,
        pageType,
        account.id,
      );

      // if no pages exist yet, add the first page
      let pageCidToAdd: string;
      if (!communityPages.length) {
        pageCidToAdd = communityFirstPageCid;
      } else {
        const nextCid = communityPages[communityPages.length - 1]?.nextCid;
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
      if (
        communitiesPages[pageStoreKeyToAdd] ||
        pageFetchIsPending(pageStoreKeyToAdd, account.pkc)
      ) {
        return;
      }

      const pendingFetch: PendingPageFetch = { pkc: account.pkc, failed: false };
      fetchPagePending[pageStoreKeyToAdd] = [
        ...(fetchPagePending[pageStoreKeyToAdd] || []),
        pendingFetch,
      ];
      let page: CommunityPage;
      try {
        page = await fetchPage(pageCidToAdd, community, account, pageType, pendingFetch);
        communityLog.trace(
          "communitiesPagesStore.addNextCommunityPageToStore community.posts.getPage",
          {
            pageCid: pageCidToAdd,
            communityAddress: community.address,
          },
        );
      } catch (e) {
        throw e;
      } finally {
        fetchPagePending[pageStoreKeyToAdd] = fetchPagePending[pageStoreKeyToAdd]?.filter(
          (fetch) => fetch !== pendingFetch,
        );
      }

      // find new comments in the page
      const flattenedComments = utils.flattenCommentsPages(page);
      const { comments } = getState();
      let hasNewComments = false;
      const newComments: Comments = {};
      if (pageType !== "modQueue") {
        for (const comment of flattenedComments) {
          const normalizedComment = normalizeCommentCommunityAddress(comment) as Comment;
          const existing = comments[normalizedComment.cid];
          if (
            normalizedComment.cid &&
            (!existing || getCommentFreshness(normalizedComment) > getCommentFreshness(existing))
          ) {
            // don't clone the comment to save memory, comments remain a pointer to the page object
            newComments[normalizedComment.cid] = normalizedComment;
            hasNewComments = true;
          }
        }
      }

      storedCommunityPageKeys[community.address] = {
        ...storedCommunityPageKeys[community.address],
        [pageStoreKeyToAdd]: { pageType, accountId: account.id },
      };
      setState(({ communitiesPages, comments }: any) => {
        const nextCommunitiesPages = { ...communitiesPages, [pageStoreKeyToAdd]: page };
        removeUnlinkedCommunityPages(nextCommunitiesPages, community);
        const newState: any = { communitiesPages: nextCommunitiesPages };
        if (hasNewComments) {
          newState.comments = { ...comments, ...newComments };
        }
        return newState;
      });
      communityLog("communitiesPagesStore.addNextCommunityPageToStore", {
        pageCid: pageCidToAdd,
        communityAddress: community.address,
        sortType,
        commentCount: page.comments?.length,
      });

      // when publishing a comment, you don't yet know its CID
      // so when a new comment is fetched, check to see if it's your own
      // comment, and if yes, add the CID to your account comments database
      for (const comment of flattenedComments) {
        accountsStore
          .getState()
          .accountsActionsInternal.addCidToAccountComment(
            normalizeCommentCommunityAddress(comment) as Comment,
          )
          .catch((error: unknown) =>
            withLogTags(log, {
              publicKey: community.publicKey,
              cid: comment.cid,
              parentCid: comment.parentCid,
            }).error(
              "communitiesPagesStore.addNextCommunityPageToStore addCidToAccountComment error",
              { commentCid: comment.cid, errorCode: getLogErrorCode(error) },
            ),
          );
      }
    },

    invalidateCommunityPages: async (
      community: Community,
      sortType: string | undefined,
      modQueue?: string[],
      accountId?: string,
    ) => {
      assert(
        community?.address && typeof community?.address === "string",
        `communitiesPagesStore.invalidateCommunityPages community '${community}' invalid`,
      );
      assert(
        sortType === undefined || (typeof sortType === "string" && sortType.length > 0),
        `communitiesPagesStore.invalidateCommunityPages sortType '${sortType}' invalid`,
      );
      assert(
        !modQueue || Array.isArray(modQueue),
        `communitiesPagesStore.invalidateCommunityPages modQueue '${modQueue}' invalid`,
      );

      let pageType = "posts";
      if (modQueue?.[0]) {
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
      const pageKeysToInvalidate = new Set<string>([firstPageKey]);
      let nextPageCid = communitiesPages[firstPageKey]?.nextCid;
      while (nextPageCid) {
        const nextPageKey = getCommunityPageStoreKey(nextPageCid, pageType, accountId);
        pageKeysToInvalidate.add(nextPageKey);
        nextPageCid = communitiesPages[nextPageKey]?.nextCid;
      }

      await Promise.all(
        [...pageKeysToInvalidate].map((pageKey) => communitiesPagesDatabase.removeItem(pageKey)),
      );

      setState(({ communitiesPages }: any) => {
        const nextCommunitiesPages = { ...communitiesPages };
        for (const pageKey of pageKeysToInvalidate) {
          delete nextCommunitiesPages[pageKey];
        }
        return { communitiesPages: nextCommunitiesPages };
      });
    },

    // communities contain preloaded pages, those page comments must be added separately
    addCommunityPageCommentsToStore: (community: Community) => {
      if (!community.posts?.pages) {
        return;
      }

      // find new comments in the page
      const flattenedComments = utils.flattenCommentsPages(community.posts.pages);
      const { comments } = getState();
      let hasNewComments = false;
      const newComments: Comments = {};
      for (const comment of flattenedComments) {
        const existing = comments[comment.cid];
        if (
          comment.cid &&
          (!existing || getCommentFreshness(comment) > getCommentFreshness(existing))
        ) {
          // don't clone the comment to save memory, comments remain a pointer to the page object
          newComments[comment.cid] = comment;
          hasNewComments = true;
        }
      }

      if (!hasNewComments) {
        return;
      }

      setState(({ comments }: any) => {
        return { comments: { ...comments, ...newComments } };
      });
      withLogTags(log, { publicKey: community?.publicKey })(
        "communitiesPagesStore.addCommunityPageCommentsToStore",
        { communityAddress: community.address, commentCount: flattenedComments.length },
      );
    },
  }),
);

// set clients states on communities store so the frontend can display it, dont persist in db because a reload cancels updating
const onCommunityPageClientStateChange = (community: Community, pageType: string) => {
  // A named community can be stored under its name or the key used to look it up.
  const { address, publicKey } = community;
  const keys = new Set([address, publicKey, community.anchor?.publicKey]);
  const project = (
    clientState: string,
    clientType: string,
    sortType: string,
    clientUrl: string,
    retiring?: { state: string },
  ): (() => void) | undefined => {
    const projection = { state: clientState };
    communitiesStore.setState((state: CommunitiesState) => {
      let communities = state.communities;
      for (const key of keys) {
        const stored = key && communities[key];
        if (
          !stored ||
          stored.address !== address ||
          (stored.publicKey && publicKey && publicKey !== stored.publicKey)
        )
          continue;
        const pages = stored[pageType];
        const clients = pages?.clients;
        // Another account or replacement client can own the same sort and URL.
        if (retiring && clients?.[clientType]?.[sortType]?.[clientUrl] !== retiring) continue;
        if (communities === state.communities) communities = { ...communities };
        communities[key] = {
          ...stored,
          [pageType]: {
            ...pages,
            clients: {
              ...clients,
              [clientType]: {
                ...clients?.[clientType],
                [sortType]: {
                  ...clients?.[clientType]?.[sortType],
                  [clientUrl]: projection,
                },
              },
            },
          },
        };
      }
      return communities === state.communities ? state : { communities };
    });
    if (clientState !== "stopped") {
      return () => project("stopped", clientType, sortType, clientUrl, projection);
    }
  };
  return project;
};

type PageFetchCommunity = {
  recordId: unknown;
  publicKey?: string;
  instance: Promise<Community>;
  subscriptions: Map<object, () => void>;
};
const fetchPageCommunities = new Map<
  string,
  { pkc: any; communities: Map<string, PageFetchCommunity>; off: () => void }
>();

const clearPageClientListeners = (entry: PageFetchCommunity) => {
  for (const unsubscribe of entry.subscriptions.values()) unsubscribe();
  entry.subscriptions.clear();
};

const clearPageCommunities = (accountId: string) => {
  const cache = fetchPageCommunities.get(accountId);
  if (!cache) return;
  fetchPageCommunities.delete(accountId);
  cache.off();
  cache.communities.forEach(clearPageClientListeners);
};

const getPageCommunityRecord = (community: Community) =>
  community.raw?.communityIpfs ?? community.raw?.localCommunity;

// A retry can start with just a ref and receive the full record while the page is still pending.
const getPageCommunitySnapshot = (community: Community) => {
  if (getPageCommunityRecord(community)) return community;
  const stored = communitiesStore.getState().communities;
  for (const key of [community.address, community.publicKey]) {
    const candidate = key && stored[key];
    if (
      candidate?.address === community.address &&
      (!community.publicKey || community.publicKey === candidate.publicKey) &&
      getPageCommunityRecord(candidate)
    )
      return candidate;
  }
  return community;
};

const getPageFetchCommunity = (community: Community, account: Account) => {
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
  const recordId = record && (community.updateCid ?? community.signature?.signature ?? record);
  const cached = communities.get(community.address);
  if (
    cached &&
    (!record || recordId === cached.recordId) &&
    (!community.publicKey || community.publicKey === cached.publicKey)
  )
    return cached;
  if (cached) clearPageClientListeners(cached);

  // A cloned record gives pkc-js the IPNS topic, page CIDs and custom sorts on a cold start.
  // Partial records can still identify a named community by its public key.
  // pkc-js computes address as name || publicKey and recognizes a name by its dot.
  const addressIsName = community.address.includes(".");
  const name =
    (typeof community.name === "string" && community.name) ||
    (addressIsName ? community.address : undefined);
  const publicKey =
    (typeof community.publicKey === "string" && community.publicKey) ||
    (addressIsName ? undefined : community.address);
  const lookup = { ...(name && { name }), ...(publicKey && { publicKey }) };
  const createInstance = async () => {
    if (record) {
      try {
        const options = utils.clone(community);
        delete options.fetchedAt;
        const instance = await createPkcCommunity(account.pkc, options);
        // A daemon can return an uninitialized local instance when given another account's remote snapshot.
        if (instance.address || !Object.keys(account.pkc.clients?.pkcRpcClients || {}).length)
          return instance;
      } catch (error) {
        // Older cached records can contain embedded pages the current client cannot hydrate.
        withLogTags(log, { publicKey }).trace("failed to hydrate community for page fetch", {
          errorCode: getLogErrorCode(error),
        });
      }
    }
    return createPkcCommunity(account.pkc, lookup);
  };
  const entry: PageFetchCommunity = {
    recordId,
    publicKey: community.publicKey,
    instance: withClient(account.pkc, createInstance).catch((error) => {
      if (communities.get(community.address) === entry) communities.delete(community.address);
      throw error;
    }),
    subscriptions: new Map(),
  };
  communities.set(community.address, entry);
  return entry;
};

// the page fetches in progress per page store key, with the pkc client each uses. A new fetch waits
// for one with the same client, or with another client until that one fails, so an account's
// failing or replaced client doesn't keep the page from other clients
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
  community: Community,
  account: Account,
  pageType: string,
  pendingFetch?: PendingPageFetch,
): Promise<CommunityPage> => {
  const communityAddress = community.address;
  const shouldRetry = getShouldRetryPageFetch(account);
  // community page is cached
  const pageStoreKey = getCommunityPageStoreKey(pageCid, pageType, account.id);
  const cachedCommunityPage = await communitiesPagesDatabase.getItem(pageStoreKey);
  if (cachedCommunityPage) {
    return cachedCommunityPage;
  }
  let fetchedCommunityPage: CommunityPage;
  try {
    // The account may have changed while reading the database or hydrating the community.
    if (isClientRetired(account.pkc)) throw Error("Community page client retired");
    let snapshot = getPageCommunitySnapshot(community);
    let entry = getPageFetchCommunity(snapshot, account);
    let pages = (await entry.instance)[pageType];
    if (isClientRetired(account.pkc)) throw Error("Community page client retired");
    const fetchWithCurrentRecord = async () => {
      // A second request for this CID is deduplicated while the failed attempt is retrying.
      if (!getPageCommunityRecord(snapshot)) {
        const stored = getPageCommunitySnapshot(community);
        if (getPageCommunityRecord(stored)) {
          entry = getPageFetchCommunity(stored, account);
          pages = (await entry.instance)[pageType];
          snapshot = stored;
        }
      }
      const onStateChange = onCommunityPageClientStateChange(snapshot, pageType);
      const subscribe = () => {
        if (fetchPageCommunities.get(account.id)?.communities.get(communityAddress) === entry) {
          utils.pageClientsOnStateChange(pages?.clients, onStateChange, entry.subscriptions);
        }
      };
      subscribe();
      const result = pages.getPage({ cid: pageCid });
      subscribe(); // pkc-js allocates some sort clients as the fetch starts
      return result;
    };

    const onError = (error: any) => {
      if (pendingFetch) {
        pendingFetch.failed = true;
      }
      withLogTags(log, { publicKey: community?.publicKey }).error(
        `communitiesPagesStore community '${communityAddress}' failed community.posts.getPage page cid '${pageCid}':`,
        { errorCode: getLogErrorCode(error) },
      );
    };
    fetchedCommunityPage = await utils.retryInfinity(
      () => withClient(account.pkc, fetchWithCurrentRecord),
      {
        onError,
        shouldRetry,
      },
    );
  } catch (error) {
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
  await communitiesPagesDatabase.setItem(pageStoreKey, utils.clone(fetchedCommunityPage));
  return fetchedCommunityPage;
};

/**
 * Util function to get all pages in the store for a
 * specific community+sortType using `CommunityPage.nextCid`
 */
export const getCommunityPages = (
  community: Community,
  sortType: string | undefined,
  communitiesPages: CommunitiesPages,
  pageType: string,
  accountId?: string,
) => {
  assert(
    communitiesPages && typeof communitiesPages === "object",
    `getCommunityPages communitiesPages '${communitiesPages}' invalid`,
  );
  const pages: CommunityPage[] = [];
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
    const nextCid = pages[pages.length - 1]?.nextCid;
    const nextPageKey = nextCid && getCommunityPageStoreKey(nextCid, pageType, accountId);
    const communityPage = nextPageKey && communitiesPages[nextPageKey];
    if (!communityPage) {
      return pages;
    }
    pages.push(communityPage);
  }
};

export const getCommunityFirstPageCid = (
  community: Community,
  sortType: string | undefined,
  pageType = "posts",
) => {
  assert(
    community && typeof community === "object",
    `getCommunityFirstPageCid community '${community}' invalid`,
  );
  assert(
    sortType === undefined || (typeof sortType === "string" && sortType.length > 0),
    `getCommunityFirstPageCid sortType '${sortType}' invalid`,
  );
  // posts served client-side from a complete preloaded page read that page instead of their own
  const pageSortType = pageType === "posts" ? getPostPageSortType(community, sortType) : sortType;
  if (!pageSortType) {
    return;
  }
  // community has preloaded posts for sort type
  if (community[pageType]?.pages?.[pageSortType]?.comments) {
    return community[pageType]?.pages?.[pageSortType]?.nextCid;
  }
  return community[pageType]?.pageCids?.[pageSortType];

  // TODO: if a loaded community doesn't have a first page, it's unclear what we should do
  // should we try to use another sort type by default, like 'hot', or should we just ignore it?
};

// reset store in between tests
const originalState = communitiesPagesStore.getState();
// async function because some stores have async init
export const resetCommunitiesPagesStore = async () => {
  fetchPagePending = {};
  storedCommunityPageKeys = {};
  for (const accountId of fetchPageCommunities.keys()) clearPageCommunities(accountId);
  // destroy all component subscriptions to the store
  communitiesPagesStore.destroy();
  // restore original state
  communitiesPagesStore.setState(originalState);
};

// reset database and store in between tests
export const resetCommunitiesPagesDatabaseAndStore = async () => {
  await localForageLru.createInstance({ name: "bitsocialReactHooks-communitiesPages" }).clear();
  await resetCommunitiesPagesStore();
};

export default communitiesPagesStore;
