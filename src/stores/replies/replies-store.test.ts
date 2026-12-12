import { act } from "@testing-library/react";
import testUtils, { renderHook } from "../../lib/test-utils";
import useRepliesStore, {
  defaultRepliesPerPage as repliesPerPage,
  feedOptionsToFeedName,
  getRepliesFirstPageSkipValidation,
} from "./replies-store";
import { RepliesPage } from "../../types";
import repliesCommentsStore from "./replies-comments-store";
import repliesPagesStore from "../replies-pages";
import EventEmitter from "events";
import accountsStore from "../accounts";
import { retireClient } from "../accounts/client-lifecycle";
import { setPkcJs } from "../..";
import PkcJsMock from "../../lib/pkc-js/pkc-js-mock";

const getPageCommentCount = 100;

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
    const page: RepliesPage = {
      nextCid: cid + " - next page cid",
      comments: this.getPageMockComments(cid),
    };
    return page;
  }

  async validatePage(page: any) {}

  getPageMockComments(pageCid: string) {
    let index = 0;
    const comments: any[] = [];
    while (index++ < getPageCommentCount) {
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

class MockComment extends EventEmitter {
  cid: string;
  replies: MockPages;
  postCid: string;
  communityAddress: string;
  constructor({ cid }: any) {
    super();
    this.cid = cid;
    this.postCid = "post cid";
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
    getCommunity: async (options: { address: string }) =>
      new MockCommunity({ address: options?.address }),
    communities: [],
    async validateComment(comment: any) {},
  },
  blockedAddresses: {},
  blockedCids: {},
};

describe("replies store", () => {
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
    rendered = renderHook<any, any>(() => useRepliesStore());
    waitFor = testUtils.createWaitFor(rendered);
  });

  test("initial store", async () => {
    expect(rendered.result.current.feedsOptions).toEqual({});
    expect(rendered.result.current.bufferedFeeds).toEqual({});
    expect(rendered.result.current.bufferedFeedsReplyCounts).toEqual({});
    expect(rendered.result.current.loadedFeeds).toEqual({});
    expect(rendered.result.current.updatedFeeds).toEqual({});
    expect(typeof rendered.result.current.addFeedsToStore).toBe("function");
    expect(typeof rendered.result.current.addFeedToStoreOrUpdateComment).toBe("function");
    expect(typeof rendered.result.current.incrementFeedPageNumber).toBe("function");
    expect(typeof rendered.result.current.updateFeeds).toBe("function");
  });

  test("add feed, increment page", async () => {
    const commentCid = "comment cid 1";
    const sortType = "new";
    const feedOptions = { sortType, commentCid, accountId: mockAccount.id };
    const feedName = feedOptionsToFeedName(feedOptions);
    const comment = new MockComment({ cid: commentCid });

    act(() => {
      rendered.result.current.addFeedToStoreOrUpdateComment(comment, feedOptions);
    });

    // wait for feed to be added
    await waitFor(() => rendered.result.current.feedsOptions[feedName]);
    expect(rendered.result.current.feedsOptions[feedName].pageNumber).toBe(1);
    expect(rendered.result.current.feedsOptions[feedName].sortType).toBe(sortType);
    expect(rendered.result.current.feedsOptions[feedName].commentCid).toEqual(commentCid);
    expect(rendered.result.current.feedsOptions[feedName].accountId).toEqual(mockAccount.id);

    // wait for feed to load
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);

    // comment was added to comments store
    expect(repliesCommentsStore.getState().comments[commentCid]).not.toBe(undefined);

    // feeds become defined
    expect(rendered.result.current.bufferedFeeds[feedName]).not.toBe(undefined);
    expect(rendered.result.current.loadedFeeds[feedName]).not.toBe(undefined);
    expect(rendered.result.current.updatedFeeds[feedName]?.length).toBe(
      rendered.result.current.loadedFeeds[feedName].length,
    );
    expect(rendered.result.current.bufferedFeedsReplyCounts[feedName]).not.toBe(undefined);
    expect(rendered.result.current.feedsHaveMore[feedName]).toBe(true);

    // replies pages fetch 1 page
    expect(Object.keys(repliesPagesStore.getState().repliesPages).length).toBe(1);
    // buffered feed has 1 page
    expect(rendered.result.current.bufferedFeeds[feedName].length).toBe(
      getPageCommentCount - repliesPerPage,
    );
    expect(rendered.result.current.bufferedFeedsReplyCounts[feedName]).toBe(
      getPageCommentCount - repliesPerPage,
    );
    expect(rendered.result.current.feedsHaveMore[feedName]).toBe(true);

    // loaded feed has 1 page
    expect(rendered.result.current.loadedFeeds[feedName].length).toBe(repliesPerPage);
    expect(rendered.result.current.updatedFeeds[feedName].length).toBe(
      rendered.result.current.loadedFeeds[feedName].length,
    );

    // increment page
    act(() => {
      rendered.result.current.incrementFeedPageNumber(feedName);
    });

    // wait for new page
    await waitFor(() => rendered.result.current.loadedFeeds[feedName].length >= repliesPerPage * 2);
    // page was incremented
    expect(rendered.result.current.feedsOptions[feedName].pageNumber).toBe(2);
    // feed options are unchanged
    expect(rendered.result.current.feedsOptions[feedName].sortType).toBe(sortType);
    expect(rendered.result.current.feedsOptions[feedName].commentCid).toEqual(commentCid);
    // loaded feed has correct post counts
    expect(rendered.result.current.loadedFeeds[feedName].length).toBe(repliesPerPage * 2);
    expect(rendered.result.current.updatedFeeds[feedName].length).toBe(
      rendered.result.current.loadedFeeds[feedName].length,
    );
    // buffered feed has 1 page less
    const bufferedFeedRepliesCount = getPageCommentCount - repliesPerPage * 2;
    expect(rendered.result.current.bufferedFeeds[feedName].length).toBe(bufferedFeedRepliesCount);
    expect(rendered.result.current.bufferedFeedsReplyCounts[feedName]).toBe(
      bufferedFeedRepliesCount,
    );
    expect(rendered.result.current.feedsHaveMore[feedName]).toBe(true);

    // bufferedFeedsReplyCounts now too low (50), wait for buffered feeds to fetch next page
    await waitFor(
      () => rendered.result.current.bufferedFeeds[feedName].length > bufferedFeedRepliesCount,
    );
    expect(rendered.result.current.bufferedFeeds[feedName].length).toBe(
      bufferedFeedRepliesCount + getPageCommentCount,
    );
    expect(rendered.result.current.bufferedFeedsReplyCounts[feedName]).toBe(
      bufferedFeedRepliesCount + getPageCommentCount,
    );
    expect(rendered.result.current.feedsHaveMore[feedName]).toBe(true);

    // save replies pages count to make sure they don't change
    const repliesPagesCount = Object.keys(repliesPagesStore.getState().repliesPages).length;
  });

  test("addFeedToStoreOrUpdateComment accepts legacy pkc accounts without getCommunity", async () => {
    const getCommunity = mockAccount.pkc.getCommunity;
    delete mockAccount.pkc.getCommunity;

    try {
      const commentCid = "legacy comment cid";
      const sortType = "new";
      const feedOptions = { sortType, commentCid, accountId: mockAccount.id };
      const feedName = feedOptionsToFeedName(feedOptions);
      const comment = new MockComment({ cid: commentCid });

      act(() => {
        rendered.result.current.addFeedToStoreOrUpdateComment(comment, feedOptions);
      });

      await waitFor(() => rendered.result.current.feedsOptions[feedName]);
      await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);
      expect(rendered.result.current.loadedFeeds[feedName].length).toBe(repliesPerPage);
    } finally {
      mockAccount.pkc.getCommunity = getCommunity;
    }
  });

  test("addFeedsToStore returns early when feedOptionsArray is empty", () => {
    const result = rendered.result.current.addFeedsToStore([]);
    expect(result).toBeUndefined();
  });

  test("feedOptionsToFeedName only enables onlyIfCached for boolean true", () => {
    const baseFeedOptions = {
      sortType: "new",
      commentCid: "cached-name-cid",
      accountId: mockAccount.id,
    };

    const strictTrueName = feedOptionsToFeedName({
      ...baseFeedOptions,
      onlyIfCached: true,
    });
    const stringFalseName = feedOptionsToFeedName({
      ...baseFeedOptions,
      onlyIfCached: "false" as any,
    });
    const falseName = feedOptionsToFeedName({
      ...baseFeedOptions,
      onlyIfCached: false,
    });

    expect(strictTrueName).not.toBe(falseName);
    expect(stringFalseName).toBe(falseName);
  });

  test("feedOptionsToFeedName only includes accountComments.limit when set", () => {
    const baseFeedOptions = {
      sortType: "new",
      commentCid: "limit-name-cid",
      accountId: mockAccount.id,
    };
    const withoutLimitNames = [
      feedOptionsToFeedName(baseFeedOptions),
      feedOptionsToFeedName({
        ...baseFeedOptions,
        accountComments: { newerThan: Infinity, append: false },
      }),
      feedOptionsToFeedName({
        ...baseFeedOptions,
        accountComments: { newerThan: Infinity, append: false, limit: undefined },
      }),
    ];
    // same name as before the option existed
    for (const name of withoutLimitNames) {
      expect(name).toBe(withoutLimitNames[0]);
      expect(JSON.parse(name)).toHaveLength(11);
    }

    const limit1Name = feedOptionsToFeedName({
      ...baseFeedOptions,
      accountComments: { newerThan: Infinity, append: false, limit: 1 },
    });
    const limit2Name = feedOptionsToFeedName({
      ...baseFeedOptions,
      accountComments: { newerThan: Infinity, append: false, limit: 2 },
    });
    expect(limit1Name).not.toBe(withoutLimitNames[0]);
    expect(limit1Name).not.toBe(limit2Name);
  });

  test("feedOptionsToFeedName distinguishes omitted and literal undefined sort types", () => {
    const baseFeedOptions = {
      commentCid: "sort-name-cid",
      accountId: mockAccount.id,
    };

    expect(feedOptionsToFeedName(baseFeedOptions)).not.toBe(
      feedOptionsToFeedName({ ...baseFeedOptions, sortType: "undefined" }),
    );
  });

  test("addFeedsToStore deletes newFeedsOptions when feed already exists", async () => {
    const commentCid = "existing-feed-cid";
    const feedOptions = {
      sortType: "new",
      commentCid,
      accountId: mockAccount.id,
    };
    const feedName = feedOptionsToFeedName(feedOptions);
    const comment = new MockComment({ cid: commentCid });

    act(() => {
      rendered.result.current.addFeedToStoreOrUpdateComment(comment, feedOptions);
    });
    await waitFor(() => rendered.result.current.feedsOptions[feedName]);

    act(() => {
      rendered.result.current.addFeedToStoreOrUpdateComment(comment, feedOptions);
    });
    expect(rendered.result.current.feedsOptions[feedName].pageNumber).toBe(1);
  });

  test("addFeedsToStore setState deletes newFeedsOptions when feed already in store", async () => {
    const commentCid = "race-feed-cid";
    const feedOptions = {
      sortType: "new",
      commentCid,
      accountId: mockAccount.id,
    };
    const feedName = feedOptionsToFeedName(feedOptions);
    const comment = new MockComment({ cid: commentCid });

    act(() => {
      rendered.result.current.addFeedsToStore([feedOptions]);
      rendered.result.current.addFeedsToStore([feedOptions]);
    });
    await waitFor(() => rendered.result.current.feedsOptions[feedName]);
    expect(rendered.result.current.feedsOptions[feedName].pageNumber).toBe(1);
  });

  test("addFeedToStoreOrUpdateComment with flat does not add nested feeds", async () => {
    const commentCid = "flat-feed-unique-cid";
    const nestedCid = "nested-reply-flat-cid";
    const comment = new MockComment({ cid: commentCid });
    (comment as any).replies = {
      pages: {
        new: {
          comments: [{ cid: nestedCid, replies: { pages: {} }, depth: 1 }],
        },
      },
    };

    act(() => {
      rendered.result.current.addFeedToStoreOrUpdateComment(comment, {
        sortType: "new",
        commentCid,
        accountId: mockAccount.id,
        flat: true,
      });
    });
    const feedName = feedOptionsToFeedName({
      sortType: "new",
      commentCid,
      accountId: mockAccount.id,
    });
    await waitFor(() => rendered.result.current.feedsOptions[feedName]);

    const feedsForComment = Object.keys(rendered.result.current.feedsOptions).filter((fn) =>
      fn.includes(commentCid),
    );
    expect(feedsForComment).toHaveLength(1);
    expect(feedsForComment[0]).toContain(commentCid);
  });

  test("addFeedToStoreOrUpdateComment registers nested feeds through the page serving a client-side sort", async () => {
    const commentCid = "client-sort-feed-unique-cid";
    const nestedCid = "nested-reply-client-sort-cid";
    const comment = new MockComment({ cid: commentCid });
    // the replies all fit in the preloaded best page, which also serves 'new'
    (comment as any).replies = {
      pages: {
        best: {
          comments: [{ cid: nestedCid, replies: { pages: {} }, depth: 1 }],
        },
      },
    };

    act(() => {
      rendered.result.current.addFeedToStoreOrUpdateComment(comment, {
        sortType: "new",
        commentCid,
        accountId: mockAccount.id,
      });
    });
    const feedName = feedOptionsToFeedName({
      sortType: "new",
      commentCid,
      accountId: mockAccount.id,
    });
    await waitFor(() => rendered.result.current.feedsOptions[feedName]);

    const feedsForNestedReply = Object.keys(rendered.result.current.feedsOptions).filter((fn) =>
      fn.includes(nestedCid),
    );
    expect(feedsForNestedReply).toHaveLength(1);
  });

  test("loads a reply appended to a single preloaded page without new page cids", async () => {
    const commentCid = "appended-preloaded-reply-cid";
    const reply = (cid: string, timestamp: number) => ({
      cid,
      communityAddress: "appended community address",
      depth: 1,
      parentCid: commentCid,
      postCid: commentCid,
      timestamp,
      updatedAt: timestamp,
    });
    const createComment = (updatedAt: number, replies: any[]) => ({
      cid: commentCid,
      communityAddress: "appended community address",
      depth: 0,
      postCid: commentCid,
      replies: { pages: { new: { comments: replies } }, pageCids: {} },
      timestamp: 1,
      updatedAt,
    });
    const feedOptions = { sortType: "new", commentCid, accountId: mockAccount.id, flat: true };
    const feedName = feedOptionsToFeedName(feedOptions);
    const updateComment = (updatedAt: number, replies: any[]) =>
      act(() => {
        rendered.result.current.addFeedToStoreOrUpdateComment(
          createComment(updatedAt, replies),
          feedOptions,
        );
      });

    updateComment(10, [reply("reply-2", 3), reply("reply-1", 2)]);
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length === 2);
    expect(rendered.result.current.loadedFeeds[feedName]).toHaveLength(2);

    // an update that leaves the page as it was, like a vote
    updateComment(20, [reply("reply-2", 3), reply("reply-1", 2)]);
    await sleep(300);

    // the page's first reply and page cids stay the same
    updateComment(30, [reply("reply-2", 3), reply("reply-1", 2), reply("reply-0", 1)]);
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length === 3);
    expect(
      rendered.result.current.loadedFeeds[feedName].map((comment: any) => comment.cid),
    ).toContain("reply-0");
  });

  test("resetFeed resets page to 1 and clears loaded/updated", async () => {
    const commentCid = "reset-feed-cid";
    const feedOptions = { sortType: "new", commentCid, accountId: mockAccount.id };
    const feedName = feedOptionsToFeedName(feedOptions);
    const comment = new MockComment({ cid: commentCid });

    act(() => {
      rendered.result.current.addFeedToStoreOrUpdateComment(comment, feedOptions);
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);

    act(() => rendered.result.current.incrementFeedPageNumber(feedName));
    await waitFor(() => rendered.result.current.feedsOptions[feedName].pageNumber === 2);

    act(() => rendered.result.current.resetFeed(feedName));
    expect(rendered.result.current.feedsOptions[feedName].pageNumber).toBe(1);
    expect(rendered.result.current.loadedFeeds[feedName]).toEqual([]);
    expect(rendered.result.current.updatedFeeds[feedName]).toEqual([]);
  });

  const createCommentWithPreloadedReplies = (
    commentCid: string,
    depth: number,
    replyCount: number,
    firstReplyUpdatedAt = 1,
  ) => {
    const communityAddress = `${commentCid} community address`;
    const replies = [];
    for (let index = replyCount; index > 0; index--) {
      replies.push({
        cid: `${commentCid} reply ${index}`,
        communityAddress,
        depth: depth + 1,
        parentCid: commentCid,
        postCid: "post cid",
        timestamp: index,
        updatedAt: index === replyCount ? firstReplyUpdatedAt : 1,
      });
    }
    return {
      cid: commentCid,
      communityAddress,
      depth,
      postCid: "post cid",
      timestamp: 1,
      updatedAt: firstReplyUpdatedAt,
      replies: { pages: { new: { comments: replies } } },
    };
  };

  test("a nested page retries on the current client when the old client retires without inbox replies", async () => {
    const commentCid = "retired-nested-feed";
    const feedOptions = { sortType: "new", commentCid, accountId: mockAccount.id };
    const feedName = feedOptionsToFeedName(feedOptions);
    const next = {
      ...mockAccount,
      pkc: { ...mockAccount.pkc, validateComment: vi.fn().mockResolvedValue(undefined) },
    };
    const first = {
      ...mockAccount,
      pkc: {
        ...mockAccount.pkc,
        validateComment: async () => {
          account = next;
          retireClient(first.pkc, next);
        },
      },
    };
    let account = first;
    const snapshot = accountsStore.getState();
    const getState = vi.spyOn(accountsStore, "getState").mockImplementation(() => ({
      ...snapshot,
      accounts: { [account.id]: account },
    }));
    try {
      act(() => {
        rendered.result.current.addFeedToStoreOrUpdateComment(
          createCommentWithPreloadedReplies(commentCid, 1, 3),
          feedOptions,
        );
      });
      await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length === 3);
      expect(rendered.result.current.loadedFeeds[feedName]).toHaveLength(3);
      expect(next.pkc.validateComment).toHaveBeenCalled();
    } finally {
      getState.mockRestore();
    }
  });

  test("resetFeed loads the first page of a nested replies feed again", async () => {
    const commentCid = "nested-reset-feed-cid";
    const feedOptions = { sortType: "new", commentCid, accountId: mockAccount.id };
    const feedName = feedOptionsToFeedName(feedOptions);

    act(() => {
      rendered.result.current.addFeedToStoreOrUpdateComment(
        createCommentWithPreloadedReplies(commentCid, 1, 3),
        feedOptions,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length === 3);

    act(() => rendered.result.current.resetFeed(feedName));
    expect(rendered.result.current.loadedFeeds[feedName]).toEqual([]);
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length === 3);
    expect(rendered.result.current.loadedFeeds[feedName]).toHaveLength(3);
  });

  test("resetFeed during a replies update keeps the feed reset", async () => {
    const commentCid = "reset-during-update-cid";
    const feedOptions = { sortType: "new", commentCid, accountId: mockAccount.id, flat: true };
    const feedName = feedOptionsToFeedName(feedOptions);
    const replyCount = repliesPerPage + 5;
    // a nested feed loading its next page in the same update
    const nestedCommentCid = "reset-during-update-nested-cid";
    const nestedFeedOptions = {
      sortType: "new",
      commentCid: nestedCommentCid,
      accountId: mockAccount.id,
    };
    const nestedFeedName = feedOptionsToFeedName(nestedFeedOptions);

    act(() => {
      rendered.result.current.addFeedToStoreOrUpdateComment(
        createCommentWithPreloadedReplies(commentCid, 0, replyCount),
        feedOptions,
      );
      rendered.result.current.addFeedToStoreOrUpdateComment(
        createCommentWithPreloadedReplies(nestedCommentCid, 1, replyCount),
        nestedFeedOptions,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length === repliesPerPage);
    await waitFor(
      () => rendered.result.current.loadedFeeds[nestedFeedName]?.length === repliesPerPage,
    );
    act(() => rendered.result.current.incrementFeedPageNumber(feedName));
    await waitFor(() => rendered.result.current.updatedFeeds[feedName]?.length === replyCount);

    // hold the comment validation of the next replies update
    let releaseValidation = () => {};
    const validation = new Promise<void>((resolve) => (releaseValidation = resolve));
    const validateCommentSpy = vi
      .spyOn(mockAccount.pkc, "validateComment")
      .mockImplementation(() => validation);
    try {
      // a newer version of a loaded reply makes the next replies update validate it
      act(() => {
        rendered.result.current.addFeedToStoreOrUpdateComment(
          createCommentWithPreloadedReplies(commentCid, 0, replyCount, 1000),
          feedOptions,
        );
        rendered.result.current.incrementFeedPageNumber(nestedFeedName);
      });
      await waitFor(() => validateCommentSpy.mock.calls.length > 0);

      act(() => rendered.result.current.resetFeed(feedName));
      releaseValidation();

      await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length === repliesPerPage);
      await waitFor(
        () => rendered.result.current.loadedFeeds[nestedFeedName]?.length === replyCount,
      );
      await sleep(300);
      expect(rendered.result.current.feedsOptions[feedName].pageNumber).toBe(1);
      expect(rendered.result.current.loadedFeeds[feedName].length).toBe(repliesPerPage);
      expect(rendered.result.current.loadedFeeds[nestedFeedName].length).toBe(replyCount);
    } finally {
      releaseValidation();
      validateCommentSpy.mockRestore();
    }
  });

  test("resetFeed of a nested replies feed during an update of an earlier feed loads its first page again", async () => {
    const commentCid = "reset-nested-during-update-cid";
    const feedOptions = { sortType: "new", commentCid, accountId: mockAccount.id, flat: true };
    const feedName = feedOptionsToFeedName(feedOptions);
    const nestedCommentCid = "reset-nested-during-update-nested-cid";
    const nestedFeedOptions = {
      sortType: "new",
      commentCid: nestedCommentCid,
      accountId: mockAccount.id,
    };
    const nestedFeedName = feedOptionsToFeedName(nestedFeedOptions);

    act(() => {
      rendered.result.current.addFeedToStoreOrUpdateComment(
        createCommentWithPreloadedReplies(commentCid, 0, repliesPerPage * 2 + 10),
        feedOptions,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length === repliesPerPage);
    act(() => {
      rendered.result.current.addFeedToStoreOrUpdateComment(
        createCommentWithPreloadedReplies(nestedCommentCid, 1, 3),
        nestedFeedOptions,
      );
    });
    await waitFor(() => rendered.result.current.loadedFeeds[nestedFeedName]?.length === 3);
    // the update calculates the flat feed before the nested feed
    const feedNames = Object.keys(rendered.result.current.feedsOptions);
    expect(feedNames.indexOf(feedName)).toBeLessThan(feedNames.indexOf(nestedFeedName));

    // hold the comment validation of the flat feed's next page
    let releaseValidation = () => {};
    const validation = new Promise<void>((resolve) => (releaseValidation = resolve));
    const validateCommentSpy = vi
      .spyOn(mockAccount.pkc, "validateComment")
      .mockImplementation(() => validation);
    try {
      act(() => rendered.result.current.incrementFeedPageNumber(feedName));
      await waitFor(() => validateCommentSpy.mock.calls.length > 0);

      // reset the nested feed before the held update reaches it
      act(() => rendered.result.current.resetFeed(nestedFeedName));
      expect(rendered.result.current.loadedFeeds[nestedFeedName]).toEqual([]);
      releaseValidation();

      await waitFor(
        () => rendered.result.current.loadedFeeds[feedName]?.length === repliesPerPage * 2,
      );
      await waitFor(() => rendered.result.current.loadedFeeds[nestedFeedName]?.length === 3);
      await sleep(300);
      expect(rendered.result.current.loadedFeeds[feedName].length).toBe(repliesPerPage * 2);
      expect(rendered.result.current.loadedFeeds[nestedFeedName]).toHaveLength(3);
    } finally {
      releaseValidation();
      validateCommentSpy.mockRestore();
    }
  });

  test("getRepliesFirstPageSkipValidation returns first page without validation", () => {
    const subAddr = "skip-validation-sub";
    const commentCid = "skip-validation-cid";
    const comment = {
      cid: commentCid,
      communityAddress: subAddr,
      replies: {
        pages: {
          new: {
            comments: [
              { cid: "r1", communityAddress: subAddr, timestamp: 1 },
              { cid: "r2", communityAddress: subAddr, timestamp: 2 },
            ],
            nextCid: "next-page-cid",
          },
        },
      },
    };
    const result = getRepliesFirstPageSkipValidation(comment as any, {
      accountId: mockAccount.id,
      commentCid,
      sortType: "new",
      repliesPerPage: 1,
    });
    expect(result.replies).toHaveLength(1);
    expect(result.replies[0].cid).toBe("r2");
    expect(result.hasMore).toBe(true);
  });

  test("addNextRepliesPageToStore catch when addNextRepliesPageToStore rejects", async () => {
    const commentCid = "addNext-reject-cid";
    const feedOptions = { sortType: "new", commentCid, accountId: mockAccount.id };
    const feedName = feedOptionsToFeedName(feedOptions);
    const comment = new MockComment({ cid: commentCid });

    act(() => {
      rendered.result.current.addFeedToStoreOrUpdateComment(comment, feedOptions);
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);

    const addNextOrig = repliesPagesStore.getState().addNextRepliesPageToStore;
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      repliesPagesStore.setState((s: any) => ({
        ...s,
        addNextRepliesPageToStore: () => Promise.reject(new Error("addNext failed")),
      }));

      act(() => rendered.result.current.incrementFeedPageNumber(feedName));
      await waitFor(() => rendered.result.current.bufferedFeedsReplyCounts[feedName] <= 50);

      await new Promise((r) => setTimeout(r, 300));
      expect(logSpy).toHaveBeenCalled();
    } finally {
      repliesPagesStore.setState((s: any) => ({ ...s, addNextRepliesPageToStore: addNextOrig }));
      logSpy.mockRestore();
    }
  });

  test("updateFeedsAgain when updateFeeds called twice quickly", async () => {
    const commentCid = "double-update-cid";
    const feedOptions = { sortType: "new", commentCid, accountId: mockAccount.id };
    const feedName = feedOptionsToFeedName(feedOptions);
    const comment = new MockComment({ cid: commentCid });

    act(() => {
      rendered.result.current.addFeedToStoreOrUpdateComment(comment, feedOptions);
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);
    const initialFeed = rendered.result.current.loadedFeeds[feedName];
    expect(initialFeed.length).toBeGreaterThan(0);

    act(() => {
      rendered.result.current.updateFeeds();
      rendered.result.current.updateFeeds();
    });
    await new Promise((r) => setTimeout(r, 300));
    expect(rendered.result.current.loadedFeeds[feedName]).toHaveLength(initialFeed.length);
    expect(rendered.result.current.loadedFeeds[feedName].map((reply: any) => reply.cid)).toEqual(
      initialFeed.map((reply: any) => reply.cid),
    );
  });

  test("updates feeds when an account reply purge state changes without changing its cid", async () => {
    const commentCid = "purge-state-update-cid";
    const feedOptions = { sortType: "new", commentCid, accountId: mockAccount.id };
    const feedName = feedOptionsToFeedName(feedOptions);
    const comment = new MockComment({ cid: commentCid });

    act(() => {
      rendered.result.current.addFeedToStoreOrUpdateComment(comment, feedOptions);
    });
    await waitFor(() => rendered.result.current.loadedFeeds[feedName]?.length > 0);

    act(() => {
      accountsStore.setState({
        accountsComments: {
          [mockAccount.id]: [{ cid: "same-reply-cid", purged: false }],
        },
      } as any);
      accountsStore.setState({
        accountsComments: {
          [mockAccount.id]: [{ cid: "same-reply-cid", purged: false }],
        },
      } as any);
    });

    const originalUpdateFeeds = useRepliesStore.getState().updateFeeds;
    const updateFeeds = vi.fn();
    useRepliesStore.setState({ updateFeeds });

    try {
      act(() => {
        accountsStore.setState({
          accountsComments: {
            [mockAccount.id]: [{ cid: "same-reply-cid", purged: true }],
          },
        } as any);
      });
      expect(updateFeeds).toHaveBeenCalledTimes(1);
    } finally {
      useRepliesStore.setState({ updateFeeds: originalUpdateFeeds });
    }
  });
});
