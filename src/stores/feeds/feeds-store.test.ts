import { act, waitFor as tlWaitFor } from "@testing-library/react";
import testUtils, { renderHook } from "../../lib/test-utils";
import useFeedsStore, { defaultPostsPerPage as postsPerPage } from "./feeds-store";
import { CommunityPage } from "../../types";
import communitiesStore from "../communities";
import communitiesPagesStore from "../communities-pages";
import EventEmitter from "events";
import accountsStore from "../accounts";
import { retireClient } from "../accounts/client-lifecycle";
import { setPkcJs } from "../..";
import PkcJsMock from "../../lib/pkc-js/pkc-js-mock";
import { setOnlineStatus } from "../../lib/online-status";

const communityGetPageCommentCount = 100;

const toCommunities = (communityKeys: string[]) =>
  communityKeys.map((communityKey) => ({ address: communityKey }) as any);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class MockPages {
  communityAddress: string;
  pageCids: { [pageCid: string]: string };
  constructor({ communityAddress }: any) {
    this.communityAddress = communityAddress;
    this.pageCids = {
      new: `${communityAddress} new page cid`,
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

  async validatePage(page: any) {}

  getPageMockComments(pageCid: string) {
    let index = 0;
    const comments: any[] = [];
    while (index++ < communityGetPageCommentCount) {
      comments.push({
        timestamp: index,
        cid: pageCid + " comment cid " + index,
        communityAddress: this.communityAddress,
      });
    }
    return comments;
  }
}

class MockCommunity extends EventEmitter {
  address: string;
  posts: MockPages;
  constructor({ address }: any) {
    super();
    this.address = address;
    this.posts = new MockPages({ communityAddress: address });
  }
  async update() {}
}

const mockAccount: any = {
  id: "mock account id",
  pkc: {
    createCommunity: async ({ address, name, publicKey }: any) =>
      new MockCommunity({ address: address ?? name ?? publicKey }),
    getCommunity: async (options: { address: string }) =>
      new MockCommunity({ address: options?.address }),
    communities: [],
    async validateComment(comment: any) {},
  },
  blockedAddresses: {},
  blockedCids: {},
};

describe("feeds store", () => {
  let accountsStoreGetState = accountsStore.getState;
  beforeAll(() => {
    // set pkc-js mock
    setPkcJs(PkcJsMock);

    testUtils.silenceReactWarnings();

    // mock accountsStore
    // @ts-ignore
    accountsStore.getState = () => ({
      accounts: { [mockAccount.id]: mockAccount },
      accountsActionsInternal: { addCidToAccountComment: async (comment: any) => {} },
    });
  });
  afterAll(async () => {
    // restore accountsStore
    // @ts-ignore
    accountsStore.getState = accountsStoreGetState;

    testUtils.restoreAll();

    // error when resetting accounts store, not sure why
    try {
      await testUtils.resetDatabasesAndStores();
    } catch (e) {
      // console.error(e)
    }
  });

  let rendered: any, waitFor: any;
  beforeEach(async () => {
    rendered = renderHook<any, any>(() => useFeedsStore());
    waitFor = testUtils.createWaitFor(rendered);
  });

  test("initial store", async () => {
    expect(rendered.result.current.feedsOptions).toEqual({});
    expect(rendered.result.current.bufferedFeeds).toEqual({});
    expect(rendered.result.current.bufferedFeedsCommunitiesPostCounts).toEqual({});
    expect(rendered.result.current.loadedFeeds).toEqual({});
    expect(rendered.result.current.updatedFeeds).toEqual({});
    expect(typeof rendered.result.current.addFeedToStore).toBe("function");
    expect(typeof rendered.result.current.incrementFeedPageNumber).toBe("function");
    expect(typeof rendered.result.current.updateFeeds).toBe("function");
  });

  test("a client change during moderation validation retries without dropping loaded posts", async () => {
    const address = "queue";
    const rows = ["one", "two"].map((cid) => ({
      cid,
      communityAddress: address,
      timestamp: 1,
      updatedAt: 1,
      pendingApproval: true,
    }));
    const refreshed = rows.map((post) => ({ ...post, updatedAt: 2 }));
    const current = {
      ...mockAccount,
      pkc: { validateComment: vi.fn().mockResolvedValue(undefined) },
    };
    const original = {
      ...mockAccount,
      pkc: {
        validateComment: async () => {
          account = current;
          retireClient(original.pkc, current);
        },
      },
    };
    let account = original;
    const snapshot = accountsStore.getState();
    const getState = vi.spyOn(accountsStore, "getState").mockImplementation(() => ({
      ...snapshot,
      accounts: { [account.id]: account },
    }));
    const previous = useFeedsStore.getState();
    const { communities } = communitiesStore.getState();
    const { communitiesPages } = communitiesPagesStore.getState();
    const counts: number[] = [];
    const unsubscribe = useFeedsStore.subscribe((state) =>
      counts.push(state.loadedFeeds.queue.length),
    );
    try {
      communitiesStore.setState({
        communities: {
          [address]: { address, updatedAt: 1, modQueue: { pageCids: { pendingApproval: "page" } } },
        },
      });
      communitiesPagesStore.setState({
        communitiesPages: { [account.id + ":page"]: { comments: refreshed } },
      });
      act(() => {
        useFeedsStore.setState({
          feedsOptions: {
            queue: {
              communities: toCommunities([address]),
              communityKeys: [address],
              accountId: account.id,
              sortType: "new",
              modQueue: ["pendingApproval"],
              pageNumber: 1,
              postsPerPage: 2,
            },
          },
          loadedFeeds: { queue: rows },
        });
        previous.updateFeeds();
      });
      await vi.waitFor(() => expect(useFeedsStore.getState().loadedFeeds.queue).toEqual(refreshed));
      expect(counts.every((length) => length === 2)).toBe(true);
      expect(current.pkc.validateComment).toHaveBeenCalled();
    } finally {
      unsubscribe();
      getState.mockRestore();
      communitiesStore.setState({ communities });
      communitiesPagesStore.setState({ communitiesPages });
      act(() => useFeedsStore.setState(previous));
    }
  });

  test("abandoned searches keep their cache but only subscribed windows recalculate", async () => {
    const previous = useFeedsStore.getState();
    const { startFeedAutoUpdate, stopFeedAutoUpdate, updateFeeds } = previous;
    const { communities } = communitiesStore.getState();
    const keys = Array.from({ length: 65 }, (_, i) => `board-${i}`);
    const timestamp = Math.floor(Date.now() / 1000);
    const boards = (updatedAt: number) =>
      Object.fromEntries(
        keys.map((address) => [
          address,
          {
            address,
            updatedAt,
            posts: {
              pages: {
                new: {
                  comments: [{ communityAddress: address, cid: address, timestamp, updatedAt }],
                },
              },
            },
          },
        ]),
      );
    const windows = [1, 7, 30, 365];
    const searches = Array.from({ length: 7 }, (_, i) => i);
    const filters = searches.map(() => vi.fn(() => true));
    const names = searches.flatMap((query) => windows.map((days) => `${query}-${days}`));
    const feedsOptions = Object.fromEntries(
      searches.flatMap((query) =>
        windows.map((days) => [
          `${query}-${days}`,
          {
            communities: toCommunities(keys),
            communityKeys: keys,
            sortType: "new",
            accountId: mockAccount.id,
            pageNumber: 1,
            postsPerPage: 2,
            newerThan: days * 86400,
            filter: { key: String(query), filter: filters[query] },
          },
        ]),
      ),
    );
    const { startCommunityAutoUpdate, stopCommunityAutoUpdate } = communitiesStore.getState();
    try {
      communitiesStore.setState({
        communities: boards(1),
        startCommunityAutoUpdate: async () => {},
        stopCommunityAutoUpdate: async () => {},
      });
      act(() => {
        useFeedsStore.setState({ feedsOptions });
        for (const name of names) startFeedAutoUpdate(name, "catalog");
        startFeedAutoUpdate("1-1", "second reader");
        updateFeeds();
      });
      await vi.waitFor(() => expect(useFeedsStore.getState().loadedFeeds["6-365"]).toHaveLength(2));
      const cached = useFeedsStore.getState();
      for (const name of names.slice(4)) stopFeedAutoUpdate(name, "catalog");
      for (const filter of filters) filter.mockClear();
      communitiesStore.setState({ communities: boards(2) });
      act(() => updateFeeds());
      await vi.waitFor(() =>
        expect(useFeedsStore.getState().updatedFeeds["0-1"][0].updatedAt).toBe(2),
      );
      const next = useFeedsStore.getState();
      expect(filters[0]).toHaveBeenCalledTimes(4 * keys.length);
      expect(filters[1]).toHaveBeenCalledTimes(keys.length);
      for (const filter of filters.slice(2)) expect(filter).not.toHaveBeenCalled();
      expect(next.updatedFeeds["1-1"][0].updatedAt).toBe(2);
      expect(next.loadedFeeds["6-365"]).toBe(cached.loadedFeeds["6-365"]);
      expect(next.bufferedFeeds["6-365"]).toBe(cached.bufferedFeeds["6-365"]);
      expect(next.updatedFeeds["6-365"]).toBe(cached.updatedFeeds["6-365"]);
      expect(next.feedsHaveMore["6-365"]).toBe(true);
      expect(next.feedsCommunityKeysWithMore["6-365"]).toBe(
        cached.feedsCommunityKeysWithMore["6-365"],
      );

      // A buffered feed can subscribe again without adding it or receiving a new record.
      act(() => startFeedAutoUpdate("6-365", "catalog"));
      await vi.waitFor(() =>
        expect(useFeedsStore.getState().updatedFeeds["6-365"][0].updatedAt).toBe(2),
      );
      expect(useFeedsStore.getState().loadedFeeds["6-365"]).toBe(cached.loadedFeeds["6-365"]);
    } finally {
      stopFeedAutoUpdate("1-1", "second reader");
      for (const name of names) stopFeedAutoUpdate(name, "catalog");
      communitiesStore.setState({ communities, startCommunityAutoUpdate, stopCommunityAutoUpdate });
      act(() => useFeedsStore.setState(previous));
    }
  });

  test("add feed, increment page, block address", async () => {
    const communityAddresses = ["community address 1"];
    const sortType = "new";
    const feedName = JSON.stringify([mockAccount?.id, sortType, communityAddresses]);

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        sortType,
        mockAccount,
      );
    });

    // wait for feed to be added
    await waitFor(() => rendered.result.current.feedsOptions[feedName]);
    expect(rendered.result.current.feedsOptions[feedName].pageNumber).toBe(1);
    expect(rendered.result.current.feedsOptions[feedName].sortType).toBe(sortType);
    expect(rendered.result.current.feedsOptions[feedName].communityKeys).toEqual(
      communityAddresses,
    );

    // wait for feed to load
    await waitFor(() => rendered.result.current.loadedFeeds[feedName].length > 0);
    // community was added to communities store
    expect(communitiesStore.getState().communities[communityAddresses[0]]).not.toBe(undefined);
    // feeds become defined
    expect(rendered.result.current.bufferedFeeds[feedName]).not.toBe(undefined);
    expect(rendered.result.current.loadedFeeds[feedName]).not.toBe(undefined);
    expect(rendered.result.current.updatedFeeds[feedName].length).toBe(
      rendered.result.current.loadedFeeds[feedName].length,
    );
    expect(rendered.result.current.bufferedFeedsCommunitiesPostCounts[feedName]).not.toBe(
      undefined,
    );
    expect(rendered.result.current.feedsHaveMore[feedName]).toBe(true);
    // communities pages fetch 1 page
    expect(Object.keys(communitiesPagesStore.getState().communitiesPages).length).toBe(1);
    // buffered feed has 1 page
    expect(rendered.result.current.bufferedFeeds[feedName].length).toBe(
      communityGetPageCommentCount - postsPerPage,
    );
    expect(
      rendered.result.current.bufferedFeedsCommunitiesPostCounts[feedName][communityAddresses[0]],
    ).toBe(communityGetPageCommentCount - postsPerPage);
    expect(rendered.result.current.feedsHaveMore[feedName]).toBe(true);
    // loaded feed has 1 page
    expect(rendered.result.current.loadedFeeds[feedName].length).toBe(postsPerPage);
    expect(rendered.result.current.updatedFeeds[feedName].length).toBe(
      rendered.result.current.loadedFeeds[feedName].length,
    );

    // increment page
    act(() => {
      rendered.result.current.incrementFeedPageNumber(feedName);
    });

    // wait for new page
    await waitFor(() => rendered.result.current.loadedFeeds[feedName].length >= postsPerPage * 2);
    // page was incremented
    expect(rendered.result.current.feedsOptions[feedName].pageNumber).toBe(2);
    // feed options are unchanged
    expect(rendered.result.current.feedsOptions[feedName].sortType).toBe(sortType);
    expect(rendered.result.current.feedsOptions[feedName].communityKeys).toEqual(
      communityAddresses,
    );
    // loaded feed has correct post counts
    expect(rendered.result.current.loadedFeeds[feedName].length).toBe(postsPerPage * 2);
    // buffered feed has 1 page less
    const bufferedFeedPostCount = communityGetPageCommentCount - postsPerPage * 2;
    expect(rendered.result.current.bufferedFeeds[feedName].length).toBe(bufferedFeedPostCount);
    expect(
      rendered.result.current.bufferedFeedsCommunitiesPostCounts[feedName][communityAddresses[0]],
    ).toBe(bufferedFeedPostCount);
    expect(rendered.result.current.feedsHaveMore[feedName]).toBe(true);

    // bufferedFeedsCommunitiesPostCounts now too low (50), wait for buffered feeds to fetch next page
    await waitFor(
      () => rendered.result.current.bufferedFeeds[feedName].length > bufferedFeedPostCount,
    );
    expect(rendered.result.current.bufferedFeeds[feedName].length).toBe(
      bufferedFeedPostCount + communityGetPageCommentCount,
    );
    expect(
      rendered.result.current.bufferedFeedsCommunitiesPostCounts[feedName][communityAddresses[0]],
    ).toBe(bufferedFeedPostCount + communityGetPageCommentCount);
    expect(rendered.result.current.feedsHaveMore[feedName]).toBe(true);

    // save communities pages count to make sure they don't change
    const communitiesPagesCount = Object.keys(
      communitiesPagesStore.getState().communitiesPages,
    ).length;

    // account blocks the community address
    const newMockAccount = { ...mockAccount, blockedAddresses: { [communityAddresses[0]]: true } };
    // @ts-ignore
    accountsStore.getState = () => ({
      accounts: { [mockAccount.id]: newMockAccount },
      accountsActionsInternal: { addCidToAccountComment: async (comment: any) => {} },
    });
    accountsStore.setState(() => ({
      accounts: { [mockAccount.id]: newMockAccount },
    }));

    // wait for bufferedFeed to go to 0 because the only address is blocked
    await waitFor(() => rendered.result.current.bufferedFeeds[feedName].length === 0);
    expect(rendered.result.current.bufferedFeeds[feedName].length).toBe(0);
    expect(
      rendered.result.current.bufferedFeedsCommunitiesPostCounts[feedName][communityAddresses[0]],
    ).toBe(0);
    expect(rendered.result.current.feedsHaveMore[feedName]).toBe(false);
    // loaded feed is unaffected
    expect(rendered.result.current.loadedFeeds[feedName].length).toBe(postsPerPage * 2);

    // make sure no more communities pages get added for the blocked address
    await expect(
      tlWaitFor(() => {
        if (
          !(
            Object.keys(communitiesPagesStore.getState().communitiesPages).length >
            communitiesPagesCount
          )
        )
          throw new Error("condition not met");
      }),
    ).rejects.toThrow();
    expect(Object.keys(communitiesPagesStore.getState().communitiesPages).length).toBe(
      communitiesPagesCount,
    );
  });

  test("addFeedToStore accepts isBufferedFeed null (branch 110)", async () => {
    const feedName = "null-buffered-feed";
    const communityAddresses = ["community address 1"];
    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        "new",
        mockAccount,
        null as any,
      );
    });
    await waitFor(() => rendered.result.current.feedsOptions[feedName]);
    expect(rendered.result.current.feedsOptions[feedName]).toBeDefined();
  });

  test("addFeedToStore rejects communityKeys that do not match communities", async () => {
    await expect(
      rendered.result.current.addFeedToStore(
        "mismatched-community-keys",
        toCommunities(["community address 1"]),
        ["community address 2"],
        "new",
        mockAccount,
      ),
    ).rejects.toThrow(/communityKeys .* do not match communities/);
  });

  test("duplicate feed add returns early without overwriting", async () => {
    const feedName = "duplicate-feed";
    const communityAddresses = ["community address 1"];
    const sortType = "new";

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        sortType,
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.feedsOptions[feedName]);
    const optsBefore = rendered.result.current.feedsOptions[feedName];

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        sortType,
        mockAccount,
      );
    });
    expect(rendered.result.current.feedsOptions[feedName]).toBe(optsBefore);
  });

  test("incrementFeedPageNumber before loaded throws", async () => {
    const feedName = "early-increment-feed";
    const communityAddresses = ["community address 1"];
    const sortType = "new";

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        sortType,
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.feedsOptions[feedName]);

    expect(() => {
      act(() => {
        rendered.result.current.incrementFeedPageNumber(feedName);
      });
    }).toThrow();
  });

  test("initializeFeedsStore early return on second addFeedToStore", async () => {
    const feed1 = "init-feed-1";
    const feed2 = "init-feed-2";
    const communityAddresses = ["community address 1"];
    const sortType = "new";

    act(() => {
      rendered.result.current.addFeedToStore(
        feed1,
        toCommunities(communityAddresses),
        communityAddresses,
        sortType,
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.feedsOptions[feed1]);

    act(() => {
      rendered.result.current.addFeedToStore(
        feed2,
        toCommunities(communityAddresses),
        communityAddresses,
        sortType,
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.feedsOptions[feed2]);
    expect(rendered.result.current.feedsOptions[feed1]).toBeDefined();
    expect(rendered.result.current.feedsOptions[feed2]).toBeDefined();
  });

  test("updateFeedsOnAccountsBlockedAddressesChange returns when blocked address not in feeds", async () => {
    const communityAddresses = ["community address 1"];
    const feedName = JSON.stringify([mockAccount?.id, "new", communityAddresses]);
    const otherAddress = "other-sub-not-in-feed";

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        "new",
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);

    const blockedAccount = {
      ...mockAccount,
      blockedAddresses: { [otherAddress]: true },
    };
    (accountsStore as any).getState = () => ({
      accounts: { [mockAccount.id]: blockedAccount },
      accountsActionsInternal: { addCidToAccountComment: async () => {} },
    });
    accountsStore.setState(() => ({
      accounts: { [mockAccount.id]: blockedAccount },
    }));

    await new Promise((r) => setTimeout(r, 150));
  });

  test("addCommunitiesPagesOnLowBufferedFeeds skips blocked community", async () => {
    const sub1 = "community address 1";
    const sub2 = "community address 2";
    const communityAddresses = [sub1, sub2];
    const sortType = "new";
    const feedName = JSON.stringify([mockAccount?.id, sortType, communityAddresses]);

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        sortType,
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);

    const blockedAccount = {
      ...mockAccount,
      blockedAddresses: { [sub2]: true },
    };
    (accountsStore as any).getState = () => ({
      accounts: { [mockAccount.id]: blockedAccount },
      accountsActionsInternal: { addCidToAccountComment: async () => {} },
    });
    accountsStore.setState(() => ({
      accounts: { [mockAccount.id]: blockedAccount },
    }));

    await new Promise((r) => setTimeout(r, 200));
  });

  test("addCommunitiesPagesOnLowBufferedFeeds skips cache-expired community", async () => {
    const communityAddresses = ["community address 1"];
    const feedName = JSON.stringify([mockAccount?.id, "new", communityAddresses]);

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        "new",
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);

    const sub = communitiesStore.getState().communities[communityAddresses[0]];
    communitiesStore.setState((state: any) => ({
      communities: {
        ...state.communities,
        [communityAddresses[0]]: { ...sub, fetchedAt: 0 },
      },
    }));

    act(() => rendered.result.current.incrementFeedPageNumber(feedName));
    await new Promise((r) => setTimeout(r, 300));

    communitiesStore.setState((state: any) => ({
      communities: {
        ...state.communities,
        [communityAddresses[0]]: sub,
      },
    }));
  });

  // a React Native app that starts offline computes its first feed before NetInfo reports, while
  // the unknown status reads as online, and gets no community update to recompute it afterwards
  test("setOnlineStatus(false) recomputes a feed that skipped an expired cache", async () => {
    const communityAddress = "online status expired cache community";
    const feedName = JSON.stringify([mockAccount?.id, "new", [communityAddress]]);
    communitiesStore.setState((state: any) => ({
      communities: {
        ...state.communities,
        [communityAddress]: {
          address: communityAddress,
          updatedAt: 1,
          fetchedAt: 0,
          posts: {
            pages: {
              new: { comments: [{ cid: "offline cid", communityAddress, timestamp: 1 }] },
            },
          },
        },
      },
    }));
    Object.defineProperty(navigator, "onLine", { value: undefined, configurable: true });
    try {
      act(() => {
        rendered.result.current.addFeedToStore(
          feedName,
          toCommunities([communityAddress]),
          [communityAddress],
          "new",
          mockAccount,
        );
      });
      await waitFor(() => rendered.result.current.feedsHaveMore[feedName] !== undefined);
      expect(rendered.result.current.loadedFeeds[feedName]).toEqual([]);

      setOnlineStatus(false);
      await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);
      expect(rendered.result.current.loadedFeeds[feedName]).toContainEqual(
        expect.objectContaining({ cid: "offline cid" }),
      );
    } finally {
      setOnlineStatus(undefined);
      delete (navigator as any).onLine;
    }
  });

  test("a feed holds its communities and fetches pages only while it has subscribers", async () => {
    const communityAddress = "feed subscribers community";
    const communityRef = { address: communityAddress };
    const feedName = JSON.stringify([mockAccount?.id, "new", [communityAddress], "subscribers"]);
    const feedSubscriberId = `feed:${feedName}`;
    const { startCommunityAutoUpdate, stopCommunityAutoUpdate } = communitiesStore.getState();
    const { addNextCommunityPageToStore } = communitiesPagesStore.getState();
    const startSpy = vi.fn((...args: any[]) => startCommunityAutoUpdate(...args));
    const stopSpy = vi.fn((...args: any[]) => stopCommunityAutoUpdate(...args));
    const addNextPageSpy = vi.fn(async () => {});
    communitiesStore.setState({
      startCommunityAutoUpdate: startSpy,
      stopCommunityAutoUpdate: stopSpy,
    });
    const getPageFetchesForCommunity = () =>
      addNextPageSpy.mock.calls.filter((call: any[]) => call[0]?.address === communityAddress)
        .length;
    const setLowBufferedPostCount = (name = feedName) =>
      act(() => {
        useFeedsStore.setState((state: any) => ({
          bufferedFeedsCommunitiesPostCounts: {
            ...state.bufferedFeedsCommunitiesPostCounts,
            [name]: { [communityAddress]: 0 },
          },
        }));
      });

    try {
      // a store-level caller adds the feed without subscribing
      act(() => {
        rendered.result.current.addFeedToStore(
          feedName,
          [communityRef],
          [communityAddress],
          "new",
          mockAccount,
        );
      });
      await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);
      expect(startSpy).not.toHaveBeenCalled();

      act(() => {
        rendered.result.current.startFeedAutoUpdate(feedName, "hook 1");
        rendered.result.current.startFeedAutoUpdate(feedName, "hook 2");
      });
      expect(startSpy).toHaveBeenCalledTimes(1);
      expect(startSpy).toHaveBeenCalledWith(
        communityRef,
        feedSubscriberId,
        expect.objectContaining({ id: mockAccount.id }),
      );

      act(() => rendered.result.current.stopFeedAutoUpdate(feedName, "hook 1"));
      expect(stopSpy).not.toHaveBeenCalled();
      act(() => rendered.result.current.stopFeedAutoUpdate(feedName, "hook 2"));
      expect(stopSpy).toHaveBeenCalledTimes(1);
      expect(stopSpy).toHaveBeenCalledWith(communityRef, feedSubscriberId);

      // During the grace period a low count can drive one fetch. Another feed's
      // refresh must not use this paused feed's stale count to fetch more pages.
      communitiesPagesStore.setState({ addNextCommunityPageToStore: addNextPageSpy });
      setLowBufferedPostCount();
      expect(getPageFetchesForCommunity()).toBe(1);
      act(() => {
        useFeedsStore.setState(({ bufferedFeedsCommunitiesPostCounts }) => ({
          bufferedFeedsCommunitiesPostCounts: { ...bufferedFeedsCommunitiesPostCounts },
        }));
      });
      expect(getPageFetchesForCommunity()).toBe(1);
      addNextPageSpy.mockClear();

      // once the grace period ends, the hidden feed stops fetching pages
      const now = Date.now();
      const dateNowSpy = vi.spyOn(Date, "now").mockReturnValue(now + 10 * 60 * 1000);
      try {
        setLowBufferedPostCount();
        expect(getPageFetchesForCommunity()).toBe(0);

        // A second feed on this board just entered its grace period. Waking the
        // first feed must not retry the second feed's low count as well.
        const recent = "just paused";
        act(() => {
          const store = useFeedsStore.getState();
          store.addFeedToStore(recent, [communityRef], [communityAddress], "new", mockAccount);
          store.startFeedAutoUpdate(recent, "reader");
          store.stopFeedAutoUpdate(recent, "reader");
        });
        setLowBufferedPostCount(recent);
        expect(getPageFetchesForCommunity()).toBe(1);
        addNextPageSpy.mockClear();

        // A remounted useFeed adds the existing feed again before subscribing.
        act(() => {
          rendered.result.current.addFeedToStore(
            feedName,
            [communityRef],
            [communityAddress],
            "new",
            mockAccount,
          );
          rendered.result.current.startFeedAutoUpdate(feedName, "hook 1");
        });
        expect(getPageFetchesForCommunity()).toBe(1);
        expect(startSpy).toHaveBeenCalledTimes(3);
      } finally {
        dateNowSpy.mockRestore();
      }
    } finally {
      act(() => rendered.result.current.stopFeedAutoUpdate(feedName, "hook 1"));
      communitiesStore.setState({ startCommunityAutoUpdate, stopCommunityAutoUpdate });
      communitiesPagesStore.setState({ addNextCommunityPageToStore });
    }
  });

  test("a feed paused during validation catches up on direct store access", async () => {
    const address = "paused during validation";
    const ref = toCommunities([address]);
    const add = (name: string) =>
      useFeedsStore.getState().addFeedToStore(name, ref, [address], "new", mockAccount);
    const { startFeedAutoUpdate, stopFeedAutoUpdate, updateFeeds } = useFeedsStore.getState();
    await act(async () => {
      await add("paused");
      await add("other");
      startFeedAutoUpdate("paused", "reader");
    });
    await tlWaitFor(() =>
      expect(useFeedsStore.getState().updatedFeeds.paused).toHaveLength(postsPerPage),
    );
    const cached = useFeedsStore.getState().updatedFeeds.paused;
    const post = cached[0];
    const newer = { ...post, updatedAt: post.timestamp + 1 };
    const validate = vi
      .spyOn(mockAccount.pkc, "validateComment")
      .mockImplementationOnce(async () => {
        stopFeedAutoUpdate("paused", "reader");
      });
    try {
      act(() => {
        communitiesPagesStore.setState((state: any) => ({
          comments: { ...state.comments, [post.cid]: newer },
        }));
        updateFeeds();
      });
      await tlWaitFor(() =>
        expect(useFeedsStore.getState().updatedFeeds.other[0].updatedAt).toBe(newer.updatedAt),
      );
      expect(validate).toHaveBeenCalled();
      expect(useFeedsStore.getState().updatedFeeds.paused).toBe(cached);

      // Store-level consumers do not mount a hook or start an auto-update subscription.
      await act(async () => {
        await add("paused");
      });
      await tlWaitFor(() =>
        expect(useFeedsStore.getState().updatedFeeds.paused[0].updatedAt).toBe(newer.updatedAt),
      );
    } finally {
      stopFeedAutoUpdate("paused", "reader");
      validate.mockRestore();
    }
  });

  test("updateFeedsAgain when updateFeeds called twice quickly", async () => {
    await new Promise((r) => setTimeout(r, 300));
    const updateFeedsSpy = vi.spyOn(useFeedsStore.getState(), "updateFeeds");

    try {
      act(() => {
        useFeedsStore.getState().updateFeeds();
        useFeedsStore.getState().updateFeeds();
      });

      await waitFor(() => updateFeedsSpy.mock.calls.length >= 3);
      expect(updateFeedsSpy).toHaveBeenCalledTimes(3);
    } finally {
      updateFeedsSpy.mockRestore();
    }
  });

  test("updateFeedsOnAccountsBlockedAddressesChange calls updateFeeds when blocked address is in feed", async () => {
    const communityAddresses = ["community address 1"];
    const feedName = JSON.stringify([mockAccount?.id, "new", communityAddresses]);

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        "new",
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);

    const blockedAccount = {
      ...mockAccount,
      blockedAddresses: { [communityAddresses[0]]: true },
    };
    (accountsStore as any).getState = () => ({
      accounts: { [mockAccount.id]: blockedAccount },
      accountsActionsInternal: { addCidToAccountComment: async () => {} },
    });
    accountsStore.setState(() => ({
      accounts: { [mockAccount.id]: blockedAccount },
    }));

    await waitFor(() => rendered.result.current.bufferedFeeds[feedName]?.length === 0);
    expect(rendered.result.current.bufferedFeeds[feedName].length).toBe(0);
  });

  test("addCommunitiesToCommunitiesStore catch when addCommunityToStore rejects", async () => {
    const rejectAddress = "community-reject-address";
    const addOrig = communitiesStore.getState().addCommunityToStore;
    communitiesStore.setState((s: any) => ({
      ...s,
      addCommunityToStore: () => Promise.reject(new Error("add failed")),
    }));

    act(() => {
      rendered.result.current.addFeedToStore(
        JSON.stringify([mockAccount?.id, "new", [rejectAddress]]),
        toCommunities([rejectAddress]),
        [rejectAddress],
        "new",
        mockAccount,
      );
    });
    await new Promise((r) => setTimeout(r, 250));
    expect(
      rendered.result.current.feedsOptions[
        JSON.stringify([mockAccount?.id, "new", [rejectAddress]])
      ],
    ).toBeDefined();
    communitiesStore.setState((s: any) => ({ ...s, addCommunityToStore: addOrig }));
  });

  test("updateFeedsOnFeedsCommunitiesChange returns when community added is not in any feed", async () => {
    const communityAddresses = ["community address 1"];
    const feedName = JSON.stringify([mockAccount?.id, "new", communityAddresses]);

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        "new",
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);

    const otherAddress = "community-not-in-feed";
    await act(async () => {
      await communitiesStore.getState().addCommunityToStore(otherAddress, mockAccount);
    });
    await new Promise((r) => setTimeout(r, 150));
  });

  test("updates feeds when a single preloaded page changes past its first post", async () => {
    const communityAddress = "community address preloaded page only";
    const sortType = "hot";
    const feedName = JSON.stringify([mockAccount?.id, sortType, [communityAddress]]);
    const post = (cid: string, timestamp: number, updatedAt: number, upvoteCount = 0) => ({
      cid,
      communityAddress,
      timestamp,
      updatedAt,
      upvoteCount,
    });
    // all the posts fit in the preloaded page, so the community has no page cids
    const setCommunity = (updatedAt: number, posts: any[]) =>
      act(() => {
        communitiesStore.setState((state: any) => ({
          communities: {
            ...state.communities,
            [communityAddress]: {
              address: communityAddress,
              updatedAt,
              posts: { pages: { [sortType]: { comments: posts } } },
            },
          },
        }));
      });
    const getPost = (feed: any[] | undefined, cid: string) =>
      feed?.find((feedPost: any) => feedPost.cid === cid);

    setCommunity(10, [post("post 2", 300, 10), post("post 1", 200, 10)]);
    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities([communityAddress]),
        [communityAddress],
        sortType,
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length === 2);
    // community updates that leave the posts as they were, so the feeds store has seen the page
    for (const updatedAt of [11, 12, 13]) {
      setCommunity(updatedAt, [post("post 2", 300, 10), post("post 1", 200, 10)]);
      await sleep(150);
    }

    // a post added after the first post of the page
    setCommunity(20, [post("post 2", 300, 10), post("post 1", 200, 10), post("post 0", 100, 20)]);
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length === 3);
    expect(getPost(rendered.result.current.loadedFeeds[feedName], "post 0")).toBeDefined();

    // a vote on a post after the first post of the page
    setCommunity(30, [
      post("post 2", 300, 10),
      post("post 1", 200, 30, 5),
      post("post 0", 100, 20),
    ]);
    await waitFor(
      () => getPost(rendered.result.current.updatedFeeds[feedName], "post 1")?.upvoteCount === 5,
    );
    expect(getPost(rendered.result.current.updatedFeeds[feedName], "post 1").upvoteCount).toBe(5);
  });

  test("resetFeed resets page to 1 and clears loaded/updated", async () => {
    const communityAddresses = ["community address reset-feed"];
    const sortType = "new";
    const feedName = JSON.stringify([mockAccount?.id, sortType, communityAddresses]);
    const getCommunitySpy = vi.spyOn(mockAccount.pkc, "getCommunity");

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        sortType,
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length >= postsPerPage);

    act(() => rendered.result.current.incrementFeedPageNumber(feedName));
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length >= postsPerPage * 2);

    await act(async () => {
      await rendered.result.current.resetFeed(feedName);
    });
    expect(rendered.result.current.feedsOptions[feedName].pageNumber).toBe(1);
    expect(rendered.result.current.loadedFeeds[feedName]).toEqual([]);
    expect(rendered.result.current.updatedFeeds[feedName]).toEqual([]);
    expect(getCommunitySpy).toHaveBeenCalledWith({ address: communityAddresses[0] });
    getCommunitySpy.mockRestore();
  });

  test("resetFeed during a feeds update keeps the feed reset", async () => {
    const communityAddresses = ["community address reset during update"];
    const sortType = "new";
    const feedName = JSON.stringify([mockAccount?.id, sortType, communityAddresses]);

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        sortType,
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length >= postsPerPage);
    act(() => rendered.result.current.incrementFeedPageNumber(feedName));
    await waitFor(() => rendered.result.current.updatedFeeds[feedName]?.length >= postsPerPage * 2);

    // hold the comment validation of the next feeds update
    let releaseValidation = () => {};
    const validation = new Promise<void>((resolve) => (releaseValidation = resolve));
    const validateCommentSpy = vi
      .spyOn(mockAccount.pkc, "validateComment")
      .mockImplementation(() => validation);
    try {
      // a newer version of a loaded post makes the next feeds update validate it
      const loadedPost = rendered.result.current.loadedFeeds[feedName][0];
      act(() => {
        communitiesPagesStore.setState((state: any) => ({
          comments: { ...state.comments, [loadedPost.cid]: { ...loadedPost, updatedAt: 1000 } },
        }));
        rendered.result.current.updateFeeds();
      });
      await waitFor(() => validateCommentSpy.mock.calls.length > 0);

      await act(async () => {
        await rendered.result.current.resetFeed(feedName);
      });
      releaseValidation();

      await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length === postsPerPage);
      await sleep(300);
      expect(rendered.result.current.feedsOptions[feedName].pageNumber).toBe(1);
      expect(rendered.result.current.loadedFeeds[feedName].length).toBe(postsPerPage);
    } finally {
      releaseValidation();
      validateCommentSpy.mockRestore();
    }
  });

  test("resetFeed refreshes publicKey-keyed communities with their original refs", async () => {
    const community = { name: "community-ref.bso", publicKey: "community-public-key-reset" };
    const feedName = JSON.stringify([mockAccount?.id, "new", [community.publicKey]]);
    const refreshCommunity = communitiesStore.getState().refreshCommunity;
    const updateFeeds = useFeedsStore.getState().updateFeeds;
    const refreshSpy = vi.fn().mockResolvedValue(undefined);
    const updateFeedsSpy = vi.fn();

    communitiesStore.setState((state: any) => ({
      ...state,
      refreshCommunity: refreshSpy,
    }));
    useFeedsStore.setState((state: any) => ({
      ...state,
      updateFeeds: updateFeedsSpy,
      feedsOptions: {
        ...state.feedsOptions,
        [feedName]: {
          communities: [community],
          communityKeys: [community.publicKey],
          sortType: "new",
          accountId: mockAccount.id,
          pageNumber: 2,
          postsPerPage,
          filter: undefined,
        },
      },
      loadedFeeds: {
        ...state.loadedFeeds,
        [feedName]: [{ cid: "comment-1", timestamp: 1, communityAddress: community.name }],
      },
      updatedFeeds: {
        ...state.updatedFeeds,
        [feedName]: [{ cid: "comment-1", timestamp: 1, communityAddress: community.name }],
      },
      feedsCommunityKeysWithMore: { ...state.feedsCommunityKeysWithMore, [feedName]: [] },
    }));

    try {
      await act(async () => {
        await useFeedsStore.getState().resetFeed(feedName);
      });
      // the reset feed counts as still loading until it is calculated again
      expect(useFeedsStore.getState().feedsCommunityKeysWithMore).not.toHaveProperty(feedName);

      expect(refreshSpy).toHaveBeenCalledWith(
        community,
        expect.objectContaining({ id: mockAccount.id }),
      );
      expect(updateFeedsSpy).toHaveBeenCalled();
    } finally {
      communitiesStore.setState((state: any) => ({
        ...state,
        refreshCommunity,
      }));
      useFeedsStore.setState((state: any) => ({
        ...state,
        updateFeeds,
      }));
    }
  });

  test("expandFeedTimeWindow keeps the current page when no loaded feed exists yet", () => {
    const communityAddresses = ["community address expand-empty"];
    const feedName = JSON.stringify([mockAccount?.id, "active", communityAddresses]);
    const updateFeeds = useFeedsStore.getState().updateFeeds;
    const updateFeedsSpy = vi.fn();

    useFeedsStore.setState((state: any) => ({
      ...state,
      updateFeeds: updateFeedsSpy,
      feedsOptions: {
        ...state.feedsOptions,
        [feedName]: {
          communities: toCommunities(communityAddresses),
          communityKeys: communityAddresses,
          sortType: "active",
          accountId: mockAccount.id,
          pageNumber: 1,
          postsPerPage,
          filter: undefined,
          newerThan: 24 * 60 * 60,
        },
      },
      feedsCommunityKeysWithMore: { ...state.feedsCommunityKeysWithMore, [feedName]: [] },
    }));

    try {
      act(() => {
        useFeedsStore.getState().expandFeedTimeWindow(feedName, 7 * 24 * 60 * 60);
      });
      expect(useFeedsStore.getState().feedsCommunityKeysWithMore).not.toHaveProperty(feedName);

      expect(useFeedsStore.getState().feedsOptions[feedName].pageNumber).toBe(1);
      expect(useFeedsStore.getState().feedsOptions[feedName].newerThan).toBe(7 * 24 * 60 * 60);
      expect(updateFeedsSpy).toHaveBeenCalled();
    } finally {
      useFeedsStore.setState((state: any) => ({
        ...state,
        updateFeeds,
      }));
    }
  });

  test("updateFeedsOnAccountsBlockedCidsChange calls updateFeeds when blocked cid is in feed", async () => {
    const communityAddresses = ["community address 1"];
    const feedName = JSON.stringify([mockAccount?.id, "new", communityAddresses]);

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        "new",
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);

    const firstCid = rendered.result.current.loadedFeeds[feedName][0]?.cid;
    const blockedAccount = {
      ...mockAccount,
      blockedCids: firstCid ? { [firstCid]: true } : {},
    };
    (accountsStore as any).getState = () => ({
      accounts: { [mockAccount.id]: blockedAccount },
      accountsActionsInternal: { addCidToAccountComment: async () => {} },
    });
    accountsStore.setState(() => ({
      accounts: { [mockAccount.id]: blockedAccount },
    }));

    await waitFor(() => rendered.result.current.bufferedFeeds[feedName]?.length === 0);
  });

  test("includeBlockedCids feed keeps a blocked cid that other feeds hide", async () => {
    const communityAddresses = ["community address 1"];
    const feedName = JSON.stringify([mockAccount?.id, "new", communityAddresses]);
    const includeBlockedCidsFeedName = feedName + "includeBlockedCids";
    const addFeed = (name: string, includeBlockedCids?: boolean) =>
      rendered.result.current.addFeedToStore(
        name,
        toCommunities(communityAddresses),
        communityAddresses,
        "new",
        mockAccount,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        includeBlockedCids,
      );

    act(() => {
      addFeed(feedName);
      addFeed(includeBlockedCidsFeedName, true);
    });
    await waitFor(
      () =>
        rendered.result.current.loadedFeeds[feedName]?.length > 0 &&
        rendered.result.current.bufferedFeeds[includeBlockedCidsFeedName]?.length > 0,
    );
    // the option is only stored when enabled
    expect("includeBlockedCids" in rendered.result.current.feedsOptions[feedName]).toBe(false);
    expect(
      rendered.result.current.feedsOptions[includeBlockedCidsFeedName].includeBlockedCids,
    ).toBe(true);

    const blockedCid = rendered.result.current.bufferedFeeds[feedName][0]?.cid;
    expect(typeof blockedCid).toBe("string");
    const blockedAccount = { ...mockAccount, blockedCids: { [blockedCid]: true } };
    (accountsStore as any).getState = () => ({
      accounts: { [mockAccount.id]: blockedAccount },
      accountsActionsInternal: { addCidToAccountComment: async () => {} },
    });
    accountsStore.setState(() => ({
      accounts: { [mockAccount.id]: blockedAccount },
    }));

    const hasBlockedCid = (name: string) =>
      rendered.result.current.bufferedFeeds[name]?.some((post: any) => post.cid === blockedCid);
    await waitFor(() => hasBlockedCid(feedName) === false);
    expect(hasBlockedCid(feedName)).toBe(false);
    expect(hasBlockedCid(includeBlockedCidsFeedName)).toBe(true);

    await expect(
      rendered.result.current.addFeedToStore(
        feedName + "invalid",
        toCommunities(communityAddresses),
        communityAddresses,
        "new",
        mockAccount,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        "true",
      ),
    ).rejects.toThrow(/includeBlockedCids/);
  });

  test("updateFeedsOnAccountsBlockedAddressesChange returns when blocked address is not in feed", async () => {
    const communityAddresses = ["community address 1"];
    const feedName = JSON.stringify([mockAccount?.id, "new", communityAddresses]);
    const originalBlockedAddresses = mockAccount.blockedAddresses;

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        "new",
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);

    mockAccount.blockedAddresses = { "unrelated-address": true };
    accountsStore.setState(() => ({
      accounts: { [mockAccount.id]: mockAccount },
    }));

    await new Promise((r) => setTimeout(r, 150));
    expect(rendered.result.current.loadedFeeds[feedName]?.length).toBeGreaterThan(0);

    mockAccount.blockedAddresses = originalBlockedAddresses;
  });

  test("resetFeed logs and continues when refreshCommunity rejects", async () => {
    const communityAddresses = ["community address refresh-fail"];
    const sortType = "new";
    const feedName = JSON.stringify([mockAccount?.id, sortType, communityAddresses]);
    const refreshCommunity = communitiesStore.getState().refreshCommunity;

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        sortType,
        mockAccount,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length >= postsPerPage);

    const refreshSpy = vi.fn().mockRejectedValue(new Error("refresh failed"));
    communitiesStore.setState((state: any) => ({
      ...state,
      refreshCommunity: refreshSpy,
    }));

    await act(async () => {
      await rendered.result.current.resetFeed(feedName);
    });

    expect(refreshSpy).toHaveBeenCalledWith(
      { address: communityAddresses[0] },
      expect.objectContaining({ id: mockAccount.id }),
    );

    communitiesStore.setState((state: any) => ({
      ...state,
      refreshCommunity,
    }));
  });

  test("addFeedToStore with isBufferedFeed true sets pageNumber 0", async () => {
    const communityAddresses = ["community address buffered"];
    const sortType = "new";
    const feedName = JSON.stringify([mockAccount?.id, sortType, communityAddresses]);

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        sortType,
        mockAccount,
        true, // isBufferedFeed
      );
    });
    await waitFor(() => rendered.result.current.feedsOptions[feedName]);
    expect(rendered.result.current.feedsOptions[feedName].pageNumber).toBe(0);
  });

  test("addNextCommunityPageToStore catch logs error when fetch throws", async () => {
    const communityAddresses = ["community address addNext-throws"];
    const sortType = "new";
    const feedName = JSON.stringify([mockAccount?.id, sortType, communityAddresses]);
    const addNextOriginal = communitiesPagesStore.getState().addNextCommunityPageToStore;

    act(() => {
      rendered.result.current.addFeedToStore(
        feedName,
        toCommunities(communityAddresses),
        communityAddresses,
        sortType,
        mockAccount,
      );
    });
    const longWaitFor = testUtils.createWaitFor(rendered, { timeout: 10000 });
    await longWaitFor(() => rendered.result.current.loadedFeeds[feedName]?.length >= postsPerPage);

    communitiesPagesStore.setState((state: any) => ({
      ...state,
      addNextCommunityPageToStore: async () => {
        throw new Error("fetch failed");
      },
    }));

    act(() => rendered.result.current.incrementFeedPageNumber(feedName));
    await waitFor(() => {
      const count =
        rendered.result.current.bufferedFeedsCommunitiesPostCounts[feedName]?.[
          communityAddresses[0]
        ];
      return count !== undefined && count <= 50;
    });

    communitiesPagesStore.setState((state: any) => ({
      ...state,
      addNextCommunityPageToStore: addNextOriginal,
    }));
  });
});
