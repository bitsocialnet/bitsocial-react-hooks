import {
  createTimeWindowCounters,
  getFilteredSortedFeeds,
  getLoadedFeeds,
  addAccountsComments,
  getBufferedFeedsWithoutLoadedFeeds,
  getUpdatedFeeds,
  getFeedsCommunitiesFirstPageCids,
  getFeedsCommunitiesPostsPagesFirstUpdatedAts,
  getFeedsCommunities,
  feedsCommunitiesChanged,
  getAccountsBlockedAddresses,
  accountsBlockedAddressesChanged,
  accountsBlockedCidsChanged,
  feedsHaveChangedBlockedAddresses,
  feedsHaveChangedBlockedCids,
  getAccountsBlockedCids,
  getFeedsCommunitiesPostCounts,
  getFeedsHaveMore,
  getFeedsCommunityKeysWithMore,
  getFeedsCommunityKeysWithUnavailableSort,
} from "./utils";
import accountsStore from "../accounts";
import { commentIsValid } from "../../lib/utils";
import { setOnlineStatus } from "../../lib/online-status";

const mockAccountId = "mock-account-id";

const toCommunities = (communityKeys: string[]) =>
  communityKeys.map((communityKey) => ({ address: communityKey }) as any);

const makeMockAccounts = (overrides: any = {}) => ({
  [mockAccountId]: {
    id: mockAccountId,
    pkc: {},
    blockedAddresses: {},
    blockedCids: {},
    ...overrides,
  },
});

describe("feeds utils", () => {
  let accountsGetState: typeof accountsStore.getState;

  beforeAll(() => {
    accountsGetState = accountsStore.getState;
  });

  afterAll(() => {
    // @ts-ignore
    accountsStore.getState = accountsGetState;
  });

  describe("alternative time windows", () => {
    const now = Math.floor(Date.now() / 1000);
    const post = (cid: string, extra = {}) => ({
      cid,
      communityAddress: "a",
      timestamp: now - 600,
      ...extra,
    });
    const count = (communities: any, pages = {}, options = {}, account = {}, freshest = {}) => {
      const counters = createTimeWindowCounters([{ feedName: "feed", windows: [60, Infinity] }]);
      const feeds = getFilteredSortedFeeds(
        {
          feed: {
            communities: toCommunities(Object.keys(communities)),
            accountId: mockAccountId,
            newerThan: 1,
            ...options,
          },
        },
        communities,
        pages,
        makeMockAccounts(account),
        freshest,
        counters,
      );
      const { complete, windows } = counters.get("feed")!;
      return {
        complete,
        posts: feeds.feed,
        counts: [...windows.values()].map(({ postCount, communities }) => [
          postCount,
          communities.size,
        ]),
      };
    };

    test("counts distinct CIDs and communities after active sort, aliases, pins, blocks and filter", () => {
      const comments = [
        post("first"),
        post("second", { communityAddress: "key" }),
        post("blocked"),
        post("author", { author: { publicKey: "muted" } }),
        post("filtered"),
        post("pinned", { pinned: true }),
      ];
      const a = {
        publicKey: "key",
        name: "a",
        updatedAt: now,
        posts: { pages: { active: { comments } } },
      };
      const options = {
        sortType: "active",
        communities: [{ name: "a" }, { publicKey: "key" }, { name: "blocked-community" }],
        filter: { filter: (post: any) => post.cid !== "filtered", key: "filter" },
      };
      const account = {
        blockedCids: { blocked: true },
        blockedAddresses: { muted: true, "blocked-community": true },
      };
      const freshest = { first: post("first", { updatedAt: now, lastReplyTimestamp: now - 10 }) };
      const result = count({ a, key: a }, {}, options, account, freshest);
      expect(result).toEqual({
        complete: true,
        posts: [],
        counts: [
          [1, 1],
          [2, 1],
        ],
      });
      expect(
        count({ a, key: a }, {}, { ...options, includeBlockedCids: true }, account, freshest)
          .counts,
      ).toEqual([
        [1, 1],
        [3, 1],
      ]);
    });

    test("keeps known counts partial until the last linked page arrives", () => {
      const a = {
        address: "a",
        updatedAt: now,
        posts: { pages: { new: { comments: [post("first")], nextCid: "page" } } },
      };
      const pages = { page: { comments: [post("second")], nextCid: "last" } };
      expect(count({ a })).toMatchObject({
        complete: false,
        counts: [
          [0, 0],
          [1, 1],
        ],
      });
      expect(count({ a }, pages)).toMatchObject({
        complete: false,
        counts: [
          [0, 0],
          [2, 1],
        ],
      });
      expect(count({ a }, { ...pages, last: { comments: [post("last")] } })).toMatchObject({
        complete: true,
        counts: [
          [0, 0],
          [3, 1],
        ],
      });
    });

    test("each default sort uses the same time for counting and expanding with mixed sources", () => {
      const bumped = post("bumped", { lastReplyTimestamp: now - 10 });
      const a = {
        address: "a",
        updatedAt: now,
        posts: { pages: { active: { comments: [bumped] } } },
      };
      const empty = { address: "empty", updatedAt: now };
      const b = {
        address: "b",
        updatedAt: now,
        posts: {
          pages: {
            new: {
              comments: [post("created", { communityAddress: "b", lastReplyTimestamp: now - 10 })],
            },
          },
        },
      };
      for (const communities of [{ a }, { a, empty }, { a, b }]) {
        const result = count(communities, {}, { newerThan: 60 });
        expect(result.complete).toBe(true);
        expect(result.counts[0]).toEqual([1, 1]);
        expect(result.posts.map((p: any) => p.cid)).toEqual(["bumped"]);
      }
    });

    test("counts only the selected account's queue pages when a public sort shares its name", () => {
      const pending = (cid: string) => post(cid, { pendingApproval: true });
      const a = {
        address: "a",
        updatedAt: now,
        posts: {
          pages: {
            pendingApproval: {
              comments: [pending("public"), { ...pending("wrong"), communityAddress: "elsewhere" }],
            },
          },
        },
        modQueue: { pageCids: { pendingApproval: "queue" } },
      };
      const pages = { "other:queue": { comments: [pending("other")] } };
      const options = { modQueue: ["pendingApproval"] };
      expect(count({ a }, pages, options)).toMatchObject({
        complete: false,
        counts: [
          [0, 0],
          [0, 0],
        ],
      });
      const mine = { [`${mockAccountId}:queue`]: { comments: [pending("mine")] } };
      expect(count({ a }, { ...pages, ...mine }, options)).toMatchObject({
        complete: true,
        counts: [
          [0, 0],
          [1, 1],
        ],
      });
    });

    test("distinguishes an empty page from missing, expired or unavailable data", () => {
      const a = { address: "a", updatedAt: now, posts: { pages: { new: { comments: [] } } } };
      expect(count({ a })).toMatchObject({
        complete: true,
        counts: [
          [0, 0],
          [0, 0],
        ],
      });
      expect(count({ a, b: undefined }).complete).toBe(false);
      expect(count({ a: { ...a, updatedAt: undefined } }).complete).toBe(false);
      expect(count({ a: { ...a, fetchedAt: now - 7200 } }).complete).toBe(false);
      const nonempty = { ...a, posts: { pages: { new: { comments: [post("first")] } } } };
      expect(count({ a: nonempty }, {}, { sortType: "unpublished" }).complete).toBe(false);
      const paged = { ...a, posts: { pageCids: { new: "first" } } };
      expect(count({ a: paged }).complete).toBe(false);
    });

    test("a fresh empty community or queue has no remaining pages", () => {
      const a = { address: "a", updatedAt: now };
      expect(count({ a }).complete).toBe(true);
      expect(count({ a }, {}, { modQueue: ["pendingApproval"] }).complete).toBe(true);
      const b = {
        address: "b",
        updatedAt: now,
        posts: { pages: { new: { comments: [post("other", { communityAddress: "b" })] } } },
      };
      expect(count({ a, b })).toMatchObject({
        complete: true,
        counts: [
          [0, 0],
          [1, 1],
        ],
      });
    });
  });

  describe("getFilteredSortedFeeds preloaded-page branches", () => {
    beforeEach(() => {
      // @ts-ignore
      accountsStore.getState = () => ({
        accounts: makeMockAccounts(),
      });
    });

    test("uses preloaded posts when community.posts.pages[sortType].comments exists", () => {
      const feedName = "feed1";
      const preloadedComment = {
        cid: "preloaded-cid",
        communityAddress: "sub1",
        timestamp: 100,
      };
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pages: { new: { comments: [preloadedComment] } },
          },
        },
      };
      const feedsOptions = {
        [feedName]: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, makeMockAccounts());
      expect(feeds[feedName]).toContainEqual(expect.objectContaining({ cid: "preloaded-cid" }));
    });

    test("returns undefined preloaded when pageCids present (hasPageCids), uses communitiesPages", () => {
      const pageCid = "page-cid-1";
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pageCids: { new: pageCid },
            pages: { new: { comments: [{ cid: "c1", communityAddress: "sub1" }] } },
          },
        },
      };
      const communitiesPages = {
        [pageCid]: {
          comments: [{ cid: "c1", communityAddress: "sub1", timestamp: 1 }],
          nextCid: undefined,
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(
        feedsOptions,
        communities,
        communitiesPages,
        makeMockAccounts(),
      );
      expect(feeds.feed1).toBeDefined();
      expect(feeds.feed1).toContainEqual(
        expect.objectContaining({ cid: "c1", communityAddress: "sub1" }),
      );
    });

    test("skips cache-expired community when navigator.onLine", () => {
      const origOnLine = Object.getOwnPropertyDescriptor(navigator, "onLine");
      Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          fetchedAt: 0,
          posts: {
            pages: { new: { comments: [{ cid: "c1", communityAddress: "sub1", timestamp: 1 }] } },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, makeMockAccounts());
      expect(feeds.feed1).toEqual([]);
      if (origOnLine) Object.defineProperty(navigator, "onLine", origOnLine);
    });

    describe("cache-expired community without a navigator.onLine signal", () => {
      const expiredCommunities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          fetchedAt: 0,
          posts: {
            pages: { new: { comments: [{ cid: "c1", communityAddress: "sub1", timestamp: 1 }] } },
          },
        },
      };
      const feedsOptions = {
        feed1: { communities: toCommunities(["sub1"]), sortType: "new", accountId: mockAccountId },
      };
      const getFeed = () =>
        getFilteredSortedFeeds(feedsOptions, expiredCommunities, {}, makeMockAccounts()).feed1;

      afterEach(() => {
        setOnlineStatus(undefined);
        delete (navigator as any).onLine;
      });

      // React Native's navigator has no onLine: unknown must not read as offline, or a feed is built
      // from hour-old cached posts instead of waiting for the fresh community update
      test("treats a missing navigator.onLine as online and skips the expired cache", () => {
        Object.defineProperty(navigator, "onLine", { value: undefined, configurable: true });
        expect(navigator.onLine).toBeUndefined();
        expect(getFeed()).toEqual([]);
      });

      test("setOnlineStatus(false) uses the expired cache, as a browser does offline", () => {
        Object.defineProperty(navigator, "onLine", { value: undefined, configurable: true });
        setOnlineStatus(false);
        expect(getFeed()).toContainEqual(expect.objectContaining({ cid: "c1" }));
      });

      test("setOnlineStatus overrides navigator.onLine, and undefined goes back to it", () => {
        Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
        setOnlineStatus(false);
        expect(getFeed()).toContainEqual(expect.objectContaining({ cid: "c1" }));
        setOnlineStatus(undefined);
        expect(getFeed()).toEqual([]);
        Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
        expect(getFeed()).toContainEqual(expect.objectContaining({ cid: "c1" }));
        setOnlineStatus(true);
        expect(getFeed()).toEqual([]);
      });
    });

    test("skips community that has not loaded yet", () => {
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1", "sub2"]),
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pages: { new: { comments: [{ cid: "c1", communityAddress: "sub1", timestamp: 1 }] } },
          },
        },
      };
      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, makeMockAccounts());
      expect(feeds.feed1).toContainEqual(
        expect.objectContaining({ cid: "c1", communityAddress: "sub1" }),
      );
    });

    test("breaks communityPages loop on a wrong community but skips legacy records", () => {
      const pageCid = "page-cid-break";
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pageCids: { new: pageCid },
            pages: {},
          },
        },
      };
      const communitiesPages = {
        [pageCid]: {
          comments: [
            {
              cid: "legacy",
              communityAddress: "sub1",
              timestamp: 0,
              raw: { comment: { subplebbitAddress: "sub1" } },
            },
            { cid: "c1", communityAddress: "sub1", timestamp: 1 },
            { cid: "c2", communityAddress: "wrong-sub", timestamp: 2 },
            { cid: "after-mismatch", communityAddress: "sub1", timestamp: 3 },
          ],
          nextCid: undefined,
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(
        feedsOptions,
        communities,
        communitiesPages,
        makeMockAccounts(),
      );
      expect(feeds.feed1).toHaveLength(1);
      expect(feeds.feed1[0].cid).toBe("c1");
    });

    test("breaks preloaded loop on a wrong community but skips legacy records", () => {
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pages: {
              new: {
                comments: [
                  {
                    cid: "legacy",
                    communityAddress: "sub1",
                    timestamp: 0,
                    raw: { comment: { subplebbitAddress: "sub1" } },
                  },
                  { cid: "c1", communityAddress: "sub1", timestamp: 1 },
                  { cid: "c2", communityAddress: "other-sub", timestamp: 2 },
                  { cid: "after-mismatch", communityAddress: "sub1", timestamp: 3 },
                ],
              },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, makeMockAccounts());
      expect(feeds.feed1).toHaveLength(1);
      expect(feeds.feed1[0].cid).toBe("c1");
    });

    test("modQueue excludes page comments that no longer have pendingApproval", () => {
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          modQueue: {
            pageCids: { pendingApproval: "mod-queue-page-cid" },
            pages: {},
          },
        },
      };
      const communitiesPages = {
        [`${mockAccountId}:mod-queue-page-cid`]: {
          comments: [
            {
              cid: "public-cid",
              communityAddress: "sub1",
              timestamp: 1,
            },
            {
              cid: "pending-cid",
              communityAddress: "sub1",
              timestamp: 2,
              pendingApproval: true,
            },
          ],
          nextCid: undefined,
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
          modQueue: ["pendingApproval"],
        },
      };

      const feeds = getFilteredSortedFeeds(
        feedsOptions,
        communities,
        communitiesPages,
        makeMockAccounts(),
      );

      expect(feeds.feed1.map((post: any) => post.cid)).toEqual(["pending-cid"]);
    });

    test("rejects cross-suffix post addresses", () => {
      const communities = {
        "music-posting.bso": {
          address: "music-posting.bso",
          updatedAt: 1,
          posts: {
            pages: {
              new: {
                comments: [
                  { cid: "c1", communityAddress: "music-posting.eth", timestamp: 1 },
                  { cid: "c2", communityAddress: "music-posting.eth", timestamp: 2 },
                ],
              },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["music-posting.bso"]),
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, makeMockAccounts());
      expect(feeds.feed1.map((post: any) => post.cid)).toEqual([]);
    });

    test.each([false, true])(
      "rejects historical posts in preloaded/fetched pages (%s)",
      (fetched) => {
        const historical = {
          cid: "historical-post",
          communityAddress: "board.bso",
          timestamp: 1,
          raw: {
            comment: {
              communityName: "board.eth",
              communityPublicKey: "identity-key",
              timestamp: 1,
              signature: {
                publicKey: "author",
                signedPropertyNames: ["communityName", "communityPublicKey", "timestamp"],
              },
            },
            commentUpdate: { signature: { publicKey: "community-signer" } },
          },
        };
        const community = {
          name: "board.bso",
          publicKey: "identity-key",
          updatedAt: 1,
          signature: { publicKey: "community-signer" },
          posts: fetched
            ? { pageCids: { new: "page" } }
            : { pages: { new: { comments: [historical] } } },
        };
        const feeds = getFilteredSortedFeeds(
          {
            feed1: {
              communities: [{ name: "board.bso" }],
              sortType: "new",
              accountId: mockAccountId,
            },
          },
          { "board.bso": community },
          fetched ? { page: { comments: [historical] } } : {},
          makeMockAccounts(),
        );
        expect(feeds.feed1).toEqual([]);
      },
    );

    test("skips post when community address is blocked", () => {
      const blockedSubAddr = "blocked-sub-addr";
      const communities = {
        [blockedSubAddr]: {
          address: blockedSubAddr,
          updatedAt: 1,
          posts: {
            pages: {
              new: {
                comments: [
                  { cid: "c1", communityAddress: blockedSubAddr, timestamp: 1 },
                  { cid: "c2", communityAddress: blockedSubAddr, timestamp: 2 },
                ],
              },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities([blockedSubAddr]),
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const accounts = makeMockAccounts({
        blockedAddresses: { [blockedSubAddr]: true },
      });
      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, accounts);
      expect(feeds.feed1).toHaveLength(0);
    });

    test("includeBlockedCids keeps blocked cids, not blocked addresses", () => {
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pages: {
              new: {
                comments: [
                  { cid: "c1", communityAddress: "sub1", timestamp: 1 },
                  { cid: "c2", communityAddress: "sub1", timestamp: 2 },
                  {
                    cid: "c3",
                    communityAddress: "sub1",
                    timestamp: 3,
                    author: { address: "blocked-author-addr" },
                  },
                ],
              },
            },
          },
        },
      };
      const feedOptions = {
        communities: toCommunities(["sub1"]),
        sortType: "new",
        accountId: mockAccountId,
      };
      const feedsOptions = {
        default: feedOptions,
        disabled: { ...feedOptions, includeBlockedCids: false },
        enabled: { ...feedOptions, includeBlockedCids: true },
      };
      const accounts = makeMockAccounts({
        blockedCids: { c2: true, c3: true },
        blockedAddresses: { "blocked-author-addr": true },
      });
      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, accounts);
      expect(feeds.default.map((post: any) => post.cid)).toEqual(["c1"]);
      expect(feeds.disabled.map((post: any) => post.cid)).toEqual(["c1"]);
      // c2 is only hidden by its cid, c3 is still hidden by its blocked author
      expect(feeds.enabled.map((post: any) => post.cid)).toEqual(["c2", "c1"]);
    });

    test.each([
      { label: "legacy address", author: { address: "muted.bso" }, block: "muted.bso" },
      {
        label: "unresolved name",
        author: { publicKey: "key", name: "muted.bso" },
        block: "muted.bso",
      },
      {
        label: "rejected name",
        author: { publicKey: "key", name: "muted.bso", nameResolved: false },
        block: "muted.bso",
      },
      {
        label: "verified name",
        author: { publicKey: "key", name: "muted.bso", nameResolved: true },
        block: "muted.bso",
      },
      { label: "signing key", author: { publicKey: "key", name: "other.bso" }, block: "key" },
    ])("applies local feed blocks to the $label", ({ author, block }) => {
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pages: {
              new: {
                comments: [
                  {
                    cid: "c1",
                    communityAddress: "sub1",
                    timestamp: 1,
                    author,
                  },
                  { cid: "c2", communityAddress: "sub1", timestamp: 2 },
                ],
              },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const accounts = makeMockAccounts({
        blockedAddresses: { [block]: true },
      });
      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, accounts);
      expect(feeds.feed1.map((p: any) => p.cid)).not.toContain("c1");
      expect(feeds.feed1.map((p: any) => p.cid)).toContain("c2");
    });

    test("filter function excludes posts when filter returns false", () => {
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pages: {
              new: {
                comments: [
                  { cid: "c1", communityAddress: "sub1", timestamp: 1 },
                  { cid: "c2", communityAddress: "sub1", timestamp: 2 },
                ],
              },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
          filter: { filter: (p: any) => p.cid !== "c2", key: "exclude-c2" },
        },
      };
      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, makeMockAccounts());
      expect(feeds.feed1).toHaveLength(1);
      expect(feeds.feed1[0].cid).toBe("c1");
    });

    describe("pinned placement published by the community", () => {
      const now = Math.floor(Date.now() / 1000);
      const makeCommunity = (address: string, pinnedFirst?: string) => ({
        address,
        updatedAt: 1,
        ...(pinnedFirst === undefined
          ? undefined
          : {
              pageSorts: {
                posts: {
                  hot: { name: "hot", publicOptions: { pinnedFirst } },
                  new: { name: "new", publicOptions: { pinnedFirst } },
                },
              },
            }),
        posts: {
          pages: {
            hot: {
              comments: [
                { cid: `${address}-new`, communityAddress: address, timestamp: now - 10 },
                {
                  cid: `${address}-pinned`,
                  communityAddress: address,
                  timestamp: now - 20,
                  pinned: true,
                },
                { cid: `${address}-old`, communityAddress: address, timestamp: now - 3 * 86400 },
                {
                  cid: `${address}-pinned-old`,
                  communityAddress: address,
                  timestamp: now - 4 * 86400,
                  pinned: true,
                },
              ],
            },
          },
        },
      });
      const getFeed = (communities: any, sortType: string) =>
        getFilteredSortedFeeds(
          {
            feed1: {
              communities: toCommunities(Object.keys(communities)),
              sortType,
              accountId: mockAccountId,
            },
          } as any,
          communities,
          {},
          makeMockAccounts(),
        ).feed1.map((post: any) => post.cid);

      test("puts pinned posts first for a community that publishes no sort options", () => {
        expect(getFeed({ sub1: makeCommunity("sub1") }, "new")).toEqual([
          "sub1-pinned",
          "sub1-pinned-old",
          "sub1-new",
          "sub1-old",
        ]);
        expect(getFeed({ sub1: makeCommunity("sub1", "true") }, "new")).toEqual([
          "sub1-pinned",
          "sub1-pinned-old",
          "sub1-new",
          "sub1-old",
        ]);
      });

      test("ranks pinned posts like any other for a built-in sort with pinnedFirst false", () => {
        expect(getFeed({ sub1: makeCommunity("sub1", "false") }, "new")).toEqual([
          "sub1-new",
          "sub1-pinned",
          "sub1-old",
          "sub1-pinned-old",
        ]);
      });

      test("windows pinned posts of a client-side timeframe sort only when they are ordinary posts", () => {
        expect(getFeed({ sub1: makeCommunity("sub1") }, "topDay")).toEqual([
          "sub1-pinned",
          "sub1-pinned-old",
          "sub1-new",
        ]);
        // the community published nothing about topDay, so it follows the hot page it is read from
        expect(getFeed({ sub1: makeCommunity("sub1", "false") }, "topDay")).toEqual([
          "sub1-new",
          "sub1-pinned",
        ]);
      });

      test("a feed over several communities only leaves out the pinned posts a community puts first", () => {
        expect(
          getFeed({ sub1: makeCommunity("sub1"), sub2: makeCommunity("sub2", "false") }, "new"),
        ).toEqual([
          "sub1-new",
          "sub2-new",
          "sub2-pinned",
          "sub1-old",
          "sub2-old",
          "sub2-pinned-old",
        ]);
      });
    });

    test("skips pinned post when feed has multiple communities", () => {
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pages: {
              new: {
                comments: [
                  { cid: "c1", communityAddress: "sub1", timestamp: 1, pinned: true },
                  { cid: "c2", communityAddress: "sub1", timestamp: 2 },
                ],
              },
            },
          },
        },
        sub2: {
          address: "sub2",
          updatedAt: 1,
          posts: {
            pages: {
              new: {
                comments: [{ cid: "c3", communityAddress: "sub2", timestamp: 3 }],
              },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1", "sub2"]),
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, makeMockAccounts());
      expect(feeds.feed1.map((p: any) => p.cid)).not.toContain("c1");
      expect(feeds.feed1.map((p: any) => p.cid)).toContain("c2");
      expect(feeds.feed1.map((p: any) => p.cid)).toContain("c3");
    });

    test("getPreloadedPosts returns undefined when hasPageCids but no preloaded for sortType", () => {
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pageCids: { new: "page-cid-1" },
            pages: {},
          },
        },
      };
      const communitiesPages = {
        "page-cid-1": {
          comments: [{ cid: "c1", communityAddress: "sub1", timestamp: 1 }],
          nextCid: undefined,
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(
        feedsOptions,
        communities,
        communitiesPages,
        makeMockAccounts(),
      );
      expect(feeds.feed1).toContainEqual(
        expect.objectContaining({ cid: "c1", communityAddress: "sub1" }),
      );
    });

    test("getPreloadedPosts returns undefined when pages exist but pages[0].comments is empty", () => {
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pages: {
              otherSort: { comments: [], nextCid: undefined },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, makeMockAccounts());
      expect(feeds.feed1).toEqual([]);
    });

    test("sorts a complete preloaded page client-side for a standard sort", () => {
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pages: {
              hot: {
                comments: [
                  { cid: "newer-post", communityAddress: "sub1", timestamp: 200 },
                  {
                    cid: "bumped-post",
                    communityAddress: "sub1",
                    timestamp: 100,
                    lastReplyTimestamp: 300,
                  },
                ],
              },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "active",
          accountId: mockAccountId,
        },
        feed2: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, makeMockAccounts());
      expect(feeds.feed1.map((post: any) => post.cid)).toEqual(["bumped-post", "newer-post"]);
      expect(feeds.feed2.map((post: any) => post.cid)).toEqual(["newer-post", "bumped-post"]);
      expect(
        getFeedsHaveMore(
          feedsOptions,
          { feed1: [], feed2: [] },
          communities,
          {},
          makeMockAccounts(),
        ),
      ).toEqual({ feed1: false, feed2: false });
    });

    test("does not substitute a preloaded page for a custom sort", () => {
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pages: {
              hot: {
                comments: [{ cid: "fallback-cid", communityAddress: "sub1", timestamp: 1 }],
              },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "customSort",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, makeMockAccounts());
      expect(feeds.feed1).toEqual([]);
      expect(
        getFeedsHaveMore(feedsOptions, { feed1: [] }, communities, {}, makeMockAccounts()),
      ).toEqual({
        feed1: false,
      });
    });

    test("applies the time window when computing a timeframe sort from the preloaded page", () => {
      const now = Math.floor(Date.now() / 1000);
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pages: {
              hot: {
                comments: [
                  {
                    cid: "old-top",
                    communityAddress: "sub1",
                    timestamp: now - 2 * 86400,
                    upvoteCount: 50,
                    downvoteCount: 0,
                  },
                  {
                    cid: "recent",
                    communityAddress: "sub1",
                    timestamp: now - 60,
                    upvoteCount: 1,
                    downvoteCount: 0,
                  },
                  {
                    cid: "pinned-old",
                    communityAddress: "sub1",
                    timestamp: now - 3 * 86400,
                    upvoteCount: 0,
                    downvoteCount: 0,
                    pinned: true,
                  },
                  {
                    cid: "pinned-later",
                    communityAddress: "sub1",
                    timestamp: now - 4 * 86400,
                    updatedAt: now - 4 * 86400,
                    upvoteCount: 0,
                    downvoteCount: 0,
                  },
                ],
              },
            },
          },
        },
      };
      // the fresher cached version of the old post was pinned after the page was published
      const freshestComments = {
        "pinned-later": {
          cid: "pinned-later",
          communityAddress: "sub1",
          timestamp: now - 4 * 86400,
          updatedAt: now,
          upvoteCount: 0,
          downvoteCount: 0,
          pinned: true,
        },
      };
      const feedsOptions = {
        topDay: {
          communities: toCommunities(["sub1"]),
          sortType: "topDay",
          accountId: mockAccountId,
        },
        topAll: {
          communities: toCommunities(["sub1"]),
          sortType: "topAll",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(
        feedsOptions,
        communities,
        {},
        makeMockAccounts(),
        freshestComments as any,
      );
      expect(feeds.topDay.map((post: any) => post.cid)).toEqual([
        "pinned-old",
        "pinned-later",
        "recent",
      ]);
      expect(feeds.topAll.map((post: any) => post.cid)).toEqual([
        "pinned-old",
        "pinned-later",
        "old-top",
        "recent",
      ]);
    });

    test("uses the resolved default active sort when filtering by time", () => {
      const now = Math.floor(Date.now() / 1000);
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pages: {
              active: {
                comments: [
                  {
                    cid: "recently-active",
                    communityAddress: "sub1",
                    timestamp: now - 7200,
                    lastReplyTimestamp: now - 60,
                  },
                ],
              },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          accountId: mockAccountId,
          newerThan: 3600,
        },
      };

      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, makeMockAccounts());

      expect(feeds.feed1.map((post: any) => post.cid)).toEqual(["recently-active"]);
    });

    test("preserves published page order when communities have different default sorts", () => {
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          posts: {
            pages: {
              customOne: {
                comments: [{ cid: "first", communityAddress: "sub1", timestamp: 1 }],
              },
            },
          },
        },
        sub2: {
          address: "sub2",
          updatedAt: 1,
          posts: {
            pages: {
              customTwo: {
                comments: [{ cid: "second", communityAddress: "sub2", timestamp: 2 }],
              },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1", "sub2"]),
          accountId: mockAccountId,
        },
      };

      const feeds = getFilteredSortedFeeds(feedsOptions, communities, {}, makeMockAccounts());

      expect(feeds.feed1.map((post: any) => post.cid)).toEqual(["first", "second"]);
    });

    describe("a package published under a built-in sort name", () => {
      // "saged" has the newest reply, but the community's no-bump sort ranks it below "bumped"
      const makeCommunity = (activePageSort: object) => ({
        address: "sub1",
        updatedAt: 1,
        pageSorts: { posts: { active: activePageSort } },
        posts: {
          pages: {
            active: {
              comments: [
                {
                  cid: "bumped",
                  communityAddress: "sub1",
                  timestamp: 10,
                  lastReplyTimestamp: 50,
                },
                { cid: "saged", communityAddress: "sub1", timestamp: 20, lastReplyTimestamp: 90 },
              ],
            },
          },
        },
      });
      const getFeedCids = (communities: any, communityAddresses = ["sub1"]) =>
        getFilteredSortedFeeds(
          {
            feed1: {
              communities: toCommunities(communityAddresses),
              accountId: mockAccountId,
              sortType: "active",
            },
          },
          communities,
          {},
          makeMockAccounts(),
        ).feed1.map((post: any) => post.cid);

      test("keeps the community's page order for a single community", () => {
        const communities = {
          sub1: makeCommunity({ name: "@pkcprotocol/active-page-sort" }),
        };
        expect(getFeedCids(communities)).toEqual(["bumped", "saged"]);
        // a file loaded by path publishes no name
        expect(getFeedCids({ sub1: makeCommunity({}) })).toEqual(["bumped", "saged"]);
      });

      test("re-sorts a sort the community names as the built-in", () => {
        expect(getFeedCids({ sub1: makeCommunity({ name: "active" }) })).toEqual([
          "saged",
          "bumped",
        ]);
        expect(
          getFeedCids({
            sub1: makeCommunity({ name: "active", publicOptions: { pinnedFirst: "true" } }),
          }),
        ).toEqual(["saged", "bumped"]);
      });

      test("keeps the order of a file registered under the built-in name", () => {
        const activePageSort = { name: "active", publicOptions: { noBumpKeywords: "sage" } };
        expect(getFeedCids({ sub1: makeCommunity(activePageSort) })).toEqual(["bumped", "saged"]);
      });

      test("re-sorts the complete page of another sort that serves the request", () => {
        // a single-page community only embeds its preloaded `hot` page, in hot order
        const community = makeCommunity({ name: "@pkcprotocol/active-page-sort" });
        community.posts = { pages: { hot: community.posts.pages.active } } as any;
        expect(getFeedCids({ sub1: community })).toEqual(["saged", "bumped"]);
      });

      test("keeps each community's order when merging several communities", () => {
        const communities = {
          sub1: makeCommunity({ name: "@pkcprotocol/active-page-sort" }),
          // a community on the built-in sort, its page listed out of order to show it gets sorted
          sub2: {
            address: "sub2",
            updatedAt: 1,
            posts: {
              pages: {
                active: {
                  comments: [
                    { cid: "older", communityAddress: "sub2", timestamp: 30 },
                    { cid: "newer", communityAddress: "sub2", timestamp: 70 },
                  ],
                },
              },
            },
          },
        };
        expect(getFeedCids(communities, ["sub1", "sub2"])).toEqual([
          "newer",
          "bumped",
          "saged",
          "older",
        ]);
        // a community named as the built-in is merged with the built-in sorter
        communities.sub1 = makeCommunity({ name: "active" });
        expect(getFeedCids(communities, ["sub1", "sub2"])).toEqual([
          "saged",
          "newer",
          "bumped",
          "older",
        ]);
      });
    });
  });

  describe("addAccountsComments replacement branches", () => {
    beforeEach(() => {
      // @ts-ignore
      accountsStore.getState = () => ({
        accountsComments: {
          [mockAccountId]: [],
        },
        accounts: makeMockAccounts(),
      });
    });

    test("skips account post when cid already in loaded feed", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          communities: toCommunities(["sub1"]),
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: false },
        },
      };
      const existingPost = {
        cid: "already-cid",
        index: 1,
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [existingPost] },
        accounts: makeMockAccounts(),
      });
      const loadedFeeds = { [feedName]: [existingPost] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(false);
      expect(loadedFeeds[feedName]).toHaveLength(1);
    });

    test("cid/index drift: replaces loaded post when cid matches but index changed", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          communities: toCommunities(["sub1"]),
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: false },
        },
      };
      const loadedPostWithOldIndex = {
        cid: "same-cid",
        index: 1,
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      const freshAccountPost = {
        cid: "same-cid",
        index: 2,
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      // @ts-ignore
      accountsStore.getState = () => ({
        accountsComments: {
          [mockAccountId]: [freshAccountPost],
        },
        accounts: makeMockAccounts(),
      });
      const loadedFeeds = {
        [feedName]: [loadedPostWithOldIndex],
      };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName][0]).toEqual(freshAccountPost);
    });

    test("append: true pushes account post to end of feed", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          communities: toCommunities(["sub1"]),
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const existingPost = {
        cid: "existing-cid",
        index: undefined,
        communityAddress: "sub1",
        timestamp: recentTs - 1000,
      };
      const accountPost = {
        cid: "append-cid",
        index: 1,
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountPost] },
        accounts: makeMockAccounts(),
      });
      const loadedFeeds = { [feedName]: [existingPost] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName]).toHaveLength(2);
      expect(loadedFeeds[feedName][1].cid).toBe("append-cid");
    });

    test("pending->cid: replace index entry with cid when account post gets cid", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          communities: toCommunities(["sub1"]),
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: false },
        },
      };
      const pendingPost = {
        index: 1,
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      const accountPostWithCid = {
        cid: "new-cid",
        index: 1,
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      // @ts-ignore
      accountsStore.getState = () => ({
        accountsComments: {
          [mockAccountId]: [accountPostWithCid],
        },
        accounts: makeMockAccounts(),
      });
      const loadedFeeds = {
        [feedName]: [pendingPost],
      };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName][0]).toEqual(accountPostWithCid);
    });

    test("pending->cid: treats account post index 0 as a valid loaded key", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          communities: toCommunities(["sub1"]),
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const pendingPost = {
        index: 0,
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      const accountPostWithCid = {
        cid: "new-cid",
        index: 0,
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      // @ts-ignore
      accountsStore.getState = () => ({
        accountsComments: {
          [mockAccountId]: [accountPostWithCid],
        },
        accounts: makeMockAccounts(),
      });
      const loadedFeeds = {
        [feedName]: [pendingPost],
      };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName]).toEqual([accountPostWithCid]);
    });

    describe("accountComments.limit", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 1000;
      const makeFeedsOptions = (accountComments: any) => ({
        [feedName]: {
          communities: toCommunities(["sub1"]),
          accountId: mockAccountId,
          accountComments,
        },
      });
      const makeAccountPost = (index: number, timestamp = recentTs + index) => ({
        index,
        communityAddress: "sub1",
        timestamp,
      });
      const setAccountComments = (accountComments: any[]) => {
        (accountsStore as any).getState = () => ({
          accountsComments: { [mockAccountId]: accountComments },
          accounts: makeMockAccounts(),
        });
      };
      const networkPost = { cid: "network-cid", communityAddress: "sub1", timestamp: recentTs };

      test("only adds the newest account posts, in the usual order", () => {
        // sorted by oldest, like the accounts store, with a reply and another community in between
        setAccountComments([
          makeAccountPost(0),
          makeAccountPost(1),
          { ...makeAccountPost(2), parentCid: "parent-cid", depth: 1 },
          makeAccountPost(3),
          { ...makeAccountPost(4), communityAddress: "sub2" },
        ]);

        const prepended = { [feedName]: [networkPost] };
        expect(
          addAccountsComments(makeFeedsOptions({ newerThan: 3600, limit: 2 }), prepended),
        ).toBe(true);
        expect(prepended[feedName].map((post: any) => post.index)).toEqual([3, 1, undefined]);

        const appended = { [feedName]: [networkPost] };
        addAccountsComments(
          makeFeedsOptions({ newerThan: 3600, append: true, limit: 2 }),
          appended,
        );
        expect(appended[feedName].map((post: any) => post.index)).toEqual([undefined, 1, 3]);
      });

      test("newest is by timestamp, not by position", () => {
        setAccountComments([
          makeAccountPost(0, recentTs + 30),
          makeAccountPost(1, recentTs + 10),
          makeAccountPost(2, recentTs + 20),
        ]);
        const loadedFeeds = { [feedName]: [] as any[] };
        addAccountsComments(
          makeFeedsOptions({ newerThan: 3600, append: true, limit: 2 }),
          loadedFeeds,
        );
        expect(loadedFeeds[feedName].map((post: any) => post.index)).toEqual([0, 2]);
      });

      test("limit applies after accountComments.newerThan", () => {
        const now = Math.floor(Date.now() / 1000);
        setAccountComments([
          makeAccountPost(0, now - 7200),
          makeAccountPost(1, now - 100),
          makeAccountPost(2, now - 7000),
        ]);
        const loadedFeeds = { [feedName]: [] as any[] };
        addAccountsComments(makeFeedsOptions({ newerThan: 3600, limit: 2 }), loadedFeeds);
        expect(loadedFeeds[feedName].map((post: any) => post.index)).toEqual([1]);
      });

      test("a newer account post replaces the oldest added one", () => {
        const feedsOptions = makeFeedsOptions({ newerThan: 3600, append: true, limit: 2 });
        setAccountComments([makeAccountPost(0), makeAccountPost(1)]);
        const loadedFeeds = { [feedName]: [networkPost] as any[] };
        addAccountsComments(feedsOptions, loadedFeeds);
        expect(loadedFeeds[feedName].map((post: any) => post.index)).toEqual([undefined, 0, 1]);

        setAccountComments([makeAccountPost(0), makeAccountPost(1), makeAccountPost(2)]);
        expect(addAccountsComments(feedsOptions, loadedFeeds)).toBe(true);
        expect(loadedFeeds[feedName].map((post: any) => post.index)).toEqual([undefined, 1, 2]);
      });

      test("an account post already loaded from the community counts and is not added twice", () => {
        setAccountComments([makeAccountPost(0), { ...makeAccountPost(1), cid: "network-cid" }]);
        const loadedFeeds = { [feedName]: [networkPost] as any[] };
        expect(
          addAccountsComments(makeFeedsOptions({ newerThan: 3600, limit: 1 }), loadedFeeds),
        ).toBe(false);
        expect(loadedFeeds[feedName]).toEqual([networkPost]);
      });

      test("limit 0 adds none, no limit adds all", () => {
        setAccountComments([makeAccountPost(0), makeAccountPost(1), makeAccountPost(2)]);
        const none = { [feedName]: [networkPost] as any[] };
        expect(addAccountsComments(makeFeedsOptions({ newerThan: 3600, limit: 0 }), none)).toBe(
          false,
        );
        expect(none[feedName]).toEqual([networkPost]);

        for (const limit of [undefined, null]) {
          const all = { [feedName]: [networkPost] as any[] };
          addAccountsComments(makeFeedsOptions({ newerThan: 3600, limit }), all);
          expect(all[feedName].map((post: any) => post.index)).toEqual([2, 1, 0, undefined]);
        }
      });
    });

    test("drops local pending approval post once the approved network post is loaded", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const author = { address: "0xauthor" };
      const feedsOptions = {
        [feedName]: {
          communities: toCommunities(["sub1"]),
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const approvedPost = {
        author,
        cid: "approved-cid",
        content: "same body",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      const pendingPost = {
        author,
        cid: "pending-cid",
        content: "same body",
        index: 0,
        pendingApproval: true,
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      // @ts-ignore
      accountsStore.getState = () => ({
        accountsComments: {
          [mockAccountId]: [pendingPost],
        },
        accounts: makeMockAccounts(),
      });
      const loadedFeeds = {
        [feedName]: [approvedPost, pendingPost],
      };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName]).toEqual([approvedPost]);
    });
  });

  describe("blocked addresses/cids no-change false branches", () => {
    test("feedsHaveChangedBlockedAddresses returns true when changed address is in feed communities", () => {
      const feedsOptions = { feeds1: { communities: toCommunities(["blocked-x"]) } };
      const bufferedFeeds = { feeds1: [] };
      const blockedAddresses = ["blocked-x"];
      const previousBlockedAddresses: string[] = [];
      const result = feedsHaveChangedBlockedAddresses(
        feedsOptions,
        bufferedFeeds,
        blockedAddresses,
        previousBlockedAddresses,
      );
      expect(result).toBe(true);
    });

    test("feedsHaveChangedBlockedAddresses returns false when changed blocked not in feeds", () => {
      const feedsOptions = { feeds1: { communities: toCommunities(["sub-a"]) } };
      const bufferedFeeds = {
        feeds1: [{ cid: "c1", communityAddress: "sub-a", author: { address: "addr-a" } }],
      };
      const blockedAddresses = ["blocked-x"];
      const previousBlockedAddresses: string[] = [];
      const result = feedsHaveChangedBlockedAddresses(
        feedsOptions,
        bufferedFeeds,
        blockedAddresses,
        previousBlockedAddresses,
      );
      expect(result).toBe(false);
    });

    test("feedsHaveChangedBlockedCids returns false when changed blocked cids not in feeds", () => {
      const feedsOptions = { feeds1: { communities: toCommunities(["sub-a"]) } };
      const bufferedFeeds = {
        feeds1: [{ cid: "c1", communityAddress: "sub-a" }],
      };
      const blockedCids = ["blocked-cid-x"];
      const previousBlockedCids: string[] = [];
      const result = feedsHaveChangedBlockedCids(
        feedsOptions,
        bufferedFeeds,
        blockedCids,
        previousBlockedCids,
      );
      expect(result).toBe(false);
    });

    test("feedsHaveChangedBlockedCids returns true when cid in feed is blocked", () => {
      const feedsOptions = { feeds1: { communities: toCommunities(["sub-a"]) } };
      const bufferedFeeds = {
        feeds1: [{ cid: "blocked-cid-x", communityAddress: "sub-a" }],
      };
      const blockedCids = ["blocked-cid-x"];
      const previousBlockedCids: string[] = [];
      const result = feedsHaveChangedBlockedCids(
        feedsOptions,
        bufferedFeeds,
        blockedCids,
        previousBlockedCids,
      );
      expect(result).toBe(true);
    });
  });

  describe("getLoadedFeeds", () => {
    beforeEach(() => {
      // @ts-ignore
      accountsStore.getState = () => ({
        accountsComments: { [mockAccountId]: [] },
        accounts: makeMockAccounts(),
      });
    });

    test("returns loadedFeeds when no missing posts and no account comments change", async () => {
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
          pageNumber: 1,
          postsPerPage: 10,
        },
      };
      const loadedFeeds = {
        feed1: [{ cid: "c1", communityAddress: "sub1", timestamp: 100, index: 1 }],
      };
      const filteredSortedFeeds = {
        feed1: [{ cid: "c1", communityAddress: "sub1", timestamp: 100, index: 1 }],
      };
      const bufferedFeeds = { feed1: [] };
      const accounts = makeMockAccounts();
      const result = await getLoadedFeeds(
        feedsOptions,
        filteredSortedFeeds,
        loadedFeeds,
        bufferedFeeds,
        accounts,
      );
      expect(result).toBe(loadedFeeds);
    });

    test.each([1, 3])(
      "validates final buffered batches once before displaying posts (requested %s)",
      async (postsPerPage) => {
        const validateComment = vi.fn(async (post: any) => {
          if (post.cid === "invalid-final-post") throw Error("invalid signature");
        });
        const feedOptions = {
          feed1: {
            communities: toCommunities(["final-batch"]),
            accountId: mockAccountId,
            pageNumber: 1,
            postsPerPage,
          },
        };
        const posts = [
          { cid: "invalid-final-post", communityAddress: `invalid-final-post-${postsPerPage}` },
        ];
        const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
        try {
          const result = await getLoadedFeeds(
            feedOptions,
            { feed1: posts },
            { feed1: [] },
            { feed1: posts },
            makeMockAccounts({ pkc: { validateComment } }),
          );
          expect(result.feed1).toEqual([]);
          expect(validateComment).toHaveBeenCalledTimes(1);
        } finally {
          logSpy.mockRestore();
        }
      },
    );

    test("adds missing posts from buffered feed", async () => {
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
          pageNumber: 2,
          postsPerPage: 5,
        },
      };
      const loadedFeeds = { feed1: [] };
      const bufferedPosts = [
        { cid: "c1", communityAddress: "sub1", timestamp: 1 },
        { cid: "c2", communityAddress: "sub1", timestamp: 2 },
        { cid: "c3", communityAddress: "sub1", timestamp: 3 },
        { cid: "c4", communityAddress: "sub1", timestamp: 4 },
        { cid: "c5", communityAddress: "sub1", timestamp: 5 },
      ];
      const filteredSortedFeeds = { feed1: bufferedPosts };
      const bufferedFeeds = { feed1: bufferedPosts };
      const accounts = makeMockAccounts({ pkc: { validateComment: async () => {} } });
      const result = await getLoadedFeeds(
        feedsOptions,
        filteredSortedFeeds,
        loadedFeeds,
        bufferedFeeds,
        accounts,
      );
      expect(result.feed1.length).toBeGreaterThanOrEqual(5);
    });

    test("modQueue prunes removed posts and refreshes remaining loaded entries", async () => {
      const feedName = "feed1";
      const feedsOptions = {
        [feedName]: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
          pageNumber: 2,
          postsPerPage: 1,
          modQueue: ["pendingApproval"],
        },
      };
      const loadedFeeds = {
        [feedName]: [
          {
            cid: "keep-cid",
            communityAddress: "sub1",
            timestamp: 1,
            updatedAt: 1,
            pendingApproval: true,
          },
          {
            cid: "remove-cid",
            communityAddress: "sub1",
            timestamp: 2,
            updatedAt: 2,
            pendingApproval: true,
          },
        ],
      };
      const filteredSortedFeeds = {
        [feedName]: [
          {
            cid: "keep-cid",
            communityAddress: "sub1",
            timestamp: 1,
            updatedAt: 10,
            pendingApproval: true,
          },
          {
            cid: "new-cid",
            communityAddress: "sub1",
            timestamp: 3,
            updatedAt: 3,
            pendingApproval: true,
          },
        ],
      };
      const bufferedFeeds = {
        [feedName]: [filteredSortedFeeds[feedName][1]],
      };
      const accounts = makeMockAccounts({ pkc: { validateComment: async () => {} } });

      const result = await getLoadedFeeds(
        feedsOptions,
        filteredSortedFeeds,
        loadedFeeds,
        bufferedFeeds,
        accounts,
      );

      expect(result[feedName].map((post: any) => post.cid)).toEqual(["keep-cid", "new-cid"]);
      expect(result[feedName][0].updatedAt).toBe(10);
    });
  });

  describe("getUpdatedFeeds", () => {
    test("updates feed when post has newer updatedAt and is valid", async () => {
      const feedName = "feed1";
      const feedsOptions = {
        [feedName]: { accountId: mockAccountId },
      };
      const pkc = {
        validateComment: () => Promise.resolve(true),
      };
      const accounts = makeMockAccounts({ pkc });
      const loadedFeed = [{ cid: "r1", communityAddress: "sub1", timestamp: 100, updatedAt: 100 }];
      const loadedFeeds = { [feedName]: loadedFeed };
      const updatedFeeds = {
        [feedName]: [loadedFeed[0]],
      };
      const newerPost = {
        cid: "r1",
        communityAddress: "sub1",
        timestamp: 100,
        updatedAt: 200,
      };
      const filteredSortedFeeds = { [feedName]: [newerPost] };
      const result = await getUpdatedFeeds(
        feedsOptions,
        filteredSortedFeeds,
        updatedFeeds,
        loadedFeeds,
        accounts,
      );
      expect(result[feedName][0].updatedAt).toBe(200);
    });
  });

  describe("feeds of a deleted account", () => {
    const deletedAccountId = "deleted-account-id";
    // a pkc that accepts every comment, to check that the community of a deleted account's feed
    // isn't blocked as having invalid comments
    const pkc = { validateComment: async () => {} };
    const getFeedsOptions = (communityAddress: string) => ({
      feed1: {
        communities: toCommunities([communityAddress]),
        sortType: "new",
        accountId: deletedAccountId,
        pageNumber: 1,
        postsPerPage: 2,
      },
    });

    beforeEach(() => {
      // @ts-ignore
      accountsStore.getState = () => ({ accountsComments: {}, accounts: {} });
    });

    test("getLoadedFeeds leaves the feed as it was and keeps its community valid", async () => {
      // unique address, a blocked community stays blocked for the whole session
      const communityAddress = "deleted-account-loaded-feed-sub";
      const posts = [1, 2, 3].map((index) => ({
        cid: `deleted-account-loaded-post-${index}`,
        communityAddress,
        timestamp: index,
      }));
      const loadedFeeds = { feed1: [] };
      const result = await getLoadedFeeds(
        getFeedsOptions(communityAddress),
        { feed1: posts },
        loadedFeeds,
        { feed1: posts },
        {},
      );
      expect(result).toBe(loadedFeeds);
      expect(await commentIsValid(posts[0] as any, {}, pkc)).toBe(true);
    });

    test("getUpdatedFeeds leaves the feed as it was and keeps its community valid", async () => {
      const communityAddress = "deleted-account-updated-feed-sub";
      const loadedPost = {
        cid: "deleted-account-updated-post",
        communityAddress,
        timestamp: 1,
        updatedAt: 1,
      };
      const updatedFeeds = { feed1: [loadedPost] };
      const result = await getUpdatedFeeds(
        getFeedsOptions(communityAddress),
        { feed1: [{ ...loadedPost, updatedAt: 2 }] },
        updatedFeeds,
        { feed1: [loadedPost] },
        {},
      );
      expect(result.feed1).toBe(updatedFeeds.feed1);
      expect(await commentIsValid(loadedPost as any, {}, pkc)).toBe(true);
    });
  });

  describe("getFeedsCommunitiesPostCounts", () => {
    test("counts each post once per matching key across shared and repeated aliases", () => {
      const communities = [
        { publicKey: "first", name: "shared.bso", address: "shared.bso" },
        { publicKey: "first", name: "shared.bso", address: "old.bso" },
        { publicKey: "second", name: "shared.bso", address: 123 },
        { name: "quiet.bso" },
      ];
      const posts = [
        "shared.bso",
        "shared.bso",
        "first",
        "old.bso",
        "second",
        "SHARED.bso",
        123, // A malformed address is never a match.
        undefined,
      ].map((communityAddress) => ({ communityAddress }));

      expect(
        getFeedsCommunitiesPostCounts(
          {
            all: { communities },
            legacy: { communities: toCommunities(["old.bso"]) },
            empty: { communities },
          },
          { all: posts, legacy: posts },
        ),
      ).toEqual({
        all: { first: 4, second: 3, "quiet.bso": 0 },
        legacy: { "old.bso": 1 },
        empty: { first: 0, second: 0, "quiet.bso": 0 },
      });
    });

    test("does not rescan community references for every buffered post", () => {
      const nameReads = (postCount: number) => {
        let reads = 0;
        const communities = Array.from({ length: 16 }, (_, i) => ({
          publicKey: `key-${i}`,
          get name() {
            reads++;
            return `board-${i}.bso`;
          },
        }));
        const posts = Array.from({ length: postCount }, (_, i) => ({
          communityAddress: `board-${i % communities.length}.bso`,
        }));
        const counts = getFeedsCommunitiesPostCounts({ all: { communities } }, { all: posts });
        expect(Object.values(counts.all).reduce((sum, count) => sum + count, 0)).toBe(postCount);
        return reads;
      };
      expect(nameReads(160)).toBe(nameReads(2));
    });
  });

  describe("getFeedsHaveMore", () => {
    test("continues when community address is blocked", () => {
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["blocked-sub", "sub2"]),
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const communities = {
        "blocked-sub": { address: "blocked-sub", updatedAt: 1, posts: {} },
        sub2: {
          address: "sub2",
          updatedAt: 1,
          posts: { pageCids: { new: "pc1" }, pages: {} },
        },
      };
      const communitiesPages = {
        pc1: { comments: [], nextCid: undefined },
      };
      const accounts = makeMockAccounts({
        blockedAddresses: { "blocked-sub": true },
      });
      const result = getFeedsHaveMore(feedsOptions, {}, communities, communitiesPages, accounts);
      expect(result.feed1).toBeDefined();
    });

    test("skips publicKey-keyed communities when the resolved address is blocked", () => {
      const community = {
        name: "blocked.bso",
        publicKey: "blocked-public-key",
      };
      const feedsOptions = {
        feed1: {
          communities: [community],
          communityKeys: [community.publicKey],
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const communities = {
        [community.publicKey]: {
          address: community.name,
          publicKey: community.publicKey,
          updatedAt: 1,
          posts: { pageCids: { new: "pc1" }, pages: {} },
        },
      };
      const accounts = makeMockAccounts({
        blockedAddresses: { [community.name]: true },
      });

      const result = getFeedsHaveMore(feedsOptions, {}, communities, {}, accounts);
      expect(result.feed1).toBe(false);
    });

    test("excludes a delegated board loaded by name when its anchor key is blocked", () => {
      const name = "delegated.bso";
      const anchor = { publicKey: "stable-key" };
      const post = { cid: "post", communityAddress: name, timestamp: 1 };
      const feedsOptions = {
        feed1: { communities: [{ name }], sortType: "new", accountId: mockAccountId },
      };
      const communities = {
        [name]: {
          name,
          address: name,
          publicKey: "minter-key",
          anchor,
          updatedAt: 1,
          posts: { pages: { new: { comments: [post], nextCid: "next-page" } } },
        },
      };
      const accounts = makeMockAccounts({ blockedAddresses: { [anchor.publicKey]: true } });
      expect(getFilteredSortedFeeds(feedsOptions, communities, {}, accounts)).toEqual({
        feed1: [],
      });
      expect(getFeedsHaveMore(feedsOptions, {}, communities, {}, accounts)).toEqual({
        feed1: false,
      });
      expect(
        getFeedsCommunityKeysWithMore(feedsOptions, {}, communities, {}, accounts, {}),
      ).toEqual({
        feed1: [],
      });
      expect(
        feedsHaveChangedBlockedAddresses(feedsOptions, {}, [anchor.publicKey], [], communities),
      ).toBe(true);
    });

    test("uses modQueue when modQueue option present", () => {
      const feedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
          modQueue: ["approved"],
        },
      };
      const communities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          modQueue: { pageCids: { approved: "mq1" }, pages: {} },
        },
      };
      const communitiesPages = {
        [`${mockAccountId}:mq1`]: { comments: [], nextCid: undefined },
      };
      const result = getFeedsHaveMore(
        feedsOptions,
        {},
        communities,
        communitiesPages,
        makeMockAccounts(),
      );
      expect(result.feed1).toBe(false);
    });
  });

  describe("getFeedsCommunityKeysWithUnavailableSort", () => {
    const communities = {
      published: { address: "published", updatedAt: 1, posts: { pageCids: { sage: "sage-cid" } } },
      "other-sort": {
        address: "other-sort",
        updatedAt: 1,
        posts: { pages: { hot: { comments: [], nextCid: "hot-next" } } },
      },
      "client-sortable": {
        address: "client-sortable",
        updatedAt: 1,
        posts: { pages: { hot: { comments: [{ cid: "post" }] } } },
      },
      "no-posts": { address: "no-posts", updatedAt: 1, posts: { pages: {} } },
    };
    const communityKeys = ["not-loaded", "published", "other-sort", "client-sortable", "no-posts"];
    const toFeedsOptions = (options: any) =>
      ({
        feed1: { communities: toCommunities(communityKeys), accountId: mockAccountId, ...options },
      }) as any;

    test("lists the loaded communities that do not serve the requested sort", () => {
      expect(
        getFeedsCommunityKeysWithUnavailableSort(
          toFeedsOptions({ sortType: "sage" }),
          communities,
          {},
        ).feed1,
      ).toEqual(["other-sort", "client-sortable"]);
      expect(
        getFeedsCommunityKeysWithUnavailableSort(
          toFeedsOptions({ sortType: "new" }),
          communities,
          {},
        ).feed1,
      ).toEqual(["published", "other-sort"]);
    });

    test("lists nothing without a requested sort or for a mod queue feed", () => {
      expect(
        getFeedsCommunityKeysWithUnavailableSort(toFeedsOptions({}), communities, {}).feed1,
      ).toEqual([]);
      expect(
        getFeedsCommunityKeysWithUnavailableSort(
          toFeedsOptions({ sortType: "sage", modQueue: ["pendingApproval"] }),
          communities,
          {},
        ).feed1,
      ).toEqual([]);
    });

    test("keeps the previous array when the communities are the same", () => {
      const feedsOptions = toFeedsOptions({ sortType: "sage" });
      const previous = getFeedsCommunityKeysWithUnavailableSort(feedsOptions, communities, {});
      expect(
        getFeedsCommunityKeysWithUnavailableSort(feedsOptions, communities, previous).feed1,
      ).toBe(previous.feed1);
    });
  });

  describe("getFeedsCommunityKeysWithMore", () => {
    const feedsOptions = {
      feed1: {
        communities: toCommunities([
          "not-loaded",
          "stale",
          "blocked",
          "no-pages",
          "first-page-pending",
          "next-page-pending",
          "complete",
          "buffered",
        ]),
        sortType: "active",
        accountId: mockAccountId,
      },
    };
    const now = Math.floor(Date.now() / 1000);
    const withPageCid = (address: string, pageCid: string) => ({
      address,
      updatedAt: 1,
      fetchedAt: now,
      posts: { pageCids: { active: pageCid } },
    });
    const communities = {
      stale: { ...withPageCid("stale", "stale-page"), fetchedAt: now - 2 * 60 * 60 },
      blocked: withPageCid("blocked", "blocked-page"),
      "no-pages": { address: "no-pages", updatedAt: 1, fetchedAt: now, posts: {} },
      "first-page-pending": withPageCid("first-page-pending", "unfetched-page"),
      "next-page-pending": withPageCid("next-page-pending", "page-with-next"),
      complete: withPageCid("complete", "last-page"),
      buffered: withPageCid("buffered", "buffered-last-page"),
    };
    const communitiesPages = {
      "stale-page": { comments: [] },
      "blocked-page": { comments: [], nextCid: "blocked-next" },
      "page-with-next": { comments: [], nextCid: "unfetched-next-page" },
      "last-page": { comments: [] },
      "buffered-last-page": { comments: [] },
    };
    const accounts = makeMockAccounts({ blockedAddresses: { blocked: true } });
    const bufferedPostCounts = { feed1: { buffered: 2, complete: 0 } };

    test("lists the communities still loading, fetching pages or holding buffered posts", () => {
      const result = getFeedsCommunityKeysWithMore(
        feedsOptions,
        bufferedPostCounts,
        communities,
        communitiesPages,
        accounts,
        {},
      );
      expect(result.feed1).toEqual([
        "not-loaded",
        "stale",
        "first-page-pending",
        "next-page-pending",
        "buffered",
      ]);
    });

    test("keeps the previous array when the communities are the same", () => {
      const previous = getFeedsCommunityKeysWithMore(
        feedsOptions,
        bufferedPostCounts,
        communities,
        communitiesPages,
        accounts,
        {},
      );
      const unchanged = getFeedsCommunityKeysWithMore(
        feedsOptions,
        bufferedPostCounts,
        communities,
        communitiesPages,
        accounts,
        previous,
      );
      expect(unchanged.feed1).toBe(previous.feed1);
      const changed = getFeedsCommunityKeysWithMore(
        feedsOptions,
        {},
        communities,
        communitiesPages,
        accounts,
        previous,
      );
      expect(changed.feed1).not.toContain("buffered");
    });

    test("reads the mod queue pages of a mod queue feed", () => {
      const modQueueFeedsOptions = {
        feed1: {
          communities: toCommunities(["sub1"]),
          sortType: "new",
          accountId: mockAccountId,
          modQueue: ["pendingApproval"],
        },
      };
      const modQueueCommunities = {
        sub1: {
          address: "sub1",
          updatedAt: 1,
          modQueue: { pageCids: { pendingApproval: "mq1" } },
        },
      };
      const pagesWithNext = { [`${mockAccountId}:mq1`]: { comments: [], nextCid: "mq2" } };
      expect(
        getFeedsCommunityKeysWithMore(
          modQueueFeedsOptions,
          {},
          modQueueCommunities,
          pagesWithNext,
          makeMockAccounts(),
          {},
        ).feed1,
      ).toEqual(["sub1"]);
    });
  });

  test("detects switching between communities before either record has loaded", () => {
    const feed = (key: string) => ({ visible: { communityKeys: [key] } }) as any;
    const waitingForA = getFeedsCommunities(feed("a"), {});
    const waitingForB = getFeedsCommunities(feed("b"), {});
    const loadedB = getFeedsCommunities(feed("b"), { b: { updatedAt: 1 } } as any);

    expect(feedsCommunitiesChanged(waitingForA, getFeedsCommunities(feed("a"), {}))).toBe(false);
    expect(feedsCommunitiesChanged(waitingForA, waitingForB)).toBe(true);
    expect(feedsCommunitiesChanged(waitingForA, loadedB)).toBe(true);
    expect(feedsCommunitiesChanged(waitingForB, loadedB)).toBe(true);
  });

  describe("getFeedsCommunitiesFirstPageCids", () => {
    test("includes pageCids from posts and modQueue", () => {
      const feedsOptions = { f1: { communities: toCommunities(["s1"]) } };
      const communities = new Map([
        [
          "s1",
          {
            address: "s1",
            posts: {
              pageCids: { new: "page-cid-1" },
              pages: { new: { nextCid: "next-cid-1" } },
            },
            modQueue: { pageCids: { approved: "mod-cid-1" } },
          },
        ],
      ]);
      const cids = getFeedsCommunitiesFirstPageCids(communities);
      expect(cids).toContain("page-cid-1");
      expect(cids).toContain("next-cid-1");
      expect(cids).toContain("mod-cid-1");
    });
  });

  describe("getFeedsCommunitiesPostsPagesFirstUpdatedAts", () => {
    const getPostsPagesUpdatedAts = (posts: any[]) =>
      getFeedsCommunitiesPostsPagesFirstUpdatedAts(
        new Map([["s1", { address: "s1", posts: { pages: { hot: { comments: posts } } } } as any]]),
      );
    const posts = [
      { cid: "post-2", updatedAt: 10 },
      { cid: "post-1", updatedAt: 10 },
    ];

    test("changes when a post is added after the first post of a preloaded page", () => {
      expect(getPostsPagesUpdatedAts([...posts, { cid: "post-0" }])).not.toBe(
        getPostsPagesUpdatedAts(posts),
      );
    });

    test("changes when a post after the first post of a preloaded page is updated", () => {
      expect(getPostsPagesUpdatedAts([posts[0], { cid: "post-1", updatedAt: 20 }])).not.toBe(
        getPostsPagesUpdatedAts(posts),
      );
    });

    test("stays the same when the preloaded pages stay the same", () => {
      expect(getPostsPagesUpdatedAts(posts.map((post) => ({ ...post })))).toBe(
        getPostsPagesUpdatedAts(posts),
      );
    });
  });

  describe("getAccountsBlockedAddresses and accountsBlockedAddressesChanged", () => {
    test("getAccountsBlockedAddresses returns sorted blocked addresses", () => {
      const accounts = {
        a1: { blockedAddresses: { x: true, y: true } },
        a2: { blockedAddresses: { z: true } },
      };
      const result = getAccountsBlockedAddresses(accounts as any);
      expect(result).toEqual(["x", "y", "z"]);
    });

    test("accountsBlockedAddressesChanged returns true when same index has different ref", () => {
      const prev = [{ addr: true }];
      const curr = [{ addr: true }];
      expect(accountsBlockedAddressesChanged(prev, curr)).toBe(true);
    });

    test("accountsBlockedAddressesChanged returns false when same refs", () => {
      const arr = [{ a: true }];
      expect(accountsBlockedAddressesChanged(arr, arr)).toBe(false);
    });
  });

  describe("getAccountsBlockedCids and accountsBlockedCidsChanged", () => {
    test("getAccountsBlockedCids returns sorted blocked cids", () => {
      const accounts = {
        a1: { blockedCids: { c1: true, c2: true } },
        a2: { blockedCids: { c3: true } },
      };
      const result = getAccountsBlockedCids(accounts as any);
      expect(result).toEqual(["c1", "c2", "c3"]);
    });

    test("accountsBlockedCidsChanged returns true when same index has different ref", () => {
      const prev = [{ cid: true }];
      const curr = [{ cid: true }];
      expect(accountsBlockedCidsChanged(prev, curr)).toBe(true);
    });

    test("accountsBlockedCidsChanged returns false when same refs", () => {
      const arr = [{ c: true }];
      expect(accountsBlockedCidsChanged(arr, arr)).toBe(false);
    });
  });

  describe("feedsHaveChangedBlockedAddresses author address", () => {
    test("returns true when post author address is in changed blocked", () => {
      const feedsOptions = { f1: { communities: toCommunities(["sub-a"]) } };
      const bufferedFeeds = {
        f1: [{ cid: "c1", communityAddress: "sub-a", author: { address: "blocked-author" } }],
      };
      const result = feedsHaveChangedBlockedAddresses(
        feedsOptions,
        bufferedFeeds,
        ["blocked-author"],
        [],
      );
      expect(result).toBe(true);
    });
  });

  describe("getBufferedFeedsWithoutLoadedFeeds", () => {
    test("returns same buffered when no change and same length", () => {
      const buffered = { f1: [{ cid: "c1" }] };
      const loaded = { f1: [{ cid: "c2" }] };
      const result = getBufferedFeedsWithoutLoadedFeeds(buffered, loaded);
      expect(result.f1).toBe(buffered.f1);
    });

    test("returns new array when cid or updatedAt changes", () => {
      const buffered = {
        f1: [
          { cid: "c1", updatedAt: 1 },
          { cid: "c2", updatedAt: 2 },
        ],
      };
      const loaded = { f1: [{ cid: "c1" }] };
      const result = getBufferedFeedsWithoutLoadedFeeds(buffered, loaded);
      expect(result.f1).not.toBe(buffered.f1);
      expect(result.f1).toHaveLength(1);
      expect(result.f1[0].cid).toBe("c2");
    });
  });
});
