import { EventEmitter } from "node:events";
import { act, cleanup, renderHook } from "@testing-library/react";
import { setPkcJs, usePublishComment } from "../..";
import PkcJsMock from "../../lib/pkc-js/pkc-js-mock";
import store, { resetAccountsDatabaseAndStore } from "../../stores/accounts/accounts-store";
import database from "../../stores/accounts/accounts-database";
import * as accountUtils from "../../stores/accounts/utils";
import { resetPublications } from "../../stores/accounts/publish-with-recovery";
import communities from "../../stores/communities";

const options = { communityAddress: "music.bso", content: "draft" };
const reply = { ...options, parentCid: "parent", postCid: "thread" };
const link = "https://example.invalid/old.png";
const approved = "https://example.invalid/new.png";
const board = { address: options.communityAddress, publicKey: "board", updatedAt: 1 };
const rule = (field: string, src: string, dst: string) => ({
  publicOptions: {
    "wordfilter/v1/rules": JSON.stringify([{ src, dst }]),
    "wordfilter/v1/fieldNames": JSON.stringify(["comment." + field]),
  },
});
const configure = (...challenges: object[]) =>
  communities.setState({ communities: { [board.address]: { ...board, challenges } } });
const publish = vi.fn();
const create = vi.fn(async (input: any) =>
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
  }),
);
let id: string;
const account = () => store.getState().accounts[id];
const disk = () => database.getAccountComments(id);
const onError = vi.fn();
const onPendingComment = vi.fn();
const callbacks = { onPendingComment, onError };

beforeAll(() => setPkcJs(PkcJsMock));
beforeEach(async () => {
  await resetAccountsDatabaseAndStore();
  id = store.getState().activeAccountId!;
  configure();
  vi.spyOn(account().pkc, "createComment").mockImplementation(create);
  vi.spyOn(accountUtils, "fetchCommentLinkDimensions").mockResolvedValue({ linkWidth: 100 });
});
afterEach(() => {
  cleanup();
  resetPublications();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function seed(row: object) {
  await database.addAccountComment(id, { ...options, timestamp: 1, ...row });
  const rows = await disk();
  store.setState({ accountsComments: { [id]: rows } });
  return rows[0];
}

// The client has handed off. A legacy row makes hooks await the previous
// author's identity before looking up the board's current wordfilters.
async function duringLookup(input: object, update: () => void) {
  await seed({ cid: "legacy", author: {} });
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  vi.spyOn(account().pkc, "getComment").mockImplementation(async () => {
    entered.resolve();
    await resume.promise;
    return { author: account().author };
  });
  const hook = renderHook(() => usePublishComment({ ...input, ...callbacks }));
  await act(async () => {
    const done = hook.result.current.publishComment();
    await entered.promise;
    update();
    resume.resolve();
    await done;
  });
}

test.each(["parentCid", "postCid"] as const)(
  "rejects a late %s rewrite before PKC creation",
  async (field) => {
    await duringLookup(reply, () => configure(rule(field, reply[field], "elsewhere")));
    expect(publish).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(onPendingComment).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: expect.stringMatching(/destination/i) }),
      undefined,
      { final: true },
    );
    expect(await disk()).toHaveLength(1);
  },
);

test.each(["loaded", "cold"])("a stable %s rule cannot redirect a reply", async (source) => {
  const filter = rule("parentCid", "parent", "elsewhere");
  if (source === "cold") {
    communities.setState({ communities: {} });
    vi.spyOn(account().pkc, "createCommunity").mockResolvedValue({
      ...board,
      challenges: [filter],
    });
  } else configure(filter);
  const hook = renderHook(() => usePublishComment({ ...reply, ...callbacks }));
  await act(() => hook.result.current.publishComment());
  expect(create).not.toHaveBeenCalled();
  expect(onError.mock.calls[0][0].message).toMatch(/destination/i);
  expect(await disk()).toEqual([]);
});

test.each(["link", "gallery.1.url"])(
  "removing the approved %s rule stops preparation",
  async (field) => {
    configure(rule(field, "old", "new"));
    const media = field === "link" ? { link } : { gallery: [{ url: "first" }, { url: link }] };
    const validatePreparedComment = vi.fn(
      (comment) => (comment.gallery?.[1].url ?? comment.link) === approved,
    );
    await duringLookup({ ...options, ...media, validatePreparedComment }, () => configure());
    expect(publish).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(onPendingComment).not.toHaveBeenCalled();
    expect(validatePreparedComment).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), undefined, { final: true });
    expect(await disk()).toHaveLength(1);
  },
);

test("unrelated changes keep the approved filtered media, text, proof and destination", async () => {
  const filters = [rule("link", "old", "new"), rule("content", "draft", "filtered")];
  configure(...filters);
  const fields = {
    ...reply,
    content: "filtered",
    timestamp: 10,
    link: approved,
    author: { displayName: "proof" },
  };
  const validatePreparedComment = vi.fn((comment) => comment.link === approved);
  await duringLookup(
    {
      ...fields,
      content: "draft",
      link,
      challengeRequest: { challengeAnswers: { "0": "local" } },
      validatePreparedComment,
    },
    () => configure(...filters, { name: "captcha" }),
  );
  expect(publish).toHaveBeenCalledOnce();
  expect(publish.mock.calls[0][0]).toMatchObject(fields);
  expect(validatePreparedComment).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ ...fields, author: expect.objectContaining(fields.author) }),
    board.publicKey,
  );
  const prepared = validatePreparedComment.mock.calls[0][0];
  expect(prepared).not.toHaveProperty("signer");
  expect(prepared).not.toHaveProperty("challengeRequest");
  expect(accountUtils.fetchCommentLinkDimensions).not.toHaveBeenCalled();
  for (const [input] of create.mock.calls)
    expect(input).not.toHaveProperty("validatePreparedComment");
  expect((await disk())[1]).not.toHaveProperty("validatePreparedComment");
});

test("a manual retry veto keeps the original failed row unclaimed", async () => {
  const failed = await seed({
    ...reply,
    author: { publicKey: "author" },
    state: "stopped",
    publishingState: "failed",
  });
  const validatePreparedComment = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const hook = renderHook(() =>
    usePublishComment({ ...reply, ...callbacks, validatePreparedComment }),
  );
  await act(() => hook.result.current.retryFailedComment(failed));
  expect(publish).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
  expect(onPendingComment).not.toHaveBeenCalled();
  expect(await disk()).toEqual([failed]);
  expect(store.getState().accountsComments[id]).toEqual([failed]);
  expect(onError).toHaveBeenCalledOnce();
  await act(() => hook.result.current.retryFailedComment(failed));
  expect(publish).toHaveBeenCalledOnce();
  const rows = await disk();
  expect(rows).toHaveLength(1);
  expect(rows[0].publishAttemptId).not.toBe(failed.publishAttemptId);
  expect(rows[0]).toMatchObject(reply);
});

test("the approved gallery is isolated from the caller and the validator", async () => {
  const gallery = [{ url: link, htmlTagName: "img" as const }];
  const hook = renderHook(() =>
    usePublishComment({
      ...options,
      gallery,
      validatePreparedComment(comment) {
        comment.gallery[0].url = "validation copy";
        return true;
      },
      onPendingComment() {
        gallery[0].url = "late edit";
      },
    }),
  );
  await act(() => hook.result.current.publishComment());
  expect(publish.mock.calls[0][0].gallery[0].url).toBe(link);
  expect((await disk())[0].gallery[0].url).toBe(link);
});

test.each(["filter", "callback", "validator", "timestamp", "refreshed proof"])(
  "checks each automatic republish (%s)",
  async (change) => {
    const validatePreparedComment = vi.fn(
      (comment) => comment.timestamp === 1 && comment.content === "draft",
    );
    const refresh = vi.fn((comment) => comment.timestamp === 2 && comment.content === "approved");
    const onBeforeRepublish = vi.fn((next) => ({
      ...next,
      timestamp: 1,
      ...(change === "callback" ? { postCid: "different" } : {}),
      ...(change === "validator" ? { content: "changed" } : {}),
      ...(change === "refreshed proof"
        ? { content: "approved", timestamp: 2, validatePreparedComment: refresh }
        : {}),
    }));
    const hook = renderHook(() =>
      usePublishComment({
        ...reply,
        ...callbacks,
        timestamp: 1,
        validatePreparedComment,
        onBeforeRepublish: change === "timestamp" ? undefined : onBeforeRepublish,
      }),
    );
    await act(() => hook.result.current.publishComment());
    expect(publish).toHaveBeenCalledOnce();
    const [pending] = await disk();
    await act(async () => {
      const first = publish.mock.calls[0][0];
      first.emit("challenge", { challenges: { 0: { challenge: "prompt" } } });
      if (change === "filter") configure(rule("parentCid", "parent", "elsewhere"));
      first.emit("challengeverification", { challengeSuccess: false });
      await vi.waitFor(() => expect(publish.mock.calls.length + onError.mock.calls.length).toBe(2));
    });
    if (change !== "timestamp")
      expect(onBeforeRepublish.mock.calls[0][0]).not.toHaveProperty("validatePreparedComment");
    if (change === "refreshed proof") {
      expect(refresh).toHaveBeenCalledOnce();
      expect(publish.mock.calls[1][0]).toMatchObject({
        ...reply,
        content: "approved",
        timestamp: 2,
      });
      expect(publish.mock.calls[1][0]).not.toHaveProperty("validatePreparedComment");
      expect(onError).not.toHaveBeenCalled();
    } else {
      expect(publish).toHaveBeenCalledOnce();
      expect(create).toHaveBeenCalledTimes(2);
      expect(hook.result.current.isRetrying).toBe(false);
      expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(Error), expect.anything(), {
        final: true,
      });
      expect(await disk()).toEqual([{ ...pending, state: "stopped", publishingState: "failed" }]);
    }
  },
);

test("a missing board key can be rejected before any media preview", async () => {
  communities.setState({
    communities: { [board.address]: { address: board.address, challenges: [] } },
  });
  const hook = renderHook(() =>
    usePublishComment({
      ...options,
      link,
      ...callbacks,
      validatePreparedComment: async (_prepared, key) => {
        if (!key) throw Error("Missing key");
        return true;
      },
    }),
  );
  await act(() => hook.result.current.publishComment());
  expect(hook.result.current.error?.message).toBe("Missing key");
  expect(accountUtils.fetchCommentLinkDimensions).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
  expect(await disk()).toEqual([]);
});

test.each(["abandon", "accept", "reject", "refresh"])(
  "an automatic approval that finishes after cancellation or CID discovery (%s) cannot send",
  async (outcome) => {
    const entered = Promise.withResolvers<void>();
    const decision = Promise.withResolvers<boolean>();
    const validatePreparedComment = vi
      .fn()
      .mockReturnValueOnce(true)
      .mockImplementationOnce(() => {
        entered.resolve();
        return decision.promise;
      });
    const hook = renderHook(() =>
      usePublishComment({
        ...options,
        ...callbacks,
        onBeforeRepublish:
          outcome === "abandon" || outcome === "refresh" ? (next) => next : undefined,
        validatePreparedComment,
      }),
    );
    await act(() => hook.result.current.publishComment());
    await act(async () => {
      const first = publish.mock.calls[0][0];
      first.emit("challenge", { challenges: { 0: { challenge: "prompt" } } });
      first.emit("challengeverification", { challengeSuccess: false });
      await entered.promise;
      if (outcome === "abandon") {
        await hook.result.current.abandonPublish();
      } else {
        const state = store.getState();
        await state.accountsActionsInternal.addCidToAccountComment({
          ...state.accountsComments[id][0],
          cid: "accepted",
        });
      }
      decision.resolve(outcome !== "reject");
      await disk();
    });
    // CID discovery also opens a local, unsigned instance for history.
    expect(create.mock.calls.filter(([input]) => input.signer)).toHaveLength(2);
    expect(publish).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
    if (outcome === "abandon") {
      expect(await disk()).toEqual([]);
    } else {
      await vi.waitFor(() => expect(hook.result.current.state).toBe("succeeded"));
      expect((await disk())[0].cid).toBe("accepted");
      expect(store.getState().accountsComments[id][0].publishingState).toBeUndefined();
      expect(hook.result.current.isRetrying).toBe(false);
    }
  },
);

test.each(["manual", "automatic"])(
  "CID discovery while signing prevents retry dispatch (%s)",
  async (mode) => {
    const sign = create.getMockImplementation()!;
    const confirmWhileSigning = () => {
      create.mockImplementationOnce(async (input) => {
        const publication = await sign(input);
        const state = store.getState();
        await state.accountsActionsInternal.addCidToAccountComment({
          ...state.accountsComments[id][0],
          cid: "accepted",
        });
        return publication;
      });
    };
    const hook = renderHook(() =>
      usePublishComment({
        ...options,
        onError,
        validatePreparedComment: () => true,
        onPendingComment: mode === "manual" ? confirmWhileSigning : undefined,
      }),
    );
    if (mode === "manual") {
      const failed = await seed({
        author: { publicKey: "author" },
        state: "stopped",
        publishingState: "failed",
      });
      await act(() => hook.result.current.retryFailedComment(failed));
    } else {
      await act(() => hook.result.current.publishComment());
      await act(async () => {
        const first = publish.mock.calls[0][0];
        confirmWhileSigning();
        first.emit("challenge", { challenges: { 0: { challenge: "prompt" } } });
        first.emit("challengeverification", { challengeSuccess: false });
      });
    }
    await vi.waitFor(async () => expect((await disk())[0].cid).toBe("accepted"));
    expect(publish).toHaveBeenCalledTimes(mode === "manual" ? 0 : 1);
    expect(onError).not.toHaveBeenCalled();
    expect(hook.result.current.state).toBe("succeeded");
    expect(hook.result.current.isRetrying).toBe(false);
  },
);

test("a timestamp-only retry validates the original fields and keeps the fetched preview", async () => {
  const preview = { linkWidth: 100, linkHeight: 80, linkHtmlTagName: "img" as const };
  vi.mocked(accountUtils.fetchCommentLinkDimensions).mockResolvedValue(preview);
  const validatePreparedComment = vi.fn(
    (comment) =>
      comment.link === link && !("linkWidth" in comment) && !("linkHtmlTagName" in comment),
  );
  const hook = renderHook(() =>
    usePublishComment({
      ...options,
      link,
      linkHeight: 42,
      timestamp: 1,
      validatePreparedComment,
      onError,
    }),
  );
  await act(async () => {
    await hook.result.current.publishComment();
    await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
    const first = publish.mock.calls[0][0];
    first.emit("challenge", { challenges: { 0: { challenge: "prompt" } } });
    first.emit("challengeverification", { challengeSuccess: false });
    await vi.waitFor(() => expect(publish.mock.calls.length + onError.mock.calls.length).toBe(2));
  });
  const [[first], [retry]] = validatePreparedComment.mock.calls;
  expect(first.linkHeight).toBe(42);
  expect(retry.timestamp).not.toBe(1);
  expect(retry).toEqual({ ...first, timestamp: retry.timestamp });
  expect(onError).not.toHaveBeenCalled();
  expect(accountUtils.fetchCommentLinkDimensions).toHaveBeenCalledOnce();
  expect(publish.mock.calls[1][0]).toMatchObject({ link, ...preview, timestamp: retry.timestamp });
  expect(await disk()).toMatchObject([{ link, ...preview, timestamp: retry.timestamp }]);
});
