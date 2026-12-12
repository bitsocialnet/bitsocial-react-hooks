import { act, waitFor as tlWaitFor } from "@testing-library/react";
import utils from "../../lib/utils";
import EventEmitter from "events";
import testUtils, { renderHook } from "../../lib/test-utils";
import commentsStore, {
  resetCommentsDatabaseAndStore,
  resetCommentsStore,
  listeners,
  log,
} from "./comments-store";
import localForageLru from "../../lib/localforage-lru";
import { setPkcJs } from "../..";
import PkcJsMock from "../../lib/pkc-js/pkc-js-mock";
import accountsStore from "../accounts";
import { retireClient } from "../accounts/client-lifecycle";
import repliesPagesStore from "../replies-pages";

let mockAccount: any;
let accountsGetState: typeof accountsStore.getState;

const createSparseComment = (
  commentCid: string,
  options: {
    holdMutableUpdate?: boolean;
    pendingUpdateCalls?: number[];
    rejectUpdateCalls?: number[];
    sparseUpdateCalls?: number[];
    updateError?: Error;
  } = {},
) => {
  const pendingUpdateCalls = options.pendingUpdateCalls || (options.holdMutableUpdate ? [2] : []);
  const rejectUpdateCalls = options.rejectUpdateCalls || [];
  const sparseUpdateCalls = options.sparseUpdateCalls || [1];
  const updateError = options.updateError || Error("sparse follow-up failed");
  const liveComment: any = new EventEmitter();
  liveComment.cid = commentCid;
  liveComment.clients = {};
  liveComment.off = liveComment.off.bind(liveComment);
  liveComment.removeAllListeners = liveComment.removeAllListeners.bind(liveComment);
  liveComment.once = liveComment.once.bind(liveComment);
  liveComment.stop = vi.fn().mockImplementation(() => {
    liveComment.updatingState = "stopped";
    return Promise.resolve();
  });
  liveComment.update = vi.fn().mockImplementation(() => {
    const updateCallNumber = liveComment.update.mock.calls.length;
    liveComment.updatingState = "fetching-ipfs";
    liveComment.emit("updatingstatechange", "fetching-ipfs");

    if (sparseUpdateCalls.includes(updateCallNumber)) {
      liveComment.content = "sparse body";
      liveComment.timestamp = 100;
      delete liveComment.updatedAt;
      delete liveComment.replyCount;
      delete liveComment.replies;
      liveComment.updatingState = "succeeded";
      liveComment.emit("update", liveComment);
      liveComment.emit("updatingstatechange", "succeeded");
      return Promise.resolve();
    }

    if (rejectUpdateCalls.includes(updateCallNumber)) {
      return Promise.reject(updateError);
    }

    if (pendingUpdateCalls.includes(updateCallNumber)) {
      return new Promise<void>(() => {});
    }

    return new Promise<void>((resolve) => {
      setTimeout(() => {
        liveComment.updatedAt = 200;
        liveComment.replyCount = 6;
        liveComment.replies = {
          pages: {
            best: {
              comments: [{ cid: "reply-1" }],
            },
          },
        };
        liveComment.updatingState = "succeeded";
        liveComment.emit("update", liveComment);
        liveComment.emit("updatingstatechange", "succeeded");
        resolve();
      }, 0);
    });
  });
  return liveComment;
};

// Mirrors pkc-js ending an update cycle that found no newer CommentUpdate with "waiting-retry".
const createUnchangedComment = (commentCid: string, options: { updatedAt?: number } = {}) => {
  const liveComment: any = new EventEmitter();
  liveComment.cid = commentCid;
  liveComment.clients = {};
  liveComment.timestamp = 100;
  liveComment.updatedAt = options.updatedAt;
  liveComment.replyCount = 2;
  liveComment.updatingState = "stopped";
  liveComment.off = liveComment.off.bind(liveComment);
  liveComment.removeAllListeners = liveComment.removeAllListeners.bind(liveComment);
  liveComment.stop = vi.fn().mockImplementation(() => {
    liveComment.updatingState = "stopped";
    return Promise.resolve();
  });
  liveComment.update = vi.fn().mockImplementation(() => {
    liveComment.updatingState = "fetching-update-ipfs";
    liveComment.emit("updatingstatechange", "fetching-update-ipfs");
    setTimeout(() => {
      liveComment.updatingState = "waiting-retry";
      liveComment.emit("updatingstatechange", "waiting-retry");
    }, 0);
    return Promise.resolve();
  });
  return liveComment;
};

// Mirrors a pkc-js comment whose community is unreachable: a comment created without its
// CommentIpfs loads it first and emits it alone, and no CommentUpdate arrives.
const createUnreachableCommunityComment = (commentData: any) => {
  const liveComment: any = new EventEmitter();
  Object.assign(liveComment, commentData);
  liveComment.clients = {};
  liveComment.off = liveComment.off.bind(liveComment);
  liveComment.removeAllListeners = liveComment.removeAllListeners.bind(liveComment);
  liveComment.once = liveComment.once.bind(liveComment);
  liveComment.stop = vi.fn().mockImplementation(() => {
    liveComment.updatingState = "stopped";
    return Promise.resolve();
  });
  liveComment.update = vi.fn().mockImplementation(() => {
    liveComment.updatingState = "fetching-ipfs";
    liveComment.emit("updatingstatechange", "fetching-ipfs");
    if (!liveComment.timestamp) {
      setTimeout(() => {
        liveComment.timestamp = 100;
        liveComment.content = "comment ipfs content";
        liveComment.updatingState = "fetching-update-ipfs";
        liveComment.emit("update", liveComment);
        liveComment.emit("updatingstatechange", "fetching-update-ipfs");
      }, 0);
    }
    return Promise.resolve();
  });
  return liveComment;
};

// Mirrors pkc-js: stop() marks the comment stopped, then tears down the shared update loop.
// update() in between joins the loop being torn down, and afterwards the comment, still marked
// updating, ignores update() and never updates again. Stops are held until finishStop() or
// finishStops(), and endCycle() ends a running update cycle with a CommentUpdate.
const createStoppingComment = (commentCid: string) => {
  const liveComment: any = new EventEmitter();
  liveComment.cid = commentCid;
  liveComment.timestamp = 100;
  liveComment.updatedAt = 200;
  liveComment.clients = {};
  liveComment.state = "stopped";
  liveComment.updatingState = "stopped";
  liveComment.off = liveComment.off.bind(liveComment);
  liveComment.removeAllListeners = liveComment.removeAllListeners.bind(liveComment);
  liveComment.once = liveComment.once.bind(liveComment);
  const teardowns: (() => void)[] = [];
  let holdStops = true;
  let stopsInProgress = 0;
  let updateLoopRunning = false;
  liveComment.update = vi.fn().mockImplementation(async () => {
    if (liveComment.state === "updating") {
      return;
    }
    liveComment.state = "updating";
    updateLoopRunning = stopsInProgress === 0;
    if (updateLoopRunning) {
      liveComment.updatingState = "fetching-update-ipfs";
      liveComment.emit("updatingstatechange", "fetching-update-ipfs");
    }
  });
  liveComment.stop = vi.fn().mockImplementation(async () => {
    liveComment.state = "stopped";
    stopsInProgress++;
    if (holdStops) {
      await new Promise<void>((resolve) => teardowns.push(resolve));
    }
    stopsInProgress--;
    updateLoopRunning = false;
    liveComment.updatingState = "stopped";
    liveComment.emit("updatingstatechange", "stopped");
  });
  return {
    liveComment,
    finishStop: () => teardowns.shift()?.(),
    finishStops: () => {
      holdStops = false;
      teardowns.splice(0).forEach((finishTeardown) => finishTeardown());
    },
    endCycle: () => {
      if (!updateLoopRunning) {
        return;
      }
      liveComment.updatedAt = 300;
      liveComment.updatingState = "succeeded";
      liveComment.emit("update", liveComment);
      liveComment.emit("updatingstatechange", "succeeded");
    },
  };
};

const refreshSettles = (refreshPromise: Promise<any>) =>
  Promise.race([
    refreshPromise,
    new Promise((_, reject) => setTimeout(() => reject(Error("refresh never settled")), 1000)),
  ]);

describe("comments store", () => {
  beforeAll(async () => {
    setPkcJs(PkcJsMock);
    testUtils.silenceReactWarnings();
    const pkc = await PkcJsMock();
    mockAccount = { id: "mock-account-id", pkc };
    accountsGetState = accountsStore.getState;
  });
  afterAll(() => {
    testUtils.restoreAll();
  });

  afterEach(async () => {
    await resetCommentsDatabaseAndStore();
  });

  test("snapshots a live update once and keeps the stored comment isolated", async () => {
    const cid = "snapshot-update";
    const live = createUnchangedComment(cid, { updatedAt: 100 });
    live.update.mockImplementation(async () => {});
    const account = { id: "a", pkc: { createComment: vi.fn().mockResolvedValue(live) } };
    await commentsStore.getState().startCommentAutoUpdate(cid, "subscriber", account);
    live.author = { displayName: "before" };
    live._private = "hidden";
    live.updatedAt++;
    const child = { cid: "snapshot-child", parentCid: cid, author: { displayName: "child" } };
    live.replies = { pages: { topAll: { comments: [child] } } };
    const clone = vi.spyOn(utils, "clone");
    try {
      const update = live.listeners("update")[0];
      const persisted = update(live);
      const snapshot = commentsStore.getState().comments[cid];
      live.author.displayName = "after";
      child.author.displayName = "changed";
      expect(snapshot.author.displayName).toBe("before");
      expect(snapshot._private).toBeUndefined();
      expect(snapshot.update).toBeUndefined();
      await persisted;
      expect(clone.mock.calls.filter(([value]) => value.cid === cid)).toHaveLength(1);
      const db = localForageLru.createInstance({ name: "bitsocialReactHooks-comments" });
      expect(await db.getItem(cid)).toEqual(snapshot);
      const storedChild = snapshot.replies.pages.topAll.comments[0];
      expect(storedChild.author.displayName).toBe("child");
      expect(repliesPagesStore.getState().comments[child.cid].author).not.toBe(storedChild.author);
      live.updatedAt++;
      await update(live);
      expect(commentsStore.getState().comments[cid].author.displayName).toBe("after");
      expect(snapshot.author.displayName).toBe("before");
    } finally {
      clone.mockRestore();
      await commentsStore.getState().stopCommentAutoUpdate(cid, "subscriber");
    }
  });

  test("initial store", () => {
    const { result } = renderHook(() => commentsStore.getState());
    expect(result.current.comments).toEqual({});
    expect(result.current.errors).toEqual({});
    expect(typeof result.current.addCommentToStore).toBe("function");
  });

  test("a shared comment and its pending refresh move to the remaining account", async () => {
    const cid = "client-handoff";
    const old = createUnchangedComment(cid, { updatedAt: 100 });
    old.update.mockImplementation(async () => {});
    let finishStop!: () => void;
    old.stop.mockImplementation(() => new Promise<void>((resolve) => (finishStop = resolve)));
    const next = createUnchangedComment(cid, { updatedAt: 200 });
    const first = {
      id: "a",
      pkc: { createComment: vi.fn().mockResolvedValue(old), destroy: vi.fn() },
    };
    const remaining = { id: "b", pkc: { createComment: vi.fn().mockResolvedValue(next) } };
    const state = commentsStore.getState();
    await state.startCommentAutoUpdate(cid, "one", first);
    await state.startCommentAutoUpdate(cid, "two", remaining);
    const refresh = state.refreshComment(cid, remaining);
    await vi.waitFor(() => expect(old.update).toHaveBeenCalledTimes(2));
    retireClient(first.pkc, remaining);
    expect(first.pkc.destroy).not.toHaveBeenCalled();
    finishStop();
    expect(await refreshSettles(refresh)).toMatchObject({ updatedAt: 200 });
    expect(first.pkc.destroy).toHaveBeenCalledTimes(1);
    expect(remaining.pkc.createComment).toHaveBeenCalledTimes(1);
    expect(listeners).not.toContain(old);
    expect(listeners).toContain(next);
    next.emit("update", next);
    old.emit("update", old);
    expect(commentsStore.getState().comments[cid].updatedAt).toBe(200);
    await state.stopCommentAutoUpdate(cid, "one");
    expect(next.stop).not.toHaveBeenCalled();
    await state.stopCommentAutoUpdate(cid, "two");
    expect(next.stop).toHaveBeenCalledTimes(1);
  });

  test("a client replaced during comment creation cannot start the old update loop", async () => {
    const cid = "pending-client";
    const old = createUnchangedComment(cid);
    const next = createUnchangedComment(cid);
    let finishCreate!: (comment: any) => void;
    const createComment = vi.fn(() => new Promise((resolve) => (finishCreate = resolve)));
    const account = { id: "a", pkc: { createComment, destroy: vi.fn() } };
    const replacement = { id: "a", pkc: { createComment: vi.fn().mockResolvedValue(next) } };
    const start = commentsStore.getState().startCommentAutoUpdate(cid, "one", account);
    await vi.waitFor(() => expect(createComment).toHaveBeenCalled());
    retireClient(account.pkc, replacement);
    expect(account.pkc.destroy).not.toHaveBeenCalled();
    finishCreate(old);
    await start;
    expect(account.pkc.destroy).toHaveBeenCalledTimes(1);
    expect(old.update).not.toHaveBeenCalled();
    expect(next.update).toHaveBeenCalledTimes(1);
  });

  test("addCommentToStore adds comment from pkc", async () => {
    const commentCid = "test-comment-cid";

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });

    expect(commentsStore.getState().comments[commentCid]).toBeDefined();
    expect(commentsStore.getState().comments[commentCid].cid).toBe(commentCid);
  });

  test("addCommentToStore returns early when comment already in store", async () => {
    const commentCid = "existing-comment-cid";
    const createSpy = vi.spyOn(mockAccount.pkc, "createComment");

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });
    const callCount = createSpy.mock.calls.length;

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });

    expect(createSpy.mock.calls.length).toBe(callCount);
    createSpy.mockRestore();
  });

  test("cached comment create failure logs to console", async () => {
    const commentCid = "cached-fail-cid";
    const db = localForageLru.createInstance({ name: "bitsocialReactHooks-comments" });
    await db.setItem(commentCid, { cid: commentCid, invalid: "data" });

    const createCommentOriginal = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockRejectedValue(new Error("create failed"));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await act(async () => {
      try {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      } catch {
        // expected to throw
      }
    });

    expect(consoleSpy).toHaveBeenCalledWith(
      "failed pkc.createComment(cachedComment)",
      expect.objectContaining({
        cachedComment: expect.any(Object),
        error: expect.any(Error),
      }),
    );
    consoleSpy.mockRestore();
    mockAccount.pkc.createComment = createCommentOriginal;
  });

  test("addCommentToStore merges community identifiers into cached createComment data", async () => {
    const commentCid = "cached-community-ref-cid";
    const communityData = {
      cid: commentCid,
      communityName: "cached-community.bso",
      communityPublicKey: "cached-community-public-key",
    };
    const db = localForageLru.createInstance({ name: "bitsocialReactHooks-comments" });
    await db.setItem(commentCid, {
      cid: commentCid,
      timestamp: 1,
      content: "cached comment",
    });

    const createCommentOriginal = mockAccount.pkc.createComment.bind(mockAccount.pkc);
    mockAccount.pkc.createComment = vi.fn((commentData: any) => createCommentOriginal(commentData));

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount, communityData);
    });

    expect(mockAccount.pkc.createComment).toHaveBeenCalledWith(
      expect.objectContaining(communityData),
    );
    expect(mockAccount.pkc.createComment).toHaveBeenLastCalledWith(
      expect.objectContaining(communityData),
    );

    mockAccount.pkc.createComment = createCommentOriginal;
  });

  test("an auto-updating comment cached on an earlier visit keeps its CommentUpdate while the update loads", async () => {
    const commentCid = "cached-auto-update-cid";
    const subscriberId = "cached-auto-update-subscriber";
    const cachedComment = {
      cid: commentCid,
      timestamp: 100,
      content: "cached content",
      updatedAt: 200,
      replyCount: 4,
      upvoteCount: 7,
    };
    const db = localForageLru.createInstance({ name: "bitsocialReactHooks-comments" });
    await db.setItem(commentCid, cachedComment);
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn(async (commentData: any) =>
      createUnreachableCommunityComment(commentData),
    );

    try {
      // useComment requests the opening update and starts auto-updating in the same commit
      await act(async () => {
        await Promise.all([
          commentsStore.getState().addCommentToStore(commentCid, mockAccount),
          commentsStore.getState().startCommentAutoUpdate(commentCid, subscriberId, mockAccount),
        ]);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      expect(commentsStore.getState().comments[commentCid]).toEqual(
        expect.objectContaining({ updatedAt: 200, replyCount: 4, upvoteCount: 7 }),
      );
      expect(await db.getItem(commentCid)).toEqual(
        expect.objectContaining({ updatedAt: 200, replyCount: 4, upvoteCount: 7 }),
      );
    } finally {
      await commentsStore.getState().stopCommentAutoUpdate(commentCid, subscriberId);
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("startCommentAutoUpdate creates the live comment without the cache when the cache read fails", async () => {
    const commentCid = "auto-update-cache-read-fails-cid";
    const subscriberId = "auto-update-cache-read-fails-subscriber";
    const db = localForageLru.createInstance({ name: "bitsocialReactHooks-comments" });
    const getItemSpy = vi.spyOn(db, "getItem").mockRejectedValueOnce(Error("cache unavailable"));
    const logSpy = vi.spyOn(log, "error").mockImplementation(() => {});

    try {
      await act(async () => {
        await commentsStore
          .getState()
          .startCommentAutoUpdate(commentCid, subscriberId, mockAccount);
      });

      expect(commentsStore.getState().comments[commentCid]?.cid).toBe(commentCid);
      expect(listeners[listeners.length - 1]?.cid).toBe(commentCid);
    } finally {
      await commentsStore.getState().stopCommentAutoUpdate(commentCid, subscriberId);
      getItemSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  test("an auto-updating comment whose cache entry pkc-js cannot parse loads without the cache", async () => {
    const commentCid = "auto-update-unparseable-cache-cid";
    const subscriberId = "auto-update-unparseable-cache-subscriber";
    const db = localForageLru.createInstance({ name: "bitsocialReactHooks-comments" });
    // e.g. an entry cached before a pkc-js schema change
    await db.setItem(commentCid, { cid: commentCid, timestamp: 1, removedField: "cached" });
    const createCommentOrig = mockAccount.pkc.createComment.bind(mockAccount.pkc);
    mockAccount.pkc.createComment = vi.fn(async (commentData: any) => {
      if ("removedField" in commentData) {
        throw Error("schema parse failed");
      }
      return createCommentOrig(commentData);
    });
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      // useComment requests the opening update and starts auto-updating in the same commit
      await act(async () => {
        await Promise.all([
          commentsStore.getState().addCommentToStore(commentCid, mockAccount),
          commentsStore.getState().startCommentAutoUpdate(commentCid, subscriberId, mockAccount),
        ]);
      });

      expect(commentsStore.getState().comments[commentCid]?.cid).toBe(commentCid);
      expect(listeners[listeners.length - 1]?.cid).toBe(commentCid);
      expect(consoleSpy).toHaveBeenCalledWith(
        "failed pkc.createComment(cachedComment)",
        expect.objectContaining({ error: expect.any(Error) }),
      );
    } finally {
      await commentsStore.getState().stopCommentAutoUpdate(commentCid, subscriberId);
      consoleSpy.mockRestore();
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("addCommentToStore clears the pending gate when cached live comment creation fails", async () => {
    const commentCid = "cached-live-fail-cid";
    const db = localForageLru.createInstance({ name: "bitsocialReactHooks-comments" });
    await db.setItem(commentCid, {
      cid: commentCid,
      timestamp: 1,
      communityAddress: "community address 1",
    });

    const createCommentOriginal = mockAccount.pkc.createComment.bind(mockAccount.pkc);
    mockAccount.pkc.createComment = vi
      .fn()
      .mockImplementationOnce((commentData: any) => createCommentOriginal(commentData))
      .mockRejectedValueOnce(new Error("live create failed"))
      .mockImplementation((commentData: any) => createCommentOriginal(commentData));

    await expect(
      commentsStore.getState().addCommentToStore(commentCid, mockAccount),
    ).rejects.toThrow("live create failed");
    expect(commentsStore.getState().errors[commentCid]?.slice(-1)[0]?.message).toBe(
      "live create failed",
    );
    // no update will come for the cached copy, so its load failed
    expect(commentsStore.getState().loadFailed[commentCid]).toBe(true);

    commentsStore.setState((state: any) => {
      const comments = { ...state.comments };
      delete comments[commentCid];
      return { comments };
    });

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });

    expect(commentsStore.getState().comments[commentCid]).toBeDefined();
    mockAccount.pkc.createComment = createCommentOriginal;
  });

  test("comment without timestamp registers once(update) for addCidToAccountComment", async () => {
    const addCidSpy = vi.fn().mockResolvedValue(undefined);
    (accountsStore as any).getState = () => ({
      accountsActionsInternal: { addCidToAccountComment: addCidSpy },
    });

    const commentCid = "no-timestamp-cid";
    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });

    const comment = commentsStore.getState().comments[commentCid];
    expect(comment).toBeDefined();
    expect(comment.timestamp).toBeUndefined();

    await new Promise((r) => setTimeout(r, 300));
    expect(addCidSpy).toHaveBeenCalledWith(expect.anything());

    (accountsStore as any).getState = accountsGetState;
  });

  test("addCidToAccountComment error is logged when it rejects", async () => {
    const addCidSpy = vi.fn().mockRejectedValue(new Error("addCid failed"));
    (accountsStore as any).getState = () => ({
      accountsActionsInternal: { addCidToAccountComment: addCidSpy },
    });
    const childSpy = vi.spyOn(log, "child").mockReturnValue(log);
    const logSpy = vi.spyOn(log, "error").mockImplementation(() => {});

    const commentCid = "addcid-reject-cid";
    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });

    const comment = commentsStore.getState().comments[commentCid];
    expect(comment).toBeDefined();
    expect(comment.timestamp).toBeUndefined();

    await new Promise((r) => setTimeout(r, 300));
    expect(addCidSpy).toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith(
      "accountsActionsInternal.addCidToAccountComment error",
      expect.objectContaining({ commentCid: expect.any(String), errorCode: "Error" }),
    );

    childSpy.mockRestore();
    logSpy.mockRestore();
    (accountsStore as any).getState = accountsGetState;
  });

  test("comment.update catch logs when update rejects", async () => {
    const commentCid = "update-reject-cid";
    const pkc = await PkcJsMock();
    const comment = await pkc.createComment({ cid: commentCid });
    const updateSpy = vi.spyOn(comment, "update").mockRejectedValueOnce(new Error("update failed"));

    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(comment);

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });

    await new Promise((r) => setTimeout(r, 100));

    mockAccount.pkc.createComment = createCommentOrig;
    updateSpy.mockRestore();
  });

  test("comment.update catch records fallback error when comment cannot emit errors", async () => {
    const commentCid = "update-reject-no-emit-cid";
    const legacyComment: any = {
      cid: commentCid,
      timestamp: 1,
      clients: {},
      on: vi.fn(),
      once: vi.fn(),
      update: vi.fn().mockRejectedValue("update failed"),
      stop: vi.fn().mockResolvedValue(undefined),
      removeAllListeners: vi.fn(),
    };
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(legacyComment);

    try {
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });

      await tlWaitFor(() =>
        expect(commentsStore.getState().errors[commentCid]?.[0]?.message).toBe(
          "comment update failed",
        ),
      );
      expect(commentsStore.getState().loadFailed[commentCid]).toBe(true);
      await tlWaitFor(() => expect(legacyComment.stop).toHaveBeenCalledTimes(1));
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("comment.update catch records update error when error emit throws", async () => {
    const commentCid = "update-reject-emit-throws-cid";
    const updateError = Error("update failed");
    const emitError = Error("emit failed");
    const legacyComment: any = {
      cid: commentCid,
      timestamp: 1,
      clients: {},
      emit: vi.fn(() => {
        throw emitError;
      }),
      on: vi.fn(),
      once: vi.fn(),
      update: vi.fn().mockRejectedValue(updateError),
      stop: vi.fn().mockResolvedValue(undefined),
      removeAllListeners: vi.fn(),
    };
    const createCommentOrig = mockAccount.pkc.createComment;
    const childSpy = vi.spyOn(log, "child").mockReturnValue(log);
    const traceSpy = vi.spyOn(log, "trace").mockImplementation(() => {});
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(legacyComment);

    try {
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });

      await tlWaitFor(() =>
        expect(commentsStore.getState().errors[commentCid]?.[0]).toBe(updateError),
      );
      expect(traceSpy).toHaveBeenCalledWith("comment.update error event error", {
        commentCid,
        errorCode: "Error",
      });
      await tlWaitFor(() => expect(legacyComment.stop).toHaveBeenCalledTimes(1));
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
      childSpy.mockRestore();
      traceSpy.mockRestore();
    }
  });

  test("comment update callback calls addRepliesPageCommentsToStore", async () => {
    const commentCid = "update-cb-cid";
    const addRepliesSpy = vi.fn();
    const repliesPagesGetState = repliesPagesStore.getState;
    (repliesPagesStore as any).getState = () => ({
      ...repliesPagesGetState(),
      addRepliesPageCommentsToStore: addRepliesSpy,
    });

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });

    const comment = listeners[listeners.length - 1];
    expect(comment).toBeDefined();
    expect(addRepliesSpy).not.toHaveBeenCalled();
    await act(async () => {
      comment.update();
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(addRepliesSpy).toHaveBeenCalled();
    expect(addRepliesSpy.mock.calls[addRepliesSpy.mock.calls.length - 1][0]).toEqual(
      expect.objectContaining({ cid: commentCid }),
    );

    (repliesPagesStore as any).getState = repliesPagesGetState;
  });

  test("addCommentToStore preserves live legacy comment instances with event methods", async () => {
    const commentCid = "legacy-live-comment-cid";
    const onSpy = vi.fn();
    const updateSpy = vi.fn().mockResolvedValue(undefined);
    const liveComment = {
      cid: commentCid,
      timestamp: 1,
      communityAddress: "legacy-community-address",
      clients: {},
      on: onSpy,
      once: vi.fn(),
      update: updateSpy,
      removeAllListeners: vi.fn(),
    };
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });

    expect(mockAccount.pkc.createComment).toHaveBeenCalledWith({ cid: commentCid });
    expect(commentsStore.getState().comments[commentCid]).toEqual(
      expect.objectContaining({
        cid: commentCid,
        communityAddress: "legacy-community-address",
      }),
    );
    expect(liveComment.communityAddress).toBe("legacy-community-address");
    expect(onSpy).toHaveBeenCalledTimes(3);
    expect(updateSpy).toHaveBeenCalledTimes(1);

    mockAccount.pkc.createComment = createCommentOrig;
  });

  test("reusing the same live comment object skips duplicate listener registration", async () => {
    const commentCid = "reused-live-comment-cid";
    const pkc = await PkcJsMock();
    const sharedLiveComment = await pkc.createComment({ cid: commentCid });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(sharedLiveComment);

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(listeners).not.toContain(sharedLiveComment);

    await act(async () => {
      await commentsStore.getState().refreshComment(commentCid, mockAccount);
    });

    expect(mockAccount.pkc.createComment).toHaveBeenCalledTimes(2);
    expect(listeners).not.toContain(sharedLiveComment);

    mockAccount.pkc.createComment = createCommentOrig;
  });

  test("missing-comment client update guard returns empty object", async () => {
    const commentCid = "client-update-cid";
    let storedCb: ((...args: any[]) => void) | null = null;

    const utils = await import("../../lib/utils");
    const origClientsOnStateChange = utils.default.clientsOnStateChange;
    (utils.default as any).clientsOnStateChange = (_clients: any, cb: any) => {
      storedCb = () => cb("state", "type", "url");
    };

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });

    expect(storedCb).toBeTruthy();
    commentsStore.setState({ comments: {} });

    storedCb!();

    expect(commentsStore.getState().comments).toEqual({});

    (utils.default as any).clientsOnStateChange = origClientsOnStateChange;
  });

  test("clientsOnStateChange with chainTicker branch", async () => {
    const commentCid = "chain-ticker-cid";
    let storedCb: ((...args: any[]) => void) | null = null;

    const utils = await import("../../lib/utils");
    const origClientsOnStateChange = utils.default.clientsOnStateChange;
    (utils.default as any).clientsOnStateChange = (_clients: any, cb: any) => {
      storedCb = () => cb("state", "type", "url", "ETH");
    };

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });

    expect(storedCb).toBeTruthy();
    commentsStore.setState((state: any) => ({
      comments: {
        ...state.comments,
        [commentCid]: {
          ...state.comments[commentCid],
          clients: { type: {} },
        },
      },
    }));
    storedCb!();
    expect(commentsStore.getState().comments[commentCid]?.clients?.type?.ETH).toBeDefined();

    (utils.default as any).clientsOnStateChange = origClientsOnStateChange;
  });

  test("loadFailed marks a comment whose load failed, through the stop that follows, until a load succeeds", async () => {
    const commentCid = "load-failed-cid";
    const liveComment: any = new EventEmitter();
    liveComment.cid = commentCid;
    liveComment.clients = {};
    liveComment.updatingState = "stopped";
    liveComment.off = liveComment.off.bind(liveComment);
    liveComment.removeAllListeners = liveComment.removeAllListeners.bind(liveComment);
    liveComment.once = liveComment.once.bind(liveComment);
    liveComment.stop = vi.fn().mockImplementation(() => {
      liveComment.updatingState = "stopped";
      liveComment.emit("updatingstatechange", "stopped");
      return Promise.resolve();
    });
    liveComment.update = vi.fn().mockImplementation(() => {
      liveComment.updatingState = "fetching-ipfs";
      liveComment.emit("updatingstatechange", "fetching-ipfs");
      return Promise.resolve();
    });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });
      expect(commentsStore.getState().loadFailed[commentCid]).toBeUndefined();

      // pkc-js reports a non-retriable error, e.g. a CommentIpfs with an invalid signature
      act(() => {
        liveComment.emit("error", Error("invalid signature"));
        liveComment.updatingState = "failed";
        liveComment.emit("updatingstatechange", "failed");
      });
      expect(commentsStore.getState().loadFailed[commentCid]).toBe(true);

      // the store stops the failed one-shot update, which replaces its updatingState
      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(1));
      expect(commentsStore.getState().comments[commentCid].updatingState).toBe("stopped");
      expect(commentsStore.getState().loadFailed[commentCid]).toBe(true);

      // a later load that succeeds ends it
      await act(async () => {
        await commentsStore
          .getState()
          .startCommentAutoUpdate(commentCid, "subscriber", mockAccount);
      });
      expect(commentsStore.getState().loadFailed[commentCid]).toBe(true);
      act(() => {
        liveComment.timestamp = 100;
        liveComment.updatingState = "succeeded";
        liveComment.emit("update", liveComment);
        liveComment.emit("updatingstatechange", "succeeded");
      });
      expect(commentsStore.getState().loadFailed[commentCid]).toBeUndefined();
      await commentsStore.getState().stopCommentAutoUpdate(commentCid, "subscriber");
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("addCommentToStore stops one-shot updates when there are no auto-update subscribers", async () => {
    const commentCid = "one-shot-stop-cid";

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });

    const comment = listeners[listeners.length - 1];
    expect(comment).toBeDefined();

    await new Promise((r) => setTimeout(r, 50));
    expect(comment.updatingState).toBe("stopped");
    expect(listeners).not.toContain(comment);
  });

  test("startCommentAutoUpdate keeps polling until the last subscriber stops", async () => {
    const commentCid = "auto-update-subscribers-cid";

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });

    const oneShotComment = listeners[listeners.length - 1];
    await new Promise((r) => setTimeout(r, 50));
    expect(oneShotComment.updatingState).toBe("stopped");

    await act(async () => {
      await commentsStore.getState().startCommentAutoUpdate(commentCid, "sub-1", mockAccount);
      await commentsStore.getState().startCommentAutoUpdate(commentCid, "sub-2", mockAccount);
    });

    const liveComment = listeners[listeners.length - 1];
    expect(liveComment?.cid).toBe(commentCid);
    await new Promise((r) => setTimeout(r, 50));
    expect(liveComment.updateCalledTimes).toBeGreaterThanOrEqual(1);

    await act(async () => {
      await commentsStore.getState().stopCommentAutoUpdate(commentCid, "sub-1");
    });
    expect(liveComment.updatingState).not.toBe("stopped");

    await act(async () => {
      await commentsStore.getState().stopCommentAutoUpdate(commentCid, "sub-2");
    });
    expect(liveComment.updatingState).toBe("stopped");
    expect(listeners).not.toContain(liveComment);
  });

  test("addCommentToStore keeps a one-shot sparse comment alive until mutable data loads", async () => {
    const commentCid = "one-shot-sparse-followup-cid";
    const liveComment = createSparseComment(commentCid);
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });

      await tlWaitFor(() => expect(liveComment.update).toHaveBeenCalledTimes(2));
      await tlWaitFor(() =>
        expect(commentsStore.getState().comments[commentCid]).toEqual(
          expect.objectContaining({
            content: "sparse body",
            replyCount: 6,
            timestamp: 100,
            updatedAt: 200,
          }),
        ),
      );
      await tlWaitFor(() =>
        expect(commentsStore.getState().comments[commentCid]?.replies?.pages.best.comments).toEqual(
          [{ cid: "reply-1" }],
        ),
      );
      expect(liveComment.stop).toHaveBeenCalledTimes(1);
      expect(listeners).not.toContain(liveComment);
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("addCommentToStore never marks a CID-only entry succeeded before its CommentIpfs is stored", async () => {
    const commentCid = "succeeded-before-comment-ipfs-cid";
    const liveComment = createSparseComment(commentCid);
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);
    const succeededShells: unknown[] = [];
    const unsubscribe = commentsStore.subscribe((state) => {
      const storedComment = state.comments[commentCid];
      if (storedComment?.updatingState === "succeeded" && !storedComment.timestamp) {
        succeededShells.push(storedComment);
      }
    });

    try {
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });

      await tlWaitFor(() =>
        expect(commentsStore.getState().comments[commentCid]).toEqual(
          expect.objectContaining({ content: "sparse body", timestamp: 100, updatedAt: 200 }),
        ),
      );
      expect(succeededShells).toEqual([]);
    } finally {
      unsubscribe();
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("addCommentToStore stops one-shot sparse follow-up when update rejects", async () => {
    const commentCid = "one-shot-sparse-followup-reject-cid";
    const updateError = Error("sparse follow-up failed");
    const liveComment = createSparseComment(commentCid, {
      rejectUpdateCalls: [2],
      updateError,
    });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });

      await tlWaitFor(() => expect(liveComment.update).toHaveBeenCalledTimes(2));
      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(1));
      await tlWaitFor(() =>
        expect(commentsStore.getState().errors[commentCid]?.[0]).toBe(updateError),
      );
      expect(listeners).not.toContain(liveComment);
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("addCommentToStore keeps the opening update pending until an update finds nothing newer", async () => {
    const commentCid = "opening-update-unchanged-cid";
    const liveComment = createUnchangedComment(commentCid, { updatedAt: 100 });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);
    let sawPending = false;
    const unsubscribe = commentsStore.subscribe((state) => {
      if (state.openingUpdatesPending[commentCid]) {
        sawPending = true;
      }
    });

    try {
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });

      await tlWaitFor(() => expect(liveComment.update).toHaveBeenCalledTimes(1));
      await tlWaitFor(() =>
        expect(commentsStore.getState().openingUpdatesPending[commentCid]).toBeUndefined(),
      );
      expect(sawPending).toBe(true);
    } finally {
      unsubscribe();
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("addCommentToStore ends the opening update when comment.update() rejects", async () => {
    const commentCid = "opening-update-reject-cid";
    const subscriberId = "opening-update-reject-subscriber";
    const updateError = Error("opening update failed");
    const liveComment = createSparseComment(commentCid, {
      sparseUpdateCalls: [],
      rejectUpdateCalls: [1, 2],
      updateError,
    });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      // an auto-update subscriber keeps the comment from being stopped, which would also end it
      await act(async () => {
        await Promise.all([
          commentsStore.getState().addCommentToStore(commentCid, mockAccount),
          commentsStore.getState().startCommentAutoUpdate(commentCid, subscriberId, mockAccount),
        ]);
      });

      await tlWaitFor(() => expect(liveComment.update).toHaveBeenCalledTimes(2));
      await tlWaitFor(() =>
        expect(commentsStore.getState().openingUpdatesPending[commentCid]).toBeUndefined(),
      );
      expect(commentsStore.getState().errors[commentCid]).toContain(updateError);
      expect(liveComment.stop).not.toHaveBeenCalled();
    } finally {
      await commentsStore.getState().stopCommentAutoUpdate(commentCid, subscriberId);
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("addCommentToStore ends the opening update when update() joins a loop that already settled", async () => {
    const commentCid = "opening-update-shared-loop-cid";
    const liveComment = createUnchangedComment(commentCid, { updatedAt: 200 });
    liveComment.update = vi.fn().mockImplementation(() => {
      // pkc-js mirrors the loop another instance runs for this CID: here it found nothing newer,
      // and it emits no updatingstatechange until that loop's next poll
      liveComment.updatingState = "waiting-retry";
      liveComment.emit("update", liveComment);
      return Promise.resolve();
    });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });

      await tlWaitFor(() =>
        expect(commentsStore.getState().openingUpdatesPending[commentCid]).toBeUndefined(),
      );
      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(1));
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("addCommentToStore ends the opening update on a newer CommentUpdate, not on other update events", async () => {
    const commentCid = "opening-update-newer-cid";
    const liveComment = createUnchangedComment(commentCid, { updatedAt: 200 });
    liveComment.update = vi.fn().mockImplementation(() => {
      liveComment.updatingState = "fetching-update-ipns";
      liveComment.emit("updatingstatechange", "fetching-update-ipns");
      return Promise.resolve();
    });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });
      expect(commentsStore.getState().openingUpdatesPending[commentCid]).toBe(true);

      // pkc-js also emits "update" for a resolved author name, with the same CommentUpdate
      act(() => {
        liveComment.emit("update", liveComment);
      });
      expect(commentsStore.getState().openingUpdatesPending[commentCid]).toBe(true);

      // a reply's cycle can find a newer CommentUpdate without ever reaching an end state
      act(() => {
        liveComment.updatedAt = 300;
        liveComment.emit("update", liveComment);
      });
      expect(commentsStore.getState().openingUpdatesPending[commentCid]).toBeUndefined();
      expect(commentsStore.getState().comments[commentCid]?.updatedAt).toBe(300);
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("startCommentAutoUpdate continues a sparse IPFS comment update to the mutable comment update", async () => {
    const commentCid = "auto-update-sparse-followup-cid";
    const liveComment = createSparseComment(commentCid);
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await commentsStore.getState().startCommentAutoUpdate(commentCid, "sub-1", mockAccount);
      });

      await tlWaitFor(() => expect(liveComment.update).toHaveBeenCalledTimes(2));
      await tlWaitFor(() =>
        expect(commentsStore.getState().comments[commentCid]).toEqual(
          expect.objectContaining({
            content: "sparse body",
            replyCount: 6,
            timestamp: 100,
            updatedAt: 200,
          }),
        ),
      );
      expect(liveComment.stop).not.toHaveBeenCalled();

      await act(async () => {
        await commentsStore.getState().stopCommentAutoUpdate(commentCid, "sub-1");
      });
      expect(liveComment.stop).toHaveBeenCalledTimes(1);
      expect(listeners).not.toContain(liveComment);
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("refreshComment updates the store once and stops again when auto-update is disabled", async () => {
    const commentCid = "refresh-comment-cid";
    const createCommentOriginal = mockAccount.pkc.createComment.bind(mockAccount.pkc);
    const createdComments: any[] = [];
    mockAccount.pkc.createComment = vi.fn(async (commentData: any) => {
      const comment = await createCommentOriginal(commentData);
      createdComments.push(comment);
      return comment;
    });

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });

    await new Promise((r) => setTimeout(r, 50));
    expect(commentsStore.getState().comments[commentCid]?.upvoteCount).toBe(3);

    await act(async () => {
      await commentsStore.getState().refreshComment(commentCid, mockAccount);
    });

    expect(commentsStore.getState().comments[commentCid]?.upvoteCount).toBe(5);
    expect(createdComments[createdComments.length - 1].updatingState).toBe("stopped");
    expect(listeners).not.toContain(createdComments[createdComments.length - 1]);
    mockAccount.pkc.createComment = createCommentOriginal;
  });

  test("refreshComment resolves after a sparse comment follow-up loads mutable data", async () => {
    const commentCid = "refresh-sparse-followup-cid";
    const liveComment = createSparseComment(commentCid);
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      const refreshedComment = await commentsStore
        .getState()
        .refreshComment(commentCid, mockAccount);

      expect(liveComment.update).toHaveBeenCalledTimes(2);
      expect(refreshedComment).toEqual(
        expect.objectContaining({
          content: "sparse body",
          replyCount: 6,
          timestamp: 100,
          updatedAt: 200,
        }),
      );
      await tlWaitFor(() =>
        expect(commentsStore.getState().comments[commentCid]?.replies?.pages.best.comments).toEqual(
          [{ cid: "reply-1" }],
        ),
      );
      expect(liveComment.stop).toHaveBeenCalledTimes(2);
      expect(listeners).not.toContain(liveComment);
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("refreshComment rejects when sparse follow-up update rejects", async () => {
    const commentCid = "refresh-sparse-followup-reject-cid";
    const updateError = Error("sparse refresh follow-up failed");
    const liveComment = createSparseComment(commentCid, {
      rejectUpdateCalls: [2],
      updateError,
    });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      const refreshPromise = commentsStore.getState().refreshComment(commentCid, mockAccount);
      const refreshTimeout = new Promise<never>((_, reject) => {
        setTimeout(() => reject(Error("refresh timed out")), 100);
      });

      await expect(Promise.race([refreshPromise, refreshTimeout])).rejects.toThrow(
        "sparse refresh follow-up failed",
      );
      await tlWaitFor(() => expect(liveComment.update).toHaveBeenCalledTimes(2));
      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(2));
      await tlWaitFor(() =>
        expect(commentsStore.getState().errors[commentCid]?.[0]).toBe(updateError),
      );
      expect(listeners).not.toContain(liveComment);
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("resetCommentsStore clears pending sparse follow-up bookkeeping", async () => {
    const commentCid = "reset-sparse-followup-cid";
    const pendingComment = createSparseComment(commentCid, { holdMutableUpdate: true });
    const refetchedComment = createSparseComment(commentCid);
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi
      .fn()
      .mockResolvedValueOnce(pendingComment)
      .mockResolvedValueOnce(refetchedComment);

    try {
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });
      await tlWaitFor(() => expect(pendingComment.update).toHaveBeenCalledTimes(2));

      await resetCommentsDatabaseAndStore();

      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });
      await tlWaitFor(() => expect(refetchedComment.update).toHaveBeenCalledTimes(2));
      await tlWaitFor(() =>
        expect(commentsStore.getState().comments[commentCid]).toEqual(
          expect.objectContaining({
            replyCount: 6,
            updatedAt: 200,
          }),
        ),
      );
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("stopCommentAutoUpdate clears pending sparse follow-up bookkeeping", async () => {
    const commentCid = "stop-sparse-followup-cid";
    const pendingComment = createSparseComment(commentCid, { holdMutableUpdate: true });
    const refetchedComment = createSparseComment(commentCid);
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi
      .fn()
      .mockResolvedValueOnce(pendingComment)
      .mockResolvedValueOnce(refetchedComment);

    try {
      await act(async () => {
        await commentsStore.getState().startCommentAutoUpdate(commentCid, "sub-1", mockAccount);
      });
      await tlWaitFor(() => expect(pendingComment.update).toHaveBeenCalledTimes(2));

      await act(async () => {
        await commentsStore.getState().stopCommentAutoUpdate(commentCid, "sub-1");
      });
      expect(pendingComment.stop).toHaveBeenCalledTimes(1);
      expect(listeners).not.toContain(pendingComment);

      await act(async () => {
        await commentsStore.getState().startCommentAutoUpdate(commentCid, "sub-2", mockAccount);
      });
      await tlWaitFor(() => expect(refetchedComment.update).toHaveBeenCalledTimes(2));
      await tlWaitFor(() =>
        expect(commentsStore.getState().comments[commentCid]).toEqual(
          expect.objectContaining({
            replyCount: 6,
            updatedAt: 200,
          }),
        ),
      );

      await act(async () => {
        await commentsStore.getState().stopCommentAutoUpdate(commentCid, "sub-2");
      });
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("refreshComment clears pending sparse follow-up bookkeeping before stopping", async () => {
    const commentCid = "refresh-pending-sparse-followup-cid";
    const liveComment = createSparseComment(commentCid, {
      pendingUpdateCalls: [2],
      sparseUpdateCalls: [1, 3],
    });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });
      await tlWaitFor(() => expect(liveComment.update).toHaveBeenCalledTimes(2));

      const refreshedComment = await commentsStore
        .getState()
        .refreshComment(commentCid, mockAccount);

      expect(liveComment.update).toHaveBeenCalledTimes(4);
      expect(refreshedComment).toEqual(
        expect.objectContaining({
          replyCount: 6,
          updatedAt: 200,
        }),
      );
      expect(liveComment.stop).toHaveBeenCalledTimes(2);
      expect(listeners).not.toContain(liveComment);
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("refreshComment settles with the current comment when the update cycle finds nothing newer", async () => {
    const commentCid = "refresh-unchanged-cid";
    const liveComment = createUnchangedComment(commentCid, { updatedAt: 200 });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      const refreshedComment = await commentsStore
        .getState()
        .refreshComment(commentCid, mockAccount);

      expect(refreshedComment).toEqual(
        expect.objectContaining({ cid: commentCid, replyCount: 2, updatedAt: 200 }),
      );
      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(1));
      expect(listeners).not.toContain(liveComment);
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("refreshComment settles when it attaches to a comment update loop that already settled", async () => {
    const commentCid = "refresh-shared-loop-cid";
    const liveComment = createUnchangedComment(commentCid, { updatedAt: 200 });
    liveComment.update = vi.fn().mockImplementation(() => {
      // pkc-js mirrors the loop another instance already runs for this CID: it takes that
      // loop's latest CommentUpdate and state and emits "update", but no updatingstatechange
      // until the loop's next poll.
      liveComment.updatedAt = 250;
      liveComment.replyCount = 3;
      liveComment.updatingState = "waiting-retry";
      liveComment.emit("update", liveComment);
      return Promise.resolve();
    });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      const refreshedComment = await Promise.race([
        commentsStore.getState().refreshComment(commentCid, mockAccount),
        new Promise((_, reject) =>
          setTimeout(() => reject(Error("refresh waited for the shared loop's next poll")), 1000),
        ),
      ]);

      expect(refreshedComment).toEqual(
        expect.objectContaining({ cid: commentCid, replyCount: 3, updatedAt: 250 }),
      );
      expect(commentsStore.getState().comments[commentCid]?.updatedAt).toBe(250);
      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(1));
      expect(listeners).not.toContain(liveComment);
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("refreshComment settles at once on a comment that auto-update subscribers keep updating", async () => {
    const commentCid = "refresh-auto-updating-cid";
    const liveComment = createUnchangedComment(commentCid, { updatedAt: 200 });
    const startUpdateCycle = liveComment.update;
    liveComment.update = vi.fn().mockImplementation(() => {
      // pkc-js returns from update() without starting a cycle while the comment is updating
      if (liveComment.state === "updating") {
        return Promise.resolve();
      }
      liveComment.state = "updating";
      return startUpdateCycle();
    });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await commentsStore
          .getState()
          .startCommentAutoUpdate(commentCid, "subscriber-1", mockAccount);
      });
      await tlWaitFor(() => expect(liveComment.updatingState).toBe("waiting-retry"));

      const refreshedComment = await Promise.race([
        commentsStore.getState().refreshComment(commentCid, mockAccount),
        new Promise((_, reject) =>
          setTimeout(() => reject(Error("refresh waited for the loop's next poll")), 1000),
        ),
      ]);

      expect(refreshedComment).toEqual(
        expect.objectContaining({ cid: commentCid, updatedAt: 200 }),
      );
      expect(liveComment.update).toHaveBeenCalledTimes(2);
      expect(liveComment.stop).not.toHaveBeenCalled();
      await commentsStore.getState().stopCommentAutoUpdate(commentCid, "subscriber-1");
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("refreshComment settles when an auto-update subscriber comes and goes during the refresh", async () => {
    const commentCid = "refresh-subscriber-leaves-cid";
    const subscriberId = "refresh-subscriber-leaves-subscriber";
    const liveComment = createUnchangedComment(commentCid, { updatedAt: 200 });
    let endUpdateCycle = () => {};
    liveComment.update = vi.fn().mockImplementation(() => {
      // pkc-js returns from update() without starting a cycle while the comment is updating
      if (liveComment.state === "updating") {
        return Promise.resolve();
      }
      liveComment.state = "updating";
      liveComment.updatingState = "fetching-update-ipfs";
      liveComment.emit("updatingstatechange", "fetching-update-ipfs");
      endUpdateCycle = () => {
        if (liveComment.state !== "updating") {
          return;
        }
        liveComment.updatedAt = 300;
        liveComment.updatingState = "succeeded";
        liveComment.emit("update", liveComment);
        liveComment.emit("updatingstatechange", "succeeded");
      };
      return Promise.resolve();
    });
    liveComment.stop = vi.fn().mockImplementation(() => {
      liveComment.state = "stopped";
      liveComment.updatingState = "stopped";
      liveComment.emit("updatingstatechange", "stopped");
      return Promise.resolve();
    });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      const refreshPromise = commentsStore.getState().refreshComment(commentCid, mockAccount);
      await tlWaitFor(() => expect(liveComment.update).toHaveBeenCalledTimes(1));

      // e.g. a link prefetch mounts an auto-updating useComment and unmounts again
      await act(async () => {
        await commentsStore
          .getState()
          .startCommentAutoUpdate(commentCid, subscriberId, mockAccount);
        await commentsStore.getState().stopCommentAutoUpdate(commentCid, subscriberId);
      });

      act(() => endUpdateCycle());
      const refreshedComment = await Promise.race([
        refreshPromise,
        new Promise((_, reject) => setTimeout(() => reject(Error("refresh never settled")), 1000)),
      ]);

      expect(refreshedComment).toEqual(
        expect.objectContaining({ cid: commentCid, updatedAt: 300 }),
      );
      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(1));
      expect(listeners).not.toContain(liveComment);
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("refreshComment settles when an auto-update subscriber comes and goes during its own stop", async () => {
    const commentCid = "refresh-subscriber-during-own-stop-cid";
    const subscriberId = "refresh-subscriber-during-own-stop-subscriber";
    const { liveComment, finishStop, finishStops, endCycle } = createStoppingComment(commentCid);
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      // the update requested on open keeps the comment updating, so the refresh stops it first
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });
      const refreshPromise = commentsStore.getState().refreshComment(commentCid, mockAccount);
      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(1));

      // e.g. a link prefetch mounts an auto-updating useComment and unmounts again
      const startPromise = commentsStore
        .getState()
        .startCommentAutoUpdate(commentCid, subscriberId, mockAccount);
      const stopPromise = commentsStore.getState().stopCommentAutoUpdate(commentCid, subscriberId);
      await new Promise((r) => setTimeout(r, 10));

      finishStop();
      await new Promise((r) => setTimeout(r, 10));
      finishStops();
      await act(async () => {
        await Promise.all([startPromise, stopPromise]);
      });
      act(() => endCycle());

      expect(await refreshSettles(refreshPromise)).toEqual(
        expect.objectContaining({ cid: commentCid, updatedAt: 300 }),
      );
      // the subscriber's stop waited for the refresh, which then stopped the comment once
      await tlWaitFor(() => expect(listeners).not.toContain(liveComment));
      expect(liveComment.stop).toHaveBeenCalledTimes(2);
    } finally {
      finishStops();
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("refreshComment settles and stops the comment at its next retry once its last auto-update subscriber leaves", async () => {
    const commentCid = "refresh-outlives-subscriber-cid";
    const subscriberId = "refresh-outlives-subscriber";
    // no CommentUpdate loads, e.g. a reply its community never included
    const liveComment = createUnchangedComment(commentCid);
    liveComment.update = vi.fn().mockImplementation(() => {
      // pkc-js returns from update() without starting a cycle while the comment is updating
      if (liveComment.state === "updating") {
        return Promise.resolve();
      }
      liveComment.state = "updating";
      liveComment.updatingState = "fetching-update-ipfs";
      liveComment.emit("updatingstatechange", "fetching-update-ipfs");
      return Promise.resolve();
    });
    liveComment.stop = vi.fn().mockImplementation(() => {
      liveComment.state = "stopped";
      liveComment.updatingState = "stopped";
      return Promise.resolve();
    });
    const endUpdateCycleWithNothingNewer = () =>
      act(() => {
        liveComment.updatingState = "waiting-retry";
        liveComment.emit("updatingstatechange", "waiting-retry");
      });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await commentsStore
          .getState()
          .startCommentAutoUpdate(commentCid, subscriberId, mockAccount);
      });
      const refreshPromise = commentsStore.getState().refreshComment(commentCid, mockAccount);
      await tlWaitFor(() => expect(liveComment.update).toHaveBeenCalledTimes(2));

      // the hook that called refresh() unmounts
      await act(async () => {
        await commentsStore.getState().stopCommentAutoUpdate(commentCid, subscriberId);
      });
      expect(liveComment.stop).not.toHaveBeenCalled();

      // the refresh's cycle cannot end without a CommentUpdate, so it ends at the next retry
      endUpdateCycleWithNothingNewer();
      expect(await refreshSettles(refreshPromise)).toEqual(
        expect.objectContaining({ cid: commentCid, timestamp: 100 }),
      );
      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(1));
      expect(listeners).not.toContain(liveComment);
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("refreshComment keeps waiting through waiting-retry until the first CommentUpdate loads", async () => {
    const commentCid = "refresh-first-update-cid";
    const liveComment = createUnchangedComment(commentCid);
    liveComment.update = vi.fn().mockImplementation(() => {
      liveComment.emit("updatingstatechange", "waiting-retry");
      setTimeout(() => {
        liveComment.updatedAt = 300;
        liveComment.emit("update", liveComment);
        liveComment.emit("updatingstatechange", "succeeded");
      }, 0);
      return Promise.resolve();
    });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      const refreshedComment = await commentsStore
        .getState()
        .refreshComment(commentCid, mockAccount);

      expect(refreshedComment).toEqual(expect.objectContaining({ updatedAt: 300 }));
      expect(liveComment.update).toHaveBeenCalledTimes(1);
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("addCommentToStore stops a one-shot update that finds nothing newer", async () => {
    const commentCid = "one-shot-unchanged-cid";
    const liveComment = createUnchangedComment(commentCid, { updatedAt: 200 });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });

      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(1));
      expect(listeners).not.toContain(liveComment);
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("addCommentToStore keeps retrying a one-shot update after a retriable fetch error", async () => {
    const commentCid = "one-shot-retry-after-error-cid";
    const liveComment = createUnchangedComment(commentCid, { updatedAt: 200 });
    liveComment.update = vi.fn().mockImplementation(() => {
      liveComment.emit("updatingstatechange", "fetching-update-ipfs");
      setTimeout(() => {
        // pkc-js emits the retriable error before entering waiting-retry
        liveComment.emit("error", new Error("gateway timeout"));
        liveComment.emit("updatingstatechange", "waiting-retry");
        setTimeout(() => {
          liveComment.emit("updatingstatechange", "fetching-update-ipfs");
          liveComment.updatedAt = 300;
          liveComment.emit("update", liveComment);
          liveComment.emit("updatingstatechange", "succeeded");
        }, 10);
      }, 0);
      return Promise.resolve();
    });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });
      await new Promise((r) => setTimeout(r, 5));
      expect(liveComment.stop).not.toHaveBeenCalled();

      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(1));
      await tlWaitFor(() =>
        expect(commentsStore.getState().comments[commentCid]?.updatedAt).toBe(300),
      );
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  // Mirrors a pkc-js update loop that keeps failing, e.g. while the community is unreachable:
  // each failUpdateCycle() ends a cycle with a retriable error, then "waiting-retry".
  const createFailingUpdateComment = (commentCid: string) => {
    const liveComment = createUnchangedComment(commentCid);
    liveComment.update = vi.fn().mockImplementation(() => {
      liveComment.updatingState = "fetching-update-ipfs";
      liveComment.emit("updatingstatechange", "fetching-update-ipfs");
      return Promise.resolve();
    });
    const failUpdateCycle = () =>
      act(() => {
        liveComment.emit("error", new Error("gateway timeout"));
        liveComment.updatingState = "waiting-retry";
        liveComment.emit("updatingstatechange", "waiting-retry");
      });
    return { liveComment, failUpdateCycle };
  };

  test("a failing one-shot update that no hook used keeps retrying until its CommentUpdate loads", async () => {
    // e.g. useAuthorComments, whose store calls addCommentToStore without a hook
    const commentCid = "failing-one-shot-update-no-hook-cid";
    const { liveComment, failUpdateCycle } = createFailingUpdateComment(commentCid);
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      // a frozen hook that left before this fetch began, e.g. after its own fetch failed
      commentsStore.getState().addOpeningUpdateWaiter(commentCid, "earlier-frozen-hook");
      commentsStore.getState().removeOpeningUpdateWaiter(commentCid, "earlier-frozen-hook");

      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });
      failUpdateCycle();
      failUpdateCycle();
      failUpdateCycle();
      expect(liveComment.stop).not.toHaveBeenCalled();
      expect(commentsStore.getState().openingUpdatesPending[commentCid]).toBe(true);

      act(() => {
        liveComment.updatedAt = 300;
        liveComment.emit("update", liveComment);
        liveComment.updatingState = "succeeded";
        liveComment.emit("updatingstatechange", "succeeded");
      });
      await tlWaitFor(() =>
        expect(commentsStore.getState().comments[commentCid]?.updatedAt).toBe(300),
      );
      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(1));
      expect(commentsStore.getState().openingUpdatesPending[commentCid]).toBeUndefined();
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("a failing update requested on open stops at its next retry once its last auto-update subscriber leaves", async () => {
    const commentCid = "failing-opening-update-subscriber-leaves-cid";
    const subscriberId = "failing-opening-update-subscriber";
    const { liveComment, failUpdateCycle } = createFailingUpdateComment(commentCid);
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await Promise.all([
          commentsStore.getState().addCommentToStore(commentCid, mockAccount),
          commentsStore.getState().startCommentAutoUpdate(commentCid, subscriberId, mockAccount),
        ]);
      });
      failUpdateCycle();
      expect(liveComment.stop).not.toHaveBeenCalled();

      // the stop waits for the update requested on open to end
      await act(async () => {
        await commentsStore.getState().stopCommentAutoUpdate(commentCid, subscriberId);
      });
      expect(liveComment.stop).not.toHaveBeenCalled();

      // nothing waits for it anymore, so it stops instead of retrying for the rest of the session
      failUpdateCycle();
      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(1));
      expect(commentsStore.getState().openingUpdatesPending[commentCid]).toBeUndefined();
      expect(listeners).not.toContain(liveComment);
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("a failing one-shot update stops at its next retry once no hook waits for it", async () => {
    const commentCid = "failing-one-shot-update-waiter-leaves-cid";
    const waiterId = "failing-one-shot-update-frozen-hook";
    const { liveComment, failUpdateCycle } = createFailingUpdateComment(commentCid);
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      commentsStore.getState().addOpeningUpdateWaiter(commentCid, waiterId);
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });
      failUpdateCycle();
      failUpdateCycle();
      expect(liveComment.stop).not.toHaveBeenCalled();
      expect(commentsStore.getState().openingUpdatesPending[commentCid]).toBe(true);

      commentsStore.getState().removeOpeningUpdateWaiter(commentCid, waiterId);
      failUpdateCycle();
      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(1));
      expect(commentsStore.getState().openingUpdatesPending[commentCid]).toBeUndefined();
      expect(listeners).not.toContain(liveComment);
    } finally {
      commentsStore.getState().removeOpeningUpdateWaiter(commentCid, waiterId);
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("startCommentAutoUpdate keeps a comment updating after an unchanged cycle", async () => {
    const commentCid = "auto-update-unchanged-cid";
    const liveComment = createUnchangedComment(commentCid, { updatedAt: 200 });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await commentsStore
          .getState()
          .startCommentAutoUpdate(commentCid, "subscriber-1", mockAccount);
      });
      await new Promise((r) => setTimeout(r, 20));

      expect(liveComment.updatingState).toBe("waiting-retry");
      expect(liveComment.stop).not.toHaveBeenCalled();
      await commentsStore.getState().stopCommentAutoUpdate(commentCid, "subscriber-1");
    } finally {
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("refreshComment cleans up legacy listeners and rejects on comment error", async () => {
    const commentCid = "legacy-refresh-error-cid";
    const legacyComment: any = new EventEmitter();
    legacyComment.cid = commentCid;
    legacyComment.clients = {};
    legacyComment.timestamp = 1;
    legacyComment.removeAllListeners = legacyComment.removeAllListeners.bind(legacyComment);
    legacyComment.stop = vi.fn().mockResolvedValue(undefined);
    legacyComment.update = vi.fn().mockImplementation(() => {
      legacyComment.emit("error", new Error("legacy refresh failed"));
      return Promise.resolve();
    });
    legacyComment.off = undefined;

    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(legacyComment);

    await expect(commentsStore.getState().refreshComment(commentCid, mockAccount)).rejects.toThrow(
      "legacy refresh failed",
    );

    mockAccount.pkc.createComment = createCommentOrig;
  });

  test("refreshComment rejects with fallback failed-update error when no error event is emitted", async () => {
    const commentCid = "refresh-failed-state-cid";
    const failedComment: any = new EventEmitter();
    failedComment.cid = commentCid;
    failedComment.clients = {};
    failedComment.timestamp = 1;
    failedComment.removeAllListeners = failedComment.removeAllListeners.bind(failedComment);
    failedComment.stop = vi.fn().mockResolvedValue(undefined);
    failedComment.update = vi.fn().mockImplementation(() => {
      failedComment.emit("updatingstatechange", "failed");
      return Promise.resolve();
    });
    failedComment.off = undefined;

    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(failedComment);

    await expect(commentsStore.getState().refreshComment(commentCid, mockAccount)).rejects.toThrow(
      "comment update failed",
    );

    mockAccount.pkc.createComment = createCommentOrig;
  });

  test("stopCommentAutoUpdate swallows comment.stop errors", async () => {
    const commentCid = "stop-error-cid";
    const stopError = new Error("stop failed");
    const legacyComment: any = {
      cid: commentCid,
      timestamp: 1,
      clients: {},
      on: vi.fn(),
      once: vi.fn(),
      update: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn().mockRejectedValue(stopError),
      removeAllListeners: vi.fn(),
    };

    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(legacyComment);

    await act(async () => {
      await commentsStore.getState().startCommentAutoUpdate(commentCid, "sub-1", mockAccount);
      await commentsStore.getState().stopCommentAutoUpdate(commentCid, "sub-1");
    });

    expect(legacyComment.stop).toHaveBeenCalled();
    mockAccount.pkc.createComment = createCommentOrig;
  });

  test("startCommentAutoUpdate stops a late live comment when its subscriber already unsubscribed", async () => {
    const commentCid = "late-start-stop-cid";
    let resolveCreate!: (comment: any) => void;
    const liveComment: any = new EventEmitter();
    liveComment.cid = commentCid;
    liveComment.timestamp = 1;
    liveComment.clients = {};
    liveComment.off = liveComment.off.bind(liveComment);
    liveComment.removeAllListeners = liveComment.removeAllListeners.bind(liveComment);
    liveComment.once = liveComment.once.bind(liveComment);
    liveComment.stop = vi.fn().mockResolvedValue(undefined);
    liveComment.update = vi.fn().mockResolvedValue(undefined);

    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    );

    const startPromise = commentsStore
      .getState()
      .startCommentAutoUpdate(commentCid, "sub-1", mockAccount);
    await new Promise((r) => setTimeout(r, 0));

    const stopPromise = commentsStore.getState().stopCommentAutoUpdate(commentCid, "sub-1");
    await new Promise((r) => setTimeout(r, 0));

    resolveCreate(liveComment);
    await act(async () => {
      await Promise.all([startPromise, stopPromise]);
    });

    expect(liveComment.stop).toHaveBeenCalledTimes(1);
    expect(liveComment.update).not.toHaveBeenCalled();
    expect(listeners).not.toContain(liveComment);
    mockAccount.pkc.createComment = createCommentOrig;
  });

  test("stopCommentAutoUpdate keeps a re-subscribed live comment until the new subscriber stops", async () => {
    const commentCid = "stop-race-cid";
    let resolveFirstStop!: () => void;
    const liveComment: any = new EventEmitter();
    liveComment.cid = commentCid;
    liveComment.timestamp = 1;
    liveComment.clients = {};
    liveComment.off = liveComment.off.bind(liveComment);
    liveComment.removeAllListeners = liveComment.removeAllListeners.bind(liveComment);
    liveComment.once = liveComment.once.bind(liveComment);
    liveComment.stop = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveFirstStop = resolve;
          }),
      )
      .mockResolvedValue(undefined);
    liveComment.update = vi.fn().mockResolvedValue(undefined);

    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    await act(async () => {
      await commentsStore.getState().startCommentAutoUpdate(commentCid, "sub-1", mockAccount);
    });

    const firstStopPromise = commentsStore.getState().stopCommentAutoUpdate(commentCid, "sub-1");
    await new Promise((r) => setTimeout(r, 0));

    // the new subscriber's start waits for the stop in progress
    const secondStartPromise = commentsStore
      .getState()
      .startCommentAutoUpdate(commentCid, "sub-2", mockAccount);
    await new Promise((r) => setTimeout(r, 0));

    resolveFirstStop();
    await act(async () => {
      await Promise.all([firstStopPromise, secondStartPromise]);
    });
    expect(listeners).toContain(liveComment);

    await act(async () => {
      await commentsStore.getState().stopCommentAutoUpdate(commentCid, "sub-2");
    });

    expect(liveComment.stop).toHaveBeenCalledTimes(2);
    expect(listeners).not.toContain(liveComment);
    mockAccount.pkc.createComment = createCommentOrig;
  });

  test("startCommentAutoUpdate restarts a comment whose stop is in progress once the stop ends", async () => {
    const commentCid = "restart-during-stop-cid";
    // Mirrors pkc-js: stop() marks the comment stopped, then tears down the shared update loop.
    // update() in between joins the loop being torn down, and afterwards the comment, still
    // marked updating, ignores update() and never updates again.
    let finishStop!: () => void;
    const stopTeardown = new Promise<void>((resolve) => {
      finishStop = resolve;
    });
    const liveComment: any = new EventEmitter();
    liveComment.cid = commentCid;
    liveComment.timestamp = 1;
    liveComment.clients = {};
    liveComment.state = "stopped";
    liveComment.off = liveComment.off.bind(liveComment);
    liveComment.removeAllListeners = liveComment.removeAllListeners.bind(liveComment);
    liveComment.once = liveComment.once.bind(liveComment);
    let stopInProgress = false;
    let updateLoopRunning = false;
    liveComment.update = vi.fn().mockImplementation(async () => {
      if (liveComment.state === "updating") {
        return;
      }
      liveComment.state = "updating";
      updateLoopRunning = !stopInProgress;
    });
    liveComment.stop = vi.fn().mockImplementation(async () => {
      liveComment.state = "stopped";
      stopInProgress = true;
      await stopTeardown;
      stopInProgress = false;
      updateLoopRunning = false;
    });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await commentsStore.getState().startCommentAutoUpdate(commentCid, "sub-1", mockAccount);
      });
      expect(updateLoopRunning).toBe(true);

      // e.g. useComment re-running its auto-update effect: cleanup, then start, in one tick
      const stopPromise = commentsStore.getState().stopCommentAutoUpdate(commentCid, "sub-1");
      const startPromise = commentsStore
        .getState()
        .startCommentAutoUpdate(commentCid, "sub-2", mockAccount);
      await new Promise((r) => setTimeout(r, 0));

      finishStop();
      await act(async () => {
        await Promise.all([stopPromise, startPromise]);
      });

      expect(updateLoopRunning).toBe(true);
      expect(liveComment.update).toHaveBeenCalledTimes(2);
    } finally {
      finishStop();
      await commentsStore.getState().stopCommentAutoUpdate(commentCid, "sub-2");
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("refreshComment waits for a stop that begins during its own stop before updating", async () => {
    const commentCid = "refresh-stop-during-own-stop-cid";
    const { liveComment, finishStop, finishStops, endCycle } = createStoppingComment(commentCid);
    let failOpeningUpdate!: (error: Error) => void;
    liveComment.update.mockImplementationOnce(() => {
      liveComment.state = "updating";
      liveComment.updatingState = "fetching-update-ipfs";
      return new Promise<void>((_, reject) => {
        failOpeningUpdate = reject;
      });
    });
    const createCommentOrig = mockAccount.pkc.createComment;
    mockAccount.pkc.createComment = vi.fn().mockResolvedValue(liveComment);

    try {
      await act(async () => {
        await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
      });
      const refreshPromise = commentsStore.getState().refreshComment(commentCid, mockAccount);
      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(1));

      // the update requested on open fails while the refresh stops the comment, and its
      // one-shot update ends with a second stop
      await act(async () => {
        failOpeningUpdate(Error("update failed"));
      });
      await tlWaitFor(() => expect(liveComment.stop).toHaveBeenCalledTimes(2));

      finishStop();
      await new Promise((r) => setTimeout(r, 10));
      finishStops();
      await tlWaitFor(() => expect(liveComment.update).toHaveBeenCalledTimes(2));
      act(() => endCycle());

      expect(await refreshSettles(refreshPromise)).toEqual(
        expect.objectContaining({ cid: commentCid, updatedAt: 300 }),
      );
    } finally {
      finishStops();
      mockAccount.pkc.createComment = createCommentOrig;
    }
  });

  test("resetCommentsStore clears in-flight live comment promises", async () => {
    const commentCid = "reset-live-comment-promise-cid";
    const createCommentOrig = mockAccount.pkc.createComment.bind(mockAccount.pkc);
    mockAccount.pkc.createComment = vi
      .fn()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockImplementation((commentData: any) => createCommentOrig(commentData));

    void commentsStore.getState().startCommentAutoUpdate(commentCid, "sub-1", mockAccount);
    await new Promise((r) => setTimeout(r, 0));

    await resetCommentsStore();

    await act(async () => {
      await commentsStore.getState().addCommentToStore(commentCid, mockAccount);
    });

    expect(commentsStore.getState().comments[commentCid]).toBeDefined();
    mockAccount.pkc.createComment = createCommentOrig;
  });
});
