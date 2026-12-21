import { EventEmitter } from "node:events";
import { act, cleanup, renderHook } from "@testing-library/react";
import { setPkcJs, useAccountComment, useAccountComments, usePublishComment } from "../..";
import PkcJsMock from "../../lib/pkc-js/pkc-js-mock";
import store, {
  resetAccountsDatabaseAndStore,
  resetAccountsStore,
} from "../../stores/accounts/accounts-store";
import database from "../../stores/accounts/accounts-database";
import commentsStore from "../../stores/comments";
import { resetPublications } from "../../stores/accounts/publish-with-recovery";
import { getAccountCommentsIndex } from "../../stores/accounts/utils";

const options = { communityAddress: "music.bso", content: "draft" };
const publish = vi.fn();
let id: string;
const history = () => store.getState().accountsComments[id];
const disk = () => database.getAccountComments(id);
const publication = (input: any) =>
  Object.assign(new EventEmitter(), {
    ...input,
    author: { ...input.author, publicKey: "author" },
    clients: {},
    state: "publishing",
    publishingState: "waiting-challenge",
    async publish() {
      publish(this);
    },
    async stop() {},
    async publishChallengeAnswers() {},
  });
const create = vi.fn(async (input: any) => publication(input));

beforeAll(() => setPkcJs(PkcJsMock));
beforeEach(async () => {
  await resetAccountsDatabaseAndStore();
  id = store.getState().activeAccountId!;
  vi.spyOn(store.getState().accounts[id].pkc, "createComment").mockImplementation(create);
});
afterEach(() => {
  cleanup();
  resetPublications();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function seed(...contents: string[]) {
  for (const content of contents) {
    await database.addAccountComment(id, {
      ...options,
      content,
      timestamp: 1000,
      author: { publicKey: "author" },
      state: "stopped",
      publishingState: "failed",
    });
  }
  const rows = await disk();
  store.setState({
    accountsComments: { [id]: rows },
    accountsCommentsIndexes: { [id]: getAccountCommentsIndex(rows) },
  });
  return rows;
}

test("a retry claims only its failed twin, once across remounts and reloads", async () => {
  const [first, second] = await seed("draft", "draft");
  expect(first.publishAttemptId).toBeTypeOf("string");
  expect(second.publishAttemptId).not.toBe(first.publishAttemptId);
  const firstMount = renderHook(() => ({
    ...usePublishComment(options),
    row: useAccountComment({ commentIndex: 1 }),
  }));
  const target = firstMount.result.current.row;
  let started!: Promise<void>;
  act(() => {
    started = firstMount.result.current.retryFailedComment(target);
  });
  firstMount.unmount();
  const next = renderHook(() => usePublishComment(options));
  await act(async () => {
    await Promise.all([started, next.result.current.retryFailedComment(target)]);
  });
  expect(publish).toHaveBeenCalledTimes(1);
  expect(create.mock.calls[0][0]).not.toHaveProperty("publishAttemptId");
  const stored = await disk();
  expect(stored).toHaveLength(2);
  expect(stored[0]).toEqual(first);
  expect(stored[1].publishAttemptId).not.toBe(second.publishAttemptId);
  expect(stored[1].publishingState).toBeUndefined();
  next.unmount();
  await resetAccountsStore();
  const stale = renderHook(() => usePublishComment(options));
  await act(async () => {
    await stale.result.current.retryFailedComment(target);
  });
  expect(stale.result.current.error).toBeDefined();
  expect(await disk()).toEqual(stored);
  expect(publish).toHaveBeenCalledTimes(1);
});

test.each(["creation", "storage"])(
  "a %s rejection keeps the failed draft without handing off a pending row",
  async (failure) => {
    const rows = await seed("draft");
    const error = new Error("cannot prepare");
    if (failure === "creation") create.mockRejectedValueOnce(error);
    else vi.spyOn(database, "addAccountComment").mockRejectedValueOnce(error);
    const onPendingComment = vi.fn();
    const hook = renderHook(() => usePublishComment({ ...options, onPendingComment }));
    await act(async () => {
      await hook.result.current.retryFailedComment(rows[0]);
    });
    expect(hook.result.current.error).toBe(error);
    expect(onPendingComment).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(history()).toEqual(rows);
    expect(await disk()).toEqual(rows);
  },
);

test("a shifted retry updates its own row even after another tab compacts the history", async () => {
  const [earlier, failed, sibling] = await seed("earlier", "draft", "sibling");
  const hook = renderHook(() => usePublishComment(options));
  await database.deleteAccountComment(id, 0, earlier);
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
  });
  expect(publish).toHaveBeenCalledTimes(1);
  const active = publish.mock.calls[0][0];
  await act(async () => {
    active.state = "stopped";
    active.publishingState = "failed";
    active.emit("error", new Error("rejected"));
    await disk();
  });
  const rows = await disk();
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ ...options, publishingState: "failed" });
  expect(rows[0].publishAttemptId).not.toBe(failed.publishAttemptId);
  expect(rows[1]).toEqual({ ...sibling, index: 1 });
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
  });
  expect(publish).toHaveBeenCalledTimes(1);
});

test.each(["switch", "rename", "remove"])(
  "a %s during creation cannot redirect a retry",
  async (change) => {
    const [target] = await seed("draft");
    const { accountsActions, accounts } = store.getState();
    const original = accounts[id];
    const ready = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    create.mockImplementationOnce(async (input) => {
      ready.resolve();
      await resume.promise;
      return publication(input);
    });
    const hook = renderHook(() => usePublishComment({ ...options, accountName: original.name }));
    await act(async () => {
      const started = hook.result.current.retryFailedComment(target);
      await ready.promise;
      await accountsActions.createAccount("other");
      await accountsActions.setActiveAccount("other");
      if (change === "rename") await accountsActions.setAccount({ ...original, name: "renamed" });
      if (change === "remove") await accountsActions.deleteAccount(original.name);
      resume.resolve();
      await started;
    });
    const other = store.getState().activeAccountId!;
    expect(other).not.toBe(id);
    expect(await database.getAccountComments(other)).toHaveLength(0);
    if (change === "remove") {
      expect(publish).not.toHaveBeenCalled();
      expect(await disk()).toHaveLength(0);
    } else {
      expect(publish).toHaveBeenCalledTimes(1);
      expect((await disk())[0].publishAttemptId).not.toBe(target.publishAttemptId);
    }
  },
);

test("abandon before the pending handoff keeps a retryable draft with a new identity", async () => {
  const [failed] = await seed("draft");
  const onPendingComment = vi.fn();
  const hook = renderHook(() => usePublishComment({ ...options, onPendingComment }));
  await act(async () => {
    await Promise.all([
      hook.result.current.retryFailedComment(failed),
      hook.result.current.abandonPublish(),
    ]);
  });
  expect(onPendingComment).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
  const [after] = await disk();
  expect(after).toMatchObject({ ...options, publishingState: "failed" });
  expect(after.publishAttemptId).not.toBe(failed.publishAttemptId);
  await act(async () => {
    await hook.result.current.retryFailedComment(after);
  });
  expect(publish).toHaveBeenCalledTimes(1);
});

test("a duplicate click does not steal cancellation, and late events cannot revive a stopped retry", async () => {
  const [failed] = await seed("draft");
  const onChallengeVerification = vi.fn();
  const onChallenge = vi.fn();
  const hook = renderHook(() =>
    usePublishComment({ ...options, onChallenge, onChallengeVerification }),
  );
  await act(async () => {
    await Promise.all([
      hook.result.current.retryFailedComment(failed),
      hook.result.current.retryFailedComment(failed),
    ]);
    await hook.result.current.abandonPublish();
  });
  expect(publish).toHaveBeenCalledTimes(1);
  const active = publish.mock.calls[0][0];
  active.emit("challenge", {});
  active.emit("challengeverification", { challengeSuccess: true, commentUpdate: { cid: "late" } });
  active.emit("error", new Error("late"));
  expect(onChallenge).not.toHaveBeenCalled();
  expect(onChallengeVerification).not.toHaveBeenCalled();
  const [after] = await disk();
  expect(after).toMatchObject({ ...options, publishingState: "unconfirmed" });
  expect(after.cid).toBeUndefined();
  await act(async () => {
    await hook.result.current.retryFailedComment(after);
  });
  expect(publish).toHaveBeenCalledTimes(1);
});

test("an ambiguous timeout leaves the draft unconfirmed without replaying its signed message", async () => {
  const [failed] = await seed("draft");
  const hook = renderHook(() => usePublishComment(options));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
    const active = publish.mock.calls[0][0];
    active.raw = { pubsubMessageToPublish: { signature: "signed" } };
    active.state = "stopped";
    active.publishingState = "failed";
    active.emit(
      "error",
      Object.assign(new Error("timed out"), {
        code: "ERR_PUBSUB_DID_NOT_RECEIVE_RESPONSE_AFTER_PUBLISHING_CHALLENGE_REQUEST",
      }),
    );
    await disk();
  });
  expect(publish).toHaveBeenCalledTimes(1);
  expect((await disk())[0].publishingState).toBe("unconfirmed");
  expect(hook.result.current.state).toBe("unconfirmed");
});

test("a late CID lookup for the original attempt cannot overwrite a new claim", async () => {
  const [failed] = await seed("draft");
  const hook = renderHook(() => usePublishComment(options));
  const original = database.addAccountComment;
  const resume = Promise.withResolvers<void>();
  vi.spyOn(database, "addAccountComment").mockImplementationOnce(async (...args) => {
    await resume.promise;
    return original(...args);
  });
  const oldCid = store
    .getState()
    .accountsActionsInternal.addCidToAccountComment({ ...failed, cid: "late" });
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
    resume.resolve();
    await oldCid;
  });
  expect(publish).toHaveBeenCalledTimes(1);
  expect(history()[0].cid).toBeUndefined();
  expect((await disk())[0].cid).toBeUndefined();
});

test("an old failed snapshot cannot claim a now-published row or an identical survivor", async () => {
  const [failed, twin] = await seed("draft", "draft");
  await database.deleteAccountComment(id, 0, failed);
  const hook = renderHook(() => usePublishComment(options));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
  });
  expect((await disk())[0]).toEqual({ ...twin, index: 0 });
  await database.addAccountComment(id, { ...twin, cid: "already" }, 0);
  await act(async () => {
    await hook.result.current.retryFailedComment(twin);
  });
  expect((await disk())[0].cid).toBe("already");
  expect(publish).not.toHaveBeenCalled();
});

test.each([
  ["gallery", [{ url: "https://example.org/pic.png", htmlTagName: "img" }]],
  ["nsfw", true],
  ["spoiler", true],
  ["flairs", [{ text: "warning" }]],
])("retry options cannot drop %s", async (key, value) => {
  const [row] = await seed("draft");
  const original = { ...row, [key as string]: value };
  await database.addAccountComment(id, original, 0);
  store.setState({ accountsComments: { [id]: [original] } });
  const hook = renderHook(() => usePublishComment(options));
  await act(async () => {
    await hook.result.current.retryFailedComment(original);
  });
  expect(publish).not.toHaveBeenCalled();
  expect((await disk())[0]).toEqual(original);
});

test("a lost commit after acceptance leaves a single draft and no implicit resend on reload", async () => {
  const [failed] = await seed("draft");
  const hook = renderHook(() => usePublishComment(options));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
  });
  vi.spyOn(database, "addAccountComment").mockRejectedValueOnce(new Error("write failed"));
  const active = publish.mock.calls[0][0];
  active.cid = "sent";
  await act(async () => {
    active.emit("challengeverification", {
      challengeSuccess: true,
      commentUpdate: { cid: "sent" },
    });
    await disk();
  });
  expect(history()[0].publishingState).toBe("already-published");
  hook.unmount();
  await resetAccountsStore();
  expect(history()).toHaveLength(1);
  expect(history()[0].content).toBe("draft");
  expect(history()[0].publishingState).not.toBe("failed");
  const next = renderHook(() => usePublishComment(options));
  await act(async () => {
    await next.result.current.retryFailedComment(history()[0]);
  });
  expect(publish).toHaveBeenCalledTimes(1);
});

test("abandoning a rejected preparation does not strand the original failed attempt", async () => {
  const [failed] = await seed("draft");
  const ready = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  create.mockImplementationOnce(async () => {
    ready.resolve();
    await resume.promise;
    throw new Error("creation failed");
  });
  const hook = renderHook(() => usePublishComment(options));
  await act(async () => {
    const first = hook.result.current.retryFailedComment(failed);
    await ready.promise;
    const stopped = hook.result.current.abandonPublish();
    resume.resolve();
    await Promise.all([first, stopped]);
    expect(await disk()).toEqual([failed]);
    await hook.result.current.retryFailedComment(failed);
  });
  expect(publish).toHaveBeenCalledTimes(1);
});

test("the same attempt cannot be resent after a failed terminal save and a reload", async () => {
  const [failed] = await seed("draft");
  const hook = renderHook(() => usePublishComment(options));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
    vi.spyOn(database, "addAccountComment").mockRejectedValueOnce(Error("failed state lost"));
    const active = publish.mock.calls[0][0];
    active.state = "stopped";
    active.publishingState = "failed";
    active.emit("error", new Error("rejected"));
    await disk();
    await hook.result.current.retryFailedComment(history()[0]);
  });
  hook.unmount();
  await resetAccountsStore();
  const next = renderHook(() => usePublishComment(options));
  await act(async () => {
    await next.result.current.retryFailedComment(history()[0]);
  });
  expect(publish).toHaveBeenCalledTimes(1);
  expect(await disk()).toHaveLength(1);
});

test("a second failed generation ignores late errors from its predecessor", async () => {
  const [failed] = await seed("draft");
  const hook = renderHook(() => usePublishComment(options));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
    const active = publish.mock.calls[0][0];
    active.state = "stopped";
    active.publishingState = "failed";
    active.emit("error", new Error("rejected"));
    await disk();
    await hook.result.current.retryFailedComment(history()[0]);
    active.emit("error", new Error("late"));
    await disk();
  });
  expect(publish).toHaveBeenCalledTimes(2);
  expect((await disk())[0].publishingState).toBeUndefined();
  expect(history()[0].error).toBeUndefined();
});

test("deleting a pending row while its CID is saved still deletes it on disk", async () => {
  const hook = renderHook(() => usePublishComment(options));
  await act(async () => {
    await hook.result.current.publishComment();
  });
  const original = database.addAccountComment;
  const saved = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  vi.spyOn(database, "addAccountComment").mockImplementationOnce(async (...args) => {
    const result = await original(...args);
    saved.resolve();
    await resume.promise;
    return result;
  });
  await act(async () => {
    const active = publish.mock.calls[0][0];
    active.cid = "sent";
    active.emit("challengeverification", {
      challengeSuccess: true,
      commentUpdate: { cid: "sent" },
    });
    await saved.promise;
    await store.getState().accountsActions.deleteComment(0);
    resume.resolve();
  });
  expect(await disk()).toEqual([]);
  expect(history()).toEqual([]);
});

test("a CID learned before verification keeps the final callback and survives late abandon", async () => {
  const onChallengeVerification = vi.fn();
  const hook = renderHook(() => usePublishComment({ ...options, onChallengeVerification }));
  await act(async () => {
    await hook.result.current.publishComment();
    const active = publish.mock.calls[0][0];
    await store
      .getState()
      .accountsActionsInternal.addCidToAccountComment({ ...history()[0], cid: "sent" });
    active.cid = "sent";
    active.emit("publishingstatechange", "succeeded");
    active.emit("challengeverification", {
      challengeSuccess: true,
      commentUpdate: { cid: "sent" },
    });
    await disk();
  });
  expect(hook.result.current.state).toBe("succeeded");
  await act(async () => {
    await hook.result.current.abandonPublish();
  });
  expect(onChallengeVerification).toHaveBeenCalledTimes(1);
  expect(history()[0].cid).toBe("sent");
  expect((await disk())[0].cid).toBe("sent");
});

test("a missing alternate signer cannot expose a draft under another identity", async () => {
  const [failed] = await seed("draft");
  create.mockImplementationOnce(async (input) =>
    Object.assign(publication(input), { author: { publicKey: "other" } }),
  );
  const hook = renderHook(() => usePublishComment(options));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
  });
  expect(hook.result.current.error?.message).toMatch(/signer/);
  expect(publish).not.toHaveBeenCalled();
  expect(await disk()).toEqual([failed]);
});

test("copied local metadata cannot make the claimed row retryable or reach PKC", async () => {
  const [failed] = await seed("draft");
  const hook = renderHook(() => usePublishComment({ ...failed, ...options }));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
  });
  expect(publish).toHaveBeenCalledTimes(1);
  const [claimed] = await disk();
  expect(claimed.publishingState).toBeUndefined();
  for (const [input] of create.mock.calls) {
    for (const key of ["accountId", "publishAttemptId", "index", "state", "publishingState"])
      expect(input).not.toHaveProperty(key);
  }
});

test("a successful retry commits only the selected row after compaction and leaves the sibling intact", async () => {
  const [earlier, failed, sibling] = await seed("earlier", "draft", "draft");
  const hook = renderHook(() => usePublishComment(options));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
    await database.deleteAccountComment(id, earlier.index, earlier);
    const active = publish.mock.calls[0][0];
    active.cid = "accepted";
    active.emit("challengeverification", {
      challengeSuccess: true,
      commentUpdate: { cid: "accepted" },
    });
    await disk();
  });
  const rows = await disk();
  expect(rows).toHaveLength(2);
  expect(rows[0].cid).toBe("accepted");
  expect(rows[0].publishAttemptId).toBeUndefined();
  expect(rows[1]).toEqual({ ...sibling, index: 1 });
  expect(history()[1].cid).toBe("accepted");
  expect(history()[2]).toEqual(sibling);
});

test("closing the challenge from a successful verification cannot discard the retry CID", async () => {
  const [failed] = await seed("draft");
  const onChallengeVerification = vi.fn(async () => {
    await hook.result.current.abandonPublish();
  });
  const hook = renderHook(() => usePublishComment({ ...options, onChallengeVerification }));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
    const active = publish.mock.calls[0][0];
    active.cid = "accepted";
    active.emit("challengeverification", {
      challengeSuccess: true,
      commentUpdate: { cid: "accepted" },
    });
    await disk();
  });
  expect(onChallengeVerification).toHaveBeenCalledTimes(1);
  expect((await disk())[0].cid).toBe("accepted");
  expect(history()[0].cid).toBe("accepted");
});

test("a successful retry without a returned CID stays accepted after reload", async () => {
  const [failed] = await seed("draft");
  const hook = renderHook(() => usePublishComment(options));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
    const active = publish.mock.calls[0][0];
    active.emit("challengeverification", { challengeSuccess: true });
    active.emit("publishingstatechange", "succeeded");
    await disk();
  });
  expect((await disk())[0].publishingState).toBe("already-published");
  expect(history()[0].publishingState).toBe("already-published");
});

test("a pending callback cannot change the gallery after the claim", async () => {
  const [failed] = await seed("draft");
  const gallery = [{ url: "https://example.org/before.png", htmlTagName: "img" as const }];
  const original = { ...failed, gallery: structuredClone(gallery) };
  await database.addAccountComment(id, original, 0);
  store.setState({ accountsComments: { [id]: [original] } });
  const onPendingComment = () => {
    gallery[0].url = "https://example.org/after.png";
  };
  const hook = renderHook(() => usePublishComment({ ...options, gallery, onPendingComment }));
  await act(async () => {
    await hook.result.current.retryFailedComment(original);
  });
  expect(publish).toHaveBeenCalledTimes(1);
  expect(publish.mock.calls[0][0].gallery).toEqual(original.gallery);
  expect((await disk())[0].gallery).toEqual(original.gallery);
});

test("an independently confirmed retry stays successful when its exchange times out later", async () => {
  const [failed] = await seed("draft");
  const onError = vi.fn();
  const hook = renderHook(() => usePublishComment({ ...options, onError }));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
    const active = publish.mock.calls[0][0];
    await store
      .getState()
      .accountsActionsInternal.addCidToAccountComment({ ...history()[0], cid: "sent" });
    active.state = "stopped";
    active.publishingState = "failed";
    active.emit(
      "error",
      Object.assign(new Error("timed out"), {
        code: "ERR_PUBSUB_DID_NOT_RECEIVE_RESPONSE_AFTER_PUBLISHING_CHALLENGE_REQUEST",
      }),
    );
    await disk();
  });
  expect(hook.result.current.state).toBe("succeeded");
  expect(onError).not.toHaveBeenCalled();
  expect((await disk())[0].cid).toBe("sent");
});

test("a different signer at dispatch cannot replace the validated signer", async () => {
  const [failed] = await seed("draft");
  create
    .mockImplementationOnce(async (input) => publication(input))
    .mockImplementationOnce(async (input) =>
      Object.assign(publication(input), { author: { publicKey: "other" } }),
    );
  const hook = renderHook(() => usePublishComment(options));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
    await disk();
  });
  expect(publish).not.toHaveBeenCalled();
  expect((await disk())[0]).toMatchObject({
    ...options,
    publishingState: "failed",
    author: { publicKey: "author" },
  });
});

describe.each(["abandon", "expiry"])("retry challenge %s", (end) => {
  test.each(["unanswered", "invalid", "hook", "direct", "in-flight"])("%s answer", async (path) => {
    const [failed] = await seed("draft");
    const onChallenge = vi.fn();
    const hook = renderHook(() => usePublishComment({ ...options, onChallenge }));
    await act(async () => {
      await hook.result.current.retryFailedComment(failed);
    });
    const active = publish.mock.calls[0][0];
    active.stop = async () => {
      active.state = "stopped";
      active.publishingState = "stopped";
    };
    const resume = Promise.withResolvers<void>();
    const send = vi.fn(async () => {
      if (path === "in-flight") await resume.promise;
    });
    active.publishChallengeAnswers = send;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(async () => {
        active.emit("challenge", { challenges: { 0: { challenge: "prompt" } } });
      });
      const publication = onChallenge.mock.calls[0][1];
      const answers = { "0": "answer" };
      let sending: Promise<void> | undefined;
      if (path === "invalid")
        await expect(publication.publishChallengeAnswers({})).rejects.toThrow(/non-empty/);
      if (path === "hook") await hook.result.current.publishChallengeAnswers(answers);
      if (path === "direct") await publication.publishChallengeAnswers(answers);
      if (path === "in-flight") sending = publication.publishChallengeAnswers(answers);
      await act(async () => {
        if (end === "expiry") await vi.advanceTimersByTimeAsync(20 * 60 * 1000);
        else await hook.result.current.abandonPublish();
        resume.resolve();
        await sending;
        await disk();
      });
      const unanswered = path === "unanswered" || path === "invalid";
      const status = unanswered ? "failed" : "unconfirmed";
      expect(history()[0].publishingState).toBe(status);
      expect((await disk())[0].publishingState).toBe(status);
      expect(send).toHaveBeenCalledTimes(unanswered ? 0 : 1);
      if (unanswered) {
        vi.useRealTimers();
        await expect(publication.publishChallengeAnswers(answers)).rejects.toThrow(/ended/);
        await act(async () => {
          await hook.result.current.retryFailedComment(history()[0]);
        });
        expect(publish).toHaveBeenCalledTimes(2);
      }
    } finally {
      resume.resolve();
      vi.useRealTimers();
    }
  });
});

test("an old answer cannot change the next challenge's cancellation outcome", async () => {
  const [failed] = await seed("draft");
  const prompt = { challenges: { 0: { challenge: "prompt" } } };
  const hook = renderHook(() => usePublishComment(options));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
    publish.mock.calls[0][0].emit("challenge", prompt);
  });
  const firstAnswer = hook.result.current.publishChallengeAnswers;
  await act(async () => {
    await firstAnswer({ "0": "incorrect" });
    publish.mock.calls[0][0].emit("challengeverification", { challengeSuccess: false });
    await disk();
  });
  expect(publish).toHaveBeenCalledTimes(2);
  await act(async () => {
    publish.mock.calls[1][0].emit("challenge", prompt);
    await expect(firstAnswer({ "0": "late" })).rejects.toThrow(/ended/);
    await hook.result.current.abandonPublish();
  });
  expect((await disk())[0].publishingState).toBe("failed");
});

test("abandon after an explicit rejection but before republish keeps the draft retryable", async () => {
  const [failed] = await seed("draft");
  const resume = Promise.withResolvers<void>();
  const onBeforeRepublish = vi.fn(async (next) => {
    await resume.promise;
    return next;
  });
  const hook = renderHook(() => usePublishComment({ ...options, onBeforeRepublish }));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
    publish.mock.calls[0][0].emit("challenge", { challenges: { 0: { challenge: "prompt" } } });
  });
  await act(async () => {
    await hook.result.current.publishChallengeAnswers({ "0": "incorrect" });
    publish.mock.calls[0][0].emit("challengeverification", { challengeSuccess: false });
    expect(onBeforeRepublish).toHaveBeenCalledOnce();
    await hook.result.current.abandonPublish();
    resume.resolve();
    await disk();
  });
  expect(publish).toHaveBeenCalledTimes(1);
  expect((await disk())[0].publishingState).toBe("failed");
});

test("closing the challenge from a rejection callback restores retryability", async () => {
  const [failed] = await seed("draft");
  const onChallengeVerification = vi.fn(async () => {
    await hook.result.current.abandonPublish();
  });
  const hook = renderHook(() => usePublishComment({ ...options, onChallengeVerification }));
  await act(async () => {
    await hook.result.current.retryFailedComment(failed);
    publish.mock.calls[0][0].emit("challengeverification", {
      challengeSuccess: false,
      reason: "rejected",
    });
    await disk();
  });
  expect(onChallengeVerification).toHaveBeenCalledOnce();
  expect((await disk())[0].publishingState).toBe("failed");
});

test.each([true, false])(
  "retry preserves a reply across a parent cache change (initially cached: %s)",
  async (initiallyCached) => {
    const reply = { ...options, parentCid: "parent" };
    const original = commentsStore.getState().comments;
    const setParent = (cached: boolean) =>
      commentsStore.setState({
        comments: cached
          ? { ...original, parent: { cid: "parent", depth: 1, postCid: "thread" } }
          : original,
      });
    try {
      setParent(initiallyCached);
      const first = renderHook(() => usePublishComment(reply));
      await act(async () => {
        await first.result.current.publishComment();
        const active = publish.mock.calls[0][0];
        active.state = "stopped";
        active.publishingState = "failed";
        active.emit("error", Error("rejected"));
        await disk();
      });
      first.unmount();
      expect((await disk())[0].postCid).toBe(initiallyCached ? "thread" : undefined);
      setParent(!initiallyCached);
      await resetAccountsStore();
      vi.spyOn(store.getState().accounts[id].pkc, "createComment").mockImplementation(create);
      const retry = renderHook(() =>
        usePublishComment({ ...reply, onBeforeRepublish: (next) => next }),
      );
      await act(async () => {
        await retry.result.current.retryFailedComment(history()[0]);
      });
      expect(retry.result.current.error).toBeUndefined();
      expect(publish).toHaveBeenCalledTimes(2);
      expect(create.mock.lastCall![0].postCid).toBeUndefined();
      expect(history()[0].postCid).toBe("thread");
      expect((await disk())[0].postCid).toBe("thread");
      setParent(false);
      const republished = Promise.withResolvers<void>();
      publish.mockImplementationOnce(() => republished.resolve());
      await act(async () => {
        const active = publish.mock.calls[1][0];
        active.emit("challenge", { challenges: { 0: { challenge: "prompt" } } });
        await active.publishChallengeAnswers({ "0": "incorrect" });
        active.emit("challengeverification", { challengeSuccess: false });
        await republished.promise;
      });
      expect(publish).toHaveBeenCalledTimes(3);
      expect(create.mock.lastCall![0].postCid).toBeUndefined();
      expect((await disk())[0].postCid).toBe("thread");
    } finally {
      commentsStore.setState({ comments: original });
    }
  },
);

test.each([
  { parentCid: "other", postCid: "thread" },
  { parentCid: "parent", postCid: "other" },
])("retry rejects a changed reply target $parentCid / $postCid", async (reply) => {
  const [row] = await seed("draft");
  const original = { ...row, parentCid: "parent", postCid: "thread" };
  await database.addAccountComment(id, original, 0);
  store.setState({ accountsComments: { [id]: [original] } });
  const hook = renderHook(() => usePublishComment({ ...options, ...reply }));
  await act(async () => {
    await hook.result.current.retryFailedComment(original);
  });
  expect(publish).not.toHaveBeenCalled();
  expect(await disk()).toEqual([original]);
});

describe("saving a canceled retry", () => {
  async function start() {
    const [earlier, failed, twin] = await seed("earlier", "draft", "draft");
    const onChallenge = vi.fn();
    const onError = vi.fn();
    const hook = renderHook(() => usePublishComment({ ...options, onChallenge, onError }));
    await act(async () => {
      await hook.result.current.retryFailedComment(failed);
      publish.mock.calls[0][0].emit("statechange", "publishing");
      publish.mock.calls[0][0].emit("publishingstatechange", "waiting-challenge-answers");
      publish.mock.calls[0][0].emit("challenge", { challenges: { 0: { challenge: "prompt" } } });
    });
    const cancel: () => Promise<void> = onChallenge.mock.calls[0][2];
    return { hook, earlier, pending: (await disk())[1], twin, onError, cancel };
  }

  test("one rejected save retries only the write and waits for durability before offering Retry", async () => {
    const { hook, pending, twin, onError, cancel } = await start();
    const first = Promise.withResolvers<never>();
    const write = vi
      .spyOn(database, "addAccountComment")
      .mockImplementationOnce(() => first.promise);
    let during: string | undefined;
    await act(async () => {
      const saving = cancel();
      during = history()[1].publishingState;
      first.reject(Error("quota"));
      await saving;
    });
    expect(during).not.toBe("failed");
    expect(write).toHaveBeenCalledTimes(2);
    expect(onError).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledTimes(1);
    expect(history()[1].publishingState).toBe("failed");
    hook.unmount();
    await resetAccountsStore();
    expect(history()[1]).toMatchObject({ ...pending, state: "stopped", publishingState: "failed" });
    expect(history()[2]).toEqual(twin);
    vi.spyOn(store.getState().accounts[id].pkc, "createComment").mockImplementation(create);
    const next = renderHook(() => usePublishComment(options));
    await act(async () => {
      await next.result.current.retryFailedComment(history()[1]);
    });
    expect(publish).toHaveBeenCalledTimes(2);
  });

  test("a persistent save error is visible after unmount and the cancel callback can retry just the save", async () => {
    const { hook, pending, twin, onError, cancel } = await start();
    hook.unmount();
    const write = vi.spyOn(database, "addAccountComment").mockRejectedValue(Error("quota"));
    await cancel();
    expect(write).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: expect.stringMatching(/could not save/i) }),
      undefined,
      { final: true },
    );
    expect(history()[1].publishingState).not.toBe("failed");
    expect(history()[1].state).toBe("stopped");
    expect((await disk())[1]).toEqual(pending);
    write.mockRestore();
    await Promise.all([cancel(), cancel()]);
    expect(history()[1].publishingState).toBe("failed");
    expect((await disk())[1]).toMatchObject({
      ...pending,
      state: "stopped",
      publishingState: "failed",
    });
    expect((await disk())[2]).toEqual(twin);
    expect(publish).toHaveBeenCalledTimes(1);
  });

  test("recovering a save clears only the cancellation error", async () => {
    const { hook, cancel } = await start();
    const views = renderHook(() => [
      useAccountComment({ commentIndex: 1 }),
      useAccountComments({ commentIndices: [1] }).accountComments[0],
    ]);
    const prior = Error("recoverable");
    await act(async () => {
      publish.mock.calls[0][0].emit("error", prior);
    });
    expect(hook.result.current.error).toBe(prior);
    const first = Promise.withResolvers<never>();
    const write = vi
      .spyOn(database, "addAccountComment")
      .mockImplementationOnce(() => first.promise)
      .mockRejectedValue(Error("quota"));
    let saving!: Promise<void>;
    act(() => {
      saving = cancel();
    });
    const statuses = () => views.result.current.map((row) => row.state);
    const during = statuses();
    await act(async () => {
      first.reject(Error("quota"));
      await saving;
    });
    expect(hook.result.current.error?.message).toMatch(/could not save/i);
    expect(during).toEqual(["pending", "pending"]);
    expect(statuses()).toEqual(["pending", "pending"]);
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 24 * 60 * 60 * 1000);
    views.rerender();
    clock.mockRestore();
    expect(statuses()).toEqual(["pending", "pending"]);
    for (const row of views.result.current) {
      expect(row.error).toBe(prior);
      expect(row.errors).toEqual([prior]);
    }
    write.mockRestore();
    await act(cancel);
    expect(hook.result.current.errors).toEqual([prior]);
    expect(statuses()).toEqual(["failed", "failed"]);
    expect(history()[1].publishingState).toBe("failed");
  });

  test("the latest abandon can recover a save without dispatching or reviving a replaced row", async () => {
    const { hook, pending, onError } = await start();
    const write = vi.spyOn(database, "addAccountComment").mockRejectedValue(Error("quota"));
    await act(async () => {
      await hook.result.current.abandonPublish();
    });
    expect(hook.result.current.error?.message).toMatch(/could not save/i);
    expect(onError).toHaveBeenCalledTimes(1);
    write.mockRestore();
    const replacement = { ...pending, publishAttemptId: "other" };
    await database.addAccountComment(id, replacement, 1);
    await act(async () => {
      await hook.result.current.abandonPublish();
    });
    expect((await disk())[1]).toEqual(replacement);
    expect(history()[1].publishingState).not.toBe("failed");
    expect(publish).toHaveBeenCalledTimes(1);
  });

  test.each(["already-published", "unconfirmed", "succeeded"])(
    "preserves a stored %s verdict with no CID",
    async (publishingState) => {
      const { pending, cancel } = await start();
      const terminal = { ...pending, state: "stopped", publishingState };
      await database.addAccountComment(id, terminal, 1);
      await act(cancel);
      expect((await disk())[1]).toEqual(terminal);
      expect(history()[1]).toMatchObject({ state: "stopped", publishingState });
      expect(publish).toHaveBeenCalledTimes(1);
    },
  );

  test("merges a cancellation into the current stored attempt after another tab compacts", async () => {
    const { earlier, pending, twin, cancel } = await start();
    await database.deleteAccountComment(id, 0, earlier);
    const updated = { ...pending, index: 0, postCid: "learned" };
    await database.addAccountComment(id, updated, 0);
    await act(cancel);
    expect(await disk()).toEqual([
      { ...updated, state: "stopped", publishingState: "failed" },
      { ...twin, index: 1 },
    ]);
    expect(history()[1].publishingState).toBe("failed");
  });

  test("a save that committed before reporting an error is already durable", async () => {
    const { onError, cancel } = await start();
    const add = database.addAccountComment;
    vi.spyOn(database, "addAccountComment").mockImplementationOnce(async (...args) => {
      await add(...args);
      throw Error("lost acknowledgement");
    });
    await act(cancel);
    expect(onError).not.toHaveBeenCalled();
    expect((await disk())[1].publishingState).toBe("failed");
    expect(history()[1].publishingState).toBe("failed");
    expect(publish).toHaveBeenCalledTimes(1);
  });

  test("a missing verdict stays unconfirmed even while cancellation storage is down", async () => {
    const { hook, cancel, pending } = await start();
    const write = vi.spyOn(database, "addAccountComment").mockRejectedValue(Error("quota"));
    await act(async () => {
      await hook.result.current.publishChallengeAnswers({ "0": "answer" });
      await cancel();
    });
    expect(history()[1].publishingState).toBe("unconfirmed");
    expect((await disk())[1]).toEqual(pending);
    write.mockRestore();
    await act(async () => {
      await hook.result.current.abandonPublish();
    });
    expect(hook.result.current.error).toBeUndefined();
    expect((await disk())[1].publishingState).toBe("unconfirmed");
    await act(async () => {
      await hook.result.current.retryFailedComment(history()[1]);
    });
    expect(publish).toHaveBeenCalledTimes(1);
  });

  test.each(["shift", "delete", "accept", "remove account"])(
    "a %s during a rejected save cannot redirect recovery",
    async (change) => {
      const { pending, twin, cancel } = await start();
      const first = Promise.withResolvers<never>();
      const actions = store.getState().accountsActions;
      const name = store.getState().accounts[id].name;
      vi.spyOn(database, "addAccountComment").mockImplementationOnce(() => first.promise);
      await act(async () => {
        const saving = cancel();
        if (change === "shift") await actions.deleteComment(0);
        if (change === "delete") await actions.deleteComment(1);
        if (change === "accept")
          await database.addAccountComment(id, { ...pending, cid: "accepted" }, 1);
        await actions.createAccount("other");
        await actions.setActiveAccount("other");
        if (change === "remove account") await actions.deleteAccount(name);
        first.reject(Error("quota"));
        await saving;
      });
      expect(await database.getAccountComments(store.getState().activeAccountId!)).toEqual([]);
      expect(publish).toHaveBeenCalledTimes(1);
      const rows = await disk();
      if (change === "remove account") return expect(rows).toEqual([]);
      expect(rows.at(-1)).toEqual({ ...twin, index: rows.length - 1 });
      if (change === "delete") return expect(rows).toHaveLength(2);
      if (change === "accept") {
        expect(rows[1].cid).toBe("accepted");
        expect(history()[1].publishingState).not.toBe("failed");
      } else {
        expect(rows[0]).toMatchObject({ ...pending, index: 0, publishingState: "failed" });
        expect(history()[0].publishingState).toBe("failed");
      }
    },
  );
});
