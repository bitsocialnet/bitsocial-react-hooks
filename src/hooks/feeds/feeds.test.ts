import { act } from "@testing-library/react";
import testUtils, { renderHook } from "../../lib/test-utils";
import { Comment } from "../../types";
import { useFeed, useBufferedFeeds, useAccount, useCommunity, setPkcJs } from "../..";
import * as accountsActions from "../../stores/accounts/accounts-actions";
import { getCommentCidsToAccountsComments } from "../../stores/accounts/utils";
import localForageLru from "../../lib/localforage-lru";
import localForage from "localforage";
import feedsStore, { defaultPostsPerPage as postsPerPage } from "../../stores/feeds";
import communitiesStore from "../../stores/communities";
import communitiesPagesStore from "../../stores/communities-pages";
import accountsStore from "../../stores/accounts";
import PkcJsMock, {
  PKC,
  Community,
  Pages,
  simulateLoadingTime,
} from "../../lib/pkc-js/pkc-js-mock";

const pkcJsMockCommunityPageLength = 100;
const toCommunity = (communityAddress?: string) =>
  communityAddress ? ({ address: communityAddress } as any) : undefined;
const toCommunities = (communityAddresses?: string[]) =>
  communityAddresses?.map((communityAddress) => ({ address: communityAddress }) as any);
const toFeedOptions = (props?: any) => {
  const { communityAddresses, communityRefs, communities, ...rest } = props || {};
  return {
    ...rest,
    communities: communities ?? communityRefs ?? toCommunities(communityAddresses),
  };
};
const toBufferedFeedsOptions = (options?: any) => {
  const { feedsOptions = [], ...rest } = options || {};
  return {
    ...rest,
    feedsOptions: feedsOptions.map((feedOptions: any) => {
      const { communityAddresses, communityRefs, communities, ...feedRest } = feedOptions || {};
      return {
        ...feedRest,
        communities: communities ?? communityRefs ?? toCommunities(communityAddresses),
      };
    }),
  };
};

describe("feeds", () => {
  beforeAll(async () => {
    // set pkc-js mock and reset dbs
    setPkcJs(PkcJsMock);
    await testUtils.resetDatabasesAndStores();

    testUtils.silenceReactWarnings();
  });
  afterAll(() => {
    testUtils.restoreAll();
  });

  describe("get feed", () => {
    let rendered: any, waitFor: any;

    const scrollOnePage = async () => {
      const nextFeedLength = (rendered.result.current.feed?.length || 0) + postsPerPage;
      await act(async () => {
        await rendered.result.current.loadMore();
      });

      try {
        await waitFor(() => rendered.result.current.feed?.length >= nextFeedLength);
      } catch (e) {
        // console.error('scrollOnePage failed:', e)
      }
    };

    beforeEach(async () => {
      // @ts-ignore
      rendered = renderHook<any, any>((props: any) => useFeed(toFeedOptions(props)));
      waitFor = testUtils.createWaitFor(rendered);
    });

    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("get feed with no arguments", async () => {
      expect(rendered.result.current.feed).toEqual([]);
      expect(typeof rendered.result.current.hasMore).toBe("boolean");
      expect(rendered.result.current.hasMore).toBe(false);
      expect(typeof rendered.result.current.loadMore).toBe("function");
    });

    test("useFeed handles an undefined options object", async () => {
      const directRendered = renderHook<any, any>(() => useFeed());
      await act(async () => {});
      expect(directRendered.result.current.feed).toEqual([]);
      expect(directRendered.result.current.hasMore).toBe(false);
    });

    test("useFeed addFeedToStore error is caught and logged", async () => {
      const originalAddFeedToStore = feedsStore.getState().addFeedToStore;
      const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        feedsStore.setState((state: any) => ({
          ...state,
          addFeedToStore: async () => {
            throw Error("addFeedToStore test error");
          },
        }));

        rendered.rerender({ communityAddresses: ["community address 1"] });
        await new Promise((r) => setTimeout(r, 150));

        expect(rendered.result.current.feed).toEqual([]);
        expect(logSpy).toHaveBeenCalled();
      } finally {
        feedsStore.setState((state: any) => ({
          ...state,
          addFeedToStore: originalAddFeedToStore,
        }));
        logSpy.mockRestore();
      }
    });

    test("useFeed subscribes to its feed until it unmounts", async () => {
      const { startFeedAutoUpdate, stopFeedAutoUpdate } = feedsStore.getState();
      const startSpy = vi.fn((...args: any[]) => startFeedAutoUpdate(...args));
      const stopSpy = vi.fn((...args: any[]) => stopFeedAutoUpdate(...args));
      feedsStore.setState({ startFeedAutoUpdate: startSpy, stopFeedAutoUpdate: stopSpy });
      try {
        rendered.rerender({ communityAddresses: ["community address 1"] });
        await waitFor(() => startSpy.mock.calls.length === 1);
        const [feedName, subscriberId] = startSpy.mock.calls[0];
        expect(feedsStore.getState().feedsOptions[feedName]).toBeDefined();
        expect(subscriberId).toMatch(/^useFeed-/);

        rendered.rerender({ communityAddresses: ["community address 1"], sortType: "new" });
        expect(stopSpy).toHaveBeenCalledWith(feedName, subscriberId);
        await waitFor(() => startSpy.mock.calls.length === 2);

        rendered.unmount();
        expect(stopSpy).toHaveBeenCalledTimes(2);
        expect(stopSpy).toHaveBeenLastCalledWith(startSpy.mock.calls[1][0], subscriberId);
      } finally {
        feedsStore.setState({ startFeedAutoUpdate, stopFeedAutoUpdate });
      }
    });

    test("useBufferedFeeds subscribes to its feeds until it unmounts", async () => {
      const { startFeedAutoUpdate, stopFeedAutoUpdate } = feedsStore.getState();
      const startSpy = vi.fn((...args: any[]) => startFeedAutoUpdate(...args));
      const stopSpy = vi.fn((...args: any[]) => stopFeedAutoUpdate(...args));
      feedsStore.setState({ startFeedAutoUpdate: startSpy, stopFeedAutoUpdate: stopSpy });
      try {
        const bufferedRendered = renderHook<any, any>((props: any) =>
          useBufferedFeeds(toBufferedFeedsOptions(props)),
        );
        const bufferedWaitFor = testUtils.createWaitFor(bufferedRendered);
        bufferedRendered.rerender({
          feedsOptions: [
            { communityAddresses: ["community address 1"], sortType: "new" },
            { communityAddresses: ["community address 2"], sortType: "hot" },
          ],
        });
        await bufferedWaitFor(() => startSpy.mock.calls.length === 2);
        const subscriberId = startSpy.mock.calls[0][1];
        expect(subscriberId).toMatch(/^useBufferedFeeds-/);

        // new inline options for the same feeds do not resubscribe
        bufferedRendered.rerender({
          feedsOptions: [
            { communityAddresses: ["community address 1"], sortType: "new" },
            { communityAddresses: ["community address 2"], sortType: "hot" },
          ],
        });
        expect(startSpy).toHaveBeenCalledTimes(2);
        expect(stopSpy).not.toHaveBeenCalled();

        bufferedRendered.unmount();
        expect(stopSpy.mock.calls.map((call: any[]) => call[0])).toEqual(
          startSpy.mock.calls.map((call: any[]) => call[0]),
        );
      } finally {
        feedsStore.setState({ startFeedAutoUpdate, stopFeedAutoUpdate });
      }
    });

    test("useFeed hasMore false when communities empty", async () => {
      rendered.rerender({});
      expect(rendered.result.current.hasMore).toBe(false);
      rendered.rerender({ communityAddresses: [] });
      expect(rendered.result.current.hasMore).toBe(false);
    });

    test("useFeed rejects removed communityAddresses and communityRefs", () => {
      expect(() =>
        renderHook(() => useFeed({ communityAddresses: ["community address 1"] } as any)),
      ).toThrow(/communityAddresses has been removed/);
      expect(() =>
        renderHook(() =>
          useFeed({
            communityRefs: [{ name: "community address 1" }],
          } as any),
        ),
      ).toThrow(/communityRefs has been removed/);
    });

    test("useBufferedFeeds rejects removed communityAddresses", () => {
      expect(() =>
        renderHook(() =>
          useBufferedFeeds({
            feedsOptions: [{ communityAddresses: ["community address 1"] }],
          } as any),
        ),
      ).toThrow(/communityAddresses has been removed/);
    });

    test("loadMore init guard throws when not initialized", async () => {
      rendered.rerender({
        communityAddresses: ["community address 1"],
        accountName: "nonexistent-account-xyz",
      });
      await act(async () => {
        await rendered.result.current.loadMore();
      });
      expect(rendered.result.current.errors.length).toBeGreaterThan(0);
      expect(rendered.result.current.error?.message).toMatch(/not initalized/i);
    });

    test("reset init guard throws when not initialized", async () => {
      rendered.rerender({
        communityAddresses: ["community address 1"],
        accountName: "nonexistent-account-xyz",
      });
      await act(async () => {
        await rendered.result.current.reset();
      });
      expect(rendered.result.current.errors.length).toBeGreaterThan(0);
      expect(rendered.result.current.error?.message).toMatch(/not initalized/i);
    });

    test("expandTimeWindow init guard throws when not initialized", async () => {
      rendered.rerender({
        communityAddresses: ["community address 1"],
        accountName: "nonexistent-account-xyz",
      });
      await act(async () => {
        await rendered.result.current.expandTimeWindow(60 * 60);
      });
      expect(rendered.result.current.errors.length).toBeGreaterThan(0);
      expect(rendered.result.current.error?.message).toMatch(
        /expand time window before feed initialized/i,
      );
    });

    test("a loadMore before the current page has loaded doesn't leave an error", async () => {
      rendered.rerender({ communityAddresses: ["community address 1"] });
      await waitFor(() => rendered.result.current.feed.length >= postsPerPage);

      // infinite scroll calls loadMore again before the next page has loaded
      await act(async () => {
        await Promise.all([rendered.result.current.loadMore(), rendered.result.current.loadMore()]);
      });
      await waitFor(() => rendered.result.current.feed.length >= postsPerPage * 2);
      expect(rendered.result.current.error).toBe(undefined);
      expect(rendered.result.current.errors).toEqual([]);
    });

    test("errors of a previous feed are not reported for the current feed", async () => {
      rendered.rerender({
        communityAddresses: ["community address 1"],
        accountName: "nonexistent-account-xyz",
      });
      // concurrent failures are all kept
      await act(async () => {
        await Promise.all([rendered.result.current.loadMore(), rendered.result.current.reset()]);
      });
      expect(rendered.result.current.errors.length).toBe(2);

      rendered.rerender({ communityAddresses: ["community address 1"] });
      expect(rendered.result.current.error).toBe(undefined);
      expect(rendered.result.current.errors).toEqual([]);

      // going back to the previous feed doesn't bring its old errors back
      rendered.rerender({
        communityAddresses: ["community address 1"],
        accountName: "nonexistent-account-xyz",
      });
      expect(rendered.result.current.error).toBe(undefined);
      expect(rendered.result.current.errors).toEqual([]);

      // nor an error that landed after the feed changed
      const lateLoadMore = rendered.result.current.loadMore();
      rendered.rerender({ communityAddresses: ["community address 1"] });
      await act(async () => {
        await lateLoadMore;
      });
      rendered.rerender({
        communityAddresses: ["community address 1"],
        accountName: "nonexistent-account-xyz",
      });
      expect(rendered.result.current.error).toBe(undefined);
      expect(rendered.result.current.errors).toEqual([]);
    });

    describe("communities that fail to load", () => {
      let createCommunity: typeof PKC.prototype.createCommunity;
      let communityUpdate: typeof Community.prototype.update;
      let consoleErrorSpy: any;
      // pkc.createCommunity throws, the load ends without a community
      const throwingAddresses = new Set<string>();
      // pkc-js reports a non-retriable error, e.g. a record with an invalid signature
      const invalidAddresses = new Set<string>();
      // pkc-js retries an unreachable community forever, with retriable errors
      const unreachableAddresses = new Set<string>();
      // the first fetch never ends
      const stuckAddresses = new Set<string>();
      // loads a record without posts
      const emptyAddresses = new Set<string>();
      const updatingCommunities: any[] = [];

      beforeEach(() => {
        createCommunity = PKC.prototype.createCommunity;
        communityUpdate = Community.prototype.update;
        consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        PKC.prototype.createCommunity = async function (options: any) {
          if (throwingAddresses.has(options?.address)) {
            throw Error(`pkc.createCommunity error ${options.address}`);
          }
          return createCommunity.call(this, options);
        };
        Community.prototype.update = async function (this: any) {
          updatingCommunities.push(this);
          if (stuckAddresses.has(this.address)) {
            return;
          }
          if (invalidAddresses.has(this.address)) {
            this.emit("updatingstatechange", "fetching-ipns");
            this.emit("error", Error("invalid community signature"));
            this.emit("updatingstatechange", "failed");
            return;
          }
          if (unreachableAddresses.has(this.address)) {
            this.emit("updatingstatechange", "fetching-ipns");
            this.emit(
              "error",
              Object.assign(new Error("ipns record not found"), {
                details: { retriableError: true },
              }),
            );
            this.emit("updatingstatechange", "waiting-retry");
            return;
          }
          if (emptyAddresses.has(this.address)) {
            await simulateLoadingTime();
            this.updatedAt = Math.floor(Date.now() / 1000);
            this.posts = { pages: {}, pageCids: {} };
            this.emit("update", this);
            this.emit("updatingstatechange", "succeeded");
            return;
          }
          return communityUpdate.call(this);
        };
      });
      afterEach(() => {
        PKC.prototype.createCommunity = createCommunity;
        Community.prototype.update = communityUpdate;
        consoleErrorSpy.mockRestore();
        for (const addresses of [
          throwingAddresses,
          invalidAddresses,
          unreachableAddresses,
          stuckAddresses,
          emptyAddresses,
        ]) {
          addresses.clear();
        }
        updatingCommunities.length = 0;
      });

      const waitForSyncState = async (communityAddress: string, syncState: string) => {
        await waitFor(
          () => communitiesStore.getState().syncStatuses[communityAddress]?.syncState === syncState,
        );
        expect(communitiesStore.getState().syncStatuses[communityAddress]?.syncState).toBe(
          syncState,
        );
      };

      test("a feed whose communities all failed to load is failed", async () => {
        throwingAddresses.add("community address 1");
        invalidAddresses.add("community address 2");
        rendered.rerender({ communityAddresses: ["community address 1", "community address 2"] });
        await waitForSyncState("community address 1", "failed");
        await waitForSyncState("community address 2", "failed");

        await waitFor(() => rendered.result.current.state === "failed");
        expect(rendered.result.current.state).toBe("failed");
        expect(rendered.result.current.feed).toEqual([]);
        expect(rendered.result.current.hasMore).toBe(true);
        // the failures belong to the communities, the feed's own errors are unchanged
        expect(rendered.result.current.error).toBe(undefined);
        expect(rendered.result.current.errors).toEqual([]);
      });

      test("a feed whose communities are only retrying is still loading", async () => {
        unreachableAddresses.add("community address 1");
        rendered.rerender({ communityAddresses: ["community address 1"] });
        await waitForSyncState("community address 1", "retrying");
        await act(async () => {});
        expect(
          communitiesStore.getState().syncStatuses["community address 1"]?.firstLoadFailure,
        ).toBe("retriable");
        expect(rendered.result.current.state).toBe("fetching-ipns");
      });

      test("a feed with a community that loaded a record without posts is not failed", async () => {
        emptyAddresses.add("community address 1");
        throwingAddresses.add("community address 2");
        rendered.rerender({ communityAddresses: ["community address 1", "community address 2"] });
        await waitForSyncState("community address 1", "succeeded");
        await waitForSyncState("community address 2", "failed");
        await act(async () => {});
        expect(rendered.result.current.feed).toEqual([]);
        expect(rendered.result.current.state).not.toBe("failed");
      });

      test("a feed with a community still loading is not failed", async () => {
        stuckAddresses.add("community address 1");
        throwingAddresses.add("community address 2");
        rendered.rerender({ communityAddresses: ["community address 1", "community address 2"] });
        await waitForSyncState("community address 2", "failed");
        await waitFor(() => updatingCommunities.length > 0);
        expect(updatingCommunities.map((community) => community.address)).toContain(
          "community address 1",
        );
        await act(async () => {});
        expect(rendered.result.current.feed).toEqual([]);
        expect(rendered.result.current.state).toBe("fetching-ipns");
      });

      test("a feed leaves out blocked communities", async () => {
        const blockedCommunityAddress = "blocked community address";
        stuckAddresses.add(blockedCommunityAddress);
        throwingAddresses.add("community address 2");
        await act(async () => {
          await accountsActions.blockAddress(blockedCommunityAddress);
        });
        rendered.rerender({ communityAddresses: [blockedCommunityAddress, "community address 2"] });
        await waitForSyncState("community address 2", "failed");
        await waitFor(() => rendered.result.current.state === "failed");
        expect(rendered.result.current.state).toBe("failed");
      });

      test("a feed is no longer failed once one of its communities loads", async () => {
        invalidAddresses.add("community address 1");
        rendered.rerender({ communityAddresses: ["community address 1"] });
        await waitFor(() => rendered.result.current.state === "failed");
        expect(rendered.result.current.state).toBe("failed");

        // stays failed while pkc-js tries again, with a retriable error this time
        invalidAddresses.clear();
        unreachableAddresses.add("community address 1");
        const [community] = updatingCommunities;
        await act(async () => {
          await community.update();
        });
        await waitForSyncState("community address 1", "retrying");
        expect(rendered.result.current.state).toBe("failed");

        // a later attempt loads the record
        unreachableAddresses.clear();
        await act(async () => {
          await community.update();
        });
        await waitFor(() => rendered.result.current.feed.length > 0);
        expect(rendered.result.current.feed.length).toBeGreaterThan(0);
        expect(rendered.result.current.state).not.toBe("failed");
      });
    });

    test("not yet loaded feed hasMore true", async () => {
      expect(rendered.result.current.hasMore).toBe(false);
      rendered.rerender({ communityAddresses: ["community address 1"] });
      expect(rendered.result.current.hasMore).toBe(true);
    });

    test("uses distinct feed keys for omitted and literal undefined sorts", async () => {
      rendered.rerender({ communityAddresses: ["community address 1"] });
      await waitFor(() => Object.keys(feedsStore.getState().feedsOptions).length === 1);
      const [omittedSortFeedName] = Object.keys(feedsStore.getState().feedsOptions);

      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "undefined",
      });
      await waitFor(() => Object.keys(feedsStore.getState().feedsOptions).length === 2);

      expect(Object.keys(feedsStore.getState().feedsOptions)).toEqual(
        expect.arrayContaining([omittedSortFeedName]),
      );
    });

    test("get feed page 1 with 1 community sorted by default (hot)", async () => {
      // get feed with 1 sub
      rendered.rerender({ communityAddresses: ["community address 1"] });
      // initial state
      expect(typeof rendered.result.current.hasMore).toBe("boolean");
      expect(typeof rendered.result.current.loadMore).toBe("function");

      // wait for feed array to render; page 1 may already be populated by the
      // time the first async assertion runs on faster machines.
      await waitFor(() => Array.isArray(rendered.result.current.feed));

      // wait for posts to be added, should get full first page
      await waitFor(() => rendered.result.current.feed.length > 0);
      // NOTE: the 'hot' sort type uses timestamps and bugs out with timestamp '1-100' so this is why we get cid 1
      // with low upvote count first
      expect(rendered.result.current.feed[0].cid).toBe(
        "community address 1 page cid hot comment cid 100",
      );
      expect(rendered.result.current.feed.length).toBe(postsPerPage);
      expect(rendered.result.current.bufferedFeed.length).toBe(
        pkcJsMockCommunityPageLength - postsPerPage,
      );

      // reset stores to force using the db
      await testUtils.resetStores();

      // get feed again from database, only wait for 1 render because community is stored in db
      const rendered2 = renderHook<any, any>(() =>
        useFeed({ communities: toCommunities(["community address 1"]) }),
      );
      expect(Array.isArray(rendered2.result.current.feed)).toBe(true);

      // only wait for 1 render because community is stored in db
      await waitFor(() => rendered2.result.current.feed[0].cid);
      expect(rendered2.result.current.feed[0].cid).toBe(
        "community address 1 page cid hot comment cid 100",
      );
      expect(rendered2.result.current.feed.length).toBe(postsPerPage);
    });

    test("get feed page 1 with communities keyed by publicKey", async () => {
      const community = {
        name: "community-ref.bso",
        publicKey: "community-ref-public-key",
      };
      rendered.rerender({ communities: [community] });

      await waitFor(() => rendered.result.current.feed.length > 0);
      expect(rendered.result.current.feed[0].communityAddress).toBe("community-ref.bso");

      const [feedName] = Object.keys(feedsStore.getState().feedsOptions);
      expect(feedsStore.getState().feedsOptions[feedName]?.communityKeys).toEqual([
        community.publicKey,
      ]);
      expect(feedsStore.getState().feedsOptions[feedName]?.communities).toEqual([community]);
      expect(communitiesStore.getState().communities[community.publicKey]?.address).toBe(
        community.name,
      );
    });

    test("useFeed mirrors moderation flags into commentModeration", async () => {
      rendered.rerender({ communityAddresses: ["community address 1"] });
      await waitFor(() => rendered.result.current.feed.length > 0);

      const [feedName] = Object.keys(feedsStore.getState().loadedFeeds);
      const currentFeed = feedsStore.getState().loadedFeeds[feedName];
      feedsStore.setState((state: any) => ({
        ...state,
        loadedFeeds: {
          ...state.loadedFeeds,
          [feedName]: [{ ...currentFeed[0], purged: true }, ...currentFeed.slice(1)],
        },
      }));

      await waitFor(() => rendered.result.current.feed[0]?.commentModeration?.purged === true);
      expect(rendered.result.current.feed[0]?.purged).toBe(true);
      expect(rendered.result.current.feed[0]?.commentModeration?.purged).toBe(true);
    });

    test("useFeed optimistically includes the active account vote in feed counts", async () => {
      rendered.rerender({ communityAddresses: ["community address 1"] });
      await waitFor(() => rendered.result.current.feed.length > 0);

      const votedCommentCid = rendered.result.current.feed[0].cid;
      const findVotedComment = () =>
        rendered.result.current.feed.find((comment: Comment) => comment.cid === votedCommentCid);
      const upvoteCountWithoutAccountVote = findVotedComment().upvoteCount;
      const downvoteCountWithoutAccountVote = findVotedComment().downvoteCount;
      const accountId = accountsStore.getState().activeAccountId;

      act(() => {
        accountsStore.setState((state: any) => ({
          accountsVotes: {
            ...state.accountsVotes,
            [accountId!]: {
              ...state.accountsVotes[accountId!],
              [votedCommentCid]: {
                commentCid: votedCommentCid,
                vote: 1,
                timestamp: Number.MAX_SAFE_INTEGER,
                _optimisticVoteBase: 0,
                _optimisticVoteObservedAt: 0,
                // newer than any comment version, so the published counts never include it yet
                _optimisticVoteTransitions: [{ vote: 1, timestamp: Number.MAX_SAFE_INTEGER }],
              },
            },
          },
        }));
      });

      await waitFor(() => findVotedComment()?.upvoteCount === upvoteCountWithoutAccountVote + 1);
      expect(findVotedComment().upvoteCount).toBe(upvoteCountWithoutAccountVote + 1);
      expect(findVotedComment().downvoteCount).toBe(downvoteCountWithoutAccountVote);
    });

    test("feed cache expires and hasMore is true", async () => {
      // mock Date.now for fetchedAt cache value
      const now = Date.now();
      const DateNow = Date.now;
      Date.now = () => now;

      // get feed with 1 sub
      rendered.rerender({ communityAddresses: ["community address 1"] });

      // wait for posts to be added, should get full first page
      await waitFor(() => rendered.result.current.feed.length > 0);
      expect(rendered.result.current.feed[0].cid).toBe(
        "community address 1 page cid hot comment cid 100",
      );
      expect(rendered.result.current.feed.length).toBe(postsPerPage);

      // expire cache 1h + 1min
      Date.now = () => now + 61 * 60 * 1000;

      // mock sub update to never update
      const update = Community.prototype.update;
      Community.prototype.update = async function () {};

      // reset stores to force using the db
      await testUtils.resetStores();

      // get feed again from database, only wait for 1 render because community is stored in db
      const rendered2 = renderHook<any, any>(() =>
        useFeed({ communities: toCommunities(["community address 1"]) }),
      );

      // no way to wait other than just time since result is that there's no result
      await new Promise((r) => setTimeout(r, 100));

      // feed cache expired
      expect(rendered2.result.current.feed.length).toBe(0);

      // hasMore is true
      expect(rendered2.result.current.hasMore).toBe(true);

      // restore mock
      Date.now = DateNow;
      Community.prototype.update = update;
    });

    test("get feed with custom posts per page", async () => {
      const customPostsPerPage = 10;
      rendered.rerender({
        communityAddresses: ["community address 1"],
        postsPerPage: customPostsPerPage,
      });

      // wait for feed array to render
      await waitFor(() => Array.isArray(rendered.result.current.feed));
      expect(rendered.result.current.feed).toEqual([]);

      // wait for posts to be added, should get full first page
      await waitFor(() => rendered.result.current.feed.length > 0);
      expect(rendered.result.current.feed.length).toBe(customPostsPerPage);

      // load page 2
      await act(async () => {
        await rendered.result.current.loadMore();
      });
      await waitFor(() => rendered.result.current.feed.length === customPostsPerPage * 2);
      expect(rendered.result.current.feed.length).toBe(customPostsPerPage * 2);
    });

    test("get feed with newerThan", async () => {
      const getPage = Pages.prototype.getPage;
      const now = Math.floor(Date.now() / 1000);
      Pages.prototype.getPage = async function (options: { cid: string }) {
        const cid = options?.cid;
        await simulateLoadingTime();
        const page: any = { comments: [] };
        while (page.comments.length < 100) {
          page.comments.push({
            timestamp: now - page.comments.length, // 1 post per second
            cid: cid + " comment cid " + (page.comments.length + 1),
            communityAddress: this.community.address,
          });
        }
        return page;
      };

      const newerThan = 5; // newer than x seconds
      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "new", // sort by new so the feed uses getPage
        newerThan,
      });

      // wait for feed array to render
      await waitFor(() => Array.isArray(rendered.result.current.feed));
      expect(rendered.result.current.feed).toEqual([]);

      // wait for posts to be added, should get same amount as newerThan because 1 post per second in getPage
      await waitFor(() => rendered.result.current.feed.length > 0);
      expect(
        rendered.result.current.feed.length === newerThan ||
          rendered.result.current.feed.length === newerThan - 1,
      ).toBe(true);

      Pages.prototype.getPage = getPage;
    });

    test("get feed with newerThan sortType active", async () => {
      const getPage = Pages.prototype.getPage;
      const now = Math.floor(Date.now() / 1000);
      Pages.prototype.getPage = async function (options: { cid: string }) {
        await simulateLoadingTime();
        return {
          comments: [
            // should be newer
            {
              timestamp: now,
              lastReplyTimestamp: undefined,
              cid: "newer cid 1",
              communityAddress: this.community.address,
            },
            {
              timestamp: 1,
              lastReplyTimestamp: now,
              cid: "newer cid 2",
              communityAddress: this.community.address,
            },
            // should not be newer
            {
              timestamp: 1,
              lastReplyTimestamp: undefined,
              cid: "older cid 1",
              communityAddress: this.community.address,
            },
            {
              timestamp: 1,
              lastReplyTimestamp: 1,
              cid: "older cid 2",
              communityAddress: this.community.address,
            },
          ],
        };
      };

      const newerThan = 5; // newer than x seconds
      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "active",
        newerThan,
      });

      // wait for feed array to render
      await waitFor(() => Array.isArray(rendered.result.current.feed));
      expect(rendered.result.current.feed).toEqual([]);

      // wait for posts to be added, should get same amount as newerThan because 1 post per second in getPage
      await waitFor(() => rendered.result.current.feed.length > 0);
      expect(rendered.result.current.feed.length).toBe(2);
      expect(rendered.result.current.feed[0].cid).toBe("newer cid 1");
      expect(rendered.result.current.feed[1].cid).toBe("newer cid 2");

      Pages.prototype.getPage = getPage;
    });

    test("newerThan does not construct a different sort name", async () => {
      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "topAll",
        newerThan: 60 * 60 * 24,
      });
      expect(Object.keys(feedsStore.getState().feedsOptions).join(" ")).toMatch("topAll");

      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "topAll",
        newerThan: 60 * 60 * 24 * 7,
      });
      expect(Object.keys(feedsStore.getState().feedsOptions).join(" ")).not.toMatch("topWeek");

      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "topAll",
        newerThan: 60 * 60 * 24 * 30,
      });
      expect(Object.keys(feedsStore.getState().feedsOptions).join(" ")).not.toMatch("topMonth");

      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "topAll",
        newerThan: 60 * 60 * 24 * 365,
      });
      expect(Object.keys(feedsStore.getState().feedsOptions).join(" ")).not.toMatch("topYear");

      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "controversialAll",
        newerThan: 60 * 60 * 24,
      });
      expect(Object.keys(feedsStore.getState().feedsOptions).join(" ")).toMatch("controversialAll");

      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "controversialAll",
        newerThan: 60 * 60 * 24 * 7,
      });
      expect(Object.keys(feedsStore.getState().feedsOptions).join(" ")).not.toMatch(
        "controversialWeek",
      );

      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "controversialAll",
        newerThan: 60 * 60 * 24 * 30,
      });
      expect(Object.keys(feedsStore.getState().feedsOptions).join(" ")).not.toMatch(
        "controversialMonth",
      );

      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "controversialAll",
        newerThan: 60 * 60 * 24 * 365,
      });
      expect(Object.keys(feedsStore.getState().feedsOptions).join(" ")).not.toMatch(
        "controversialYear",
      );

      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "topAll",
        newerThan: 60 * 60 * 24 * 400,
      });
      expect(Object.keys(feedsStore.getState().feedsOptions).join(" ")).toMatch("topAll");
    });

    test("timeWindowCounts accepts positive seconds and Infinity, and omits empty requests", () => {
      for (const timeWindows of [5, [0], [-1], [NaN], ["10"]]) {
        expect(() => renderHook(() => useFeed({ timeWindows: timeWindows as any }))).toThrow(
          /timeWindows/,
        );
      }
      rendered.rerender({ timeWindows: [] });
      expect(rendered.result.current.timeWindowCounts).toBeUndefined();
      rendered.rerender({ communities: [], timeWindows: [Infinity, 5, 5] });
      expect(rendered.result.current.timeWindowCounts).toEqual(
        [Infinity, 5, 5].map((newerThan) => ({
          newerThan,
          postCount: 0,
          communityCount: 0,
          complete: true,
        })),
      );
    });

    test("timeWindowCounts refreshes when older posts are blocked and unblocked", async () => {
      const day = 86400;
      const address = "quiet.bso";
      const now = Math.floor(Date.now() / 1000);
      const getPage = vi.spyOn(Pages.prototype, "getPage").mockResolvedValue({
        comments: [
          {
            cid: "older",
            communityAddress: address,
            author: { publicKey: "muted" },
            timestamp: now - 3 * day,
          },
        ],
      } as any);
      try {
        rendered.rerender({
          communities: toCommunities([address]),
          sortType: "new",
          newerThan: day,
          timeWindows: [7 * day],
        });
        const expectCount = async (expected: number) => {
          await waitFor(
            () =>
              rendered.result.current.timeWindowCounts?.[0].complete &&
              rendered.result.current.timeWindowCounts[0].postCount === expected,
          );
          expect(rendered.result.current.timeWindowCounts?.[0]).toMatchObject({
            complete: true,
            postCount: expected,
            communityCount: expected,
          });
        };
        await expectCount(1);
        expect(rendered.result.current.bufferedFeed).toEqual([]);
        await act(async () => {
          await accountsActions.blockCid("older");
        });
        await expectCount(0);
        await act(async () => {
          await accountsActions.unblockCid("older");
        });
        await expectCount(1);
        await act(async () => {
          await accountsActions.blockAddress("muted");
        });
        await expectCount(0);
        await act(async () => {
          await accountsActions.unblockAddress("muted");
        });
        await expectCount(1);
        expect(getPage).toHaveBeenCalledTimes(1);
      } finally {
        getPage.mockRestore();
      }
    });

    test("timeWindowCounts refreshes when only the community cache freshness changes", async () => {
      const address = "replayed.bso";
      const now = Math.floor(Date.now() / 1000);
      const getPage = vi
        .spyOn(Pages.prototype, "getPage")
        .mockResolvedValue({ comments: [] } as any);
      try {
        rendered.rerender({
          communities: toCommunities([address]),
          sortType: "new",
          timeWindows: [Infinity],
        });
        const complete = () => rendered.result.current.timeWindowCounts?.[0].complete;
        await waitFor(complete);
        expect(complete()).toBe(true);
        const setFetchedAt = async (fetchedAt: number) =>
          act(async () => {
            communitiesStore.setState(({ communities }) => ({
              communities: { ...communities, [address]: { ...communities[address], fetchedAt } },
            }));
          });
        await setFetchedAt(now - 7200);
        await waitFor(() => !complete());
        expect(complete()).toBe(false);
        await setFetchedAt(now);
        await waitFor(complete);
        expect(complete()).toBe(true);
      } finally {
        getPage.mockRestore();
      }
    });

    test.each([
      ["topDay", "topDay"],
      ["topDay", undefined],
      ["hot", "topDay"],
      ["controversialDay", "controversialDay"],
    ])(
      "the %s page with sort %s only covers windows up to its timeframe",
      async (page, sortType) => {
        const day = 86400;
        const now = Math.floor(Date.now() / 1000);
        const update = vi
          .spyOn(Community.prototype, "simulateUpdateEvent")
          .mockImplementation(async function (this: Community) {
            const comments = [
              { cid: "recent", communityAddress: this.address, timestamp: now - 30 },
            ];
            if (page === "hot")
              comments.push({
                cid: "older",
                communityAddress: this.address,
                timestamp: now - 2 * day,
              });
            this.posts.pages = { [page!]: { comments } };
            this.posts.pageCids = {};
            this.updatedAt = now;
            this.emit("update", this);
          });
        try {
          rendered.rerender({
            communityAddresses: ["short.bso"],
            sortType,
            timeWindows: [3600, day, 7 * day, Infinity],
          });
          await waitFor(() => rendered.result.current.timeWindowCounts?.[0].complete);
          expect(
            rendered.result.current.timeWindowCounts?.map(({ postCount, complete }: any) => [
              postCount,
              complete,
            ]),
          ).toEqual([
            [1, true],
            [1, true],
            [1, false],
            [1, false],
          ]);
        } finally {
          update.mockRestore();
        }
      },
    );

    test("changing only timeWindowCounts cannot drain an aging buffer and fetch another page", async () => {
      const address = "aging.bso";
      const realNow = Date.now;
      const timestamp = Math.floor(realNow() / 1000);
      const comments = Array.from({ length: 60 }, (_, i) => ({
        cid: "post-" + i,
        communityAddress: address,
        timestamp,
      }));
      const getPage = vi
        .spyOn(Pages.prototype, "getPage")
        .mockResolvedValueOnce({ comments, nextCid: "another" } as any)
        .mockResolvedValue({ comments: [] } as any);
      const clock = vi.spyOn(Date, "now");
      const options = {
        communities: toCommunities([address]),
        sortType: "new",
        newerThan: 60,
        postsPerPage: 1,
      };
      try {
        rendered.rerender({ ...options, timeWindows: [60] });
        await waitFor(() => rendered.result.current.bufferedFeed.length === 59);
        // Let any queued initial feed calculation finish before advancing the clock.
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 220));
        });
        expect(rendered.result.current.bufferedFeed).toHaveLength(59);
        expect(getPage).toHaveBeenCalledTimes(1);
        clock.mockImplementation(() => realNow() + 120000);
        rendered.rerender({ ...options, timeWindows: [60, 3600] });
        await waitFor(() => rendered.result.current.timeWindowCounts?.[1]?.postCount === 60);
        expect(rendered.result.current.timeWindowCounts?.map((w: any) => w.postCount)).toEqual([
          0, 60,
        ]);
        expect(getPage).toHaveBeenCalledTimes(1);
        expect(rendered.result.current.bufferedFeed).toHaveLength(59);
      } finally {
        clock.mockRestore();
        getPage.mockRestore();
      }
    });

    test("timeWindowCounts sees older posts in an empty feed and shares pagination across subscribers", async () => {
      const day = 86400;
      const now = Math.floor(Date.now() / 1000);
      const getPage = vi
        .spyOn(Pages.prototype, "getPage")
        .mockImplementation(async function (this: Pages) {
          return {
            comments: [3, 10].map((age) => ({
              cid: `${this.community.address}-${age}`,
              communityAddress: this.community.address,
              timestamp: now - age * day,
            })),
          };
        });
      const options = {
        communities: toCommunities(["community 1", "community 2"]),
        sortType: "new",
        newerThan: day,
        postsPerPage: 1,
      };
      try {
        rendered.rerender({ ...options, timeWindows: [day, 7 * day] });
        expect(rendered.result.current.timeWindowCounts?.[0].complete).toBe(false);
        await waitFor(() => rendered.result.current.timeWindowCounts?.[0].complete);
        expect(rendered.result.current.feed).toEqual([]);
        expect(rendered.result.current.bufferedFeed).toEqual([]);
        expect(rendered.result.current.timeWindowCounts).toEqual([
          { newerThan: day, postCount: 0, communityCount: 0, complete: true },
          { newerThan: 7 * day, postCount: 2, communityCount: 2, complete: true },
        ]);
        const counts = rendered.result.current.timeWindowCounts;
        rendered.rerender({ ...options, timeWindows: [day, 7 * day] });
        expect(rendered.result.current.timeWindowCounts).toBe(counts);

        const other = renderHook(() => useFeed({ ...options, timeWindows: [Infinity] }));
        await testUtils.createWaitFor(other)(
          () => other.result.current.timeWindowCounts?.[0].complete,
        );
        expect(other.result.current.timeWindowCounts).toEqual([
          { newerThan: Infinity, postCount: 4, communityCount: 2, complete: true },
        ]);
        rendered.rerender({ ...options, timeWindows: [7 * day] });
        await waitFor(() => rendered.result.current.timeWindowCounts?.[0].complete);
        expect(rendered.result.current.timeWindowCounts).toEqual([
          { newerThan: 7 * day, postCount: 2, communityCount: 2, complete: true },
        ]);
        rendered.rerender(options);
        expect(rendered.result.current.timeWindowCounts).toBeUndefined();
        await act(async () => rendered.result.current.expandTimeWindow(7 * day));
        await waitFor(() => rendered.result.current.feed.length === 1);
        expect(other.result.current.feed).toEqual(rendered.result.current.feed);
        expect(other.result.current.timeWindowCounts?.[0].postCount).toBe(4);
        expect(Object.keys(feedsStore.getState().feedsOptions)).toHaveLength(1);
        expect(getPage).toHaveBeenCalledTimes(2);
        other.unmount();
        expect(feedsStore.getState().timeWindowRequests).toEqual({});
      } finally {
        getPage.mockRestore();
      }
    });

    test("expandTimeWindow appends older active posts without creating a new feed key", async () => {
      const getPage = Pages.prototype.getPage;
      const now = Math.floor(Date.now() / 1000);
      Pages.prototype.getPage = async function () {
        await simulateLoadingTime();
        return {
          comments: [
            {
              timestamp: now,
              lastReplyTimestamp: now,
              cid: "expand cid 1",
              communityAddress: this.community.address,
            },
            {
              timestamp: now - 24 * 60 * 60,
              lastReplyTimestamp: now - 24 * 60 * 60,
              cid: "expand cid 2",
              communityAddress: this.community.address,
            },
            {
              timestamp: now - 5 * 24 * 60 * 60,
              lastReplyTimestamp: now - 5 * 24 * 60 * 60,
              cid: "expand cid 3",
              communityAddress: this.community.address,
            },
            {
              timestamp: now - 10 * 24 * 60 * 60,
              lastReplyTimestamp: now - 10 * 24 * 60 * 60,
              cid: "expand cid 4",
              communityAddress: this.community.address,
            },
          ],
        };
      };

      try {
        rendered.rerender({
          communityAddresses: ["community address 1"],
          sortType: "active",
          postsPerPage: 2,
          newerThan: 3 * 24 * 60 * 60,
        });

        await waitFor(() => rendered.result.current.feed.length === 2);
        const feedKeysBeforeExpand = Object.keys(feedsStore.getState().feedsOptions);
        const [feedNameBeforeExpand] = feedKeysBeforeExpand;

        await act(async () => {
          await rendered.result.current.expandTimeWindow(14 * 24 * 60 * 60);
        });

        await waitFor(() => rendered.result.current.feed.length === 4);
        expect(rendered.result.current.feed.map((post: Comment) => post.cid)).toEqual([
          "expand cid 1",
          "expand cid 2",
          "expand cid 3",
          "expand cid 4",
        ]);
        expect(Object.keys(feedsStore.getState().feedsOptions)).toEqual(feedKeysBeforeExpand);
        expect(feedsStore.getState().feedsOptions[feedNameBeforeExpand]?.newerThan).toBe(
          14 * 24 * 60 * 60,
        );
        expect(feedsStore.getState().feedsOptions[feedNameBeforeExpand]?.pageNumber).toBe(2);
      } finally {
        Pages.prototype.getPage = getPage;
      }
    });

    test("expandTimeWindow keeps the current page when the feed is not full yet", async () => {
      const getPage = Pages.prototype.getPage;
      const now = Math.floor(Date.now() / 1000);
      Pages.prototype.getPage = async function () {
        await simulateLoadingTime();
        return {
          comments: [
            {
              timestamp: now,
              lastReplyTimestamp: now,
              cid: "partial expand cid 1",
              communityAddress: this.community.address,
            },
            {
              timestamp: now - 24 * 60 * 60,
              lastReplyTimestamp: now - 24 * 60 * 60,
              cid: "partial expand cid 2",
              communityAddress: this.community.address,
            },
            {
              timestamp: now - 5 * 24 * 60 * 60,
              lastReplyTimestamp: now - 5 * 24 * 60 * 60,
              cid: "partial expand cid 3",
              communityAddress: this.community.address,
            },
            {
              timestamp: now - 10 * 24 * 60 * 60,
              lastReplyTimestamp: now - 10 * 24 * 60 * 60,
              cid: "partial expand cid 4",
              communityAddress: this.community.address,
            },
          ],
        };
      };

      try {
        rendered.rerender({
          communityAddresses: ["community address 1"],
          sortType: "active",
          postsPerPage: 5,
          newerThan: 3 * 24 * 60 * 60,
        });

        await waitFor(() => rendered.result.current.feed.length === 2);
        const [feedName] = Object.keys(feedsStore.getState().feedsOptions);

        await act(async () => {
          await rendered.result.current.expandTimeWindow(14 * 24 * 60 * 60);
        });

        await waitFor(() => rendered.result.current.feed.length === 4);
        expect(feedsStore.getState().feedsOptions[feedName]?.pageNumber).toBe(1);
      } finally {
        Pages.prototype.getPage = getPage;
      }
    });

    test("expandTimeWindow is a no-op when the requested window is unchanged", async () => {
      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "active",
        newerThan: 24 * 60 * 60,
      });

      await waitFor(() => Object.keys(feedsStore.getState().feedsOptions).length > 0);
      const [feedName] = Object.keys(feedsStore.getState().feedsOptions);
      const previousFeedOptions = feedsStore.getState().feedsOptions[feedName];

      await act(async () => {
        await rendered.result.current.expandTimeWindow(24 * 60 * 60);
      });

      expect(rendered.result.current.errors).toEqual([]);
      expect(feedsStore.getState().feedsOptions[feedName]).toBe(previousFeedOptions);
    });

    test("expandTimeWindow rejects narrower windows", async () => {
      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "active",
        newerThan: 7 * 24 * 60 * 60,
      });

      await waitFor(() => Object.keys(feedsStore.getState().feedsOptions).length > 0);

      await act(async () => {
        await rendered.result.current.expandTimeWindow(24 * 60 * 60);
      });

      expect(rendered.result.current.error?.message).toMatch(/must broaden the current window/i);
    });

    test("expandTimeWindow preserves the explicitly requested sort type", async () => {
      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "topAll",
        newerThan: 24 * 60 * 60,
      });

      await waitFor(() => Object.keys(feedsStore.getState().feedsOptions).length > 0);

      await act(async () => {
        await rendered.result.current.expandTimeWindow(7 * 24 * 60 * 60);
      });

      expect(rendered.result.current.error).toBeUndefined();
      expect(Object.values(feedsStore.getState().feedsOptions)[0]?.sortType).toBe("topAll");
    });

    test("change community addresses and sort type", async () => {
      rendered.rerender({ communityAddresses: ["community address 1"], sortType: "hot" });
      await waitFor(() => !!rendered.result.current.feed[0].cid.match(/community address 1/));
      expect(rendered.result.current.feed[0].cid).toMatch(/community address 1/);
      expect(rendered.result.current.feed.length).toBe(postsPerPage);

      // change community addresses
      rendered.rerender({
        communityAddresses: ["community address 2", "community address 3"],
        sortType: "hot",
      });
      await waitFor(() => !!rendered.result.current.feed[0].cid.match(/community address (2|3)/));

      expect(rendered.result.current.feed[0].cid).toMatch(/community address (2|3)/);
      // the 'hot' sort type should give timestamp 100 with the current mock
      expect(rendered.result.current.feed[0].timestamp).toBe(100);
      expect(rendered.result.current.feed.length).toBe(postsPerPage);

      // change sort type
      rendered.rerender({
        communityAddresses: ["community address 2", "community address 3"],
        sortType: "new",
      });
      await waitFor(() => !!rendered.result.current.feed[0].cid.match(/community address (2|3)/));

      expect(rendered.result.current.feed[0].cid).toMatch(/community address (2|3)/);
      // the 'new' sort type should give timestamp higher than 99 with the current mock
      expect(rendered.result.current.feed[0].timestamp).toBeGreaterThan(99);
      expect(rendered.result.current.feed.length).toBe(postsPerPage);

      // change community addresses and sort type
      rendered.rerender({
        communityAddresses: ["community address 4", "community address 5"],
        sortType: "topAll",
      });
      await waitFor(() => !!rendered.result.current.feed[0].cid.match(/community address (4|5)/));

      expect(rendered.result.current.feed[0].cid).toMatch(/community address (4|5)/);
      expect(rendered.result.current.feed.length).toBe(postsPerPage);

      // change sort type active
      rendered.rerender({
        communityAddresses: ["community address 2", "community address 3"],
        sortType: "active",
      });
      await waitFor(() => !!rendered.result.current.feed[0].cid.match(/community address (2|3)/));

      expect(rendered.result.current.feed[0].cid).toMatch(/community address (2|3)/);
      // the 'new' sort type should give timestamp higher than 99 with the current mock
      expect(rendered.result.current.feed[0].timestamp).toBeGreaterThan(99);
      expect(rendered.result.current.feed.length).toBe(postsPerPage);
    });

    test("get feed with 1 community and scroll to multiple pages", async () => {
      // get feed with 1 sub
      rendered.rerender({ communityAddresses: ["community address 1"] });
      // wait for posts to be added, should get full first page
      await waitFor(() => rendered.result.current.feed.length > 0);

      let pages = 20;
      let currentPage = 1;
      while (currentPage++ < pages) {
        // load 25 more posts
        await act(async () => {
          await rendered.result.current.loadMore();
        });
        await waitFor(() => rendered.result.current.feed?.length >= postsPerPage * currentPage);
        expect(rendered.result.current.feed.length).toBe(postsPerPage * currentPage);
        expect(rendered.result.current.updatedFeed.length).toBe(
          rendered.result.current.feed.length,
        );
      }
    });

    test("get feed with 1 community sorted by new and scroll to multiple pages", async () => {
      let getPageCalledTimes = 0;
      const getPage = Pages.prototype.getPage;
      Pages.prototype.getPage = async function (options: { cid: string }) {
        const cid = options?.cid;
        // without the extra simulated load time the hooks will fetch multiple pages in advance instead of just 1
        await simulateLoadingTime();
        const page: any = {
          nextCid: this.community.address + " next page cid " + (getPageCalledTimes + 1),
          comments: [],
        };
        const postCount = 100;
        let index = 0;
        let commentStartIndex = getPageCalledTimes * postCount;
        while (index++ < postCount) {
          page.comments.push({
            timestamp: commentStartIndex + index,
            cid: cid + " comment cid " + (commentStartIndex + index),
            communityAddress: this.community.address,
          });
        }
        getPageCalledTimes++;
        return page;
      };

      // get feed with 1 sub sorted by new page 1
      rendered.rerender({ communityAddresses: ["community address 1"], sortType: "new" });
      await waitFor(() => rendered.result.current.feed?.length >= postsPerPage);

      expect(rendered.result.current.feed[0].timestamp).toBe(100);
      expect(rendered.result.current.feed[1].timestamp).toBe(99);
      expect(rendered.result.current.feed[2].timestamp).toBe(98);
      expect(rendered.result.current.feed[0].cid).toBe(
        "community address 1 page cid new comment cid 100",
      );
      expect(rendered.result.current.feed[1].cid).toBe(
        "community address 1 page cid new comment cid 99",
      );
      expect(rendered.result.current.feed[2].cid).toBe(
        "community address 1 page cid new comment cid 98",
      );

      // at this point the buffered feed has gotten 1 community page
      expect(getPageCalledTimes).toBe(1);

      // get page 2
      await scrollOnePage();
      expect(rendered.result.current.feed[postsPerPage].timestamp).toBe(75);
      expect(rendered.result.current.feed[postsPerPage].cid).toBe(
        "community address 1 page cid new comment cid 75",
      );

      // ad this point the buffered feed is length 50, we can wait for getPage to be called again
      // refill the buffer
      await waitFor(() => getPageCalledTimes === 2);

      expect(getPageCalledTimes).toBe(2);

      // get page 3 and 4, it should show new posts from the recalculated buffer
      await scrollOnePage();
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage].timestamp,
      ).toBe(200);
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage].cid,
      ).toBe("community address 1 next page cid 1 comment cid 200");
      await scrollOnePage();
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage].timestamp,
      ).toBe(175);
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage].cid,
      ).toBe("community address 1 next page cid 1 comment cid 175");

      // scroll 2 more times to get to buffered feeds length 50 and trigger a new buffer refill
      await scrollOnePage();
      await scrollOnePage();

      await waitFor(() => getPageCalledTimes === 3);
      expect(getPageCalledTimes).toBe(3);

      // next pages should have recalculated buffered feed that starts at 300
      await scrollOnePage();
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage].timestamp,
      ).toBe(300);
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage].cid,
      ).toBe("community address 1 next page cid 2 comment cid 300");
      await scrollOnePage();
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage].timestamp,
      ).toBe(275);
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage].cid,
      ).toBe("community address 1 next page cid 2 comment cid 275");

      // restore mock
      Pages.prototype.getPage = getPage;
    });

    test("get multiple communities sorted by new and scroll to multiple pages", async () => {
      const getPageCalledTimes = {
        "community address 1": 0,
        "community address 2": 0,
        "community address 3": 0,
      };
      const getPage = Pages.prototype.getPage;
      Pages.prototype.getPage = async function (options: { cid: string }) {
        const cid = options?.cid;
        // without the extra simulated load time the hooks will fetch multiple pages in advance instead of just 1
        await simulateLoadingTime();
        await simulateLoadingTime();
        const page: any = {
          // @ts-ignore
          nextCid:
            this.community.address +
            " next page cid " +
            (getPageCalledTimes[this.community.address] + 1),
          comments: [],
        };
        const postCount = 100;
        let index = 0;
        // @ts-ignore
        let commentStartIndex = getPageCalledTimes[this.community.address] * postCount;
        while (index++ < postCount) {
          page.comments.push({
            timestamp: commentStartIndex + index,
            cid: cid + " comment cid " + (commentStartIndex + index),
            communityAddress: this.community.address,
          });
        }
        // @ts-ignore
        getPageCalledTimes[this.community.address]++;
        return page;
      };

      // get feed with 3 sub sorted by new page 1
      rendered.rerender({
        communityAddresses: ["community address 1", "community address 2", "community address 3"],
        sortType: "new",
      });
      await waitFor(() => rendered.result.current.feed?.length >= postsPerPage);

      expect(rendered.result.current.feed.length).toBe(postsPerPage);
      expect(rendered.result.current.updatedFeed.length).toBe(rendered.result.current.feed.length);
      expect(rendered.result.current.feed[0].timestamp).toBe(100);
      expect(rendered.result.current.feed[1].timestamp).toBe(100);
      expect(rendered.result.current.feed[2].timestamp).toBe(100);
      expect(rendered.result.current.feed[0].cid).toBe(
        "community address 1 page cid new comment cid 100",
      );
      expect(rendered.result.current.feed[1].cid).toBe(
        "community address 2 page cid new comment cid 100",
      );
      expect(rendered.result.current.feed[2].cid).toBe(
        "community address 3 page cid new comment cid 100",
      );

      // at this point the buffered feed has gotten page 1 from all subs
      await waitFor(
        () =>
          getPageCalledTimes["community address 1"] === 1 &&
          getPageCalledTimes["community address 2"] === 1 &&
          getPageCalledTimes["community address 3"] === 1,
      );

      expect(getPageCalledTimes["community address 1"]).toBe(1);
      expect(getPageCalledTimes["community address 2"]).toBe(1);
      expect(getPageCalledTimes["community address 3"]).toBe(1);

      // get page 2, the first posts of page 2
      await scrollOnePage();
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage].timestamp,
      ).toBe(92);
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage + 1]
          .timestamp,
      ).toBe(92);
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage].cid,
      ).toBe("community address 2 page cid new comment cid 92");
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage + 1].cid,
      ).toBe("community address 3 page cid new comment cid 92");

      // scroll until the next buffered feed that needs to be refilled
      await scrollOnePage();
      await scrollOnePage();
      await scrollOnePage();
      await scrollOnePage();

      // at this point the buffered feed has gotten page 2 from all subs
      await waitFor(
        () =>
          getPageCalledTimes["community address 1"] === 2 &&
          getPageCalledTimes["community address 2"] === 2 &&
          getPageCalledTimes["community address 3"] === 2,
      );
      expect(getPageCalledTimes["community address 1"]).toBe(2);
      expect(getPageCalledTimes["community address 2"]).toBe(2);
      expect(getPageCalledTimes["community address 3"]).toBe(2);

      // get next page, the first posts should all be cids 200 from the buffered feed
      await scrollOnePage();
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage].timestamp,
      ).toBe(200);
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage + 1]
          .timestamp,
      ).toBe(200);
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage + 2]
          .timestamp,
      ).toBe(200);
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage].cid,
      ).toBe("community address 1 next page cid 1 comment cid 200");
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage + 1].cid,
      ).toBe("community address 2 next page cid 1 comment cid 200");
      expect(
        rendered.result.current.feed[rendered.result.current.feed.length - postsPerPage + 2].cid,
      ).toBe("community address 3 next page cid 1 comment cid 200");

      // restore mock
      Pages.prototype.getPage = getPage;
    });

    test("get multiple communities with filter and scroll to multiple pages", async () => {
      // filter only comment cids that contain a '5'
      const cidMatch5 = (comment: Comment) => !!comment.cid.match("5");
      const filter = {
        filter: cidMatch5,
        key: "cid-match-5",
      };
      const waitForFirstFilteredPage = async () => {
        await waitFor(() => rendered.result.current.feed?.length >= postsPerPage);
        await waitFor(
          () =>
            rendered.result.current.feed?.[0]?.cid ===
              "community address 1 page cid hot comment cid 95" &&
            rendered.result.current.feed?.[1]?.cid ===
              "community address 2 page cid hot comment cid 95" &&
            rendered.result.current.feed?.[2]?.cid ===
              "community address 3 page cid hot comment cid 95",
        );
      };

      rendered.rerender({
        communityAddresses: ["community address 1", "community address 2", "community address 3"],
        filter,
      });
      await waitForFirstFilteredPage();

      expect(rendered.result.current.feed.length).toBe(postsPerPage);
      expect(rendered.result.current.updatedFeed.length).toBe(rendered.result.current.feed.length);
      expect(rendered.result.current.feed[0].cid).toBe(
        "community address 1 page cid hot comment cid 95",
      );
      expect(rendered.result.current.feed[1].cid).toBe(
        "community address 2 page cid hot comment cid 95",
      );
      expect(rendered.result.current.feed[2].cid).toBe(
        "community address 3 page cid hot comment cid 95",
      );

      // scroll until the next buffered feed that needs to be refilled
      await scrollOnePage();
      await scrollOnePage();
      await scrollOnePage();
      await scrollOnePage();

      expect(rendered.result.current.feed.length).toBe(postsPerPage * 5);
      for (const post of rendered.result.current.feed) {
        expect(filter.filter(post)).toBe(true);
      }

      // make sure adding a filter function with a different key creates a new feed
      expect(Object.keys(feedsStore.getState().feedsOptions).length).toBe(1);
      const filter2 = {
        filter: cidMatch5,
        key: "cid-match-5 (2)",
      };
      rendered.rerender({
        communityAddresses: ["community address 1", "community address 2", "community address 3"],
        filter: filter2,
      });
      expect(Object.keys(feedsStore.getState().feedsOptions).length).toBe(2);

      // make sure adding a different filter with the same key doesnt create a new feed
      const filter3 = {
        filter: () => false,
        key: "cid-match-5",
      };
      rendered.rerender({
        communityAddresses: ["community address 1", "community address 2", "community address 3"],
        filter: filter3,
      });
      expect(Object.keys(feedsStore.getState().feedsOptions).length).toBe(2);

      // still using the cached filter with key 'cid-match-5'
      expect(rendered.result.current.feed[0].cid).toBe(
        "community address 1 page cid hot comment cid 95",
      );
      expect(rendered.result.current.feed[1].cid).toBe(
        "community address 2 page cid hot comment cid 95",
      );
      expect(rendered.result.current.feed[2].cid).toBe(
        "community address 3 page cid hot comment cid 95",
      );
    });

    test("dynamic filter", async () => {
      const createCidMatchFilter = (cid: string) => ({
        filter: (comment: Comment) => !!comment?.cid?.match(cid),
        key: `cid-match-${cid}`,
      });

      rendered.rerender({
        communityAddresses: ["community address 1", "community address 2", "community address 3"],
        filter: createCidMatchFilter("13"),
      });
      await waitFor(() => rendered.result.current.feed?.length > 0);
      expect(rendered.result.current.feed[0].cid).toMatch(/13$/);
      expect(rendered.result.current.feed[1].cid).toMatch(/13$/);
      expect(rendered.result.current.feed[2].cid).toMatch(/13$/);
      expect(Object.keys(feedsStore.getState().feedsOptions).length).toBe(1);

      rendered.rerender({
        communityAddresses: ["community address 1", "community address 2", "community address 3"],
        filter: createCidMatchFilter("14"),
      });
      await waitFor(() => rendered.result.current.feed?.length > 0);
      expect(rendered.result.current.feed[0].cid).toMatch(/14$/);
      expect(rendered.result.current.feed[1].cid).toMatch(/14$/);
      expect(rendered.result.current.feed[2].cid).toMatch(/14$/);
      expect(Object.keys(feedsStore.getState().feedsOptions).length).toBe(2);
    });

    test("reset feed", async () => {
      rendered.rerender({ communityAddresses: ["community address 1"] });
      await waitFor(() => rendered.result.current.feed?.length === postsPerPage);
      expect(rendered.result.current.feed.length).toBe(postsPerPage);
      expect(rendered.result.current.updatedFeed.length).toBe(rendered.result.current.feed.length);
      await scrollOnePage();
      expect(rendered.result.current.feed.length).toBe(postsPerPage * 2);
      expect(rendered.result.current.updatedFeed.length).toBe(rendered.result.current.feed.length);

      await rendered.result.current.reset();
      await waitFor(() => rendered.result.current.feed?.length === postsPerPage);
      expect(rendered.result.current.feed.length).toBe(postsPerPage);
      expect(rendered.result.current.updatedFeed.length).toBe(rendered.result.current.feed.length);
    });

    test("get feed page 1 and 2 with multiple communities sorted by topAll", async () => {
      // use buffered feeds to be able to wait until the buffered feeds have updated before loading page 2
      rendered = renderHook<any, any>((props: any) => {
        const feed = useFeed(toFeedOptions(props));
        const { bufferedFeeds } = useBufferedFeeds(
          toBufferedFeedsOptions({
            feedsOptions: [
              { communityAddresses: props?.communityAddresses, sortType: props?.sortType },
            ],
            accountName: props?.accountName,
          }),
        );
        return { ...feed, bufferedFeed: bufferedFeeds[0] };
      });

      // get feed with 1 sub
      rendered.rerender({
        communityAddresses: ["community address 1", "community address 2", "community address 3"],
        sortType: "topAll",
      });
      // initial state
      expect(typeof rendered.result.current.hasMore).toBe("boolean");
      expect(typeof rendered.result.current.loadMore).toBe("function");

      // wait for feed array to render
      await waitFor(() => Array.isArray(rendered.result.current.feed));
      expect(rendered.result.current.feed).toEqual([]);

      // wait for posts to be added, should get full first page
      await waitFor(() => rendered.result.current.feed.length > 0);
      expect(rendered.result.current.feed.length).toBe(postsPerPage);
      expect(rendered.result.current.feed[0].cid).toBe(
        "community address 1 page cid topAll comment cid 100",
      );
      expect(rendered.result.current.feed[1].cid).toBe(
        "community address 2 page cid topAll comment cid 100",
      );
      expect(rendered.result.current.feed[2].cid).toBe(
        "community address 3 page cid topAll comment cid 100",
      );
      expect(rendered.result.current.feed[0].upvoteCount).toBe(100);
      expect(rendered.result.current.feed[1].upvoteCount).toBe(100);
      expect(rendered.result.current.feed[2].upvoteCount).toBe(100);

      // wait until buffered feeds have sub 2 and 3 loaded
      let bufferedFeedString;
      await waitFor(() => {
        bufferedFeedString = JSON.stringify(rendered.result.current.bufferedFeed);
        return Boolean(
          bufferedFeedString.match("community address 2") &&
          bufferedFeedString.match("community address 3"),
        );
      });

      expect(bufferedFeedString).toMatch("community address 2");
      expect(bufferedFeedString).toMatch("community address 3");

      // the second page first posts should be sub 2 and 3 with the highest upvotes
      await scrollOnePage();
      expect(rendered.result.current.feed[postsPerPage].cid).toMatch(
        /community address (2|3) page cid topAll comment cid 92/,
      );
      expect(rendered.result.current.feed[postsPerPage + 1].cid).toMatch(
        /community address (2|3) page cid topAll comment cid 92/,
      );
      expect(rendered.result.current.feed[postsPerPage].upvoteCount).toBeGreaterThan(91);
      expect(rendered.result.current.feed[postsPerPage + 1].upvoteCount).toBeGreaterThan(91);
    });

    test("useBufferedFeeds with no options returns empty (branches 173, 180)", async () => {
      const rendered = renderHook<any, any>(() => useBufferedFeeds());
      await act(async () => {});
      expect(rendered.result.current.bufferedFeeds).toEqual([]);
    });

    test("useBufferedFeeds keeps omitted and literal undefined sorts separate", async () => {
      const rendered = renderHook<any, any>(() =>
        useBufferedFeeds(
          toBufferedFeedsOptions({
            feedsOptions: [
              { communityAddresses: ["community address 1"] },
              { communityAddresses: ["community address 1"], sortType: "undefined" },
            ],
          }),
        ),
      );

      await waitFor(() => Object.keys(feedsStore.getState().feedsOptions).length === 2);
      expect(rendered.result.current.bufferedFeeds).toHaveLength(2);
    });

    test("useBufferedFeeds skips empty feed entries without blocking later feeds", async () => {
      const rendered = renderHook<any, any>(() =>
        useBufferedFeeds({
          feedsOptions: [{}, { communities: [{ name: "community address 1" }], sortType: "new" }],
        } as any),
      );

      expect(rendered.result.current.bufferedFeeds).toEqual([[], []]);

      await waitFor(() => rendered.result.current.bufferedFeeds[1].length > 0);
      expect(rendered.result.current.bufferedFeeds[0]).toEqual([]);
      expect(rendered.result.current.bufferedFeeds[1].length).toBeGreaterThan(0);
    });

    test("useBufferedFeeds addFeedToStore error is caught", async () => {
      const originalAddFeedToStore = feedsStore.getState().addFeedToStore;
      const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        feedsStore.setState((state: any) => ({
          ...state,
          addFeedToStore: async () => {
            throw Error("useBufferedFeeds addFeedToStore test error");
          },
        }));

        const rendered = renderHook<any, any>(() =>
          useBufferedFeeds(
            toBufferedFeedsOptions({
              feedsOptions: [{ communityAddresses: ["community address 1"], sortType: "new" }],
            }),
          ),
        );
        await new Promise((r) => setTimeout(r, 150));

        expect(rendered.result.current.bufferedFeeds).toEqual([[]]);
        expect(logSpy).toHaveBeenCalled();
      } finally {
        feedsStore.setState((state: any) => ({
          ...state,
          addFeedToStore: originalAddFeedToStore,
        }));
        logSpy.mockRestore();
      }
    });

    test(`useBufferedFeeds can fetch multiple subs in the background before delivering the first page`, async () => {
      const rendered = renderHook<any, any>(() =>
        useBufferedFeeds(
          toBufferedFeedsOptions({
            feedsOptions: [
              {
                communityAddresses: [
                  "community address 1",
                  "community address 2",
                  "community address 3",
                ],
                sortType: "new",
              },
              {
                communityAddresses: [
                  "community address 4",
                  "community address 5",
                  "community address 6",
                ],
                sortType: "topAll",
              },
              {
                communityAddresses: [
                  "community address 7",
                  "community address 8",
                  "community address 9",
                ],
              },
            ],
          }),
        ),
      );

      // should get empty arrays after first render
      expect(rendered.result.current.bufferedFeeds).toEqual([[], [], []]);

      // should eventually buffer posts for all feeds
      await waitFor(
        () =>
          rendered.result.current.bufferedFeeds[0].length > 299 &&
          rendered.result.current.bufferedFeeds[1].length > 299 &&
          rendered.result.current.bufferedFeeds[2].length > 299,
      );

      expect(rendered.result.current.bufferedFeeds[0].length).toBeGreaterThan(299);
      expect(rendered.result.current.bufferedFeeds[1].length).toBeGreaterThan(299);
      expect(rendered.result.current.bufferedFeeds[2].length).toBeGreaterThan(299);
    });

    test("get feed using a different account", async () => {
      rendered = renderHook<any, any>((props: any) => {
        const feed = useFeed(toFeedOptions(props));
        const { createAccount } = accountsActions;
        return { ...feed, createAccount };
      });

      // wait for createAccount to render
      await waitFor(() => typeof rendered.result.current.createAccount === "function");
      expect(typeof rendered.result.current.createAccount).toBe("function");

      // create account
      await act(async () => {
        await rendered.result.current.createAccount("custom name");
      });

      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "new",
        accountName: "custom name",
      });
      expect(typeof rendered.result.current.hasMore).toBe("boolean");
      expect(typeof rendered.result.current.loadMore).toBe("function");

      // wait for feed array to render
      await waitFor(() => Array.isArray(rendered.result.current.feed));
      expect(rendered.result.current.feed).toEqual([]);

      // wait for posts to be added, should get full first page
      await waitFor(() => rendered.result.current.feed.length > 0);
      expect(typeof rendered.result.current.feed[0].cid).toBe("string");
      expect(rendered.result.current.feed.length).toBe(postsPerPage);
    });

    test("get feed and change active account", async () => {
      const newActiveAccountName = "new active account";
      rendered = renderHook<any, any>((props: any) => {
        const feed = useFeed(toFeedOptions(props));
        const account = useAccount();
        const [bufferedFeed] = useBufferedFeeds(
          toBufferedFeedsOptions(
            props
              ? { feedsOptions: [props], accountName: newActiveAccountName }
              : { feedsOptions: [] },
          ),
        ).bufferedFeeds;
        return { ...feed, ...accountsActions, account, bufferedFeed };
      });
      rendered.rerender({ communityAddresses: ["community address 1"], sortType: "new" });

      // wait for posts to be added, should get full first page
      await waitFor(() => rendered.result.current.feed.length > 0);
      expect(typeof rendered.result.current.feed[0].cid).toBe("string");
      expect(rendered.result.current.feed.length).toBe(postsPerPage);

      // create account and set active account
      await act(async () => {
        await rendered.result.current.createAccount(newActiveAccountName);
        await rendered.result.current.setActiveAccount(newActiveAccountName);
      });

      // wait for account change
      await waitFor(() => rendered.result.current.account.name === newActiveAccountName);
      expect(rendered.result.current.account.name).toBe(newActiveAccountName);

      // wait for buffered feed of new active account to have some posts
      await waitFor(() => rendered.result.current.bufferedFeed.length > 0);
      expect(typeof rendered.result.current.bufferedFeed[0].cid).toBe("string");
      expect(rendered.result.current.bufferedFeed.length).toBeGreaterThan(postsPerPage);

      // TODO: the test below deosn't work and not sure why, need to investigate,
      // it will probably cause critical UI bug when switching accounts

      // wait for posts to be added, should get full first page
      await waitFor(() => rendered.result.current.feed.length > 0);
      expect(typeof rendered.result.current.feed[0].cid).toBe("string");
      expect(rendered.result.current.feed.length).toBe(postsPerPage);
    });

    test(`accepts an arbitrary sort type and leaves the feed empty when it is unpublished`, async () => {
      rendered.rerender({
        communityAddresses: ["community address 1", "community address 2", "community address 3"],
        sortType: `doesnt exist`,
      });
      await waitFor(() => Array.isArray(rendered.result.current.feed));
      expect(rendered.result.current.feed).toEqual([]);
      // the loaded communities report that they do not serve the sort, unlike a feed still loading
      await waitFor(() => rendered.result.current.communityKeysWithUnavailableSort.length === 3);
      expect(rendered.result.current.communityKeysWithUnavailableSort).toEqual([
        "community address 1",
        "community address 2",
        "community address 3",
      ]);

      rendered.rerender({
        communityAddresses: ["community address 1", "community address 2", "community address 3"],
        sortType: "new",
      });
      await waitFor(() => rendered.result.current.feed.length > 0);
      expect(rendered.result.current.communityKeysWithUnavailableSort).toEqual([]);
    });

    test("serves a standard sort client-side when every post fits in the preloaded page", async () => {
      const simulateUpdateEvent = Community.prototype.simulateUpdateEvent;
      Community.prototype.simulateUpdateEvent = async function () {
        this.posts.pages = {
          hot: {
            comments: [
              { cid: "newer post", communityAddress: this.address, timestamp: 200, updatedAt: 200 },
              {
                cid: "bumped post",
                communityAddress: this.address,
                timestamp: 100,
                lastReplyTimestamp: 300,
                updatedAt: 300,
              },
            ],
          },
        };
        this.posts.pageCids = {};
        this.updatedAt = 1;
        this.updatingState = "succeeded";
        this.emit("update", this);
        this.emit("updatingstatechange", "succeeded");
      };

      try {
        rendered.rerender({ communityAddresses: ["single page community"], sortType: "active" });
        await waitFor(() => rendered.result.current.feed.length === 2);
        expect(rendered.result.current.feed.map((post: Comment) => post.cid)).toEqual([
          "bumped post",
          "newer post",
        ]);
        expect(rendered.result.current.hasMore).toBe(false);
      } finally {
        Community.prototype.simulateUpdateEvent = simulateUpdateEvent;
      }
    });

    test("feed keeps a loaded post as first loaded, updatedFeed follows the community's updates", async () => {
      const simulateUpdateEvent = Community.prototype.simulateUpdateEvent;
      let community: any;
      const publishUpdate = (replyCount: number, updatedAt: number) => {
        community.posts.pages = {
          hot: {
            comments: [
              {
                cid: "thread",
                communityAddress: community.address,
                timestamp: 100,
                replyCount,
                updatedAt,
              },
            ],
          },
        };
        community.posts.pageCids = {};
        community.updatedAt = updatedAt;
        community.updatingState = "succeeded";
        community.emit("update", community);
        community.emit("updatingstatechange", "succeeded");
      };
      Community.prototype.simulateUpdateEvent = async function () {
        community = this;
        publishUpdate(0, 1);
      };

      try {
        rendered.rerender({ communityAddresses: ["single thread community"], sortType: "active" });
        await waitFor(() => rendered.result.current.feed.length === 1);
        expect(rendered.result.current.feed[0].replyCount).toBe(0);
        expect(rendered.result.current.updatedFeed[0].replyCount).toBe(0);

        // the thread gets 2 replies and the community publishes them
        publishUpdate(2, 2);
        await waitFor(() => rendered.result.current.updatedFeed[0].replyCount === 2);
        expect(rendered.result.current.updatedFeed[0].replyCount).toBe(2);
        expect(rendered.result.current.feed[0].replyCount).toBe(0);
      } finally {
        Community.prototype.simulateUpdateEvent = simulateUpdateEvent;
      }
    });

    describe("getPage only has 1 page", () => {
      const getPage = Pages.prototype.getPage;

      beforeEach(() => {
        // mock getPage to only give 1 or 2 pages
        Pages.prototype.getPage = async function (options: { cid: string }) {
          const cid = options?.cid;
          // without the extra simulated load time the hooks will fetch multiple pages in advance instead of just 1
          await simulateLoadingTime();
          await simulateLoadingTime();
          const page: any = { nextCid: undefined, comments: [] };
          const postCount = 100;
          let index = 0;
          while (index++ < postCount) {
            page.comments.push({
              timestamp: index,
              cid: cid + " comment cid " + index,
              communityAddress: this.community.address,
            });
          }
          return page;
        };
      });

      afterEach(() => {
        Pages.prototype.getPage = getPage;
      });

      test(`1 community, scroll to end of feed, hasMore becomes false`, async () => {
        rendered.rerender({ communityAddresses: ["community address 1"], sortType: "new" });
        // hasMore should be true before the feed is loaded
        expect(rendered.result.current.hasMore).toBe(true);
        expect(typeof rendered.result.current.loadMore).toBe("function");

        // wait for feed array to render
        await waitFor(() => Array.isArray(rendered.result.current.feed));
        expect(rendered.result.current.feed).toEqual([]);
        // hasMore should be true before the feed is loaded
        expect(rendered.result.current.hasMore).toBe(true);

        await waitFor(() => rendered.result.current.feed.length > 0);

        // hasMore should be true because there are still buffered feeds
        expect(rendered.result.current.hasMore).toBe(true);
        expect(rendered.result.current.feed.length).toBe(postsPerPage);
        expect(rendered.result.current.updatedFeed.length).toBe(
          rendered.result.current.feed.length,
        );

        await scrollOnePage();
        // hasMore should be true because there are still buffered feeds
        expect(rendered.result.current.hasMore).toBe(true);
        expect(rendered.result.current.feed.length).toBe(postsPerPage * 2);
        expect(rendered.result.current.updatedFeed.length).toBe(
          rendered.result.current.feed.length,
        );

        await scrollOnePage();
        // hasMore should be true because there are still buffered feeds
        expect(rendered.result.current.hasMore).toBe(true);
        expect(rendered.result.current.feed.length).toBe(postsPerPage * 3);
        expect(rendered.result.current.updatedFeed.length).toBe(
          rendered.result.current.feed.length,
        );

        await scrollOnePage();
        // there are no bufferedFeed and pages left so hasMore should be false
        await waitFor(() => rendered.result.current.hasMore === false);
        expect(rendered.result.current.hasMore).toBe(false);
        expect(rendered.result.current.feed.length).toBe(postsPerPage * 4);
        expect(rendered.result.current.updatedFeed.length).toBe(
          rendered.result.current.feed.length,
        );
      });

      test(`multiple communities, scroll to end of feed, hasMore becomes false`, async () => {
        rendered.rerender({
          communityAddresses: ["community address 1", "community address 2", "community address 3"],
          sortType: "new",
        });
        // hasMore should be true before the feed is loaded
        expect(rendered.result.current.hasMore).toBe(true);
        expect(typeof rendered.result.current.loadMore).toBe("function");

        // wait for feed array to render
        await waitFor(() => Array.isArray(rendered.result.current.feed));

        expect(rendered.result.current.feed).toEqual([]);
        // hasMore should be true before the feed is loaded
        expect(rendered.result.current.hasMore).toBe(true);

        await waitFor(() => rendered.result.current.feed.length > 0);

        // hasMore should be true because there are still buffered feeds
        expect(rendered.result.current.hasMore).toBe(true);
        expect(rendered.result.current.feed.length).toBe(postsPerPage);
        expect(rendered.result.current.updatedFeed.length).toBe(
          rendered.result.current.feed.length,
        );

        await scrollOnePage();
        // hasMore should be true because there are still buffered feeds
        expect(rendered.result.current.hasMore).toBe(true);
        expect(rendered.result.current.feed.length).toBe(postsPerPage * 2);
        expect(rendered.result.current.updatedFeed.length).toBe(
          rendered.result.current.feed.length,
        );

        // scroll to end of all pages
        await scrollOnePage();
        await scrollOnePage();
        await scrollOnePage();
        await scrollOnePage();
        await scrollOnePage();
        await scrollOnePage();
        expect(rendered.result.current.hasMore).toBe(true);
        expect(rendered.result.current.feed.length).toBe(postsPerPage * 8);
        expect(rendered.result.current.updatedFeed.length).toBe(
          rendered.result.current.feed.length,
        );
        await scrollOnePage();
        await scrollOnePage();
        await scrollOnePage();
        await scrollOnePage();
        // there are no bufferedFeed and pages left so hasMore should be false
        expect(rendered.result.current.hasMore).toBe(false);
        expect(rendered.result.current.feed.length).toBe(postsPerPage * 12);
        expect(rendered.result.current.updatedFeed.length).toBe(
          rendered.result.current.feed.length,
        );
      });

      test(`don't increment page number if loaded feed hasn't increased yet`, async () => {
        rendered.rerender({ communityAddresses: ["community address 1"] });
        await waitFor(() => rendered.result.current.feed.length > 0);

        // increment page manually because loadMore can't work that fast
        const { incrementFeedPageNumber, feedsOptions } = feedsStore.getState();
        const feedName = Object.keys(feedsOptions)[0];

        expect(rendered.result.current.feed.length).toBe(postsPerPage);
        expect(typeof rendered.result.current.loadMore).toBe("function");
        await act(async () => {
          // should have an error here because we load a page before the previous one finishes loading
          // use a large loop to try to catch the error because depending on timing it doesn't always trigger
          await expect(async () => {
            let attempts = 10000;
            while (attempts--) {
              await simulateLoadingTime();
              incrementFeedPageNumber(feedName);
              incrementFeedPageNumber(feedName);
              incrementFeedPageNumber(feedName);
            }
          }).rejects.toThrow(
            "feedsActions.incrementFeedPageNumber cannot increment feed page number before current page has loaded",
          );
        });
      });
    });

    describe("getPage never gets called", () => {
      const getPage = Pages.prototype.getPage;

      beforeEach(() => {
        Pages.prototype.getPage = async function (options: { cid: string }) {
          const cid = options?.cid;
          // it can get called with a next cid to fetch the second page
          if (!cid.match("next")) {
            throw Error(
              `community.getPage() was called with argument '${cid}', should not get called at all on first page of sort type 'hot'`,
            );
          }
          return { nextCid: undefined, comments: [] };
        };
      });

      afterEach(() => {
        Pages.prototype.getPage = getPage;
      });

      test(`get feed sorted by hot, don't call community.getPage() because already included in IPNS record`, async () => {
        rendered.rerender({ communityAddresses: ["community address 1"], sortType: "hot" });
        await waitFor(() => rendered.result.current.feed?.length >= postsPerPage);
        expect(rendered.result.current.feed?.length).toBe(postsPerPage);
      });
    });

    test(`community updates while we are scrolling`, async () => {
      const update = Community.prototype.update;
      // mock the update method to be able to have access to the updating community instances
      const communities: any = [];
      Community.prototype.update = function () {
        communities.push(this);
        return update.bind(this)();
      };

      rendered = renderHook<any, any>((props: any) => {
        const feed = useFeed(toFeedOptions(props));
        const { bufferedFeeds } = useBufferedFeeds(
          toBufferedFeedsOptions({
            feedsOptions: [
              { communityAddresses: props?.communityAddresses, sortType: props?.sortType },
            ],
            accountName: props?.accountName,
          }),
        );
        return { ...feed, bufferedFeed: bufferedFeeds[0] };
      });
      waitFor = testUtils.createWaitFor(rendered);

      // get feed with 1 sub
      rendered.rerender({ communityAddresses: ["community address 1"], sortType: "topAll" });
      await waitFor(() => rendered.result.current.feed.length > 0);

      // the first page of loaded and buffered feeds should have laoded
      expect(rendered.result.current.feed.length).toBe(postsPerPage);
      expect(rendered.result.current.bufferedFeed.length).toBeGreaterThan(postsPerPage);
      // at this point only one community should have updated a single time
      expect(communities.length).toBe(1);
      const [community] = communities;

      act(() => {
        // update the page cids and send a community update event and wait for buffered feeds to change
        communities[0].posts.pageCids = {
          hot: "updated page cid hot",
          topAll: "updated page cid topAll",
          new: "updated page cid new",
        };
        community.emit("update", community);
      });

      // wait for the buffered feed to empty (because of the update), then to refill with updated page
      // more testing in production will have to be done to figure out if emptying the buffered feed while waiting
      // for new posts causes problems.
      await waitFor(
        () =>
          rendered.result.current.bufferedFeed[0].cid === "updated page cid topAll comment cid 100",
      );
      expect(rendered.result.current.bufferedFeed[0].cid).toBe(
        "updated page cid topAll comment cid 100",
      );

      Community.prototype.update = update;
    });

    describe("getPage only gets called once per pageCid", () => {
      const getPage = Pages.prototype.getPage;

      beforeEach(() => {
        const usedPageCids: any = {};
        Pages.prototype.getPage = async function (options: { cid: string }) {
          const cid = options?.cid;
          if (usedPageCids[cid]) {
            throw Error(`community.getPage() already called with argument '${cid}'`);
          }
          usedPageCids[cid] = true;
          return getPage.bind(this)(options);
        };
      });

      afterEach(() => {
        Pages.prototype.getPage = getPage;
      });

      test(`store page pages in database`, async () => {
        rendered.rerender({ communityAddresses: ["community address 1"], sortType: "new" });
        await waitFor(() => rendered.result.current.feed?.length >= postsPerPage);

        expect(rendered.result.current.feed?.length).toBe(postsPerPage);

        // reset stores to force using the db
        await testUtils.resetStores();

        // render with a fresh empty store to test database persistance
        const rendered2 = renderHook<any, any>(() =>
          useFeed({ communities: toCommunities(["community address 1"]), sortType: "new" }),
        );
        await waitFor(() => rendered2.result.current.feed?.length >= postsPerPage);
        expect(rendered2.result.current.feed?.length).toBe(postsPerPage);
      });
    });

    test(`feed doesn't contain blocked addresses`, async () => {
      const expectFeedToHaveCommunityAddresses = (feed: any[], communityAddresses: string[]) => {
        for (const communityAddress of communityAddresses) {
          // feed posts are missing a communityAddress expected in `communityAddresses` argument
          const feedCommunityAddresses = feed.map((feedPost) => feedPost.communityAddress);
          expect(feedCommunityAddresses).toContain(communityAddress);
          // feed posts contain a communityAddress not expected in `communityAddresses` argument
          for (const feedPost of feed) {
            expect(communityAddresses).toContain(feedPost.communityAddress);
          }
        }
        return true;
      };
      const expectFeedToHaveAuthorAddresses = (feed: any[], authorAddress: string) => {
        const authorAddresses = feed.map((comment) => comment?.author?.address);
        expect(authorAddresses).toContain(authorAddress);
        return true;
      };
      const expectFeedNotToHaveAuthorAddresses = (feed: any[], authorAddress: string) => {
        const authorAddresses = feed.map((comment) => comment?.author?.address);
        expect(authorAddresses).not.toContain(authorAddress);
        return true;
      };

      const rendered = renderHook<any, any>((props: any) => {
        const [bufferedFeed] = useBufferedFeeds(
          toBufferedFeedsOptions({
            feedsOptions: [{ communityAddresses: props?.communityAddresses, sortType: "new" }],
          }),
        ).bufferedFeeds;
        const { blockAddress, unblockAddress } = accountsActions;
        const account = useAccount();
        return { bufferedFeed, blockAddress, unblockAddress, account };
      });
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => typeof rendered.result.current.blockAddress === "function");

      const blockedCommunityAddress = "blocked.bso";
      const unblockedCommunityAddress = "unblocked-address.bso";
      const blockedAuthorAddress = `${blockedCommunityAddress} page cid new author address 1`;

      // render feed before blocking
      rendered.rerender({
        communityAddresses: [unblockedCommunityAddress, blockedCommunityAddress],
      });
      // wait until feed contains both blocked and unblocked addresses
      await waitFor(() => rendered.result.current.bufferedFeed.length > 0);
      expectFeedToHaveCommunityAddresses(rendered.result.current.bufferedFeed, [
        blockedCommunityAddress,
        unblockedCommunityAddress,
      ]);

      // block community address
      await act(async () => {
        await rendered.result.current.blockAddress(blockedCommunityAddress);
      });
      await waitFor(
        () =>
          Object.keys(rendered.result.current.account.blockedAddresses).length === 1 &&
          expectFeedToHaveCommunityAddresses(rendered.result.current.bufferedFeed, [
            unblockedCommunityAddress,
          ]),
      );
      expectFeedToHaveCommunityAddresses(rendered.result.current.bufferedFeed, [
        unblockedCommunityAddress,
      ]);

      // unblock community address
      await act(async () => {
        await rendered.result.current.unblockAddress(blockedCommunityAddress);
      });
      await waitFor(
        () =>
          Object.keys(rendered.result.current.account.blockedAddresses).length === 0 &&
          expectFeedToHaveCommunityAddresses(rendered.result.current.bufferedFeed, [
            blockedCommunityAddress,
            unblockedCommunityAddress,
          ]),
      );
      expectFeedToHaveCommunityAddresses(rendered.result.current.bufferedFeed, [
        blockedCommunityAddress,
        unblockedCommunityAddress,
      ]);

      // feed has blocked author address before blocking
      expectFeedToHaveAuthorAddresses(rendered.result.current.bufferedFeed, blockedAuthorAddress);

      // block author address
      await act(async () => {
        await rendered.result.current.blockAddress(blockedAuthorAddress);
      });
      await waitFor(
        () =>
          Object.keys(rendered.result.current.account.blockedAddresses).length === 1 &&
          expectFeedNotToHaveAuthorAddresses(
            rendered.result.current.bufferedFeed,
            blockedAuthorAddress,
          ),
      );
      // feed doesnt have blocked author address
      expect(rendered.result.current.account.blockedAddresses[blockedAuthorAddress]).toBe(true);
      expectFeedNotToHaveAuthorAddresses(
        rendered.result.current.bufferedFeed,
        blockedAuthorAddress,
      );
    });

    test(`feed doesn't contain blocked cids`, async () => {
      const expectFeedToHaveCid = (feed: any[], cid: string) => {
        const cids = feed.map((comment) => comment?.cid);
        expect(cids).toContain(cid);
        return true;
      };
      const expectFeedNotToHaveCid = (feed: any[], cid: string) => {
        const cids = feed.map((comment) => comment?.cid);
        expect(cids).not.toContain(cid);
        return true;
      };

      const rendered = renderHook<any, any>((props: any) => {
        const [bufferedFeed] = useBufferedFeeds(
          toBufferedFeedsOptions({
            feedsOptions: [{ communityAddresses: props?.communityAddresses, sortType: "new" }],
          }),
        ).bufferedFeeds;
        const { blockCid, unblockCid } = accountsActions;
        const account = useAccount();
        return { bufferedFeed, blockCid, unblockCid, account };
      });
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => typeof rendered.result.current.blockCid === "function");

      // render feed before blocking
      rendered.rerender({ communityAddresses: ["community address 1"] });
      // wait until feed contains both blocked and unblocked addresses
      await waitFor(() => rendered.result.current.bufferedFeed.length > 0);
      const blockedCid = rendered.result.current.bufferedFeed[0].cid;
      expect(typeof blockedCid).toBe("string");
      expectFeedToHaveCid(rendered.result.current.bufferedFeed, blockedCid);

      // block cid
      await act(async () => {
        await rendered.result.current.blockCid(blockedCid);
      });
      await waitFor(
        () =>
          Object.keys(rendered.result.current.account.blockedCids).length === 1 &&
          expectFeedNotToHaveCid(rendered.result.current.bufferedFeed, blockedCid),
      );
      expect(Object.keys(rendered.result.current.account.blockedCids).length).toBe(1);
      expectFeedNotToHaveCid(rendered.result.current.bufferedFeed, blockedCid);

      // unblock cid
      await act(async () => {
        await rendered.result.current.unblockCid(blockedCid);
      });

      // NOTE: feeds won't update on cid unblock events, another event must cause the feed to update
      // it seems preferable to causing unnecessary rerenders every time an unused block event occurs

      // cause another feed update to fix the edge case
      rendered.rerender({ communityAddresses: ["community address 1", "community address 2"] });

      await waitFor(
        () =>
          Object.keys(rendered.result.current.account.blockedCids).length === 0 &&
          expectFeedToHaveCid(rendered.result.current.bufferedFeed, blockedCid),
      );
      expect(Object.keys(rendered.result.current.account.blockedCids).length).toBe(0);
      expectFeedToHaveCid(rendered.result.current.bufferedFeed, blockedCid);
    });

    test("includeBlockedCids keeps blocked cids in the feed", async () => {
      const communityAddresses = ["community address 1"];
      const hasCid = (cid: string) =>
        rendered.result.current.feed.some((comment: any) => comment?.cid === cid);

      rendered.rerender({ communityAddresses, sortType: "new" });
      await waitFor(() => rendered.result.current.feed.length > 0);
      const feedCids = rendered.result.current.feed.map((comment: any) => comment.cid);
      const blockedCid = feedCids[0];
      expect(typeof blockedCid).toBe("string");
      const feedNames = Object.keys(feedsStore.getState().feedsOptions);
      expect(feedNames).toHaveLength(1);
      // same name as before the option existed
      expect(JSON.parse(feedNames[0])).toHaveLength(9);

      // false is the default, it's the same feed
      rendered.rerender({ communityAddresses, sortType: "new", includeBlockedCids: false });
      expect(Object.keys(feedsStore.getState().feedsOptions)).toEqual(feedNames);

      await act(async () => {
        await accountsActions.blockCid(blockedCid);
      });
      const isBlocked = () =>
        Object.values(accountsStore.getState().accounts).some(
          (account: any) => account.blockedCids[blockedCid],
        );
      await waitFor(isBlocked);
      expect(isBlocked()).toBe(true);

      // a feed added after the block hides the blocked cid by default
      rendered.rerender({ communityAddresses, sortType: "new", postsPerPage: postsPerPage - 1 });
      await waitFor(() => rendered.result.current.feed.length === postsPerPage - 1);
      expect(hasCid(blockedCid)).toBe(false);

      // the option is another feed, with the same posts as before the block
      rendered.rerender({ communityAddresses, sortType: "new", includeBlockedCids: true });
      await waitFor(() => rendered.result.current.feed.length > 0);
      expect(Object.keys(feedsStore.getState().feedsOptions).length).toBe(3);
      expect(rendered.result.current.feed.map((comment: any) => comment.cid)).toEqual(feedCids);
      expect(hasCid(blockedCid)).toBe(true);

      await act(async () => {
        await accountsActions.unblockCid(blockedCid);
      });
      expect(hasCid(blockedCid)).toBe(true);
    });

    test("invalid includeBlockedCids throws", () => {
      expect(() =>
        renderHook(() =>
          useFeed({
            communities: toCommunities(["community address 1"]),
            includeBlockedCids: "true" as any,
          }),
        ),
      ).toThrow(/includeBlockedCids/);
    });

    test(`empty community.posts hasMore is false`, async () => {
      const update = Community.prototype.update;
      const updatedAt = Math.floor(Date.now() / 1000);
      const emptyPosts: any = { pages: {}, pageCids: {} };
      Community.prototype.update = async function () {
        await simulateLoadingTime();
        this.updatedAt = updatedAt;
        this.posts = emptyPosts;
        this.emit("update", this);
      };

      rendered = renderHook<any, any>((props: any) => {
        const feed = useFeed(toFeedOptions(props));
        const community = useCommunity({ community: toCommunity(props?.communityAddresses?.[0]) });
        return { feed, community };
      });
      waitFor = testUtils.createWaitFor(rendered);

      // get feed with 1 sub with no posts
      rendered.rerender({
        communityAddresses: ["community address 1"],
        timeWindows: [3600, Infinity],
      });
      expect(rendered.result.current.feed.hasMore).toBe(true);

      await waitFor(() => rendered.result.current.feed.hasMore === false);
      expect(rendered.result.current.feed.hasMore).toBe(false);
      expect(rendered.result.current.feed.feed.length).toBe(0);
      expect(rendered.result.current.feed.timeWindowCounts).toEqual([
        { newerThan: 3600, postCount: 0, communityCount: 0, complete: true },
        { newerThan: Infinity, postCount: 0, communityCount: 0, complete: true },
      ]);

      Community.prototype.update = update;
    });

    test("posts.pages has 1 post with no next cid, hasMore false", async () => {
      const update = Community.prototype.update;
      const updatedAt = Math.floor(Date.now() / 1000);
      const postsWithNoNextCid: any = {
        pages: {
          hot: {
            comments: [
              {
                timestamp: 1,
                cid: "comment cid 1",
                communityAddress: "community address 1",
                updatedAt: 1,
                upvoteCount: 1,
              },
            ],
          },
        },
        pageCids: {},
      };
      Community.prototype.update = async function () {
        await simulateLoadingTime();
        this.updatedAt = updatedAt;
        this.posts = postsWithNoNextCid;
        this.emit("update", this);
      };

      rendered = renderHook<any, any>((props: any) => {
        const feed = useFeed(toFeedOptions(props));
        return { feed };
      });
      waitFor = testUtils.createWaitFor(rendered);
      expect(rendered.result.current.feed.communityKeysWithMore).toEqual([]);

      // get feed with 1 sub with no posts
      rendered.rerender({ communityAddresses: ["community address 1"] });
      expect(rendered.result.current.feed.hasMore).toBe(true);
      expect(rendered.result.current.feed.feed.length).toBe(0);
      // every community still has more until the feed is calculated
      expect(rendered.result.current.feed.communityKeysWithMore).toEqual(["community address 1"]);

      await waitFor(() => rendered.result.current.feed.hasMore === false);
      expect(rendered.result.current.feed.hasMore).toBe(false);
      expect(rendered.result.current.feed.feed.length).toBe(1);
      expect(rendered.result.current.feed.communityKeysWithMore).toEqual([]);

      Community.prototype.update = update;
    });

    test(`communityKeysWithNewerPosts and reset`, async () => {
      const update = Community.prototype.update;
      // mock the update method to be able to have access to the updating community instances
      const communities: any = [];
      Community.prototype.update = function () {
        communities.push(this);
        return update.bind(this)();
      };

      rendered = renderHook<any, any>((props: any) => {
        const feed = useFeed(toFeedOptions(props));
        const { bufferedFeeds } = useBufferedFeeds(
          toBufferedFeedsOptions({
            feedsOptions: [
              { communityAddresses: props?.communityAddresses, sortType: props?.sortType },
            ],
            accountName: props?.accountName,
          }),
        );
        return { ...feed, bufferedFeed: bufferedFeeds[0] };
      });
      waitFor = testUtils.createWaitFor(rendered);

      // get feed with 1 sub
      rendered.rerender({
        communityAddresses: ["community address 1", "community address 2"],
        sortType: "new",
      });
      await waitFor(() => rendered.result.current.feed.length > 0);
      await act(async () => {
        await rendered.result.current.loadMore();
      });
      await waitFor(() => rendered.result.current.feed.length > postsPerPage);

      // the first page of loaded and buffered feeds should have laoded
      expect(rendered.result.current.feed.length).toBe(postsPerPage * 2);
      expect(rendered.result.current.bufferedFeed.length).toBeGreaterThan(postsPerPage * 2);
      expect(rendered.result.current.communityKeysWithNewerPosts).toEqual([]);
      expect(communities.length).toBe(2);

      act(() => {
        // update the subs
        communities[0].posts.pageCids = {
          new: "updated page cid new",
        };
        communities[0].emit("update", communities[0]);
        communities[1].posts.pageCids = {
          new: "updated page cid new",
        };
        communities[1].emit("update", communities[1]);
      });

      await waitFor(() => rendered.result.current.communityKeysWithNewerPosts.length === 2);
      expect(rendered.result.current.communityKeysWithNewerPosts).toEqual([
        "community address 1",
        "community address 2",
      ]);

      await act(async () => {
        await rendered.result.current.reset();
      });

      await waitFor(() => rendered.result.current.communityKeysWithNewerPosts.length === 0);
      expect(rendered.result.current.communityKeysWithNewerPosts).toEqual([]);

      Community.prototype.update = update;
    });

    test("updated feeds is updated, loaded feeds is not", async () => {
      const page1 = {
        comments: [
          {
            timestamp: 1,
            cid: "comment cid 1",
            communityAddress: "community address 1",
            updatedAt: 1,
            upvoteCount: 1,
          },
        ],
      };
      // updatedAt didn't change, shouldn't update
      const page2 = {
        comments: [
          {
            timestamp: 1,
            cid: "comment cid 1",
            communityAddress: "community address 1",
            updatedAt: 1,
            upvoteCount: 2,
          },
        ],
      };
      const page3 = {
        comments: [
          {
            timestamp: 1,
            cid: "comment cid 1",
            communityAddress: "community address 1",
            updatedAt: 2,
            upvoteCount: 2,
          },
        ],
      };
      const page4 = {
        comments: [
          {
            timestamp: 100,
            cid: "comment cid 2",
            communityAddress: "community address 1",
            updatedAt: 100,
            upvoteCount: 100,
          },
          {
            timestamp: 1,
            cid: "comment cid 1",
            communityAddress: "community address 1",
            updatedAt: 3,
            upvoteCount: 3,
          },
        ],
      };
      const pages = [page1, page2, page3, page4];

      const simulateUpdateEvent = Community.prototype.simulateUpdateEvent;
      let community;
      Community.prototype.simulateUpdateEvent = async function () {
        community = this;
        this.posts.pages = { hot: pages.shift() };
        this.posts.pageCids = {};
        this.updatedAt = this.updatedAt ? this.updatedAt + 1 : 1;
        this.updatingState = "succeeded";
        this.emit("update", this);
        this.emit("updatingstatechange", "succeeded");
      };

      const communityAddresses = ["community address 1"];
      rendered.rerender({ communityAddresses });

      // first community update
      await waitFor(() => rendered.result.current.feed.length === 1);
      expect(pages.length).toBe(3);
      expect(rendered.result.current.feed.length).toBe(1);
      expect(rendered.result.current.updatedFeed.length).toBe(1);
      expect(rendered.result.current.feed[0].cid).toBe("comment cid 1");
      expect(rendered.result.current.updatedFeed[0].cid).toBe("comment cid 1");
      expect(rendered.result.current.feed[0].updatedAt).toBe(1);
      expect(rendered.result.current.updatedFeed[0].updatedAt).toBe(1);
      expect(rendered.result.current.feed[0].upvoteCount).toBe(1);
      expect(rendered.result.current.updatedFeed[0].upvoteCount).toBe(1);
      expect(rendered.result.current.hasMore).toBe(false);

      // second community update (updatedAt doesn't change, so shouldn't update)
      community.simulateUpdateEvent();
      await waitFor(
        () =>
          communitiesStore.getState().communities["community address 1"].posts.pages.hot.comments[0]
            .upvoteCount === 2,
      );
      expect(pages.length).toBe(2);
      // community in store updated, but the updatedAt didn't change so no change in useFeed().updatedFeed
      expect(
        communitiesStore.getState().communities["community address 1"].posts.pages.hot.comments[0]
          .updatedAt,
      ).toBe(1);
      expect(
        communitiesStore.getState().communities["community address 1"].posts.pages.hot.comments[0]
          .upvoteCount,
      ).toBe(2);
      expect(rendered.result.current.feed.length).toBe(1);
      expect(rendered.result.current.updatedFeed.length).toBe(1);
      expect(rendered.result.current.feed[0].cid).toBe("comment cid 1");
      expect(rendered.result.current.updatedFeed[0].cid).toBe("comment cid 1");
      expect(rendered.result.current.feed[0].updatedAt).toBe(1);
      expect(rendered.result.current.updatedFeed[0].updatedAt).toBe(1);
      expect(rendered.result.current.feed[0].upvoteCount).toBe(1);
      expect(rendered.result.current.updatedFeed[0].upvoteCount).toBe(1);
      expect(rendered.result.current.hasMore).toBe(false);

      // third community update (updatedAt doesn't change, so shouldn't update)
      community.simulateUpdateEvent();
      await waitFor(() => rendered.result.current.updatedFeed[0].updatedAt === 2);
      expect(pages.length).toBe(1);
      expect(rendered.result.current.feed.length).toBe(1);
      expect(rendered.result.current.updatedFeed.length).toBe(1);
      expect(rendered.result.current.feed[0].cid).toBe("comment cid 1");
      expect(rendered.result.current.updatedFeed[0].cid).toBe("comment cid 1");
      expect(rendered.result.current.feed[0].updatedAt).toBe(1);
      expect(rendered.result.current.updatedFeed[0].updatedAt).toBe(2);
      expect(rendered.result.current.feed[0].upvoteCount).toBe(1);
      expect(rendered.result.current.updatedFeed[0].upvoteCount).toBe(2);
      expect(rendered.result.current.hasMore).toBe(false);

      // fourth community update
      community.simulateUpdateEvent();
      await waitFor(() => rendered.result.current.updatedFeed[0].updatedAt === 3);
      expect(pages.length).toBe(0);
      expect(rendered.result.current.feed.length).toBe(2);
      expect(rendered.result.current.updatedFeed.length).toBe(2);
      expect(rendered.result.current.feed[0].cid).toBe("comment cid 1");
      expect(rendered.result.current.updatedFeed[0].cid).toBe("comment cid 1");
      expect(rendered.result.current.feed[0].updatedAt).toBe(1);
      expect(rendered.result.current.updatedFeed[0].updatedAt).toBe(3);
      expect(rendered.result.current.feed[0].upvoteCount).toBe(1);
      expect(rendered.result.current.updatedFeed[0].upvoteCount).toBe(3);
      expect(rendered.result.current.hasMore).toBe(false);
      expect(rendered.result.current.feed[1].cid).toBe("comment cid 2");
      expect(rendered.result.current.updatedFeed[1].cid).toBe("comment cid 2");

      Community.prototype.simulateUpdateEvent = simulateUpdateEvent;
    });

    test("no pageCids defaults to the preloaded page without substituting requested sorts", async () => {
      const update = Community.prototype.update;
      Community.prototype.update = async function () {
        this.updatedAt = Math.floor(Date.now() / 1000);
        const hotPageCid = this.address + " page cid hot";
        this.posts.pages.hot = this.posts.pageToGet(hotPageCid);
        delete this.posts.pages.hot.nextCid;
        this.posts.pageCids = {};
        this.state = "updating";
        this.updatingState = "succeeded";
        this.emit("update", this);
        this.emit("statechange", "updating");
        this.emit("updatingstatechange", "succeeded");
      };

      rendered.rerender({ communityAddresses: ["community address 1"] });
      await waitFor(() => rendered.result.current.feed.length > 0);
      expect(rendered.result.current.feed[0].cid).toBe(
        "community address 1 page cid hot comment cid 100",
      );
      expect(rendered.result.current.feed.length).toBe(postsPerPage);

      rendered.rerender({
        communityAddresses: ["community address 1"],
        sortType: "controversialAll",
      });
      await waitFor(() => Array.isArray(rendered.result.current.feed));
      expect(rendered.result.current.feed).toEqual([]);

      // restore mock
      Community.prototype.update = update;
    });

    describe("accountComments", () => {
      const sortType = "hot";
      const communityAddress = "community address 1";
      const communityAddresses = [communityAddress];
      const accountPostCid1 = "account post cid 1";
      const authorAddress = "accountcomments.bso";
      const author = { address: authorAddress };

      const addMockAccountCommentsToStore = () => {
        // add account comments, sorted by oldest
        const now = Math.round(Date.now() / 1000);
        const yearAgo = now - 60 * 60 * 24 * 365;
        accountsStore.setState((state) => {
          const accountId = Object.keys(state.accountsComments)[0];
          return {
            accountsComments: {
              [accountId]: [
                {
                  // no cid, no updatedAt, is pending
                  timestamp: yearAgo - 2, // very old reply
                  communityAddress,
                  // depth: 0, test no depth
                  index: 0,
                  author,
                },
                {
                  // no cid, no updatedAt, is pending
                  timestamp: yearAgo - 1, // very old reply
                  communityAddress: "wrong community address",
                  depth: 0,
                  index: 1,
                  author,
                },
                {
                  // no cid, no updatedAt, is pending
                  timestamp: yearAgo, // very old reply
                  communityAddress,
                  // is reply, should not appear in feed
                  parentCid: accountPostCid1,
                  postCid: accountPostCid1,
                  depth: 1,
                  index: 2,
                  author,
                },
                {
                  timestamp: now - 2,
                  communityAddress,
                  cid: accountPostCid1, // cid received, not pending, but not published by sub owner yet
                  updatedAt: now,
                  depth: 0,
                  index: 3,
                  author,
                },
                {
                  timestamp: now - 1,
                  communityAddress: "wrong community address",
                  cid: "account post cid 2", // cid received, not pending, but not published by sub owner yet
                  updatedAt: now,
                  depth: 0,
                  index: 4,
                  author,
                },
                {
                  timestamp: now,
                  communityAddress,
                  cid: "account reply cid 1", // cid received, not pending, but not published by sub owner yet
                  parentCid: accountPostCid1,
                  postCid: accountPostCid1,
                  updatedAt: now,
                  depth: 1,
                  index: 5,
                  author,
                },
              ],
            },
          };
        });
      };

      afterEach(async () => {
        await testUtils.resetDatabasesAndStores();
      });

      test("prepend changes to append and publish", async () => {
        // default (prepend) + newerThan Infinity
        rendered.rerender({
          communityAddresses,
          sortType,
          accountComments: { newerThan: Infinity },
        });

        await waitFor(() => rendered.result.current.feed.length > 0);
        expect(rendered.result.current.feed.length).toBe(postsPerPage);

        addMockAccountCommentsToStore();
        await waitFor(() => rendered.result.current.feed[0].cid === accountPostCid1);

        // has account comments prepended first
        expect(rendered.result.current.feed.length).toBe(postsPerPage + 2);
        expect(rendered.result.current.feed[0].cid).toBe(accountPostCid1);
        expect(rendered.result.current.feed[0].author.address).toBe(authorAddress);
        expect(rendered.result.current.feed[0].communityAddress).toBe(communityAddress);
        expect(rendered.result.current.feed[1].cid).toBe(undefined);
        expect(rendered.result.current.feed[1].author.address).toBe(authorAddress);
        expect(rendered.result.current.feed[1].communityAddress).toBe(communityAddress);
        expect(rendered.result.current.feed[2].cid).not.toBe(undefined);
        expect(rendered.result.current.feed[2].author.address).not.toBe(authorAddress);
        expect(rendered.result.current.feed[2].communityAddress).toBe(communityAddress);
        // prepend order should be newest first
        expect(rendered.result.current.feed[0].timestamp).toBeGreaterThan(
          rendered.result.current.feed[1].timestamp,
        );

        // newerThan 1h
        rendered.rerender({
          communityAddresses,
          sortType,
          accountComments: { newerThan: 60 * 60 },
        });
        await waitFor(() => rendered.result.current.feed[1].cid);

        // has account comments prepended first
        expect(rendered.result.current.feed.length).toBe(postsPerPage + 1);
        expect(rendered.result.current.feed[0].cid).toBe(accountPostCid1);
        expect(rendered.result.current.feed[0].author.address).toBe(authorAddress);
        expect(rendered.result.current.feed[0].communityAddress).toBe(communityAddress);
        expect(rendered.result.current.feed[1].cid).not.toBe(undefined);
        expect(rendered.result.current.feed[1].author.address).not.toBe(authorAddress);
        expect(rendered.result.current.feed[1].communityAddress).toBe(communityAddress);

        // append + newerThan Infinity
        rendered.rerender({
          communityAddresses,
          sortType,
          accountComments: { append: true, newerThan: Infinity },
        });

        await waitFor(() => rendered.result.current.feed.length > 0);
        expect(rendered.result.current.feed.length).toBe(postsPerPage + 2);

        // has account comments appended last
        expect(rendered.result.current.feed[rendered.result.current.feed.length - 1].cid).toBe(
          accountPostCid1,
        );
        expect(
          rendered.result.current.feed[rendered.result.current.feed.length - 1].author.address,
        ).toBe(authorAddress);
        expect(
          rendered.result.current.feed[rendered.result.current.feed.length - 1].communityAddress,
        ).toBe(communityAddress);
        expect(rendered.result.current.feed[rendered.result.current.feed.length - 2].cid).toBe(
          undefined,
        );
        expect(
          rendered.result.current.feed[rendered.result.current.feed.length - 2].author.address,
        ).toBe(authorAddress);
        expect(
          rendered.result.current.feed[rendered.result.current.feed.length - 2].communityAddress,
        ).toBe(communityAddress);
        expect(rendered.result.current.feed[rendered.result.current.feed.length - 3].cid).not.toBe(
          undefined,
        );
        expect(
          rendered.result.current.feed[rendered.result.current.feed.length - 3].author.address,
        ).not.toBe(authorAddress);
        expect(
          rendered.result.current.feed[rendered.result.current.feed.length - 3].communityAddress,
        ).toBe(communityAddress);

        // append: true order should be newest last
        expect(
          rendered.result.current.feed[rendered.result.current.feed.length - 1].timestamp,
        ).toBeGreaterThan(
          rendered.result.current.feed[rendered.result.current.feed.length - 2].timestamp,
        );

        // publishing a post automatically adds to feed
        await act(async () => {
          await accountsActions.publishComment({
            communityAddress,
            content: "added to feed",
            onChallenge: () => {},
            onChallengeVerification: () => {},
          });
        });
        await waitFor(
          () =>
            rendered.result.current.feed[rendered.result.current.feed.length - 1].content ===
            "added to feed",
        );
        expect(rendered.result.current.feed[rendered.result.current.feed.length - 1].content).toBe(
          "added to feed",
        );
        expect(rendered.result.current.feed.length).toBe(postsPerPage + 3);
      });

      test("limit only adds the newest account posts", async () => {
        addMockAccountCommentsToStore();
        rendered.rerender({
          communityAddresses,
          sortType,
          accountComments: { newerThan: Infinity, limit: 1 },
        });
        await waitFor(() => rendered.result.current.feed.length === postsPerPage + 1);

        // only the newest of the 2 matching account posts is added
        expect(rendered.result.current.feed.length).toBe(postsPerPage + 1);
        expect(rendered.result.current.feed[0].cid).toBe(accountPostCid1);
        expect(rendered.result.current.feed[1].author.address).not.toBe(authorAddress);

        // a newer account post takes its place
        await act(async () => {
          await accountsActions.publishComment({
            communityAddress,
            content: "newest account post",
            onChallenge: () => {},
            onChallengeVerification: () => {},
          });
        });
        await waitFor(() => rendered.result.current.feed[0].content === "newest account post");
        expect(rendered.result.current.feed[0].content).toBe("newest account post");
        expect(rendered.result.current.feed.length).toBe(postsPerPage + 1);
        expect(
          rendered.result.current.feed.filter((post: any) => post.cid === accountPostCid1).length,
        ).toBe(0);

        // a different limit is a different feed
        rendered.rerender({
          communityAddresses,
          sortType,
          accountComments: { newerThan: Infinity, limit: 2 },
        });
        await waitFor(() => rendered.result.current.feed.length === postsPerPage + 2);
        expect(rendered.result.current.feed.length).toBe(postsPerPage + 2);
        expect(rendered.result.current.feed[0].content).toBe("newest account post");
        expect(rendered.result.current.feed[1].cid).toBe(accountPostCid1);
      });

      test("feed name only includes limit when set", async () => {
        rendered.rerender({
          communityAddresses,
          sortType,
          accountComments: { newerThan: Infinity },
        });
        await waitFor(() => Object.keys(feedsStore.getState().feedsOptions).length === 1);
        const [feedName] = Object.keys(feedsStore.getState().feedsOptions);
        // same name as before the option existed
        expect(JSON.parse(feedName)).toHaveLength(9);

        rendered.rerender({
          communityAddresses,
          sortType,
          accountComments: { newerThan: Infinity, limit: undefined },
        });
        rendered.rerender({
          communityAddresses,
          sortType,
          accountComments: { newerThan: Infinity, limit: 3 },
        });
        await waitFor(() => Object.keys(feedsStore.getState().feedsOptions).length === 2);
        const feedNames = Object.keys(feedsStore.getState().feedsOptions);
        expect(feedNames).toHaveLength(2);
        expect(feedNames).toContain(feedName);
        expect(feedsStore.getState().feedsOptions[feedName].accountComments?.limit).toBe(undefined);
      });

      test("invalid limit throws", () => {
        for (const limit of [-1, 1.5, "1"]) {
          expect(() =>
            renderHook(() =>
              useFeed({
                communities: toCommunities(communityAddresses),
                accountComments: { newerThan: Infinity, limit: limit as any },
              }),
            ),
          ).toThrow(/accountComments.limit/);
        }
      });

      test("scroll pages and publish", async () => {
        const postsPerPage = 1;
        const scrollOnePage = async () => {
          const nextFeedLength = (rendered.result.current.feed?.length || 0) + postsPerPage;
          await act(async () => {
            await rendered.result.current.loadMore();
          });
          try {
            await waitFor(() => rendered.result.current.feed?.length >= nextFeedLength);
          } catch (e) {}
        };

        rendered.rerender({
          communityAddresses,
          sortType,
          postsPerPage,
          accountComments: { newerThan: Infinity },
        });
        addMockAccountCommentsToStore();
        await waitFor(() => rendered.result.current.feed.length === 3);

        expect(rendered.result.current.feed.length).toBe(3);
        expect(rendered.result.current.feed[0].cid).toBe(accountPostCid1);
        expect(rendered.result.current.feed[0].author.address).toBe(authorAddress);
        expect(rendered.result.current.feed[1].cid).toBe(undefined);
        expect(rendered.result.current.feed[1].author.address).toBe(authorAddress);
        expect(rendered.result.current.feed[2].cid).not.toBe(undefined);
        expect(rendered.result.current.feed[2].author.address).not.toBe(authorAddress);
        expect(rendered.result.current.hasMore).toBe(true);

        const content = "published content";
        await act(async () => {
          await accountsActions.publishComment({
            communityAddress,
            content,
            onChallenge: () => {},
            onChallengeVerification: () => {},
          });
        });
        await waitFor(() => rendered.result.current.feed[0].content === content);

        expect(rendered.result.current.feed.length).toBe(4);
        expect(rendered.result.current.feed[0].content).toBe(content);
        expect(rendered.result.current.feed[1].cid).toBe(accountPostCid1);
        expect(rendered.result.current.feed[1].author.address).toBe(authorAddress);
        expect(rendered.result.current.feed[2].cid).toBe(undefined);
        expect(rendered.result.current.feed[2].author.address).toBe(authorAddress);
        expect(rendered.result.current.feed[3].cid).not.toBe(undefined);
        expect(rendered.result.current.feed[3].author.address).not.toBe(authorAddress);
        expect(rendered.result.current.hasMore).toBe(true);

        await scrollOnePage();
        await waitFor(() => rendered.result.current.feed.length > 4);

        expect(rendered.result.current.feed.length).toBe(5);
        expect(rendered.result.current.feed[0].content).toBe(content);
        expect(rendered.result.current.feed[1].cid).toBe(accountPostCid1);
        expect(rendered.result.current.feed[1].author.address).toBe(authorAddress);
        expect(rendered.result.current.feed[2].cid).toBe(undefined);
        expect(rendered.result.current.feed[2].author.address).toBe(authorAddress);
        expect(rendered.result.current.feed[3].cid).not.toBe(undefined);
        expect(rendered.result.current.feed[3].author.address).not.toBe(authorAddress);
        expect(rendered.result.current.feed[4].cid).not.toBe(undefined);
        expect(rendered.result.current.feed[4].author.address).not.toBe(authorAddress);
        expect(rendered.result.current.hasMore).toBe(true);
      });

      test("deleted local account post/reindex disappears from feed accountComments injection immediately", async () => {
        rendered.rerender({
          communityAddresses,
          sortType,
          accountComments: { newerThan: Infinity },
        });

        await waitFor(() => rendered.result.current.feed.length > 0);
        expect(rendered.result.current.feed.length).toBe(postsPerPage);

        addMockAccountCommentsToStore();
        await waitFor(() => rendered.result.current.feed[0].cid === accountPostCid1);

        expect(rendered.result.current.feed.length).toBe(postsPerPage + 2);
        expect(rendered.result.current.feed[0].cid).toBe(accountPostCid1);

        await act(async () => {
          const { accountsComments, activeAccountId, accounts } = accountsStore.getState();
          const accountId = accounts[activeAccountId].id;
          const accountCommentsList = accountsComments[accountId] || [];
          const spliced = [...accountCommentsList];
          spliced.splice(3, 1);
          const reindexed = spliced.map((c, i) => ({ ...c, index: i, accountId }));
          accountsStore.setState({
            accountsComments: { ...accountsComments, [accountId]: reindexed },
            commentCidsToAccountsComments: getCommentCidsToAccountsComments({
              ...accountsComments,
              [accountId]: reindexed,
            }),
          });
        });

        await waitFor(
          () =>
            rendered.result.current.feed.length === postsPerPage + 1 &&
            rendered.result.current.feed[0].cid !== accountPostCid1,
        );
        expect(rendered.result.current.feed.some((p: Comment) => p.cid === accountPostCid1)).toBe(
          false,
        );
      });
    });

    describe("modQueue", () => {
      afterEach(async () => {
        await testUtils.resetDatabasesAndStores();
      });

      test("modQueue pendingApproval", async () => {
        const communityAddresses = [
          "community address 1",
          "community address 2",
          "community address 3",
        ];
        rendered.rerender({ communityAddresses, modQueue: ["pendingApproval"] });

        await waitFor(() => rendered.result.current.feed.length > 0);
        expect(rendered.result.current.feed.length).toBe(postsPerPage);
        expect(rendered.result.current.feed[0].cid).toMatch("pendingApproval");

        await scrollOnePage();
        await waitFor(() => rendered.result.current.feed.length == postsPerPage * 2);
        expect(rendered.result.current.feed.length).toBe(postsPerPage * 2);
      });

      test("modQueue drops approved posts after the page stops returning them", async () => {
        const communityAddresses = ["community address 1"];
        rendered.rerender({ communityAddresses, modQueue: ["pendingApproval"] });

        await waitFor(() => rendered.result.current.feed.length > 0);
        const removedCid = rendered.result.current.feed[0].cid;
        const pageCid = Object.keys(communitiesPagesStore.getState().communitiesPages).find((cid) =>
          cid.includes("pendingApproval"),
        );
        expect(pageCid).toBeDefined();

        await act(async () => {
          communitiesPagesStore.setState((state: any) => {
            const page = state.communitiesPages[pageCid as string];
            return {
              ...state,
              communitiesPages: {
                ...state.communitiesPages,
                [pageCid as string]: {
                  ...page,
                  comments: page.comments.filter((comment: Comment) => comment.cid !== removedCid),
                },
              },
            };
          });
        });

        await waitFor(
          () =>
            rendered.result.current.feed.length === postsPerPage &&
            rendered.result.current.feed.every((comment: Comment) => comment.cid !== removedCid),
        );
        expect(
          rendered.result.current.feed.some((comment: Comment) => comment.cid === removedCid),
        ).toBe(false);
      });

      test("modQueue drops posts that stay on the page but lose pendingApproval", async () => {
        const communityAddresses = ["community address 1"];
        rendered.rerender({ communityAddresses, modQueue: ["pendingApproval"] });

        await waitFor(() => rendered.result.current.feed.length > 0);
        const removedCid = rendered.result.current.feed[0].cid;
        const pageCid = Object.keys(communitiesPagesStore.getState().communitiesPages).find((cid) =>
          cid.includes("pendingApproval"),
        );
        expect(pageCid).toBeDefined();

        await act(async () => {
          communitiesPagesStore.setState((state: any) => {
            const page = state.communitiesPages[pageCid as string];
            const nextComments = page.comments.map((comment: Comment) =>
              comment.cid === removedCid ? { ...comment, pendingApproval: undefined } : comment,
            );
            return {
              ...state,
              comments: {
                ...state.comments,
                [removedCid]: {
                  ...state.comments[removedCid],
                  pendingApproval: undefined,
                },
              },
              communitiesPages: {
                ...state.communitiesPages,
                [pageCid as string]: {
                  ...page,
                  comments: nextComments,
                },
              },
            };
          });
        });

        await waitFor(
          () =>
            rendered.result.current.feed.length === postsPerPage &&
            rendered.result.current.feed.every((comment: Comment) => comment.cid !== removedCid),
        );
        expect(
          rendered.result.current.feed.some((comment: Comment) => comment.cid === removedCid),
        ).toBe(false);
      });

      test("modQueue reset refreshes the latest community snapshot before rebuilding", async () => {
        const getCommunity = PKC.prototype.getCommunity;
        let hidePendingApprovalPage = false;

        PKC.prototype.getCommunity = async function (options: { address: string }) {
          const community = await getCommunity.call(this, options);
          if (hidePendingApprovalPage) {
            community.modQueue.pageCids = {};
          }
          return community;
        };

        try {
          rendered.rerender({
            communityAddresses: ["community address 1"],
            modQueue: ["pendingApproval"],
          });

          await waitFor(() => rendered.result.current.feed.length > 0);
          await scrollOnePage();
          await waitFor(() => rendered.result.current.feed.length === postsPerPage * 2);

          hidePendingApprovalPage = true;

          await act(async () => {
            await rendered.result.current.reset();
          });

          await waitFor(
            () =>
              !communitiesStore.getState().communities["community address 1"]?.modQueue?.pageCids
                ?.pendingApproval,
          );
          await waitFor(() => rendered.result.current.feed.length === 0);
          expect(rendered.result.current.feed).toEqual([]);
        } finally {
          PKC.prototype.getCommunity = getCommunity;
        }
      });

      // TODO: test modQueue page state
    });

    // TODO: not implemented
    // at the moment a comment already inside a loaded feed will ignore all updates from future pages
    // test.todo(`if an updated community page gives a comment already in a loaded feed, replace it with the newest version with updated votes/replies`)

    // TODO: not implemented
    // test.todo(`don't let a malicious sub owner display older posts in top hour/day/week/month/year`)

    // already implemented but no tests for it because difficult to test
    // test.todo(`communities finish loading with 0 posts, hasMore becomes false, but only after finished loading`)
  });
});
