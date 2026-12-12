import { act, waitFor as tlWaitFor } from "@testing-library/react";
import testUtils, { renderHook } from "../../lib/test-utils";
import useRepliesPagesStore, {
  resetRepliesPagesDatabaseAndStore,
  resetRepliesPagesStore,
  log,
} from "./replies-pages-store";
import { RepliesPage } from "../../types";
import EventEmitter from "events";
import commentsStore from "../comments";
import accountsStore from "../accounts";
import { retireClient } from "../accounts/client-lifecycle";
import localForageLru from "../../lib/localforage-lru";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class MockPages {
  communityAddress: string;
  pageCids: { [pageCid: string]: string };
  pages: { [sortType: string]: RepliesPage };
  constructor({ communityAddress }: any) {
    this.communityAddress = communityAddress;
    this.pageCids = {
      new: `${communityAddress} new page cid`,
    };
    const bestPageCid = `${communityAddress} best page cid`;
    this.pages = {
      best: {
        nextCid: bestPageCid + " - next page cid",
        comments: this.getPageMockComments(bestPageCid),
      },
    };
  }

  async getPage(options: { cid: string }) {
    const cid = options?.cid;
    await sleep(200);
    const page: RepliesPage = {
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

  async validatePage(page: any) {}
}

class MockCommunity extends EventEmitter {
  address: string;
  posts: MockPages;
  constructor({ address }: any) {
    super();
    this.address = address;
    this.posts = new MockPages({ communityAddress: address });
  }
}

class MockComment extends EventEmitter {
  cid: string;
  communityAddress: string;
  replies: MockPages;
  constructor({ cid }: any) {
    super();
    this.cid = cid;
    this.communityAddress = `${cid} community address`;
    this.replies = new MockPages({ communityAddress: this.communityAddress });
  }
  async update() {}
}

const mockAccount: any = {
  id: "mock account id",
  pkc: {
    createCommunity: async ({ address }: any) => new MockCommunity({ address }),
    createComment: async ({ cid }: any) => new MockComment({ cid }),
  },
};

describe("replies pages store", () => {
  beforeAll(() => {
    testUtils.silenceReactWarnings();
  });
  afterAll(async () => {
    testUtils.restoreAll();
  });

  let rendered: any, waitFor: any;
  beforeEach(async () => {
    rendered = renderHook<any, any>(() => useRepliesPagesStore());
    waitFor = testUtils.createWaitFor(rendered);
  });

  afterEach(async () => {
    await resetRepliesPagesDatabaseAndStore();
  });

  test("initial store", async () => {
    expect(rendered.result.current.repliesPages).toEqual({});
    expect(typeof rendered.result.current.addNextRepliesPageToStore).toBe("function");
  });

  test("resetRepliesPagesDatabaseAndStore clears database and store", async () => {
    act(() => {
      rendered.result.current.addRepliesPageCommentsToStore({
        cid: "db-reset-cid",
        replies: {
          pages: {
            best: {
              comments: [{ cid: "db-c1", timestamp: 1, communityAddress: "s1" }],
            },
          },
        },
      });
    });
    await waitFor(() => rendered.result.current.comments["db-c1"]);
    await resetRepliesPagesDatabaseAndStore();
    const state = useRepliesPagesStore.getState();
    expect(state.comments["db-c1"]).toBeUndefined();
    expect(state.repliesPages).toEqual({});
  });

  test("overlapping page fetches use the same subscribed comment for both sorts", async () => {
    const comment = {
      cid: "overlap",
      replies: { pageCids: { new: "new-page", best: "best-page" } },
    };
    const first = Promise.withResolvers<void>();
    const reads: number[] = [];
    let created = 0;
    const pkc = {
      createComment: async () => {
        const id = ++created;
        if (id === 1) await first.promise;
        else first.resolve();
        const daemon = new EventEmitter();
        return {
          replies: {
            clients: { pkcRpcClients: { new: { daemon } } },
            getPage: async () => {
              reads.push(daemon.listenerCount("statechange"));
              return { comments: [] };
            },
          },
        };
      },
    };
    await act(async () => {
      await Promise.all(
        ["new", "best"].map((sort) =>
          useRepliesPagesStore
            .getState()
            .addNextRepliesPageToStore(comment, sort, { id: "reader", pkc }),
        ),
      );
    });
    expect(reads).toEqual([1, 1]);
  });

  test("retiring a replies client clears its active state and allows the current read to finish", async () => {
    const daemon = new EventEmitter();
    const comment = { cid: "retire-parent", replies: { pageCids: { new: "retire-page" } } };
    const events: string[] = [];
    const pkc = {
      destroy: () => events.push("destroy"),
      createComment: async () => ({
        replies: {
          clients: { pkcRpcClients: { new: { daemon } } },
          getPage: async () => {
            daemon.emit("statechange", "fetching-ipfs");
            retireClient(pkc);
            await Promise.resolve();
            events.push("read");
            return { comments: [] };
          },
        },
      }),
    };
    const previousComments = commentsStore.getState().comments;
    commentsStore.setState({ comments: { [comment.cid]: comment } });
    try {
      await act(async () => {
        await rendered.result.current.addNextRepliesPageToStore(comment, "new", {
          id: "retire-account",
          pkc,
        });
      });
      expect(events).toEqual(["read", "destroy"]);
      expect(daemon.listenerCount("statechange")).toBe(0);
      expect(
        commentsStore.getState().comments[comment.cid].replies.clients.pkcRpcClients.new.daemon
          .state,
      ).toBe("stopped");
      expect(rendered.result.current.repliesPages["retire-page"]).toEqual({ comments: [] });
    } finally {
      commentsStore.setState({ comments: previousComments });
    }
  });

  test("resetRepliesPagesStore after addNextRepliesPageToStore clears listeners and state", async () => {
    const mockComment = await mockAccount.pkc.createComment({ cid: "reset-listener-cid" });
    const sortType = "new";
    const firstPageCid = mockComment.replies.pageCids[sortType];

    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });
    await waitFor(
      () => rendered.result.current.repliesPages[firstPageCid]?.comments?.length === 100,
    );

    await resetRepliesPagesStore();
    const state = useRepliesPagesStore.getState();
    expect(state.repliesPages).toEqual({});
    expect(state.comments).toEqual({});
  });

  test("addRepliesPageCommentsToStore skips when existing fresher (branch 116, 175)", async () => {
    const staleComment = { cid: "stale-c1", timestamp: 1, communityAddress: "s1" };
    act(() => {
      rendered.result.current.addRepliesPageCommentsToStore({
        cid: "tmp",
        replies: {
          pages: { best: { comments: [staleComment] } },
        },
      });
    });
    expect(rendered.result.current.comments["stale-c1"]).toBeDefined();
    act(() => {
      rendered.result.current.addRepliesPageCommentsToStore({
        cid: "tmp2",
        replies: {
          pages: {
            best: {
              comments: [{ cid: "stale-c1", timestamp: 1, communityAddress: "s1" }],
            },
          },
        },
      });
    });
    expect(rendered.result.current.comments["stale-c1"].timestamp).toBe(1);
  });

  test("resetRepliesPagesStore clears store state", async () => {
    act(() => {
      rendered.result.current.addRepliesPageCommentsToStore({
        cid: "tmp",
        replies: {
          pages: {
            best: {
              comments: [{ cid: "c1", timestamp: 1, communityAddress: "s1" }],
            },
          },
        },
      });
    });
    expect(rendered.result.current.comments["c1"]).toBeDefined();
    await resetRepliesPagesStore();
    const state = useRepliesPagesStore.getState();
    expect(state.comments["c1"]).toBeUndefined();
    expect(state.repliesPages).toEqual({});
  });

  test("addNextRepliesPageToStore skips when existing fresher (branch 116)", async () => {
    const mockComment = await mockAccount.pkc.createComment({ cid: "branch116-comment" });
    const sortType = "best";
    const firstPageCid = mockComment.replies.pages[sortType].nextCid;

    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });
    await waitFor(
      () => rendered.result.current.repliesPages[firstPageCid]?.comments?.length === 100,
    );
    const firstCommentCid = rendered.result.current.repliesPages[firstPageCid].comments[0].cid;
    const secondPageCid = firstPageCid + " - next page cid";
    const origGetPage = MockPages.prototype.getPage;
    let getPageCallCount = 0;
    MockPages.prototype.getPage = async function (options: any) {
      getPageCallCount++;
      if (getPageCallCount === 2) {
        return {
          nextCid: undefined,
          comments: [
            {
              cid: firstCommentCid,
              timestamp: 0,
              updatedAt: 0,
              communityAddress: (this as any).communityAddress,
            },
          ],
        };
      }
      return origGetPage.call(this, options);
    };

    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });
    await waitFor(() => rendered.result.current.repliesPages[secondPageCid]);
    expect(rendered.result.current.comments[firstCommentCid].timestamp).toBeGreaterThan(0);
    MockPages.prototype.getPage = origGetPage;
  });

  test("add next pages from comment.replies.pageCids", async () => {
    const mockComment = await mockAccount.pkc.createComment({ cid: "comment cid 1" });
    // in the mock, sortType 'new' is only on replies.pageCids
    const sortType = "new";
    const commentCid1FirstPageCid = mockComment.replies.pageCids[sortType];

    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });

    // wait for first page to be defined
    await waitFor(
      () =>
        rendered.result.current.repliesPages[commentCid1FirstPageCid].nextCid ===
        commentCid1FirstPageCid + " - next page cid",
    );
    expect(rendered.result.current.repliesPages[commentCid1FirstPageCid].nextCid).toBe(
      commentCid1FirstPageCid + " - next page cid",
    );
    expect(rendered.result.current.repliesPages[commentCid1FirstPageCid].comments.length).toBe(100);

    // comments are individually stored in comments store
    const firstCommentCid =
      rendered.result.current.repliesPages[commentCid1FirstPageCid].comments[0].cid;
    expect(rendered.result.current.comments[firstCommentCid].cid).toBe(firstCommentCid);
    expect(Object.keys(rendered.result.current.comments).length).toBe(100);

    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });

    // wait for second page to be defined
    const commentCid1SecondPageCid = `${commentCid1FirstPageCid} - next page cid`;
    await waitFor(
      () =>
        rendered.result.current.repliesPages[commentCid1SecondPageCid].nextCid ===
        commentCid1SecondPageCid + " - next page cid",
    );
    expect(rendered.result.current.repliesPages[commentCid1SecondPageCid].nextCid).toBe(
      commentCid1SecondPageCid + " - next page cid",
    );
    expect(rendered.result.current.repliesPages[commentCid1SecondPageCid].comments.length).toBe(
      100,
    );

    // no more pages
    const getPage = MockPages.prototype.getPage;
    MockPages.prototype.getPage = async (options) => ({ comments: [], nextCid: undefined });

    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });

    // wait for third page to be defined
    const commentCid1ThirdPageCid = `${commentCid1SecondPageCid} - next page cid`;
    await waitFor(
      () => rendered.result.current.repliesPages[commentCid1ThirdPageCid].nextCid === undefined,
    );
    expect(rendered.result.current.repliesPages[commentCid1ThirdPageCid].nextCid).toBe(undefined);
    expect(rendered.result.current.repliesPages[commentCid1ThirdPageCid].comments.length).toBe(0);

    // adding a next page when no more pages does nothing
    const previousRepliesPagesFetchedCount = Object.keys(
      rendered.result.current.repliesPages,
    ).length;
    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });
    await expect(
      tlWaitFor(() => {
        if (
          !(
            Object.keys(rendered.result.current.repliesPages).length >
            previousRepliesPagesFetchedCount
          )
        )
          throw new Error("condition not met");
      }),
    ).rejects.toThrow();
    expect(Object.keys(rendered.result.current.repliesPages).length).toBe(
      previousRepliesPagesFetchedCount,
    );

    // restore mock
    MockPages.prototype.getPage = getPage;
  });

  test("add next pages from comment.replies.pages", async () => {
    const mockComment = await mockAccount.pkc.createComment({ cid: "comment cid 1" });
    // in the mock, sortType 'best' is only on replies.pages
    const sortType = "best";
    const commentCid1FirstPageCid = mockComment.replies.pages[sortType].nextCid;

    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });

    // wait for first page to be defined
    await waitFor(
      () =>
        rendered.result.current.repliesPages[commentCid1FirstPageCid].nextCid ===
        commentCid1FirstPageCid + " - next page cid",
    );
    expect(rendered.result.current.repliesPages[commentCid1FirstPageCid].nextCid).toBe(
      commentCid1FirstPageCid + " - next page cid",
    );
    expect(rendered.result.current.repliesPages[commentCid1FirstPageCid].comments.length).toBe(100);

    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });

    // wait for second page to be defined
    const commentCid1SecondPageCid = `${commentCid1FirstPageCid} - next page cid`;
    await waitFor(
      () =>
        rendered.result.current.repliesPages[commentCid1SecondPageCid].nextCid ===
        commentCid1SecondPageCid + " - next page cid",
    );
    expect(rendered.result.current.repliesPages[commentCid1SecondPageCid].nextCid).toBe(
      commentCid1SecondPageCid + " - next page cid",
    );
    expect(rendered.result.current.repliesPages[commentCid1SecondPageCid].comments.length).toBe(
      100,
    );

    // no more pages
    const getPage = MockPages.prototype.getPage;
    MockPages.prototype.getPage = async (options) => ({ comments: [], nextCid: undefined });

    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });

    // wait for third page to be defined
    const commentCid1ThirdPageCid = `${commentCid1SecondPageCid} - next page cid`;
    await waitFor(
      () => rendered.result.current.repliesPages[commentCid1ThirdPageCid].nextCid === undefined,
    );
    expect(rendered.result.current.repliesPages[commentCid1ThirdPageCid].nextCid).toBe(undefined);
    expect(rendered.result.current.repliesPages[commentCid1ThirdPageCid].comments.length).toBe(0);

    // adding a next page when no more pages does nothing
    const previousRepliesPagesFetchedCount = Object.keys(
      rendered.result.current.repliesPages,
    ).length;
    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });
    await expect(
      tlWaitFor(() => {
        if (
          !(
            Object.keys(rendered.result.current.repliesPages).length >
            previousRepliesPagesFetchedCount
          )
        )
          throw new Error("condition not met");
      }),
    ).rejects.toThrow();
    expect(Object.keys(rendered.result.current.repliesPages).length).toBe(
      previousRepliesPagesFetchedCount,
    );

    // restore mock
    MockPages.prototype.getPage = getPage;
  });

  test("page comments without updatedAt are still indexed on first insert", () => {
    const commentWithoutUpdatedAt = {
      cid: "no-updated-at-cid",
      timestamp: 5,
      communityAddress: "test-sub",
    };
    const comment = {
      cid: "parent-cid",
      replies: {
        pages: {
          best: {
            comments: [commentWithoutUpdatedAt],
            nextCid: "page-next-cid",
          },
        },
      },
    };

    act(() => {
      rendered.result.current.addRepliesPageCommentsToStore(comment);
    });

    expect(rendered.result.current.comments["no-updated-at-cid"]).toBeDefined();
    expect(rendered.result.current.comments["no-updated-at-cid"].cid).toBe("no-updated-at-cid");
    expect(rendered.result.current.comments["no-updated-at-cid"].timestamp).toBe(5);
    expect(rendered.result.current.comments["no-updated-at-cid"].updatedAt).toBeUndefined();
  });

  test("addNextRepliesPageToStore returns early when no repliesFirstPageCid", async () => {
    const commentWithoutReplies = {
      cid: "no-replies-cid",
      communityAddress: "sub1",
      replies: {},
    };
    const sortType = "new";

    await rendered.result.current.addNextRepliesPageToStore(
      commentWithoutReplies,
      sortType,
      mockAccount,
    );

    expect(Object.keys(rendered.result.current.repliesPages).length).toBe(0);
  });

  test("addNextRepliesPageToStore accepts legacy pkc accounts without createCommunity", async () => {
    const createCommunity = mockAccount.pkc.createCommunity;
    delete mockAccount.pkc.createCommunity;

    try {
      const legacyComment = await mockAccount.pkc.createComment({ cid: "legacy-page-cid" });
      const sortType = "new";
      const firstPageCid = legacyComment.replies.pageCids[sortType];

      act(() => {
        rendered.result.current.addNextRepliesPageToStore(legacyComment, sortType, mockAccount);
      });

      await waitFor(() => rendered.result.current.repliesPages[firstPageCid]);
      expect(rendered.result.current.repliesPages[firstPageCid].comments.length).toBe(100);
    } finally {
      mockAccount.pkc.createCommunity = createCommunity;
    }
  });

  test("addRepliesPageCommentsToStore skips comments without cid", () => {
    const commentWithNoCid = {
      cid: "parent",
      replies: {
        pages: {
          best: {
            comments: [
              { cid: "c1", timestamp: 1, communityAddress: "sub1" },
              { timestamp: 2, communityAddress: "sub1" },
            ],
          },
        },
      },
    };

    act(() => {
      rendered.result.current.addRepliesPageCommentsToStore(commentWithNoCid);
    });
    expect(rendered.result.current.comments["c1"]).toBeDefined();
  });

  test("addRepliesPageCommentsToStore returns early when no comment.replies.pages", () => {
    const commentWithoutPages = {
      cid: "parent-no-pages",
      replies: { pageCids: { best: "some-cid" } },
    };

    act(() => {
      rendered.result.current.addRepliesPageCommentsToStore(commentWithoutPages);
    });

    expect(Object.keys(rendered.result.current.comments).length).toBe(0);
  });

  test("addNextRepliesPageToStore skips comments without cid", async () => {
    const mockComment = await mockAccount.pkc.createComment({ cid: "no-cid-skip-cid" });
    const sortType = "new";
    const firstPageCid = mockComment.replies.pageCids[sortType];
    const getPageOrig = MockPages.prototype.getPage;
    MockPages.prototype.getPage = async (options: any) => {
      await sleep(50);
      return {
        nextCid: options?.cid + " - next page cid",
        comments: [
          { cid: "valid-cid", timestamp: 1, communityAddress: mockComment.communityAddress },
          { timestamp: 2, communityAddress: mockComment.communityAddress },
        ],
      };
    };

    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });
    await waitFor(() => rendered.result.current.repliesPages[firstPageCid]);
    expect(rendered.result.current.comments["valid-cid"]).toBeDefined();
    expect(rendered.result.current.comments[undefined as any]).toBeUndefined();

    MockPages.prototype.getPage = getPageOrig;
  });

  test("addRepliesPageCommentsToStore returns early when no new comments", () => {
    const commentWithReplies = {
      cid: "parent",
      replies: {
        pages: {
          best: {
            comments: [
              {
                cid: "existing-cid",
                timestamp: 100,
                updatedAt: 100,
                communityAddress: "sub1",
              },
            ],
          },
        },
      },
    };

    act(() => {
      rendered.result.current.addRepliesPageCommentsToStore(commentWithReplies);
    });
    expect(rendered.result.current.comments["existing-cid"]).toBeDefined();

    act(() => {
      rendered.result.current.addRepliesPageCommentsToStore(commentWithReplies);
    });
    expect(rendered.result.current.comments["existing-cid"]).toBeDefined();
  });

  test("fetchPage returns cached page when in database", async () => {
    const mockComment = await mockAccount.pkc.createComment({ cid: "cached-page-cid" });
    const sortType = "new";
    const firstPageCid = mockComment.replies.pageCids[sortType];
    const cachedPage = {
      nextCid: firstPageCid + " - next",
      comments: [{ cid: "cached-1", communityAddress: mockComment.communityAddress }],
    };
    const db = localForageLru.createInstance({ name: "bitsocialReactHooks-repliesPages" });
    await db.setItem(firstPageCid, cachedPage);

    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });

    await waitFor(
      () =>
        rendered.result.current.repliesPages[firstPageCid]?.nextCid === firstPageCid + " - next",
    );
    expect(rendered.result.current.repliesPages[firstPageCid].comments).toHaveLength(1);
    expect(rendered.result.current.repliesPages[firstPageCid].comments[0].cid).toBe("cached-1");
  });

  test("fetchPage onError logs when getPage rejects", async () => {
    const mockComment = await mockAccount.pkc.createComment({ cid: "error-page-cid" });
    const sortType = "new";
    const firstPageCid = mockComment.replies.pageCids[sortType];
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

    const childSpy = vi.spyOn(log, "child").mockReturnValue(log);
    const logSpy = vi.spyOn(log, "error").mockImplementation(() => {});
    try {
      await act(async () => {
        try {
          await rendered.result.current.addNextRepliesPageToStore(
            mockComment,
            sortType,
            mockAccount,
          );
        } catch {
          // expected
        }
      });

      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining("failed comment.replies.getPage"),
        { errorCode: "Error" },
      );
    } finally {
      childSpy.mockRestore();
      logSpy.mockRestore();
      (utils.default as any).retryInfinity = retryOrig;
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

    const mockComment = await mockAccount.pkc.createComment({ cid: "addcid-reject-cid" });
    const sortType = "new";
    const childSpy = vi.spyOn(log, "child").mockReturnValue(log);
    const logSpy = vi.spyOn(log, "error").mockImplementation(() => {});

    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });

    await waitFor(() => Object.keys(rendered.result.current.repliesPages).length > 0);
    await new Promise((r) => setTimeout(r, 100));

    expect(logSpy).toHaveBeenCalledWith(
      "repliesPagesStore.addNextRepliesPageToStore addCidToAccountComment error",
      expect.objectContaining({ commentCid: expect.any(String), errorCode: "Error" }),
    );

    childSpy.mockRestore();
    logSpy.mockRestore();
    (accountsStore as any).getState = accountsGetState;
  });

  test("onCommentRepliesClientsStateChange returns empty object when comment missing", async () => {
    let capturedCb: ((...args: any[]) => void) | null = null;
    const utils = await import("../../lib/utils");
    const origPageClients = utils.default.pageClientsOnStateChange;
    (utils.default as any).pageClientsOnStateChange = (_clients: any, cb: any) => {
      capturedCb = cb;
    };

    const mockComment = await mockAccount.pkc.createComment({ cid: "missing-comment-cid" });
    const sortType = "new";

    act(() => {
      rendered.result.current.addNextRepliesPageToStore(mockComment, sortType, mockAccount);
    });

    await waitFor(() => Object.keys(rendered.result.current.repliesPages).length > 0);
    expect(capturedCb).toBeTruthy();

    commentsStore.setState({ comments: {} });
    capturedCb!("state", "type", "sort", "url");
    expect(commentsStore.getState().comments).toEqual({});

    (utils.default as any).pageClientsOnStateChange = origPageClients;
  });

  test("existing fresher indexed comment is not overwritten by older/empty-freshness page data", () => {
    const fresherComment = {
      cid: "shared-cid",
      timestamp: 100,
      updatedAt: 100,
      communityAddress: "test-sub",
    };
    const commentWithFresher = {
      cid: "parent-1",
      replies: {
        pages: {
          best: {
            comments: [fresherComment],
            nextCid: "page-1-next",
          },
        },
      },
    };

    act(() => {
      rendered.result.current.addRepliesPageCommentsToStore(commentWithFresher);
    });

    expect(rendered.result.current.comments["shared-cid"].timestamp).toBe(100);
    expect(rendered.result.current.comments["shared-cid"].updatedAt).toBe(100);

    const olderComment = {
      cid: "shared-cid",
      timestamp: 1,
      communityAddress: "test-sub",
    };
    const commentWithOlder = {
      cid: "parent-2",
      replies: {
        pages: {
          best: {
            comments: [olderComment],
            nextCid: "page-2-next",
          },
        },
      },
    };

    act(() => {
      rendered.result.current.addRepliesPageCommentsToStore(commentWithOlder);
    });

    expect(rendered.result.current.comments["shared-cid"].timestamp).toBe(100);
    expect(rendered.result.current.comments["shared-cid"].updatedAt).toBe(100);
  });

  // a client whose replies page fetches fail, e.g. because its options point to a dead gateway
  const createDeadGatewayPkc = () => ({
    createComment: async ({ cid }: any) => {
      const comment = new MockComment({ cid });
      comment.replies.getPage = async () => {
        throw Error("dead gateway");
      };
      return comment;
    },
  });

  // a working client that counts its replies page fetches
  const createWorkingPkc = () => {
    const pkc: any = {
      getPageCalls: 0,
      createComment: async ({ cid }: any) => {
        const comment = new MockComment({ cid });
        const getPage = comment.replies.getPage.bind(comment.replies);
        comment.replies.getPage = async (options: { cid: string }) => {
          pkc.getPageCalls++;
          return getPage(options);
        };
        return comment;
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
    const childSpy = vi.spyOn(log, "child").mockReturnValue(log);
    const logSpy = vi.spyOn(log, "error").mockImplementation(() => {});
    const restore = () => {
      childSpy.mockRestore();
      logSpy.mockRestore();
      (accountsStore as any).getState = accountsGetState;
      utils.retryInfinityMinTimeout = retryInfinityMinTimeout;
      utils.retryInfinityMaxTimeout = retryInfinityMaxTimeout;
    };
    return { logSpy, restore };
  };

  test("a failing replies page fetch continues with the pkc client setAccount gave its account, and loads the page", async () => {
    const account: any = { id: "edited account id", pkc: createDeadGatewayPkc() };
    let storedAccount = account;
    const { logSpy, restore } = await mockRetriesAndAccounts(10, () => ({
      [account.id]: storedAccount,
    }));

    try {
      const comment = await mockAccount.pkc.createComment({ cid: "edited account comment cid" });
      const sortType = "new";
      const firstPageCid = comment.replies.pageCids[sortType];
      const fetching = rendered.result.current.addNextRepliesPageToStore(
        comment,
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
      expect(useRepliesPagesStore.getState().repliesPages[firstPageCid]?.comments?.length).toBe(
        100,
      );
    } finally {
      restore();
    }
  });

  test("a replies page fetch retrying with a replaced pkc client doesn't keep the new client waiting, and then takes the page the new client fetched", async () => {
    const account: any = { id: "replaced pkc account id", pkc: createDeadGatewayPkc() };
    let storedAccount = account;
    // the old fetch sleeps 1.5 s between attempts, the new client doesn't wait for it
    const { logSpy, restore } = await mockRetriesAndAccounts(1500, () => ({
      [account.id]: storedAccount,
    }));

    try {
      const comment = await mockAccount.pkc.createComment({ cid: "replaced pkc comment cid" });
      const sortType = "new";
      const firstPageCid = comment.replies.pageCids[sortType];
      const fetchingWithDeadGateway = rendered.result.current.addNextRepliesPageToStore(
        comment,
        sortType,
        account,
      );
      await tlWaitFor(() => expect(logSpy).toHaveBeenCalled());

      // setAccount gave the account a new pkc client, e.g. after its options were fixed
      const newPkc = createWorkingPkc();
      storedAccount = { ...account, pkc: newPkc };
      await act(async () => {
        await rendered.result.current.addNextRepliesPageToStore(comment, sortType, storedAccount);
      });
      expect(useRepliesPagesStore.getState().repliesPages[firstPageCid]?.comments?.length).toBe(
        100,
      );

      // once it wakes up, the old fetch continues with the new client and finds the page cached
      await act(async () => {
        await fetchingWithDeadGateway;
      });
      expect(newPkc.getPageCalls).toBe(1);
    } finally {
      restore();
    }
  });

  test("a replies page fetch stops retrying once its account is deleted", async () => {
    const account: any = { id: "deleted account id", pkc: createDeadGatewayPkc() };
    let storedAccounts: any = { [account.id]: account };
    const { logSpy, restore } = await mockRetriesAndAccounts(10, () => storedAccounts);

    try {
      const comment = await mockAccount.pkc.createComment({ cid: "deleted account comment cid" });
      const fetchingWithDeadGateway = rendered.result.current.addNextRepliesPageToStore(
        comment,
        "new",
        account,
      );
      await tlWaitFor(() => expect(logSpy).toHaveBeenCalled());

      storedAccounts = {};
      const stillRetrying = sleep(1000).then(() => "still retrying");
      await expect(Promise.race([fetchingWithDeadGateway, stillRetrying])).rejects.toThrow(
        "dead gateway",
      );
    } finally {
      restore();
    }
  });
});
