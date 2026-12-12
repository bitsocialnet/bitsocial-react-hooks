import {
  getFilteredSortedFeeds,
  getLoadedFeeds,
  addAccountsComments,
  getBufferedFeedsWithoutLoadedFeeds,
  getFeedsCommentsFirstPageCids,
  getSortTypeFromComment,
  getUpdatedFeeds,
} from "./utils";
import { getNotificationReplies } from "./notification-replies";
import accountsStore from "../accounts";
import { commentIsValid } from "../../lib/utils";

const mockAccountId = "mock-account";

describe("replies utils", () => {
  describe("getFilteredSortedFeeds preloaded-page branches", () => {
    const mockAccountId = "mock-account";

    test("flat feeds include only notification descendants of known parents and keep the page copy", () => {
      const root = { cid: "thread", communityAddress: "sub", depth: 0 };
      const child = {
        cid: "child",
        parentCid: root.cid,
        postCid: root.cid,
        communityAddress: root.communityAddress,
        timestamp: 1,
        depth: 1,
      };
      const nested = { ...child, cid: "nested", parentCid: child.cid, depth: 2, timestamp: 2 };
      const inbox = new Map([
        [
          mockAccountId,
          new Map([
            [root.cid, [{ ...child, content: "duplicate" }]],
            [child.cid, [nested]],
            ["sibling", [{ ...nested, cid: "other", parentCid: "sibling" }]],
          ]),
        ],
      ]);
      const options = { accountId: mockAccountId, commentCid: root.cid, sortType: "new" };
      const feeds = getFilteredSortedFeeds(
        {
          direct: options,
          flat: { ...options, flat: true },
          missing: { ...options, sortType: "unavailable" },
        },
        { thread: { ...root, replies: { pages: { new: { comments: [child] } } } } },
        {},
        {},
        {},
        inbox,
      );
      expect(feeds.direct).toEqual([child]);
      expect(feeds.flat).toEqual([nested, child]);
      expect(feeds.missing).toEqual([]);
    });

    test("uses preloaded replies when comment.replies.pages[sortType].comments exists", () => {
      const feedName = "feed1";
      const preloadedReply = {
        cid: "preloaded-reply-cid",
        communityAddress: "sub1",
        timestamp: 100,
      };
      const comments = {
        comment1: {
          cid: "comment1",
          communityAddress: "sub1",
          updatedAt: 1,
          replies: {
            pages: { new: { comments: [preloadedReply] } },
          },
        },
      };
      const feedsOptions = {
        [feedName]: {
          commentCid: "comment1",
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(
        feedsOptions,
        comments,
        {},
        { [mockAccountId]: { pkc: {}, blockedAddresses: {}, blockedCids: {} } },
      );
      expect(feeds[feedName]).toContainEqual(
        expect.objectContaining({ cid: "preloaded-reply-cid" }),
      );
    });

    test("returns undefined preloaded when pageCids present and depth 0", () => {
      const comments = {
        comment1: {
          cid: "comment1",
          communityAddress: "sub1",
          depth: 0,
          updatedAt: 1,
          replies: {
            pageCids: { new: "page-cid-1" },
            pages: {},
          },
        },
      };
      const feedsOptions = {
        feed1: {
          commentCid: "comment1",
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(
        feedsOptions,
        comments,
        {
          "page-cid-1": {
            comments: [{ cid: "r1", communityAddress: "sub1" }],
            nextCid: undefined,
          },
        },
        { [mockAccountId]: { pkc: {}, blockedAddresses: {}, blockedCids: {} } },
      );
      expect(feeds.feed1).toBeDefined();
    });

    test("ignores replies page entries without comments", () => {
      const comments = {
        comment1: {
          cid: "comment1",
          communityAddress: "sub1",
          updatedAt: 1,
          replies: {
            pageCids: { new: "page-cid-1" },
            pages: {},
          },
        },
      };
      const feedsOptions = {
        feed1: {
          commentCid: "comment1",
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(
        feedsOptions,
        comments,
        { "page-cid-1": { nextCid: undefined } },
        { [mockAccountId]: { pkc: {}, blockedAddresses: {}, blockedCids: {} } },
      );
      expect(feeds.feed1).toEqual([]);
    });

    test("ignores empty fallback preloaded pages", () => {
      const comments = {
        comment1: {
          cid: "comment1",
          communityAddress: "sub1",
          depth: 1,
          updatedAt: 1,
          replies: {
            pages: { best: { comments: [] } },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          commentCid: "comment1",
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(
        feedsOptions,
        comments,
        {},
        { [mockAccountId]: { pkc: {}, blockedAddresses: {}, blockedCids: {} } },
      );
      expect(feeds.feed1).toEqual([]);
    });

    test("does not substitute another sort for nested replies with page cids", () => {
      const reply = {
        cid: "depth1-fallback",
        communityAddress: "sub1",
        timestamp: 1,
      };
      const comments = {
        comment1: {
          cid: "comment1",
          communityAddress: "sub1",
          depth: 1,
          updatedAt: 1,
          replies: {
            pageCids: { new: "page-cid-1" },
            pages: {
              otherSort: { comments: [reply], nextCid: undefined },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          commentCid: "comment1",
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(
        feedsOptions,
        comments,
        {},
        { [mockAccountId]: { pkc: {}, blockedAddresses: {}, blockedCids: {} } },
      );
      expect(feeds.feed1).toEqual([]);
    });

    test("breaks repliesPages loop on a wrong community but skips legacy records", () => {
      const pageCid = "page-cid-break";
      const comments = {
        comment1: {
          cid: "comment1",
          communityAddress: "sub1",
          updatedAt: 1,
          replies: {
            pageCids: { new: pageCid },
            pages: {},
          },
        },
      };
      const repliesPages = {
        [pageCid]: {
          comments: [
            {
              cid: "legacy",
              communityAddress: "sub1",
              timestamp: 0,
              raw: { comment: { subplebbitAddress: "sub1" } },
            },
            { cid: "r1", communityAddress: "sub1", timestamp: 1 },
            { cid: "r2", communityAddress: "wrong-sub", timestamp: 2 },
            { cid: "after-mismatch", communityAddress: "sub1", timestamp: 3 },
          ],
          nextCid: undefined,
        },
      };
      const feedsOptions = {
        feed1: {
          commentCid: "comment1",
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(feedsOptions, comments, repliesPages, {
        [mockAccountId]: { pkc: {}, blockedAddresses: {}, blockedCids: {} },
      });
      expect(feeds.feed1).toHaveLength(1);
      expect(feeds.feed1[0].cid).toBe("r1");
    });

    test("breaks preloaded loop on a wrong community but skips legacy records", () => {
      const comments = {
        comment1: {
          cid: "comment1",
          communityAddress: "sub1",
          updatedAt: 1,
          replies: {
            pages: {
              new: {
                comments: [
                  {
                    cid: "legacy",
                    communityAddress: "sub1",
                    timestamp: 0,
                    raw: { comment: { subplebbitAddress: "sub1" } },
                  },
                  { cid: "r1", communityAddress: "sub1", timestamp: 1 },
                  { cid: "r2", communityAddress: "other-sub", timestamp: 2 },
                  { cid: "after-mismatch", communityAddress: "sub1", timestamp: 3 },
                ],
              },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          commentCid: "comment1",
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(
        feedsOptions,
        comments,
        {},
        { [mockAccountId]: { pkc: {}, blockedAddresses: {}, blockedCids: {} } },
      );
      expect(feeds.feed1).toHaveLength(1);
      expect(feeds.feed1[0].cid).toBe("r1");
    });

    test("rejects cross-suffix reply addresses", () => {
      const comments = {
        comment1: {
          cid: "comment1",
          communityAddress: "music-posting.bso",
          updatedAt: 1,
          replies: {
            pages: {
              new: {
                comments: [
                  { cid: "r1", communityAddress: "music-posting.eth", timestamp: 1 },
                  { cid: "r2", communityAddress: "music-posting.eth", timestamp: 2 },
                ],
              },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: {
          commentCid: "comment1",
          sortType: "new",
          accountId: mockAccountId,
        },
      };
      const feeds = getFilteredSortedFeeds(
        feedsOptions,
        comments,
        {},
        { [mockAccountId]: { pkc: {}, blockedAddresses: {}, blockedCids: {} } },
      );
      expect(feeds.feed1.map((reply: any) => reply.cid)).toEqual([]);
    });

    test("uses the signed parent name for standalone replies after the board changes names", () => {
      const raw = (communityName: string) => ({
        comment: {
          communityName,
          communityPublicKey: "identity-key",
          timestamp: 1,
          signature: {
            publicKey: "author",
            signedPropertyNames: ["communityName", "communityPublicKey", "timestamp"],
          },
        },
        commentUpdate: { signature: { publicKey: "community-signer" } },
      });
      const validReply = {
        cid: "historical-reply",
        communityAddress: "board.eth",
        timestamp: 1,
        raw: raw("board.eth"),
      };
      const wrongNameReply = {
        cid: "current-reply",
        communityAddress: "board.eth",
        timestamp: 1,
        raw: raw("board.bso"),
      };
      const comments = {
        parent: {
          cid: "parent",
          communityAddress: "board.eth",
          updatedAt: 1,
          raw: raw("board.eth"),
          replies: { pages: { new: { comments: [validReply, wrongNameReply] } } },
        },
      };
      const community = {
        name: "board.bso",
        publicKey: "identity-key",
        signature: { publicKey: "community-signer" },
      };
      const feedsOptions = {
        feed1: { commentCid: "parent", sortType: "new", accountId: mockAccountId },
      };
      const accounts = { [mockAccountId]: { pkc: {}, blockedAddresses: {}, blockedCids: {} } };
      const communities = { "identity-key": community };
      const feeds = getFilteredSortedFeeds(feedsOptions, comments, {}, accounts, communities);
      expect(feeds.feed1.map((reply: any) => reply.cid)).toEqual(["historical-reply"]);
    });

    test("sorts a complete preloaded page client-side for a standard sort", () => {
      const comments = {
        comment1: {
          cid: "comment1",
          communityAddress: "sub1",
          updatedAt: 1,
          replies: {
            pages: {
              best: {
                comments: [
                  { cid: "older-reply", communityAddress: "sub1", timestamp: 1 },
                  { cid: "newer-reply", communityAddress: "sub1", timestamp: 2 },
                ],
              },
            },
          },
        },
      };
      const accounts = { [mockAccountId]: { pkc: {}, blockedAddresses: {}, blockedCids: {} } };
      const toFeedsOptions = (sortType: string) => ({
        feed1: { commentCid: "comment1", sortType, accountId: mockAccountId },
      });
      expect(
        getFilteredSortedFeeds(toFeedsOptions("new"), comments, {}, accounts).feed1.map(
          (reply: any) => reply.cid,
        ),
      ).toEqual(["newer-reply", "older-reply"]);
      expect(
        getFilteredSortedFeeds(toFeedsOptions("old"), comments, {}, accounts).feed1.map(
          (reply: any) => reply.cid,
        ),
      ).toEqual(["older-reply", "newer-reply"]);
      expect(
        getFilteredSortedFeeds(toFeedsOptions("customSort"), comments, {}, accounts).feed1,
      ).toEqual([]);
    });

    test("places pinned replies as the community's reply sort options say", () => {
      const comments = {
        comment1: {
          cid: "comment1",
          communityAddress: "sub1.bso",
          updatedAt: 1,
          replies: {
            pages: {
              best: {
                comments: [
                  { cid: "older-reply", communityAddress: "sub1.bso", timestamp: 1 },
                  { cid: "pinned-reply", communityAddress: "sub1.bso", timestamp: 2, pinned: true },
                  { cid: "newer-reply", communityAddress: "sub1.bso", timestamp: 3 },
                ],
              },
            },
          },
        },
      };
      const accounts = { [mockAccountId]: { pkc: {}, blockedAddresses: {}, blockedCids: {} } };
      const feedsOptions = {
        feed1: { commentCid: "comment1", sortType: "new", accountId: mockAccountId },
      };
      const makeCommunities = (pinnedFirst: string) => ({
        // an unrelated community listed first must not lend its options to the comment
        unrelated: {
          address: "unrelated.bso",
          pageSorts: { replies: { new: { name: "new", publicOptions: { pinnedFirst: "false" } } } },
        },
        // stored under its public key, found by the comment's community address
        "sub1-public-key": {
          address: "sub1.bso",
          publicKey: "sub1-public-key",
          pageSorts: { replies: { new: { name: "new", publicOptions: { pinnedFirst } } } },
        },
        other: { address: "other.bso", pageSorts: { replies: {} } },
      });
      const getFeed = (communities?: any) =>
        getFilteredSortedFeeds(feedsOptions, comments, {}, accounts, communities).feed1.map(
          (reply: any) => reply.cid,
        );
      // without the community record pinned replies go first, the pkc-js default
      expect(getFeed()).toEqual(["pinned-reply", "newer-reply", "older-reply"]);
      expect(getFeed({})).toEqual(["pinned-reply", "newer-reply", "older-reply"]);
      // only another community is in the store
      expect(getFeed({ unrelated: makeCommunities("false").unrelated })).toEqual([
        "pinned-reply",
        "newer-reply",
        "older-reply",
      ]);
      // a separate .eth name does not lend its reply-sort options
      expect(
        getFeed({
          key: {
            address: "sub1.eth",
            pageSorts: {
              replies: { new: { name: "new", publicOptions: { pinnedFirst: "false" } } },
            },
          },
        }),
      ).toEqual(["pinned-reply", "newer-reply", "older-reply"]);
      expect(getFeed(makeCommunities("true"))).toEqual([
        "pinned-reply",
        "newer-reply",
        "older-reply",
      ]);
      expect(getFeed(makeCommunities("false"))).toEqual([
        "newer-reply",
        "pinned-reply",
        "older-reply",
      ]);
    });

    test("flattens matching replies from a hierarchical page even without a loaded board", () => {
      const comments = {
        comment1: {
          cid: "comment1",
          communityAddress: "sub1",
          updatedAt: 1,
          replies: {
            pages: {
              best: {
                comments: [
                  {
                    cid: "older-reply",
                    communityAddress: "sub1",
                    timestamp: 1,
                    replies: {
                      pages: {
                        best: {
                          comments: [
                            { cid: "nested-reply", communityAddress: "sub1", timestamp: 3 },
                            {
                              cid: "foreign-nested-reply",
                              communityAddress: "sub1",
                              timestamp: 4,
                              raw: { comment: { communityName: "other.bso" } },
                            },
                          ],
                        },
                      },
                    },
                  },
                  { cid: "newer-reply", communityAddress: "sub1", timestamp: 2 },
                ],
              },
            },
          },
        },
      };
      const feedsOptions = {
        feed1: { commentCid: "comment1", sortType: "newFlat", accountId: mockAccountId },
      };
      const feeds = getFilteredSortedFeeds(
        feedsOptions,
        comments,
        {},
        { [mockAccountId]: { pkc: {}, blockedAddresses: {}, blockedCids: {} } },
      );
      expect(feeds.feed1.map((reply: any) => reply.cid)).toEqual([
        "nested-reply",
        "newer-reply",
        "older-reply",
      ]);
    });
  });

  describe("addAccountsComments replacement branches", () => {
    let accountsGetState: typeof accountsStore.getState;

    beforeAll(() => {
      accountsGetState = accountsStore.getState;
    });
    afterAll(() => {
      (accountsStore as any).getState = accountsGetState;
    });
    beforeEach(() => {
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
    });

    test("accountComments.limit only adds the newest account replies", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 1000;
      const makeFeedsOptions = (accountComments: any, flat = false) => ({
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          commentDepth: 0,
          flat,
          accountId: mockAccountId,
          accountComments,
        },
      });
      const makeAccountReply = (index: number, parentCid = "c1", depth = 1) => ({
        index,
        parentCid,
        postCid: "p1",
        depth,
        communityAddress: "sub1",
        timestamp: recentTs + index,
      });
      const setAccountComments = (accountComments: any[]) => {
        (accountsStore as any).getState = () => ({
          accountsComments: { [mockAccountId]: accountComments },
          accounts: { [mockAccountId]: { pkc: {} } },
        });
      };
      const networkReply = { cid: "network-cid", parentCid: "c1", timestamp: recentTs };
      setAccountComments([
        makeAccountReply(0),
        makeAccountReply(1),
        makeAccountReply(2, "other-parent", 2),
        makeAccountReply(3),
      ]);

      const prepended = { [feedName]: [networkReply] as any[] };
      expect(
        addAccountsComments(makeFeedsOptions({ newerThan: 3600, limit: 2 }) as any, prepended),
      ).toBe(true);
      expect(prepended[feedName].map((reply) => reply.index)).toEqual([3, 1, undefined]);

      // flat feeds count the account replies of every depth together
      const flat = { [feedName]: [networkReply] as any[] };
      addAccountsComments(
        makeFeedsOptions({ newerThan: 3600, append: true, limit: 2 }, true) as any,
        flat,
      );
      expect(flat[feedName].map((reply) => reply.index)).toEqual([undefined, 2, 3]);

      // a newer account reply replaces the oldest added one
      setAccountComments([
        makeAccountReply(0),
        makeAccountReply(1),
        makeAccountReply(2, "other-parent", 2),
        makeAccountReply(3),
        makeAccountReply(4),
      ]);
      addAccountsComments(makeFeedsOptions({ newerThan: 3600, limit: 2 }) as any, prepended);
      expect(prepended[feedName].map((reply) => reply.index)).toEqual([4, 3, undefined]);

      // no limit adds them all
      const all = { [feedName]: [networkReply] as any[] };
      addAccountsComments(makeFeedsOptions({ newerThan: 3600 }) as any, all);
      expect(all[feedName].map((reply) => reply.index)).toEqual([4, 3, 1, 0, undefined]);
    });

    test("cid/index drift: replaces loaded reply when cid matches but index changed", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: false },
        },
      };
      const loadedReply = {
        cid: "same-cid",
        index: 1,
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      const freshAccountReply = {
        cid: "same-cid",
        index: 2,
        parentCid: "c1",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [freshAccountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [loadedReply] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName][0]).toEqual(freshAccountReply);
    });

    test("append: true pushes account reply to end of feed", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const existingReply = {
        cid: "existing-cid",
        parentCid: "c1",
        communityAddress: "sub1",
        timestamp: recentTs - 1000,
      };
      const accountReply = {
        cid: "append-cid",
        index: 1,
        parentCid: "c1",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [existingReply] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName]).toHaveLength(2);
      expect(loadedFeeds[feedName][1].cid).toBe("append-cid");
    });

    test("keeps published account replies after the canonical feed is exhausted", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const accountReply = {
        cid: "published-cid",
        index: 1,
        parentCid: "c1",
        postCid: "p1",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds, { [feedName]: false });
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName]).toEqual([accountReply]);
    });

    test("keeps a just-published account reply while the canonical feed is older than the reply", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const accountReply = {
        cid: "newly-published-cid",
        index: 1,
        parentCid: "c1",
        postCid: "p1",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [] };
      const changed = addAccountsComments(
        feedsOptions,
        loadedFeeds,
        { [feedName]: false },
        { [feedName]: recentTs - 1 },
      );
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName]).toEqual([accountReply]);
    });

    test("does not append explicitly purged account replies after the canonical feed refreshes after the reply", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const accountReply = {
        cid: "purged-cid",
        index: 1,
        parentCid: "c1",
        postCid: "p1",
        communityAddress: "sub1",
        purged: true,
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [] };
      const changed = addAccountsComments(
        feedsOptions,
        loadedFeeds,
        { [feedName]: false },
        { [feedName]: recentTs + 1 },
      );
      expect(changed).toBe(false);
      expect(loadedFeeds[feedName]).toEqual([]);
    });

    test("does not append account replies without timestamps after the canonical feed is exhausted", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const accountReply = {
        cid: "timestampless-cid",
        index: 1,
        parentCid: "c1",
        postCid: "p1",
        communityAddress: "sub1",
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [] };
      const changed = addAccountsComments(
        feedsOptions,
        loadedFeeds,
        { [feedName]: false },
        { [feedName]: recentTs },
      );
      expect(changed).toBe(false);
      expect(loadedFeeds[feedName]).toEqual([]);
    });

    test("keeps stopped cid account replies while canonical pages are still propagating", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const accountReply = {
        cid: "published-cid",
        index: 1,
        parentCid: "c1",
        postCid: "p1",
        communityAddress: "sub1",
        pendingApproval: false,
        timestamp: recentTs,
        publishingState: "stopped",
        state: "updating",
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [] };
      const changed = addAccountsComments(
        feedsOptions,
        loadedFeeds,
        { [feedName]: false },
        { [feedName]: recentTs + 1 },
      );
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName]).toEqual([accountReply]);
    });

    test("keeps actively publishing cid replies visible after the canonical feed is exhausted", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const accountReply = {
        cid: "publishing-cid",
        index: 1,
        parentCid: "c1",
        postCid: "p1",
        communityAddress: "sub1",
        timestamp: recentTs,
        publishingState: "publishing-challenge-request",
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds, { [feedName]: false });
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName]).toEqual([accountReply]);
    });

    test("keeps pending account replies visible after the canonical feed is exhausted", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const accountReply = {
        index: 1,
        parentCid: "c1",
        postCid: "p1",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds, { [feedName]: false });
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName]).toEqual([accountReply]);
    });

    test("initializes missing loaded feed when adding a local pending reply", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const accountReply = {
        index: 1,
        parentCid: "c1",
        postCid: "p1",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = {};
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName]).toEqual([accountReply]);
    });

    test("prunes previously appended purged account replies after the canonical feed is exhausted", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const accountReply = {
        cid: "purged-cid",
        index: 1,
        parentCid: "c1",
        postCid: "p1",
        communityAddress: "sub1",
        purged: true,
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [accountReply] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds, { [feedName]: false });
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName]).toEqual([]);
    });

    test("keeps previously appended purged account replies until the canonical feed refreshes after the reply", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const accountReply = {
        cid: "newly-published-cid",
        index: 1,
        parentCid: "c1",
        postCid: "p1",
        communityAddress: "sub1",
        purged: true,
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [accountReply] };
      const changed = addAccountsComments(
        feedsOptions,
        loadedFeeds,
        { [feedName]: false },
        { [feedName]: recentTs - 1 },
      );
      expect(changed).toBe(false);
      expect(loadedFeeds[feedName]).toEqual([accountReply]);
    });

    test("flat: false filters by parentCid", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "parent-cid",
          postCid: "p1",
          accountId: mockAccountId,
          flat: false,
          accountComments: { newerThan: 3600, append: false },
        },
      };
      const accountReply = {
        cid: "child-cid",
        index: 1,
        parentCid: "parent-cid",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName][0].cid).toBe("child-cid");
    });

    test("flat: filters account replies by postCid and depth > commentDepth", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          commentDepth: 0,
          accountId: mockAccountId,
          flat: true,
          accountComments: { newerThan: 3600, append: false },
        },
      };
      const accountReply = {
        cid: "flat-reply",
        index: 1,
        postCid: "p1",
        depth: 1,
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName][0].cid).toBe("flat-reply");
    });

    test("pending->cid: replace index entry with cid when account reply gets cid", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: false },
        },
      };
      const pendingReply = {
        index: 1,
        parentCid: "c1",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      const accountReplyWithCid = {
        cid: "new-cid",
        index: 1,
        parentCid: "c1",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReplyWithCid] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [pendingReply] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName][0]).toEqual(accountReplyWithCid);
    });

    test("pending->cid: treats account reply index 0 as a valid loaded key", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const pendingReply = {
        index: 0,
        parentCid: "c1",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      const accountReplyWithCid = {
        cid: "new-cid",
        index: 0,
        parentCid: "c1",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReplyWithCid] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [pendingReply] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName]).toEqual([accountReplyWithCid]);
    });

    test("pending without cid: does not duplicate account reply by timestamp when index is missing", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const accountReply = {
        parentCid: "c1",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [accountReply] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(false);
      expect(loadedFeeds[feedName]).toEqual([accountReply]);
    });

    test("drops local pending approval reply once the approved network reply is loaded", () => {
      const feedName = "feed1";
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const author = { address: "0xauthor" };
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const approvedReply = {
        author,
        cid: "approved-cid",
        content: "same body",
        parentCid: "c1",
        postCid: "p1",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      const pendingReply = {
        author,
        cid: "pending-cid",
        content: "same body",
        index: 0,
        parentCid: "c1",
        pendingApproval: true,
        postCid: "p1",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [pendingReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [approvedReply, pendingReply] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName]).toEqual([approvedReply]);
    });

    test("matches pending approval replies when timestamp is missing", () => {
      const feedName = "feed1";
      const author = { address: "0xauthor" };
      const feedsOptions = {
        [feedName]: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          accountComments: { newerThan: Infinity, append: true },
        },
      };
      const approvedReply = {
        author,
        cid: "approved-cid",
        content: "same body",
        parentCid: "c1",
        postCid: "p1",
        communityAddress: "sub1",
      };
      const pendingReply = {
        author,
        cid: "pending-cid",
        content: "same body",
        index: 0,
        parentCid: "c1",
        pendingApproval: true,
        postCid: "p1",
        communityAddress: "sub1",
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [pendingReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const loadedFeeds = { [feedName]: [approvedReply, pendingReply] };
      const changed = addAccountsComments(feedsOptions, loadedFeeds);
      expect(changed).toBe(true);
      expect(loadedFeeds[feedName]).toEqual([approvedReply]);
    });
  });

  describe("getSortTypeFromComment", () => {
    test("returns undefined before the comment is loaded", () => {
      expect(getSortTypeFromComment(null as any, { sortType: "new" })).toBeUndefined();
    });

    test("returns the requested sort only when it is published", () => {
      const comment = {
        replies: { pages: { custom: { comments: [] } }, pageCids: {} },
      };
      expect(getSortTypeFromComment(comment as any, { sortType: "custom" })).toBe("custom");
    });

    test("serves standard sorts from a complete preloaded page", () => {
      const comment = {
        replies: {
          pages: { topAll: { comments: [] }, newFlat: { comments: [] } },
          pageCids: {},
        },
      };
      expect(getSortTypeFromComment(comment as any, { sortType: "best" })).toBe("best");
      expect(getSortTypeFromComment(comment as any, { sortType: "new", flat: true })).toBe("new");
    });

    test("does not substitute a similar or flat sort name once pages continue", () => {
      const comment = {
        replies: {
          pages: { topAll: { comments: [], nextCid: "topAll-next" } },
          pageCids: { topAll: "topAll-cid", newFlat: "newFlat-cid" },
        },
      };
      expect(getSortTypeFromComment(comment as any, { sortType: "best" })).toBeUndefined();
      expect(
        getSortTypeFromComment(comment as any, { sortType: "new", flat: true }),
      ).toBeUndefined();
    });

    test("defaults to the preloaded sort when none is requested", () => {
      const comment = {
        replies: { pages: { chronological: { comments: [] } }, pageCids: {} },
      };
      expect(getSortTypeFromComment(comment as any, {})).toBe("chronological");
    });
  });

  describe("getLoadedFeeds", () => {
    beforeEach(() => {
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
    });

    test("skips when !alwaysStreamPage and !pageNumberIncreased", async () => {
      const feedsOptions = {
        feed1: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          pageNumber: 1,
          repliesPerPage: 5,
          streamPage: false,
          commentDepth: 1,
          flat: false,
        },
      };
      const loadedFeeds = {
        feed1: [{ cid: "r1", communityAddress: "sub1", timestamp: 100 }],
      };
      const bufferedFeeds = { feed1: [] };
      const accounts = { [mockAccountId]: { pkc: {} } };
      const result = await getLoadedFeeds(feedsOptions, loadedFeeds, bufferedFeeds, accounts);
      expect(result).toBe(loadedFeeds);
    });

    test.each([1, 3])(
      "validates final buffered batches once before displaying replies (requested %s)",
      async (repliesPerPage) => {
        const validateComment = vi.fn(async () => {
          throw Error("invalid signature");
        });
        const feedOptions = {
          feed1: {
            commentCid: "parent",
            accountId: mockAccountId,
            streamPage: true,
            pageNumber: 1,
            repliesPerPage,
          },
        };
        const replies = [
          { cid: "invalid-final-reply", communityAddress: `invalid-final-reply-${repliesPerPage}` },
        ];
        const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
        try {
          const result = await getLoadedFeeds(
            feedOptions,
            { feed1: [] },
            { feed1: replies },
            { [mockAccountId]: { pkc: { validateComment } } },
          );
          expect(result.feed1).toEqual([]);
          expect(validateComment).toHaveBeenCalledTimes(1);
        } finally {
          logSpy.mockRestore();
        }
      },
    );

    test("adds missing replies from buffered feed", async () => {
      const feedsOptions = {
        feed1: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          pageNumber: 2,
          repliesPerPage: 5,
          streamPage: true,
        },
      };
      const loadedFeeds = { feed1: [] };
      const bufferedReplies = [
        { cid: "r1", communityAddress: "sub1", timestamp: 1 },
        { cid: "r2", communityAddress: "sub1", timestamp: 2 },
        { cid: "r3", communityAddress: "sub1", timestamp: 3 },
      ];
      const bufferedFeeds = { feed1: bufferedReplies };
      const accounts = { [mockAccountId]: { pkc: { validateComment: async () => {} } } };
      const result = await getLoadedFeeds(feedsOptions, loadedFeeds, bufferedFeeds, accounts);
      expect(result.feed1.length).toBeGreaterThanOrEqual(3);
    });

    test("continues scanning buffered replies after an invalid candidate is removed", async () => {
      const feedsOptions = {
        feed1: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          pageNumber: 1,
          repliesPerPage: 1,
          streamPage: true,
        },
      };
      const loadedFeeds = { feed1: [] };
      const bufferedFeeds = {
        feed1: [
          { cid: "invalid-reply", communityAddress: "invalid-buffered-sub", timestamp: 1 },
          { cid: "valid-reply", communityAddress: "valid-buffered-sub", timestamp: 2 },
        ],
      };
      const accounts = {
        [mockAccountId]: {
          pkc: {
            validateComment: (comment: any) =>
              comment.cid === "invalid-reply"
                ? Promise.reject(new Error("invalid"))
                : Promise.resolve(true),
          },
        },
      };
      const result = await getLoadedFeeds(feedsOptions, loadedFeeds, bufferedFeeds, accounts);
      expect(result.feed1).toEqual([bufferedFeeds.feed1[1]]);
    });

    test("uses an empty buffered feed when none is stored for the feed name", async () => {
      const feedsOptions = {
        feed1: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          pageNumber: 1,
          repliesPerPage: 1,
          streamPage: true,
        },
      };
      const loadedFeeds = { feed1: [] };
      const accounts = { [mockAccountId]: { pkc: {} } };
      const result = await getLoadedFeeds(feedsOptions, loadedFeeds, {}, accounts);
      expect(result).toBe(loadedFeeds);
    });

    test("keeps account replies through getLoadedFeeds while the canonical feed is older than the reply", async () => {
      const recentTs = Math.floor(Date.now() / 1000) - 100;
      const accountReply = {
        cid: "newly-published-cid",
        index: 1,
        parentCid: "c1",
        postCid: "p1",
        communityAddress: "sub1",
        timestamp: recentTs,
      };
      (accountsStore as any).getState = () => ({
        accountsComments: { [mockAccountId]: [accountReply] },
        accounts: { [mockAccountId]: { pkc: {} } },
      });
      const feedsOptions = {
        feed1: {
          commentCid: "c1",
          postCid: "p1",
          accountId: mockAccountId,
          pageNumber: 1,
          repliesPerPage: 1,
          streamPage: true,
          accountComments: { newerThan: 3600, append: true },
        },
      };
      const loadedFeeds = { feed1: [] };
      const accounts = { [mockAccountId]: { pkc: {} } };
      const result = await getLoadedFeeds(feedsOptions, loadedFeeds, {}, accounts, {
        feedsHaveMore: { feed1: false },
        feedsUpdatedAts: { feed1: recentTs - 1 },
      });
      expect(result.feed1).toEqual([accountReply]);
    });
  });

  describe("getBufferedFeedsWithoutLoadedFeeds", () => {
    test("returns same buffered when no change and same length", () => {
      const buffered = { f1: [{ cid: "c1" }] };
      const loaded = { f1: [{ cid: "c2" }] };
      const result = getBufferedFeedsWithoutLoadedFeeds(buffered, loaded);
      expect(result.f1).toBe(buffered.f1);
    });
  });

  describe("getFeedsCommentsFirstPageCids", () => {
    test("ignores empty page cids", () => {
      const feedsComments = new Map([
        [
          "c1",
          {
            cid: "c1",
            replies: {
              pages: { best: { nextCid: "next-cid" } },
              pageCids: { best: "", new: "first-page-cid" },
            },
          },
        ],
      ]);
      expect(getFeedsCommentsFirstPageCids(feedsComments as any)).toEqual([
        "first-page-cid",
        "next-cid",
      ]);
    });
  });

  describe("getUpdatedFeeds", () => {
    test("dismissing a notification replaces it with the next reply on a full page", async () => {
      const feeds = { feed: { accountId: mockAccountId, commentCid: "post", sortType: "new" } };
      const accounts = { [mockAccountId]: { pkc: { validateComment: async () => true } } };
      const first = { cid: "first", parentCid: "post", communityAddress: "sub", timestamp: 10 };
      const second = { ...first, cid: "second", timestamp: 9 };
      const notifications = await getNotificationReplies(feeds, {}, {
        accounts,
        accountsCommentsReplies: { [mockAccountId]: { first, second } },
      } as any);
      const [dismissed, next] = notifications.get(mockAccountId)!.get("post")!;
      const result = await getUpdatedFeeds(
        feeds,
        { feed: [next] },
        { feed: [dismissed] },
        { feed: [next] },
        accounts,
      );
      expect(result.feed).toEqual([next]);
    });

    test("dismissing another notification does not roll back an updated page reply", async () => {
      const feeds = { feed: { accountId: mockAccountId, commentCid: "post", sortType: "new" } };
      const accounts = { [mockAccountId]: { pkc: { validateComment: async () => true } } };
      const inbox = { cid: "notice", parentCid: "post", communityAddress: "sub", timestamp: 10 };
      const notifications = await getNotificationReplies(feeds, {}, {
        accounts,
        accountsCommentsReplies: { [mockAccountId]: { notice: inbox } },
      } as any);
      const notice = notifications.get(mockAccountId)!.get("post")![0];
      const page = { ...inbox, cid: "page", updatedAt: 11 };
      const updated = { ...page, updatedAt: 12 };
      const result = await getUpdatedFeeds(
        feeds,
        { feed: [updated] },
        { feed: [notice, updated] },
        { feed: [page] },
        accounts,
      );
      expect(result.feed).toEqual([updated]);
    });

    test("sets newUpdatedFeeds when feed not in updatedFeeds but in loadedFeeds", async () => {
      const feedName = "new-feed";
      const feedsOptions = {
        [feedName]: { commentCid: "c1", accountId: mockAccountId },
      };
      const loadedFeed = [{ cid: "r1", communityAddress: "sub1", timestamp: 100, updatedAt: 100 }];
      const loadedFeeds = { [feedName]: loadedFeed };
      const updatedFeeds: Record<string, any> = {};
      const filteredSortedFeeds = { [feedName]: loadedFeed };
      const accounts = { [mockAccountId]: { pkc: {} } };

      const result = await getUpdatedFeeds(
        feedsOptions,
        filteredSortedFeeds,
        updatedFeeds,
        loadedFeeds,
        accounts,
      );
      expect(result[feedName]).toEqual(loadedFeed);
    });

    test("keeps previousUpdatedReply when it has newer updatedAt than loaded", async () => {
      const feedName = "feed1";
      const feedsOptions = {
        [feedName]: { commentCid: "c1", accountId: mockAccountId },
      };
      const loadedReply = {
        cid: "r1",
        communityAddress: "sub1",
        timestamp: 100,
        updatedAt: 100,
      };
      const previousUpdatedReply = {
        ...loadedReply,
        updatedAt: 150,
      };
      const loadedFeeds = { [feedName]: [loadedReply] };
      const updatedFeeds = { [feedName]: [previousUpdatedReply] };
      const filteredSortedFeeds = { [feedName]: [loadedReply] };
      const accounts = { [mockAccountId]: { pkc: {} } };

      const result = await getUpdatedFeeds(
        feedsOptions,
        filteredSortedFeeds,
        updatedFeeds,
        loadedFeeds,
        accounts,
      );
      expect(result[feedName][0].updatedAt).toBe(150);
    });

    test("sets feed when not in updatedFeeds and no changes (branch 417-418)", async () => {
      const feedName = "empty-feed";
      const feedsOptions = {
        [feedName]: { commentCid: "c1", accountId: mockAccountId },
      };
      const loadedFeeds = { [feedName]: [] };
      const updatedFeeds: Record<string, any> = {};
      const filteredSortedFeeds = { [feedName]: [] };
      const accounts = { [mockAccountId]: { pkc: {} } };

      const result = await getUpdatedFeeds(
        feedsOptions,
        filteredSortedFeeds,
        updatedFeeds,
        loadedFeeds,
        accounts,
      );
      expect(result[feedName]).toEqual([]);
    });

    test("updates from filteredSortedFeeds when candidate has newer updatedAt and is valid", async () => {
      const feedName = "feed1";
      const feedsOptions = {
        [feedName]: { commentCid: "c1", accountId: mockAccountId },
      };
      const loadedReply = {
        cid: "r1",
        communityAddress: "sub1",
        timestamp: 100,
        updatedAt: 100,
      };
      const newerCandidate = {
        ...loadedReply,
        updatedAt: 200,
      };
      const pkc = { validateComment: () => Promise.resolve(true) };
      const accounts = { [mockAccountId]: { pkc } };
      const loadedFeeds = { [feedName]: [loadedReply] };
      const updatedFeeds = { [feedName]: [loadedReply] };
      const filteredSortedFeeds = { [feedName]: [newerCandidate] };

      const result = await getUpdatedFeeds(
        feedsOptions,
        filteredSortedFeeds,
        updatedFeeds,
        loadedFeeds,
        accounts,
      );
      expect(result[feedName][0].updatedAt).toBe(200);
    });

    test("handles a filtered feed with no loaded or updated feed", async () => {
      const feedName = "filtered-only";
      const feedsOptions = {
        [feedName]: { commentCid: "c1", accountId: mockAccountId },
      };
      const result = await getUpdatedFeeds(
        feedsOptions,
        { [feedName]: [{ timestamp: 100 }] },
        {},
        {},
        { [mockAccountId]: { pkc: {} } },
      );
      expect(result[feedName]).toEqual([]);
    });

    test("handles a loaded feed with no filtered feed", async () => {
      const feedName = "loaded-only";
      const feedsOptions = {
        [feedName]: { commentCid: "c1", accountId: mockAccountId },
      };
      const loadedReply = {
        communityAddress: "sub1",
        timestamp: 100,
      };
      const result = await getUpdatedFeeds(
        feedsOptions,
        {},
        {},
        { [feedName]: [loadedReply] },
        { [mockAccountId]: { pkc: {} } },
      );
      expect(result[feedName]).toEqual([loadedReply]);
    });

    test("returns existing updated feeds when all feed inputs are missing", async () => {
      const result = await getUpdatedFeeds(
        {},
        undefined as any,
        undefined as any,
        undefined as any,
        {},
      );
      expect(result).toEqual({});
    });

    test("keeps loaded reply when newer filtered candidate is invalid", async () => {
      const feedName = "feed1";
      const feedsOptions = {
        [feedName]: { commentCid: "c1", accountId: mockAccountId },
      };
      const loadedReply = {
        cid: "r1",
        communityAddress: "invalid-candidate-sub",
        timestamp: 100,
        updatedAt: 100,
      };
      const newerCandidate = {
        ...loadedReply,
        updatedAt: 200,
      };
      const pkc = { validateComment: () => Promise.reject(new Error("invalid")) };
      const accounts = { [mockAccountId]: { pkc } };
      const loadedFeeds = { [feedName]: [loadedReply] };
      const updatedFeeds = { [feedName]: [loadedReply] };
      const filteredSortedFeeds = { [feedName]: [newerCandidate] };

      const result = await getUpdatedFeeds(
        feedsOptions,
        filteredSortedFeeds,
        updatedFeeds,
        loadedFeeds,
        accounts,
      );
      expect(result[feedName][0].updatedAt).toBe(100);
    });
  });

  describe("feeds of a deleted account", () => {
    const deletedAccountId = "deleted-account-id";
    // a pkc that accepts every comment, to check that the community of a deleted account's feed
    // isn't blocked as having invalid comments
    const pkc = { validateComment: async () => {} };
    const getFeedsOptions = () => ({
      feed1: {
        commentCid: "c1",
        postCid: "p1",
        accountId: deletedAccountId,
        pageNumber: 1,
        repliesPerPage: 2,
        streamPage: true,
      },
    });

    beforeEach(() => {
      (accountsStore as any).getState = () => ({ accountsComments: {}, accounts: {} });
    });

    test("getLoadedFeeds leaves the feed as it was and keeps its community valid", async () => {
      // unique address, a blocked community stays blocked for the whole session
      const communityAddress = "deleted-account-loaded-replies-sub";
      const replies = [1, 2, 3].map((index) => ({
        cid: `deleted-account-loaded-reply-${index}`,
        communityAddress,
        timestamp: index,
      }));
      const loadedFeeds = { feed1: [] };
      const result = await getLoadedFeeds(getFeedsOptions(), loadedFeeds, { feed1: replies }, {});
      expect(result).toBe(loadedFeeds);
      expect(await commentIsValid(replies[0] as any, {}, pkc)).toBe(true);
    });

    test("getUpdatedFeeds leaves the feed as it was and keeps its community valid", async () => {
      const communityAddress = "deleted-account-updated-replies-sub";
      const loadedReply = {
        cid: "deleted-account-updated-reply",
        communityAddress,
        timestamp: 1,
        updatedAt: 1,
      };
      const updatedFeeds = { feed1: [loadedReply] };
      const result = await getUpdatedFeeds(
        getFeedsOptions(),
        { feed1: [{ ...loadedReply, updatedAt: 2 }] },
        updatedFeeds,
        { feed1: [loadedReply] },
        {},
      );
      expect(result.feed1).toBe(updatedFeeds.feed1);
      expect(await commentIsValid(loadedReply as any, {}, pkc)).toBe(true);
    });
  });
});
