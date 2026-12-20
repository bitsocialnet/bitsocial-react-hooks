import { EventEmitter } from "node:events";
import { act, cleanup, renderHook } from "@testing-library/react";
import { setPkcJs, useAccountComment, usePublishComment } from "../..";
import PkcJsMock from "../../lib/pkc-js/pkc-js-mock";
import store, {
  resetAccountsDatabaseAndStore,
  resetAccountsStore,
} from "../../stores/accounts/accounts-store";
import database from "../../stores/accounts/accounts-database";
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

test("retry options cannot drop the gallery", async () => {
  const [row] = await seed("draft");
  const withGallery = { ...row, gallery: [{ link: "https://example.org/pic.png" }] };
  await database.addAccountComment(id, withGallery, 0);
  store.setState({ accountsComments: { [id]: [withGallery] } });
  const hook = renderHook(() => usePublishComment(options));
  await act(async () => {
    await hook.result.current.retryFailedComment(withGallery);
  });
  expect(publish).not.toHaveBeenCalled();
  expect((await disk())[0]).toEqual(withGallery);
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
    active.emit("challengeverification", {
      challengeSuccess: true,
      commentUpdate: { cid: "sent" },
    });
    await disk();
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
