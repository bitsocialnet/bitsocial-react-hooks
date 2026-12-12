import { act, waitFor as tlWaitFor } from "@testing-library/react";
import EventEmitter from "events";
import testUtils, { renderHook } from "../../lib/test-utils";
import useCommunitiesPagesStore, {
  resetCommunitiesPagesDatabaseAndStore,
  resetCommunitiesPagesStore,
  getCommunityFirstPageCid,
  getCommentFreshness,
  log,
} from "./communities-pages-store";
import { CommunityPage } from "../../types";
import communitiesStore from "../communities";
import accountsStore from "../accounts";
import { retireClient } from "../accounts/client-lifecycle";
import localForageLru from "../../lib/localforage-lru";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class MockPages {
  communityAddress: string;
  pageCids: { [pageCid: string]: string };
  pages: { [sortType: string]: CommunityPage };
  constructor({ communityAddress }: any) {
    this.communityAddress = communityAddress;
    this.pageCids = {
      new: `${communityAddress} new page cid`,
    };
    const hotPageCid = `${communityAddress} hot page cid`;
    this.pages = {
      hot: {
        nextCid: hotPageCid + " - next page cid",
        comments: this.getPageMockComments(hotPageCid),
      },
    };
  }

  async getPage(options: { cid: string }) {
    const cid = options?.cid;
    await sleep(200);
    const page: CommunityPage = {
      nextCid: cid + " - next page cid",
      comments: this.getPageMockComments(cid),
    };
    return page;
  }

  getPageMockComments(pageCid: string) {
    const commentCount = 100;
    let index = 0;
    const comments: any[] = [];
    while (index++ < commentCount) {
      comments.push({
        timestamp: index,
        cid: pageCid + " comment cid " + index,
        communityAddress: this.communityAddress,
        updatedAt: index,
      });
    }
    return comments;
  }
}

class MockCommunity {
  address: string;
  posts: MockPages;
  constructor({ address }: any) {
    this.address = address;
    this.posts = new MockPages({ communityAddress: address });
  }
  removeAllListeners() {}
}

const mockAccount: any = {
  id: "mock account id",
  pkc: {
    createCommunity: async ({ address, name, publicKey }: any) =>
      new MockCommunity({ address: address ?? name ?? publicKey }),
  },
};

describe("communities pages store", () => {
  beforeAll(() => {
    testUtils.silenceReactWarnings();
  });
  afterAll(async () => {
    testUtils.restoreAll();
  });

  let rendered: any, waitFor: any;
  beforeEach(async () => {
    rendered = renderHook<any, any>(() => useCommunitiesPagesStore());
    waitFor = testUtils.createWaitFor(rendered);
  });

  afterEach(async () => {
    await resetCommunitiesPagesDatabaseAndStore();
  });

  test("addNextCommunityPageToStore returns early when no communityFirstPageCid", async () => {
    const communityWithoutPosts = {
      address: "no-posts-address",
      posts: {},
    };
    const sortType = "new";

    await rendered.result.current.addNextCommunityPageToStore(
      communityWithoutPosts,
      sortType,
      mockAccount,
    );

    expect(Object.keys(rendered.result.current.communitiesPages).length).toBe(0);
  });

  test("addCommunityPageCommentsToStore returns early when no new comments", () => {
    const communityWithExistingComments = {
      address: "existing-comments-addr",
      posts: {
        pages: {
          hot: {
            comments: [
              {
                cid: "existing-hot-cid",
                timestamp: 100,
                updatedAt: 100,
                communityAddress: "existing-comments-addr",
              },
            ],
          },
        },
      },
    };

    act(() => {
      rendered.result.current.addCommunityPageCommentsToStore(communityWithExistingComments);
    });
    expect(rendered.result.current.comments["existing-hot-cid"]).toBeDefined();

    act(() => {
      rendered.result.current.addCommunityPageCommentsToStore(communityWithExistingComments);
    });
    expect(rendered.result.current.comments["existing-hot-cid"]).toBeDefined();
  });

  test("addCommunityPageCommentsToStore returns early when no community.posts.pages", () => {
    const communityWithoutPages = {
      address: "no-pages",
      posts: {},
    };

    act(() => {
      rendered.result.current.addCommunityPageCommentsToStore(communityWithoutPages);
    });

    expect(Object.keys(rendered.result.current.comments).length).toBe(0);
  });

  test("initial store", async () => {
    expect(rendered.result.current.communitiesPages).toEqual({});
    expect(typeof rendered.result.current.addNextCommunityPageToStore).toBe("function");
    expect(typeof rendered.result.current.invalidateCommunityPages).toBe("function");
  });

  test("invalidateCommunityPages returns early when no communityFirstPageCid", async () => {
    const communityWithoutPosts = {
      address: "no-pages-address",
      posts: {},
    };

    await act(async () => {
      await rendered.result.current.invalidateCommunityPages(communityWithoutPosts, "new");
    });

    expect(rendered.result.current.communitiesPages).toEqual({});
  });

  test("resetCommunitiesPagesDatabaseAndStore clears database and store", async () => {
    act(() => {
      rendered.result.current.addCommunityPageCommentsToStore({
        address: "db-reset-addr",
        posts: {
          pages: {
            hot: {
              comments: [{ cid: "db-c1", timestamp: 1, communityAddress: "s1" }],
            },
          },
        },
      });
    });
    await waitFor(() => rendered.result.current.comments["db-c1"]);
    await resetCommunitiesPagesDatabaseAndStore();
    const state = useCommunitiesPagesStore.getState();
    expect(state.comments["db-c1"]).toBeUndefined();
    expect(state.communitiesPages).toEqual({});
  });

  test("resetCommunitiesPagesStore after addNextCommunityPageToStore clears listeners and state", async () => {
    const mockCommunity = await mockAccount.pkc.createCommunity({
      address: "reset-listener-sub",
    });
    const sortType = "new";
    const firstPageCid = mockCommunity.posts.pageCids[sortType];

    act(() => {
      rendered.result.current.addNextCommunityPageToStore(mockCommunity, sortType, mockAccount);
    });
    await waitFor(
      () => rendered.result.current.communitiesPages[firstPageCid]?.comments?.length === 100,
    );

    await resetCommunitiesPagesStore();
    const state = useCommunitiesPagesStore.getState();
    expect(state.communitiesPages).toEqual({});
    expect(state.comments).toEqual({});
  });

  test("resetCommunitiesPagesStore clears store state", async () => {
    act(() => {
      rendered.result.current.addCommunityPageCommentsToStore({
        address: "tmp",
        posts: {
          pages: {
            hot: {
              comments: [{ cid: "c1", timestamp: 1, communityAddress: "s1" }],
            },
          },
        },
      });
    });
    expect(rendered.result.current.comments["c1"]).toBeDefined();
    await resetCommunitiesPagesStore();
    const state = useCommunitiesPagesStore.getState();
    expect(state.comments["c1"]).toBeUndefined();
    expect(state.communitiesPages).toEqual({});
  });

  test("addNextCommunityPageToStore scopes cached page clients per account", async () => {
    const createCommunityA = vi.fn(
      async ({ address, name, publicKey }: any) =>
        new MockCommunity({ address: address ?? name ?? publicKey }),
    );
    const createCommunityB = vi.fn(
      async ({ address, name, publicKey }: any) =>
        new MockCommunity({ address: address ?? name ?? publicKey }),
    );
    const accountA = { id: "account-a", pkc: { createCommunity: createCommunityA } };
    const accountB = { id: "account-b", pkc: { createCommunity: createCommunityB } };
    const community = new MockCommunity({ address: "shared-community-address" });
    const sortType = "new";
    const firstPageCid = community.posts.pageCids[sortType];
    const secondPageCid = `${firstPageCid} - next page cid`;

    await rendered.result.current.addNextCommunityPageToStore(community, sortType, accountA);
    await waitFor(() => rendered.result.current.communitiesPages[firstPageCid]);

    await rendered.result.current.addNextCommunityPageToStore(community, sortType, accountB);
    await waitFor(() => rendered.result.current.communitiesPages[secondPageCid]);

    expect(createCommunityA).toHaveBeenCalledTimes(1);
    expect(createCommunityB).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["old.bso", { name: "old.bso" }],
    [
      "12D3KooWN5rLmRJ8fWMwTtkDN7w2RgPPGRM4mtWTnfbjpi1Sh7zR",
      { publicKey: "12D3KooWN5rLmRJ8fWMwTtkDN7w2RgPPGRM4mtWTnfbjpi1Sh7zR" },
    ],
  ])(
    "uses the protocol lookup field for a legacy address-only record %s",
    async (address, expected) => {
      const createCommunity = vi.fn(async () => ({
        posts: { getPage: async () => ({ comments: [] }) },
      }));
      const community = { address, posts: { pageCids: { new: "page" } } };
      await useCommunitiesPagesStore
        .getState()
        .addNextCommunityPageToStore(community, "new", { id: "legacy", pkc: { createCommunity } });
      expect(createCommunity).toHaveBeenCalledWith(expected);
    },
  );

  test("cold page fetches use the cached record, and refresh a partial instance when the record arrives", async () => {
    const name = "pages.bso";
    const publicKey = "cached-public-key";
    const getPage = vi.fn(async () => ({ comments: [] }));
    const createCommunity = vi.fn(async () => ({ posts: { getPage } }));
    const account = { id: "identity-account", pkc: { createCommunity } };
    const partial = { address: name, name, publicKey, posts: { pageCids: { new: "partial" } } };
    const fetchNext = useCommunitiesPagesStore.getState().addNextCommunityPageToStore;
    await fetchNext(partial, "new", account);
    expect(createCommunity.mock.calls[0]).toEqual([{ name, publicKey }]);

    const cached = {
      ...partial,
      fetchedAt: 1234,
      clients: {},
      updateCid: "stored-record",
      raw: { communityIpfs: { name, posts: { pageCids: { custom: "first", newest: "second" } } } },
      posts: { pageCids: { custom: "first", newest: "second" } },
    };
    const { fetchedAt: _fetchedAt, ...expectedRecord } = cached;
    await Promise.all([fetchNext(cached, "custom", account), fetchNext(cached, "newest", account)]);
    expect(createCommunity).toHaveBeenCalledTimes(2);
    expect(createCommunity.mock.calls[1]).toEqual([expectedRecord]);
    expect(cached.fetchedAt).toBe(1234);
    expect(getPage.mock.calls).toEqual([
      [{ cid: "partial" }],
      [{ cid: "first" }],
      [{ cid: "second" }],
    ]);
  });

  test("a rejected cached record falls back to its identifiers and a failed lookup can be retried", async () => {
    const name = "cached.bso";
    const publicKey = "12D3KooWN5rLmRJ8fWMwTtkDN7w2RgPPGRM4mtWTnfbjpi1Sh7zR";
    const community = {
      address: name,
      name,
      publicKey,
      raw: { communityIpfs: { address: "previous.eth" } },
      posts: { pageCids: { new: "first", custom: "second" } },
    };
    const getPage = vi.fn(async () => ({ comments: [] }));
    const createCommunity = vi
      .fn()
      .mockRejectedValueOnce(Error("unsupported cached record"))
      .mockRejectedValueOnce(Error("lookup failed"))
      .mockRejectedValueOnce(Error("unsupported cached record"))
      .mockResolvedValue({ address: name, posts: { getPage } });
    const fetchNext = useCommunitiesPagesStore.getState().addNextCommunityPageToStore;
    const account = { id: "old-cache", pkc: { createCommunity } };

    await expect(fetchNext(community, "new", account)).rejects.toThrow("lookup failed");
    await Promise.all([
      fetchNext(community, "new", account),
      fetchNext(community, "custom", account),
    ]);
    expect(createCommunity.mock.calls).toEqual([
      [community],
      [{ name, publicKey }],
      [community],
      [{ name, publicKey }],
    ]);
    expect(getPage.mock.calls).toEqual([[{ cid: "first" }], [{ cid: "second" }]]);
  });

  test("a pending fetch sees the stored record that arrives during its retry", async () => {
    const community = {
      address: "late.bso",
      name: "late.bso",
      publicKey: "late-key",
      posts: { pageCids: { new: "late-cid" } },
    };
    const stored = { ...community, raw: { communityIpfs: { name: community.name } }, clients: {} };
    const original = communitiesStore.getState().communities;
    const createCommunity = vi.fn(async (options) => ({
      address: community.address,
      posts: {
        getPage: async () => {
          if (!options.raw) {
            communitiesStore.setState({ communities: { [community.publicKey]: stored } });
            throw Error("no record yet");
          }
          return { comments: [] };
        },
      },
    }));
    const account = { id: "late-account", pkc: { createCommunity } };
    const { restore } = await mockRetriesAndAccounts(10, () => ({ [account.id]: account }));
    try {
      await useCommunitiesPagesStore
        .getState()
        .addNextCommunityPageToStore(community, "new", account);
      expect(createCommunity.mock.calls).toEqual([
        [{ name: community.name, publicKey: community.publicKey }],
        [stored],
      ]);
      expect(useCommunitiesPagesStore.getState().communitiesPages["late-cid"]).toEqual({
        comments: [],
      });
    } finally {
      restore();
      communitiesStore.setState({ communities: original });
    }
  });

  test("observes a custom sort created during getPage, exactly once, and detaches on reset", async () => {
    const name = "states.bso";
    const publicKey = "states-key";
    const community = {
      address: name,
      name,
      publicKey,
      posts: { pageCids: { custom: "custom-first" } },
      modQueue: { pageCids: { pendingApproval: "pending-first" } },
    };
    const emitter = Object.assign(new EventEmitter(), { state: "stopped" });
    const rpcClients: Record<string, any> = {};
    const loading: { state?: string; listeners: number }[] = [];
    const getPage = vi.fn(async ({ cid }: { cid: string }) => {
      rpcClients.custom = { daemon: emitter };
      emitter.state = "fetching-ipfs";
      emitter.emit("statechange", emitter.state);
      await Promise.resolve();
      loading.push({
        state:
          communitiesStore.getState().communities[publicKey].posts.clients?.pkcRpcClients?.custom
            ?.daemon?.state,
        listeners: emitter.listenerCount("statechange"),
      });
      emitter.state = "stopped";
      emitter.emit("statechange", emitter.state);
      return { comments: [], nextCid: cid === "custom-first" ? "custom-next" : undefined };
    });
    const queueClient = new EventEmitter();
    const account = {
      id: "sort-account",
      pkc: {
        createCommunity: async () => ({
          posts: { clients: { pkcRpcClients: rpcClients }, getPage },
          modQueue: {
            clients: { pkcRpcClients: { pendingApproval: { daemon: queueClient } } },
            getPage: async () => {
              queueClient.emit("statechange", "stopped");
              return { comments: [] };
            },
          },
        }),
      },
    };
    const previousCommunities = communitiesStore.getState().communities;
    communitiesStore.setState({ communities: { [publicKey]: community } });
    try {
      const fetchNext = useCommunitiesPagesStore.getState().addNextCommunityPageToStore;
      await fetchNext(community, "custom", account);
      await fetchNext(community, "custom", account);
      await fetchNext(community, undefined, account, ["pendingApproval"]);
      expect(loading).toEqual([
        { state: "fetching-ipfs", listeners: 1 },
        { state: "fetching-ipfs", listeners: 1 },
      ]);
      const stored = communitiesStore.getState().communities[publicKey];
      expect(stored.posts.clients.pkcRpcClients.custom.daemon.state).toBe("stopped");
      expect(stored.modQueue.clients.pkcRpcClients.pendingApproval.daemon.state).toBe("stopped");
      expect(stored.posts.clients.pkcRpcClients.pendingApproval).toBeUndefined();
      await resetCommunitiesPagesStore();
      expect(emitter.listenerCount("statechange")).toBe(0);
      expect(queueClient.listenerCount("statechange")).toBe(0);
    } finally {
      communitiesStore.setState({ communities: previousCommunities });
    }
  });

  test("retiring a community page client releases listeners while the current read finishes", async () => {
    const daemon = new EventEmitter();
    const community = { address: "retire.bso", posts: { pageCids: { new: "retire-page" } } };
    const events: string[] = [];
    const pkc = {
      destroy: () => events.push("destroy"),
      createCommunity: async () => ({
        posts: {
          clients: { pkcRpcClients: { new: { daemon } } },
          getPage: async () => {
            events.push(`listeners: ${daemon.listenerCount("statechange")}`);
            retireClient(pkc);
            events.push(`listeners: ${daemon.listenerCount("statechange")}`);
            await Promise.resolve();
            events.push("read");
            return { comments: [] };
          },
        },
      }),
    };
    await act(async () => {
      await rendered.result.current.addNextCommunityPageToStore(community, "new", {
        id: "retire-account",
        pkc,
      });
    });
    expect(events).toEqual(["listeners: 1", "listeners: 0", "read", "destroy"]);
    expect(daemon.listenerCount("statechange")).toBe(0);
    expect(rendered.result.current.communitiesPages["retire-page"]).toEqual({ comments: [] });
  });

  test("replacing a page client clears only its own active sort states", async () => {
    const community = {
      address: "client-switch.bso",
      posts: { pageCids: { custom: "old-page", hot: "other-page", new: "new-page" } },
    };
    const fetchNext = useCommunitiesPagesStore.getState().addNextCommunityPageToStore;
    const makeAccount = (id: string, sorts: Record<string, { daemon: EventEmitter }>) => ({
      id,
      pkc: {
        createCommunity: async () => ({
          posts: {
            clients: { pkcRpcClients: sorts },
            getPage: async () => ({ comments: [] }),
          },
        }),
      },
    });
    const old = new EventEmitter();
    const shared = new EventEmitter();
    const other = new EventEmitter();
    const replacement = Object.assign(new EventEmitter(), { state: "stopped" });
    const clients = () =>
      communitiesStore.getState().communities[community.address].posts.clients.pkcRpcClients;
    const previousCommunities = communitiesStore.getState().communities;
    communitiesStore.setState({ communities: { [community.address]: community } });
    try {
      await fetchNext(
        community,
        "custom",
        makeAccount("one", {
          custom: { daemon: old },
          hot: { daemon: shared },
        }),
      );
      old.emit("statechange", "fetching-ipfs");
      shared.emit("statechange", "fetching-ipfs");
      expect(clients().custom.daemon.state).toBe("fetching-ipfs");

      await fetchNext(community, "hot", makeAccount("two", { hot: { daemon: other } }));
      other.emit("statechange", "fetching-ipfs");
      await fetchNext(community, "new", makeAccount("one", { custom: { daemon: replacement } }));
      expect(clients().custom.daemon.state).toBe("stopped");
      expect(clients().hot.daemon.state).toBe("fetching-ipfs");
      expect(old.listenerCount("statechange")).toBe(0);

      replacement.emit("statechange", "fetching-ipfs");
      old.emit("statechange", "stopped");
      expect(clients().custom.daemon.state).toBe("fetching-ipfs");
    } finally {
      communitiesStore.setState({ communities: previousCommunities });
    }
  });

  test("addNextCommunityPageToStore scopes modQueue pages per account and skips global comment caching", async () => {
    const sharedPageCid = "shared pendingApproval page cid";
    const makeModQueueCommunity = (accountId: string) => ({
      address: "shared-community-address",
      modQueue: {
        pageCids: { pendingApproval: sharedPageCid },
        clients: {},
        getPage: vi.fn(async ({ cid }: any) => ({
          nextCid: undefined,
          comments: [
            {
              cid: `${accountId}-${cid}-comment`,
              communityAddress: "shared-community-address",
              pendingApproval: true,
              timestamp: 1,
              updatedAt: 1,
            },
          ],
        })),
      },
      removeAllListeners() {},
    });
    const createCommunityA = vi.fn(async () => makeModQueueCommunity("account-a"));
    const createCommunityB = vi.fn(async () => makeModQueueCommunity("account-b"));
    const accountA = { id: "account-a", pkc: { createCommunity: createCommunityA } };
    const accountB = { id: "account-b", pkc: { createCommunity: createCommunityB } };
    const community = {
      address: "shared-community-address",
      modQueue: {
        pageCids: { pendingApproval: sharedPageCid },
      },
    };

    await rendered.result.current.addNextCommunityPageToStore(
      community as any,
      "new",
      accountA as any,
      ["pendingApproval"],
    );
    await waitFor(
      () =>
        rendered.result.current.communitiesPages[`account-a:${sharedPageCid}`]?.comments?.length,
    );

    await rendered.result.current.addNextCommunityPageToStore(
      community as any,
      "new",
      accountB as any,
      ["pendingApproval"],
    );
    await waitFor(
      () =>
        rendered.result.current.communitiesPages[`account-b:${sharedPageCid}`]?.comments?.length,
    );

    expect(rendered.result.current.communitiesPages[sharedPageCid]).toBeUndefined();
    expect(rendered.result.current.comments).toEqual({});
    expect(createCommunityA).toHaveBeenCalledTimes(1);
    expect(createCommunityB).toHaveBeenCalledTimes(1);
  });

  test("addNextCommunityPageToStore drops the pages a community update no longer links to", async () => {
    const communityAddress = "superseded-pages-community";
    const modQueuePageCid = "superseded-pages mod queue page cid";
    const getPage = async ({ cid }: any) => ({
      nextCid: cid.endsWith(" 2") ? undefined : `${cid} 2`,
      comments: [],
    });
    const account: any = {
      id: "superseded-pages-account",
      pkc: {
        createCommunity: async ({ address, name, publicKey }: any) => ({
          address: address ?? name ?? publicKey,
          posts: { getPage, clients: {} },
          modQueue: { getPage, clients: {} },
          removeAllListeners() {},
        }),
      },
    };
    const getCommunityRecord = (version: string) => ({
      address: communityAddress,
      posts: { pageCids: { new: `${version} new page cid`, hot: "unchanged hot page cid" } },
      modQueue: { pageCids: { pendingApproval: modQueuePageCid } },
    });
    // a community missing from the communities store keeps its pages
    const otherCommunity = {
      address: "superseded-pages-other-community",
      posts: { pageCids: { new: "other community new page cid" } },
    };
    const previousCommunities = communitiesStore.getState().communities;
    const pageKeys = () => Object.keys(useCommunitiesPagesStore.getState().communitiesPages).sort();

    try {
      const firstRecord = getCommunityRecord("v1");
      communitiesStore.setState({
        communities: { ...previousCommunities, [communityAddress]: firstRecord },
      });
      const { addNextCommunityPageToStore } = useCommunitiesPagesStore.getState();
      await addNextCommunityPageToStore(firstRecord, "new", account);
      await addNextCommunityPageToStore(firstRecord, "new", account);
      await addNextCommunityPageToStore(firstRecord, "hot", account);
      await addNextCommunityPageToStore(firstRecord, "new", account, ["pendingApproval"]);
      await addNextCommunityPageToStore(otherCommunity, "new", account);
      expect(pageKeys()).toEqual(
        [
          "v1 new page cid",
          "v1 new page cid 2",
          "unchanged hot page cid",
          `${account.id}:${modQueuePageCid}`,
          "other community new page cid",
        ].sort(),
      );

      // a community update replaces the "new" page chain and the feed fetches the new one
      const updatedRecord = getCommunityRecord("v2");
      communitiesStore.setState({
        communities: { ...previousCommunities, [communityAddress]: updatedRecord },
      });
      await addNextCommunityPageToStore(updatedRecord, "new", account);
      expect(pageKeys()).toEqual(
        [
          "v2 new page cid",
          "unchanged hot page cid",
          `${account.id}:${modQueuePageCid}`,
          "other community new page cid",
        ].sort(),
      );

      // a page fetched with the replaced record, e.g. in flight during the update, keeps the
      // stored record's chain
      await addNextCommunityPageToStore(firstRecord, "new", account);
      expect(pageKeys()).toContain("v2 new page cid");
      expect(pageKeys()).toContain("v1 new page cid");

      // the next page of the current chain drops it, and a replaced mod queue chain is dropped too
      const modQueueUpdatedRecord = {
        ...updatedRecord,
        modQueue: { pageCids: { pendingApproval: "superseded-pages new mod queue page cid" } },
      };
      communitiesStore.setState({
        communities: { ...previousCommunities, [communityAddress]: modQueueUpdatedRecord },
      });
      await addNextCommunityPageToStore(modQueueUpdatedRecord, "new", account);
      await addNextCommunityPageToStore(modQueueUpdatedRecord, "new", account, ["pendingApproval"]);
      expect(pageKeys()).toEqual(
        [
          "v2 new page cid",
          "v2 new page cid 2",
          "unchanged hot page cid",
          `${account.id}:superseded-pages new mod queue page cid`,
          "other community new page cid",
        ].sort(),
      );
    } finally {
      communitiesStore.setState({ communities: previousCommunities });
    }
  });

  test("invalidateCommunityPages clears stored page chains for posts", async () => {
    const firstPageCid = "invalidate-posts-page-1";
    const secondPageCid = "invalidate-posts-page-2";
    const db = localForageLru.createInstance({ name: "bitsocialReactHooks-communitiesPages" });

    await db.setItem(firstPageCid, {
      nextCid: secondPageCid,
      comments: [{ cid: `${firstPageCid}-comment`, communityAddress: "invalidate-posts" }],
    });
    await db.setItem(secondPageCid, {
      comments: [{ cid: `${secondPageCid}-comment`, communityAddress: "invalidate-posts" }],
    });
    useCommunitiesPagesStore.setState({
      communitiesPages: {
        [firstPageCid]: {
          nextCid: secondPageCid,
          comments: [{ cid: `${firstPageCid}-comment`, communityAddress: "invalidate-posts" }],
        },
        [secondPageCid]: {
          comments: [{ cid: `${secondPageCid}-comment`, communityAddress: "invalidate-posts" }],
        },
      },
    });

    await rendered.result.current.invalidateCommunityPages(
      {
        address: "invalidate-posts",
        posts: { pageCids: { new: firstPageCid } },
      },
      "new",
    );

    expect(useCommunitiesPagesStore.getState().communitiesPages[firstPageCid]).toBeUndefined();
    expect(useCommunitiesPagesStore.getState().communitiesPages[secondPageCid]).toBeUndefined();
    expect(await db.getItem(firstPageCid)).toBeUndefined();
    expect(await db.getItem(secondPageCid)).toBeUndefined();
  });

  test("invalidateCommunityPages returns early when no first page cid", async () => {
    useCommunitiesPagesStore.setState({
      communitiesPages: {
        existing: {
          comments: [{ cid: "existing-comment", communityAddress: "existing-sub" }],
        },
      },
    });

    await rendered.result.current.invalidateCommunityPages(
      {
        address: "no-pages",
        posts: {},
      },
      "new",
    );

    expect(useCommunitiesPagesStore.getState().communitiesPages.existing).toBeDefined();
  });

  test("getCommentFreshness returns 0 when comment undefined (branch 26)", () => {
    expect(getCommentFreshness(undefined)).toBe(0);
  });

  test("getCommunityFirstPageCid throws when sortType empty", () => {
    expect(() =>
      getCommunityFirstPageCid({ address: "addr", posts: {} } as any, "", "posts"),
    ).toThrow();
  });

  test("getCommunityFirstPageCid returns undefined when no sort is published", () => {
    expect(
      getCommunityFirstPageCid({ address: "addr", posts: {} } as any, undefined, "posts"),
    ).toBeUndefined();
  });

  test("getCommunityFirstPageCid returns nextCid when pages preloaded", () => {
    const community = {
      address: "addr",
      posts: {
        pages: {
          hot: {
            nextCid: "first-page-cid",
            comments: [{ cid: "c1" }],
          },
        },
      },
    };
    expect(getCommunityFirstPageCid(community as any, "hot", "posts")).toBe("first-page-cid");
  });

  test("getCommunityFirstPageCid returns pageCids when no preloaded pages", () => {
    const community = {
      address: "addr",
      posts: {
        pageCids: { hot: "page-cid-from-pageCids" },
      },
    };
    expect(getCommunityFirstPageCid(community as any, "hot", "posts")).toBe(
      "page-cid-from-pageCids",
    );
  });

  test("getCommunityFirstPageCid reads the complete preloaded page for a client-served sort", () => {
    const community = {
      address: "addr",
      posts: { pages: { hot: { comments: [{ cid: "c1" }] } } },
    };
    // 'active' is served from the preloaded hot page, which has no next page
    expect(getCommunityFirstPageCid(community as any, "active", "posts")).toBeUndefined();

    const pagedCommunity = {
      address: "addr",
      posts: {
        pages: { hot: { nextCid: "hot-next", comments: [{ cid: "c1" }] } },
        pageCids: { active: "active-first-page" },
      },
    };
    expect(getCommunityFirstPageCid(pagedCommunity as any, "active", "posts")).toBe(
      "active-first-page",
    );
  });

  test("getCommunityFirstPageCid defaults pageType to posts", () => {
    const community = {
      address: "addr",
      posts: {
        pageCids: { hot: "default-posts-page-cid" },
      },
    };
    expect(getCommunityFirstPageCid(community as any, "hot")).toBe("default-posts-page-cid");
  });

  test("getCommunityFirstPageCid accepts strict community refs without address", () => {
    const community = {
      name: "news.bso",
      publicKey: "12D3KooWNews",
      posts: {
        pageCids: { hot: "strict-ref-page-cid" },
      },
    };

    expect(getCommunityFirstPageCid(community as any, "hot")).toBe("strict-ref-page-cid");
  });

  test("fetchPage returns cached page when in database", async () => {
    const mockCommunity = await mockAccount.pkc.createCommunity({
      address: "community address 1",
    });
    const sortType = "new";
    const firstPageCid = mockCommunity.posts.pageCids[sortType];
    const cachedPage = {
      nextCid: firstPageCid + " - next",
      comments: [{ cid: "cached-1", communityAddress: "community address 1" }],
    };
    const db = localForageLru.createInstance({ name: "bitsocialReactHooks-communitiesPages" });
    await db.setItem(firstPageCid, cachedPage);

    act(() => {
      rendered.result.current.addNextCommunityPageToStore(mockCommunity, sortType, mockAccount);
    });

    await waitFor(
      () =>
        rendered.result.current.communitiesPages[firstPageCid]?.nextCid ===
        firstPageCid + " - next",
    );
    expect(rendered.result.current.communitiesPages[firstPageCid].comments).toHaveLength(1);
  });

  test("invalidateCommunityPages removes loaded page chain from store and database", async () => {
    const mockCommunity = await mockAccount.pkc.createCommunity({
      address: "invalidate-pages-community",
    });
    const sortType = "new";
    const firstPageCid = mockCommunity.posts.pageCids[sortType];
    const db = localForageLru.createInstance({ name: "bitsocialReactHooks-communitiesPages" });

    await act(async () => {
      await rendered.result.current.addNextCommunityPageToStore(
        mockCommunity,
        sortType,
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.communitiesPages[firstPageCid]?.nextCid);

    const secondPageCid = rendered.result.current.communitiesPages[firstPageCid].nextCid;
    await act(async () => {
      await rendered.result.current.addNextCommunityPageToStore(
        mockCommunity,
        sortType,
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.communitiesPages[secondPageCid]?.comments?.length);

    expect(await db.getItem(firstPageCid)).toBeDefined();
    expect(await db.getItem(secondPageCid)).toBeDefined();

    await act(async () => {
      await rendered.result.current.invalidateCommunityPages(mockCommunity, sortType);
    });

    expect(useCommunitiesPagesStore.getState().communitiesPages[firstPageCid]).toBeUndefined();
    expect(useCommunitiesPagesStore.getState().communitiesPages[secondPageCid]).toBeUndefined();
    expect(await db.getItem(firstPageCid)).toBeUndefined();
    expect(await db.getItem(secondPageCid)).toBeUndefined();
  });

  test("fetchPage onError logs when getPage rejects", async () => {
    const mockCommunity = await mockAccount.pkc.createCommunity({
      address: "community address 1",
    });
    const sortType = "new";
    const firstPageCid = mockCommunity.posts.pageCids[sortType];
    const getPageOrig = MockPages.prototype.getPage;
    MockPages.prototype.getPage = async () => {
      throw new Error("getPage failed");
    };

    const utils = await import("../../lib/utils");
    const retryOrig = utils.default.retryInfinity;
    (utils.default as any).retryInfinity = async (fn: () => Promise<any>, opts?: any) => {
      try {
        return await fn();
      } catch (e) {
        opts?.onError?.(e);
        throw e;
      }
    };

    const logSpy = vi.spyOn(log, "error").mockImplementation(() => {});
    try {
      await act(async () => {
        try {
          await rendered.result.current.addNextCommunityPageToStore(
            mockCommunity,
            sortType,
            mockAccount,
          );
        } catch {
          // expected
        }
      });

      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining("failed community.posts.getPage"),
        { errorCode: "Error" },
      );
    } finally {
      logSpy.mockRestore();
      (utils.default as any).retryInfinity = retryOrig;
      MockPages.prototype.getPage = getPageOrig;
    }
  });

  test("a page fetch that kept failing through a long outage loads within a minute of the network returning", async () => {
    const mockCommunity = await mockAccount.pkc.createCommunity({
      address: "community address 1",
    });
    const sortType = "new";
    const firstPageCid = mockCommunity.posts.pageCids[sortType];
    const getPageOrig = MockPages.prototype.getPage;
    let networkDown = true;
    MockPages.prototype.getPage = async function (this: MockPages, options: { cid: string }) {
      if (networkDown) {
        throw Error("network unreachable");
      }
      return {
        nextCid: options.cid + " - next page cid",
        comments: this.getPageMockComments(options.cid),
      };
    };
    const logSpy = vi.spyOn(log, "error").mockImplementation(() => {});
    vi.useFakeTimers();

    try {
      void rendered.result.current.addNextCommunityPageToStore(
        mockCommunity,
        sortType,
        mockAccount,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000);
      });
      expect(useCommunitiesPagesStore.getState().communitiesPages[firstPageCid]).toBeUndefined();

      networkDown = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60 * 1000);
      });
      expect(
        useCommunitiesPagesStore.getState().communitiesPages[firstPageCid]?.comments?.length,
      ).toBe(100);
    } finally {
      vi.useRealTimers();
      logSpy.mockRestore();
      MockPages.prototype.getPage = getPageOrig;
    }
  });

  test("addCidToAccountComment error is logged when it rejects", async () => {
    const addCidSpy = vi.fn().mockRejectedValue(new Error("addCid failed"));
    const accountsGetState = accountsStore.getState;
    (accountsStore as any).getState = () => ({
      ...accountsGetState(),
      accountsActionsInternal: { addCidToAccountComment: addCidSpy },
    });

    const mockCommunity = await mockAccount.pkc.createCommunity({
      address: "community address 1",
    });
    const sortType = "new";
    const childSpy = vi.spyOn(log, "child").mockReturnValue(log);
    const logSpy = vi.spyOn(log, "error").mockImplementation(() => {});

    act(() => {
      rendered.result.current.addNextCommunityPageToStore(mockCommunity, sortType, mockAccount);
    });

    await waitFor(() => Object.keys(rendered.result.current.communitiesPages).length > 0);
    await new Promise((r) => setTimeout(r, 100));

    expect(logSpy).toHaveBeenCalledWith(
      "communitiesPagesStore.addNextCommunityPageToStore addCidToAccountComment error",
      expect.objectContaining({ commentCid: expect.any(String), errorCode: "Error" }),
    );

    childSpy.mockRestore();
    logSpy.mockRestore();
    (accountsStore as any).getState = accountsGetState;
  });

  test("onCommunityPostsClientsStateChange returns empty object when community missing", async () => {
    let capturedCb: ((...args: any[]) => void) | null = null;
    const utilsMod = await import("../../lib/utils");
    const origPageClients = utilsMod.default.pageClientsOnStateChange;
    utilsMod.default.pageClientsOnStateChange = (_clients: any, cb: any) => {
      capturedCb = cb;
    };

    const mockCommunity = await mockAccount.pkc.createCommunity({
      address: "client-state-sub-addr",
    });
    const sortType = "new";

    await act(async () => {
      await rendered.result.current.addNextCommunityPageToStore(
        mockCommunity,
        sortType,
        mockAccount,
      );
    });

    await waitFor(() => Object.keys(rendered.result.current.communitiesPages).length > 0);
    expect(capturedCb).toBeTruthy();

    communitiesStore.setState({ communities: {} });
    capturedCb!("state", "type", "sort", "url");
    expect(communitiesStore.getState().communities).toEqual({});

    utilsMod.default.pageClientsOnStateChange = origPageClients;
  });

  test("onCommunityPostsClientsStateChange updates client state when community exists", async () => {
    let capturedCb: ((...args: any[]) => void) | null = null;
    const utilsMod = await import("../../lib/utils");
    const origPageClients = utilsMod.default.pageClientsOnStateChange;
    utilsMod.default.pageClientsOnStateChange = (_clients: any, cb: any) => {
      capturedCb = cb;
    };

    const mockCommunity = await mockAccount.pkc.createCommunity({
      address: "client-state-live-sub-addr",
    });
    communitiesStore.setState({
      communities: {
        [mockCommunity.address]: {
          address: mockCommunity.address,
          posts: { clients: {} },
        },
      },
    });

    await act(async () => {
      await rendered.result.current.addNextCommunityPageToStore(mockCommunity, "new", mockAccount);
    });

    expect(capturedCb).toBeTruthy();
    capturedCb!("fetching", "ipfs", "new", "http://client.example");
    expect(
      communitiesStore.getState().communities[mockCommunity.address].posts.clients.ipfs.new[
        "http://client.example"
      ],
    ).toEqual({
      state: "fetching",
    });

    utilsMod.default.pageClientsOnStateChange = origPageClients;
  });

  test("add next pages from community.posts.pageCids", async () => {
    const mockCommunity = await mockAccount.pkc.createCommunity({
      address: "community address 1",
    });
    // in the mock, sortType 'new' is only on community.pageCids
    const sortType = "new";
    const communityAddress1FirstPageCid = mockCommunity.posts.pageCids[sortType];

    act(() => {
      rendered.result.current.addNextCommunityPageToStore(mockCommunity, sortType, mockAccount);
    });

    // wait for first page to be defined
    await waitFor(
      () =>
        rendered.result.current.communitiesPages[communityAddress1FirstPageCid].nextCid ===
        communityAddress1FirstPageCid + " - next page cid",
    );
    expect(rendered.result.current.communitiesPages[communityAddress1FirstPageCid].nextCid).toBe(
      communityAddress1FirstPageCid + " - next page cid",
    );
    expect(
      rendered.result.current.communitiesPages[communityAddress1FirstPageCid].comments.length,
    ).toBe(100);

    // comments are individually stored in comments store
    const firstCommentCid =
      rendered.result.current.communitiesPages[communityAddress1FirstPageCid].comments[0].cid;
    expect(rendered.result.current.comments[firstCommentCid].cid).toBe(firstCommentCid);
    expect(Object.keys(rendered.result.current.comments).length).toBe(100);

    act(() => {
      rendered.result.current.addNextCommunityPageToStore(mockCommunity, sortType, mockAccount);
    });

    // wait for second page to be defined
    const communityAddress1SecondPageCid = `${communityAddress1FirstPageCid} - next page cid`;
    await waitFor(
      () =>
        rendered.result.current.communitiesPages[communityAddress1SecondPageCid].nextCid ===
        communityAddress1SecondPageCid + " - next page cid",
    );
    expect(rendered.result.current.communitiesPages[communityAddress1SecondPageCid].nextCid).toBe(
      communityAddress1SecondPageCid + " - next page cid",
    );
    expect(
      rendered.result.current.communitiesPages[communityAddress1SecondPageCid].comments.length,
    ).toBe(100);

    // no more pages
    const getPage = MockPages.prototype.getPage;
    MockPages.prototype.getPage = async (options) => ({ comments: [], nextCid: undefined });

    act(() => {
      rendered.result.current.addNextCommunityPageToStore(mockCommunity, sortType, mockAccount);
    });

    // wait for third page to be defined
    const communityAddress1ThirdPageCid = `${communityAddress1SecondPageCid} - next page cid`;
    await waitFor(
      () =>
        rendered.result.current.communitiesPages[communityAddress1ThirdPageCid].nextCid ===
        undefined,
    );
    expect(rendered.result.current.communitiesPages[communityAddress1ThirdPageCid].nextCid).toBe(
      undefined,
    );
    expect(
      rendered.result.current.communitiesPages[communityAddress1ThirdPageCid].comments.length,
    ).toBe(0);

    // adding a next page when no more pages does nothing
    const previousCommunityPagesFetchedCount = Object.keys(
      rendered.result.current.communitiesPages,
    ).length;
    act(() => {
      rendered.result.current.addNextCommunityPageToStore(mockCommunity, sortType, mockAccount);
    });
    await expect(
      tlWaitFor(() => {
        if (
          !(
            Object.keys(rendered.result.current.communitiesPages).length >
            previousCommunityPagesFetchedCount
          )
        )
          throw new Error("condition not met");
      }),
    ).rejects.toThrow();
    expect(Object.keys(rendered.result.current.communitiesPages).length).toBe(
      previousCommunityPagesFetchedCount,
    );

    // restore mock
    MockPages.prototype.getPage = getPage;
  });

  test("add next pages from community.posts.pages", async () => {
    const mockCommunity = await mockAccount.pkc.createCommunity({
      address: "community address 1",
    });
    // in the mock, sortType 'hot' is only on community.pages
    const sortType = "hot";
    const communityAddress1FirstPageCid = mockCommunity.posts.pages[sortType].nextCid;

    act(() => {
      rendered.result.current.addNextCommunityPageToStore(mockCommunity, sortType, mockAccount);
    });

    // wait for first page to be defined
    await waitFor(
      () =>
        rendered.result.current.communitiesPages[communityAddress1FirstPageCid].nextCid ===
        communityAddress1FirstPageCid + " - next page cid",
    );
    expect(rendered.result.current.communitiesPages[communityAddress1FirstPageCid].nextCid).toBe(
      communityAddress1FirstPageCid + " - next page cid",
    );
    expect(
      rendered.result.current.communitiesPages[communityAddress1FirstPageCid].comments.length,
    ).toBe(100);

    act(() => {
      rendered.result.current.addNextCommunityPageToStore(mockCommunity, sortType, mockAccount);
    });

    // wait for second page to be defined
    const communityAddress1SecondPageCid = `${communityAddress1FirstPageCid} - next page cid`;
    await waitFor(
      () =>
        rendered.result.current.communitiesPages[communityAddress1SecondPageCid].nextCid ===
        communityAddress1SecondPageCid + " - next page cid",
    );
    expect(rendered.result.current.communitiesPages[communityAddress1SecondPageCid].nextCid).toBe(
      communityAddress1SecondPageCid + " - next page cid",
    );
    expect(
      rendered.result.current.communitiesPages[communityAddress1SecondPageCid].comments.length,
    ).toBe(100);

    // no more pages
    const getPage = MockPages.prototype.getPage;
    MockPages.prototype.getPage = async (options) => ({ comments: [], nextCid: undefined });

    act(() => {
      rendered.result.current.addNextCommunityPageToStore(mockCommunity, sortType, mockAccount);
    });

    // wait for third page to be defined
    const communityAddress1ThirdPageCid = `${communityAddress1SecondPageCid} - next page cid`;
    await waitFor(
      () =>
        rendered.result.current.communitiesPages[communityAddress1ThirdPageCid].nextCid ===
        undefined,
    );
    expect(rendered.result.current.communitiesPages[communityAddress1ThirdPageCid].nextCid).toBe(
      undefined,
    );
    expect(
      rendered.result.current.communitiesPages[communityAddress1ThirdPageCid].comments.length,
    ).toBe(0);

    // adding a next page when no more pages does nothing
    const previousCommunityPagesFetchedCount = Object.keys(
      rendered.result.current.communitiesPages,
    ).length;
    act(() => {
      rendered.result.current.addNextCommunityPageToStore(mockCommunity, sortType, mockAccount);
    });
    await expect(
      tlWaitFor(() => {
        if (
          !(
            Object.keys(rendered.result.current.communitiesPages).length >
            previousCommunityPagesFetchedCount
          )
        )
          throw new Error("condition not met");
      }),
    ).rejects.toThrow();
    expect(Object.keys(rendered.result.current.communitiesPages).length).toBe(
      previousCommunityPagesFetchedCount,
    );

    // restore mock
    MockPages.prototype.getPage = getPage;
  });

  test("page comments without updatedAt are still indexed on first insert", async () => {
    const mockCommunity = await mockAccount.pkc.createCommunity({
      address: "community address 1",
    });
    const sortType = "new";
    const firstPageCid = mockCommunity.posts.pageCids[sortType];
    const commentCid = firstPageCid + " comment-no-updated-at";
    const getPageOriginal = MockPages.prototype.getPage;
    MockPages.prototype.getPage = async (options) => {
      const cid = options?.cid;
      await sleep(200);
      return {
        nextCid: cid + " - next page cid",
        comments: [
          {
            cid: commentCid,
            timestamp: 100,
            communityAddress: "community address 1",
            // no updatedAt - should still be indexed via max(updatedAt??0, timestamp, 0)
          },
        ],
      };
    };
    act(() => {
      rendered.result.current.addNextCommunityPageToStore(mockCommunity, sortType, mockAccount);
    });
    await waitFor(() => {
      expect(rendered.result.current.comments[commentCid]).toBeDefined();
    });
    expect(rendered.result.current.comments[commentCid].cid).toBe(commentCid);
    expect(rendered.result.current.comments[commentCid].timestamp).toBe(100);
    expect(rendered.result.current.comments[commentCid].updatedAt).toBeUndefined();
    MockPages.prototype.getPage = getPageOriginal;
  });

  test("existing fresher indexed comment is not overwritten by older/empty-freshness page data", async () => {
    const mockCommunity = await mockAccount.pkc.createCommunity({
      address: "community address 2",
    });
    const sortType = "new";
    const firstPageCid = mockCommunity.posts.pageCids[sortType];
    const secondPageCid = firstPageCid + " - next page cid";
    const sharedCommentCid = "shared-comment-fresher-wins";
    const getPageOriginal = MockPages.prototype.getPage;
    MockPages.prototype.getPage = async (options) => {
      const cid = options?.cid;
      await sleep(200);
      if (cid === firstPageCid) {
        return {
          nextCid: secondPageCid,
          comments: [
            {
              cid: sharedCommentCid,
              timestamp: 50,
              updatedAt: 100,
              communityAddress: "community address 2",
            },
          ],
        };
      }
      if (cid === secondPageCid) {
        return {
          nextCid: secondPageCid + " - next page cid",
          comments: [
            {
              cid: sharedCommentCid,
              timestamp: 50,
              updatedAt: 10,
              communityAddress: "community address 2",
            },
          ],
        };
      }
      return { nextCid: undefined, comments: [] };
    };
    act(() => {
      rendered.result.current.addNextCommunityPageToStore(mockCommunity, sortType, mockAccount);
    });
    await waitFor(() => {
      expect(rendered.result.current.comments[sharedCommentCid]).toBeDefined();
    });
    expect(rendered.result.current.comments[sharedCommentCid].updatedAt).toBe(100);
    act(() => {
      rendered.result.current.addNextCommunityPageToStore(mockCommunity, sortType, mockAccount);
    });
    await waitFor(() => {
      expect(rendered.result.current.communitiesPages[secondPageCid]).toBeDefined();
    });
    expect(rendered.result.current.comments[sharedCommentCid].updatedAt).toBe(100);
    MockPages.prototype.getPage = getPageOriginal;
  });

  // a client whose page fetches fail, e.g. because its options point to a dead gateway
  const createDeadGatewayPkc = () => ({
    createCommunity: async ({ address, name, publicKey }: any) => {
      const community = new MockCommunity({ address: address ?? name ?? publicKey });
      community.posts.getPage = async () => {
        throw Error("dead gateway");
      };
      return community;
    },
  });

  // a working client that counts its page fetches, and holds them until release() when gated
  const createWorkingPkc = ({ gated = false } = {}) => {
    let release = () => {};
    const gate = gated ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
    const pkc: any = {
      getPageCalls: 0,
      release: () => release(),
      createCommunity: async ({ address, name, publicKey }: any) => {
        const community = new MockCommunity({ address: address ?? name ?? publicKey });
        const getPage = community.posts.getPage.bind(community.posts);
        community.posts.getPage = async (options: { cid: string }) => {
          pkc.getPageCalls++;
          await gate;
          return getPage(options);
        };
        return community;
      },
    };
    return pkc;
  };

  // retry failed page fetches every retryTimeout ms, with the accounts store holding getAccounts()
  const mockRetriesAndAccounts = async (retryTimeout: number, getAccounts: () => any) => {
    const utils = (await import("../../lib/utils")).default;
    const { retryInfinityMinTimeout, retryInfinityMaxTimeout } = utils;
    utils.retryInfinityMinTimeout = retryTimeout;
    utils.retryInfinityMaxTimeout = retryTimeout;
    const accountsGetState = accountsStore.getState;
    (accountsStore as any).getState = () => ({ ...accountsGetState(), accounts: getAccounts() });
    const logSpy = vi.spyOn(log, "error").mockImplementation(() => {});
    const restore = () => {
      logSpy.mockRestore();
      (accountsStore as any).getState = accountsGetState;
      utils.retryInfinityMinTimeout = retryInfinityMinTimeout;
      utils.retryInfinityMaxTimeout = retryInfinityMaxTimeout;
    };
    return { logSpy, restore };
  };

  test("a failing page fetch continues with the pkc client setAccount gave its account, and loads the page", async () => {
    const account: any = { id: "edited account id", pkc: createDeadGatewayPkc() };
    let storedAccount = account;
    const { logSpy, restore } = await mockRetriesAndAccounts(10, () => ({
      [account.id]: storedAccount,
    }));

    try {
      const community = await mockAccount.pkc.createCommunity({
        address: "edited account community address",
      });
      const sortType = "new";
      const firstPageCid = community.posts.pageCids[sortType];
      const fetching = rendered.result.current.addNextCommunityPageToStore(
        community,
        sortType,
        account,
      );
      await tlWaitFor(() => expect(logSpy).toHaveBeenCalled());

      // setAccount changed the protocol options and nothing requests the page again.
      storedAccount = { ...account, pkc: createWorkingPkc() };
      account.pkc.destroy = vi.fn();
      retireClient(account.pkc, storedAccount);
      // A retry timer doesn't need to keep the retired client alive.
      expect(account.pkc.destroy).toHaveBeenCalledTimes(1);
      await act(async () => {
        await fetching;
      });
      expect(
        useCommunitiesPagesStore.getState().communitiesPages[firstPageCid]?.comments?.length,
      ).toBe(100);
    } finally {
      restore();
    }
  });

  test("a page fetch retrying with a replaced pkc client doesn't keep the new client waiting, and then takes the page the new client fetched", async () => {
    const account: any = { id: "replaced pkc account id", pkc: createDeadGatewayPkc() };
    let storedAccount = account;
    // the old fetch sleeps 1.5 s between attempts, the new client doesn't wait for it
    const { logSpy, restore } = await mockRetriesAndAccounts(1500, () => ({
      [account.id]: storedAccount,
    }));

    try {
      const community = await mockAccount.pkc.createCommunity({
        address: "replaced pkc community address",
      });
      const sortType = "new";
      const firstPageCid = community.posts.pageCids[sortType];
      const fetchingWithDeadGateway = rendered.result.current.addNextCommunityPageToStore(
        community,
        sortType,
        account,
      );
      await tlWaitFor(() => expect(logSpy).toHaveBeenCalled());

      // setAccount gave the account a new pkc client, e.g. after its options were fixed
      const newPkc = createWorkingPkc();
      storedAccount = { ...account, pkc: newPkc };
      await act(async () => {
        await rendered.result.current.addNextCommunityPageToStore(
          community,
          sortType,
          storedAccount,
        );
      });
      expect(
        useCommunitiesPagesStore.getState().communitiesPages[firstPageCid]?.comments?.length,
      ).toBe(100);

      // once it wakes up, the old fetch continues with the new client and finds the page cached
      await act(async () => {
        await fetchingWithDeadGateway;
      });
      expect(newPkc.getPageCalls).toBe(1);
    } finally {
      restore();
    }
  });

  test("a page fetch whose pkc client was replaced stops if a fetch with the new client is already pending", async () => {
    const account: any = { id: "handed over account id", pkc: createDeadGatewayPkc() };
    let storedAccount = account;
    const { logSpy, restore } = await mockRetriesAndAccounts(10, () => ({
      [account.id]: storedAccount,
    }));

    try {
      const community = await mockAccount.pkc.createCommunity({
        address: "handed over community address",
      });
      const sortType = "new";
      const firstPageCid = community.posts.pageCids[sortType];
      const failingFetch = rendered.result.current.addNextCommunityPageToStore(
        community,
        sortType,
        account,
      );
      await tlWaitFor(() => expect(logSpy).toHaveBeenCalled());

      const newPkc = createWorkingPkc({ gated: true });
      storedAccount = { ...account, pkc: newPkc };
      const newClientFetch = rendered.result.current.addNextCommunityPageToStore(
        community,
        sortType,
        storedAccount,
      );
      await expect(failingFetch).rejects.toThrow("dead gateway");

      newPkc.release();
      await act(async () => {
        await newClientFetch;
      });
      expect(
        useCommunitiesPagesStore.getState().communitiesPages[firstPageCid]?.comments?.length,
      ).toBe(100);
      expect(newPkc.getPageCalls).toBe(1);
    } finally {
      restore();
    }
  });

  test("a page fetch failing with one account's client doesn't keep other accounts from the page, and stops once that account is deleted", async () => {
    const failingAccount: any = { id: "failing client account id", pkc: createDeadGatewayPkc() };
    const otherAccount: any = { id: "other account id", pkc: mockAccount.pkc };
    let storedAccounts: any = {
      [failingAccount.id]: failingAccount,
      [otherAccount.id]: otherAccount,
    };
    const { logSpy, restore } = await mockRetriesAndAccounts(10, () => storedAccounts);

    try {
      const community = await mockAccount.pkc.createCommunity({
        address: "failing client community address",
      });
      const sortType = "new";
      const firstPageCid = community.posts.pageCids[sortType];
      const failingFetch = rendered.result.current.addNextCommunityPageToStore(
        community,
        sortType,
        failingAccount,
      );
      await tlWaitFor(() => expect(logSpy).toHaveBeenCalled());

      // the failing account doesn't start a second fetch of the page
      const secondFetch = rendered.result.current.addNextCommunityPageToStore(
        community,
        sortType,
        failingAccount,
      );
      await expect(
        Promise.race([secondFetch, sleep(1000).then(() => "fetched again")]),
      ).resolves.toBe(undefined);

      // another account, e.g. the one the user switched to, fetches the page with its own client
      await act(async () => {
        await rendered.result.current.addNextCommunityPageToStore(
          community,
          sortType,
          otherAccount,
        );
      });
      expect(
        useCommunitiesPagesStore.getState().communitiesPages[firstPageCid]?.comments?.length,
      ).toBe(100);

      // deleting the failing account stops its retries
      storedAccounts = { [otherAccount.id]: otherAccount };
      const stillRetrying = sleep(1000).then(() => "still retrying");
      await expect(Promise.race([failingFetch, stillRetrying])).rejects.toThrow("dead gateway");
    } finally {
      restore();
    }
  });

  test("a page fetch with another account's client that hasn't failed yet isn't started again", async () => {
    let getPageCalls = 0;
    const createCountingPkc = () => ({
      createCommunity: async ({ address, name, publicKey }: any) => {
        const community = new MockCommunity({ address: address ?? name ?? publicKey });
        const getPage = community.posts.getPage.bind(community.posts);
        community.posts.getPage = async (options: { cid: string }) => {
          getPageCalls++;
          return getPage(options);
        };
        return community;
      },
    });
    const account1: any = { id: "deduplicated account 1 id", pkc: createCountingPkc() };
    const account2: any = { id: "deduplicated account 2 id", pkc: createCountingPkc() };
    const community = await mockAccount.pkc.createCommunity({
      address: "deduplicated community address",
    });
    const sortType = "new";
    const firstPageCid = community.posts.pageCids[sortType];

    await act(async () => {
      await Promise.all([
        rendered.result.current.addNextCommunityPageToStore(community, sortType, account1),
        rendered.result.current.addNextCommunityPageToStore(community, sortType, account2),
      ]);
    });
    expect(
      useCommunitiesPagesStore.getState().communitiesPages[firstPageCid]?.comments?.length,
    ).toBe(100);
    expect(getPageCalls).toBe(1);
  });
});
