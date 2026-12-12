import {
  hasFailedRollbacks,
  onRollbacksSettled,
  retryFailedRollbacks,
} from "./publication-rollbacks";
import { vi } from "vitest";
import { isPublishing } from "./publish-with-recovery";
import { setPkcJs } from "../../lib/pkc-js";
import PkcJsMock from "../../lib/pkc-js/pkc-js-mock";
import testUtils, { renderHook } from "../../lib/test-utils";
import { useAccountComment } from "../../hooks/accounts";
import * as actions from "./accounts-actions";
import accountsDatabase from "./accounts-database";
import accountsStore from "./accounts-store";

const communityAddress = "sub.bso";
const commentCid = "target cid";
const noResponse = () =>
  Object.assign(Error("no response to challenge request"), {
    code: "ERR_PUBSUB_DID_NOT_RECEIVE_RESPONSE_AFTER_PUBLISHING_CHALLENGE_REQUEST",
  });

const publishActions = [
  {
    method: "createComment",
    run: (options: any) =>
      actions.publishComment({ communityAddress, content: "post", ...options }),
  },
  {
    method: "createVote",
    run: (options: any) =>
      actions.publishVote({ communityAddress, commentCid, vote: 1, ...options }),
  },
  {
    method: "createCommentEdit",
    run: (options: any) =>
      actions.publishCommentEdit({ communityAddress, commentCid, spoiler: true, ...options }),
  },
  {
    method: "createCommentModeration",
    run: (options: any) =>
      actions.publishCommentModeration({
        communityAddress,
        commentCid,
        commentModeration: { locked: true },
        ...options,
      }),
  },
  {
    method: "createCommunityEdit",
    run: (options: any) =>
      actions.publishCommunityEdit(communityAddress, { title: "edited", ...options }),
  },
];

function currentAccount() {
  const { accounts, activeAccountId } = accountsStore.getState();
  return accounts[activeAccountId!];
}

// pkc-js constructs the signed message during publish, after resolving the community.
function captureAttempts(method: string, beforeReplay?: () => Promise<void>) {
  const pkc = currentAccount().pkc;
  const create = pkc[method].bind(pkc);
  const attempts: { publication: any; options: any }[] = [];
  vi.spyOn(pkc, method).mockImplementation(async (options: any) => {
    if (options.signature) await beforeReplay?.();
    const publication = await create(options);
    publication.publish = async () => {
      const signed = options.signature
        ? options
        : {
            content: options.content,
            timestamp: options.timestamp,
            communityPublicKey: "resolved community key",
            signature: { signature: "original signature" },
          };
      publication.raw = { pubsubMessageToPublish: signed };
      publication.signature = signed.signature;
      if (!options.signature) publication.challengeRequest = { challengeAnswers: { "0": "proof" } };
      attempts.push({ publication, options });
      publication.state = "publishing";
      publication.publishingState = "waiting-challenge";
      publication.emit("statechange", "publishing");
      publication.emit("publishingstatechange", "waiting-challenge");
    };
    return publication;
  });
  return attempts;
}

function fail(publication: any, error = noResponse()) {
  publication.state = "stopped";
  publication.emit("statechange", "stopped");
  publication.publishingState = "failed";
  publication.emit("error", error);
  publication.emit("publishingstatechange", "failed");
}

const callbacks = () => ({
  onChallenge: vi.fn(),
  onChallengeVerification: vi.fn(),
  onError: vi.fn(),
  onPublishingStateChange: vi.fn(),
});

describe("recover a signed publication after the community stayed silent", () => {
  beforeAll(() => {
    setPkcJs(PkcJsMock);
    testUtils.silenceReactWarnings();
  });
  beforeEach(async () => {
    await testUtils.resetDatabasesAndStores();
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => testUtils.restoreAll());

  test.each(["rejection", "error", "abandon", "stop"] as const)(
    "blocks sync through the deferred rollback of a vote after %s",
    async (reason) => {
      const { id, pkc } = currentAccount();
      const createVote = pkc.createVote.bind(pkc);
      const attempts = captureAttempts("createVote");
      const options = callbacks();
      let finishRollback!: () => void;
      const pending = new Promise<void>((resolve) => {
        finishRollback = resolve;
      });
      const write = accountsDatabase.addAccountVote;
      const save = vi
        .spyOn(accountsDatabase, "addAccountVote")
        .mockImplementation(async (...args) => {
          if (args[1].vote === 0) await pending;
          return write(...args);
        });
      if (reason === "rejection") {
        vi.spyOn(pkc, "createVote").mockImplementationOnce(async (input: any) => {
          const vote = await createVote(input);
          vote.publish = () => Promise.reject(Error("rejected"));
          return vote;
        });
      }
      await publishActions[1].run(options);
      if (reason === "error")
        fail(attempts[0].publication, Object.assign(Error("failed"), { code: "ERR_FAILED" }));
      if (reason === "stop") {
        attempts[0].publication.simulateChallengeEvent();
        await options.onChallenge.mock.calls[0][1].stop();
      }
      const abandon = reason === "abandon" ? actions.abandonVote(commentCid) : undefined;
      try {
        await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
        expect(isPublishing(id)).toBe(true);
      } finally {
        finishRollback();
        await abandon;
      }
      await vi.waitFor(() => expect(isPublishing(id)).toBe(false));
      expect(accountsStore.getState().accountsVotes[id][commentCid].vote).toBe(0);
    },
  );

  test.each(publishActions.slice(2))(
    "$method keeps failed rollback recoverable until rejected storage is repaired",
    async ({ method, run }) => {
      const { id } = currentAccount();
      const attempts = captureAttempts(method);
      await run(callbacks());
      const rollback = vi.spyOn(accountsDatabase, "deleteAccountEdit");
      const error = Error("failed to commit edit history");
      rollback.mockRejectedValue(error);
      await attempts[0].publication.stop();
      try {
        await vi.waitFor(() => expect(rollback).toHaveBeenCalledTimes(2));
        expect(hasFailedRollbacks(id)).toBe(true);
        const released = vi.fn();
        onRollbacksSettled(id, released);
        expect(isPublishing(id)).toBe(true);
        await expect(accountsDatabase.getExportedAccountJson(id)).rejects.toBe(error);
        expect(released).not.toHaveBeenCalled();
        const target = method === "createCommunityEdit" ? communityAddress : commentCid;
        expect((await accountsDatabase.getAccountEdits(id))[target]).toHaveLength(1);
        rollback.mockReset();
        const exports = await Promise.all([
          accountsDatabase.getExportedAccountJson(id),
          accountsDatabase.getExportedAccountJson(id),
        ]);
        for (const backup of exports) expect(JSON.parse(backup).accountEdits).toEqual([]);
        expect(rollback).toHaveBeenCalledOnce();
        expect(released).toHaveBeenCalledOnce();
        expect(hasFailedRollbacks(id)).toBe(false);
        expect((await accountsDatabase.getAccountEdits(id))[target] ?? []).toHaveLength(0);
        expect(accountsStore.getState().accountsEdits[id][target] ?? []).toHaveLength(0);
      } finally {
        rollback.mockRestore();
        await retryFailedRollbacks(id);
      }
    },
  );

  test.each([false, true])(
    "a failed rollback can repair a vote without undoing a newer vote (%s)",
    async (newer) => {
      const { id } = currentAccount();
      const attempts = captureAttempts("createVote");
      await publishActions[1].run(callbacks());
      const write = accountsDatabase.addAccountVote;
      const error = Error("failed to commit vote history");
      const save = vi
        .spyOn(accountsDatabase, "addAccountVote")
        .mockImplementation(async (...args) => {
          if (args[1].vote === 0) throw error;
          return write(...args);
        });
      try {
        await attempts[0].publication.stop();
        await vi.waitFor(() => expect(hasFailedRollbacks(id)).toBe(true));
        expect(accountsStore.getState().accountsVotes[id][commentCid].vote).toBe(0);
        expect(isPublishing(id)).toBe(true);
        await expect(accountsDatabase.getExportedAccountJson(id)).rejects.toBe(error);
        expect((await accountsDatabase.getAccountVotes(id))[commentCid].vote).toBe(1);
        if (newer) {
          await publishActions[1].run({ ...callbacks(), vote: -1 });
          attempts[1].publication.emit("challengeverification", { challengeSuccess: true });
        }
      } finally {
        save.mockRestore();
        await retryFailedRollbacks(id);
      }
      expect((await accountsDatabase.getAccountVotes(id))[commentCid].vote).toBe(newer ? -1 : 0);
      expect(accountsStore.getState().accountsVotes[id][commentCid].vote).toBe(newer ? -1 : 0);
      expect(hasFailedRollbacks(id)).toBe(false);
    },
  );

  test.each(publishActions.slice(2))(
    "$method cannot write or publish an edit after deletion during creation",
    async ({ method, run }) => {
      const account = currentAccount();
      const create = account.pkc[method].bind(account.pkc);
      let resume!: () => void;
      const pending = new Promise<void>((resolve) => {
        resume = resolve;
      });
      const publish = vi.fn();
      const creating = vi.spyOn(account.pkc, method).mockImplementation(async (input: any) => {
        const publication = await create(input);
        publication.publish = publish;
        await pending;
        return publication;
      });
      await actions.createAccount("remaining");
      const write = vi.spyOn(accountsDatabase, "addAccountEdit");
      const editing = run(callbacks());
      try {
        await vi.waitFor(() => expect(creating).toHaveBeenCalledOnce());
        await actions.deleteAccount(account.name);
      } finally {
        resume();
        await editing;
      }
      expect(write).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
      expect(accountsStore.getState().accountsEdits[account.id]).toBeUndefined();
      expect(isPublishing(account.id)).toBe(false);
    },
  );

  test.each(publishActions.slice(2))(
    "$method stops a pending edit on deletion and ignores late rejection",
    async ({ method, run }) => {
      const account = currentAccount();
      const attempts = captureAttempts(method);
      await run(callbacks());
      const { publication } = attempts[0];
      const stop = vi.spyOn(publication, "stop");
      const rollback = vi.spyOn(accountsDatabase, "deleteAccountEdit");
      await actions.createAccount("remaining");
      await actions.deleteAccount(account.name);
      expect(stop).toHaveBeenCalledOnce();
      fail(publication, Object.assign(Error("failed"), { code: "ERR_FAILED" }));
      expect(rollback).not.toHaveBeenCalled();
      expect(accountsStore.getState().accountsEdits[account.id]).toBeUndefined();
      expect(isPublishing(account.id)).toBe(false);
    },
  );

  test.each(publishActions.slice(2))(
    "$method rolls back a directly stopped challenge before releasing sync",
    async ({ method, run }) => {
      const { id } = currentAccount();
      const attempts = captureAttempts(method);
      const options = callbacks();
      await run(options);
      const gate = Promise.withResolvers<void>();
      const remove = accountsDatabase.deleteAccountEdit;
      const rollback = vi
        .spyOn(accountsDatabase, "deleteAccountEdit")
        .mockImplementation(async (...args) => {
          await gate.promise;
          return remove(...args);
        });
      try {
        attempts[0].publication.simulateChallengeEvent();
        await options.onChallenge.mock.calls[0][1].stop();
        await vi.waitFor(() => expect(rollback).toHaveBeenCalledOnce());
        expect(isPublishing(id)).toBe(true);
      } finally {
        gate.resolve();
      }
      await vi.waitFor(() => expect(isPublishing(id)).toBe(false));
      const target = method === "createCommunityEdit" ? communityAddress : commentCid;
      expect(accountsStore.getState().accountsEdits[id][target] ?? []).toHaveLength(0);
      expect((await accountsDatabase.getAccountEdits(id))[target] ?? []).toHaveLength(0);
      expect(options.onError).not.toHaveBeenCalled();
    },
  );

  test("keeps a client and blocks sync through a pending link preview and its exchange", async () => {
    const account = currentAccount();
    const destroy = (account.pkc.destroy = vi.fn());
    const attempts = captureAttempts("createComment");
    const gate = Promise.withResolvers<{ linkWidth: number }>();
    const utils = await import("./utils");
    vi.spyOn(utils, "fetchCommentLinkDimensions").mockReturnValue(gate.promise);
    try {
      await publishActions[0].run({ ...callbacks(), link: "https://example.com/image.png" });
      await actions.setAccount({
        ...account,
        pkcOptions: { ...account.pkcOptions, ipfsGatewayUrls: ["https://gateway.example"] },
      });
      expect(currentAccount().pkc).not.toBe(account.pkc);
      expect(destroy).not.toHaveBeenCalled();
      expect(isPublishing(account.id)).toBe(true);
    } finally {
      gate.resolve({ linkWidth: 100 });
    }
    await vi.waitFor(() => expect(attempts).toHaveLength(1));
    expect(isPublishing(account.id)).toBe(true);
    expect(destroy).not.toHaveBeenCalled();
    attempts[0].publication.emit("challengeverification", {
      challengeSuccess: false,
      reason: "rejected",
    });
    await vi.waitFor(() => expect(destroy).toHaveBeenCalledOnce());
    expect(isPublishing(account.id)).toBe(false);
  });

  test("abandoning a pending preview releases sync without waiting for the link", async () => {
    const { id } = currentAccount();
    const attempts = captureAttempts("createComment");
    const utils = await import("./utils");
    const gate = Promise.withResolvers<{ linkWidth: number }>();
    vi.spyOn(utils, "fetchCommentLinkDimensions").mockReturnValue(gate.promise);
    const options = callbacks();
    try {
      await publishActions[0].run({ ...options, link: "https://example.com/image.png" });
      expect(isPublishing(id)).toBe(true);
      await actions.deleteComment(0);
      await vi.waitFor(() => expect(isPublishing(id)).toBe(false));
    } finally {
      gate.resolve({ linkWidth: 100 });
    }
    expect(await accountsDatabase.getAccountComments(id)).toEqual([]);
    expect(attempts).toHaveLength(0);
    expect(options.onError).not.toHaveBeenCalled();
  });

  test("a rejected comment creation after preview reports failure and ends the pending row", async () => {
    const { id, pkc } = currentAccount();
    const create = pkc.createComment.bind(pkc);
    const error = Error("could not sign");
    vi.spyOn(pkc, "createComment").mockImplementationOnce(create).mockRejectedValueOnce(error);
    const utils = await import("./utils");
    vi.spyOn(utils, "fetchCommentLinkDimensions").mockResolvedValue({});
    const options = callbacks();
    await publishActions[0].run({ ...options, link: "https://example.com/image.png" });
    await vi.waitFor(() =>
      expect(options.onError).toHaveBeenCalledExactlyOnceWith(error, expect.anything(), {
        final: true,
      }),
    );
    expect(options.onPublishingStateChange).toHaveBeenLastCalledWith("failed", expect.anything());
    expect(accountsStore.getState().accountsComments[id][0]).toMatchObject({
      state: "stopped",
      publishingState: "failed",
      error,
    });
    await vi.waitFor(() => expect(isPublishing(id)).toBe(false));
    expect((await accountsDatabase.getAccountComments(id))[0].publishingState).toBe("failed");
  });

  test("a client replaced during a vote stays alive through signed replay and verification", async () => {
    const account = currentAccount();
    const destroy = (account.pkc.destroy = vi.fn());
    const attempts = captureAttempts("createVote");
    await actions.publishVote({ communityAddress, commentCid, vote: 1, ...callbacks() });
    await vi.waitFor(() => expect(attempts).toHaveLength(1));
    await actions.setAccount({
      ...account,
      pkcOptions: { ...account.pkcOptions, ipfsGatewayUrls: ["https://gateway.example"] },
    });
    expect(currentAccount().pkc).not.toBe(account.pkc);
    expect(destroy).not.toHaveBeenCalled();
    fail(attempts[0].publication);
    await vi.waitFor(() => expect(attempts).toHaveLength(2));
    expect(destroy).not.toHaveBeenCalled();
    const replay = attempts[1].publication;
    replay.simulateChallengeEvent();
    await replay.publishChallengeAnswers({ "0": "4" });
    await vi.waitFor(() => expect(destroy).toHaveBeenCalledTimes(1));
  });

  test.each(publishActions)(
    "$method expires a challenge without a verdict and restores sync after rollback",
    async ({ method, run }) => {
      const { id } = currentAccount();
      const attempts = captureAttempts(method);
      const options = callbacks();
      await run(options);
      await vi.waitFor(() => expect(attempts).toHaveLength(1));
      const { publication } = attempts[0];
      const stop = vi.spyOn(publication, "stop");
      if (method === "createVote")
        vi.spyOn(accountsDatabase, "addAccountVote").mockRejectedValueOnce(
          Error("temporary storage failure"),
        );
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        publication.simulateChallengeEvent();
        vi.advanceTimersByTime(20 * 60_000 - 1);
        expect(isPublishing(id)).toBe(true);
        expect(stop).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
      } finally {
        vi.useRealTimers();
      }
      await vi.waitFor(() => expect(isPublishing(id)).toBe(false));
      expect(stop).toHaveBeenCalledOnce();
      expect(options.onError).toHaveBeenCalledWith(expect.any(Error), publication, { final: true });
      expect(options.onError).toHaveBeenCalledOnce();
      if (method === "createComment") {
        expect((await accountsDatabase.getAccountComments(id))[0].publishingState).toBe("failed");
      } else if (method === "createVote") {
        expect((await accountsDatabase.getAccountVotes(id))[commentCid].vote).toBe(0);
      } else {
        const target = method === "createCommunityEdit" ? communityAddress : commentCid;
        expect((await accountsDatabase.getAccountEdits(id))[target] ?? []).toHaveLength(0);
      }
      publication.emit("challengeverification", { challengeSuccess: true });
      expect(options.onChallengeVerification).not.toHaveBeenCalled();
    },
  );

  test("a verdict claimed before expiry can finish verification after stop returns", async () => {
    const { id } = currentAccount();
    const attempts = captureAttempts("createVote");
    const options = callbacks();
    await publishActions[1].run(options);
    const { publication } = attempts[0];
    // pkc-js emits publishingstatechange stopped only when stop itself won the exchange.
    const stop = vi.spyOn(publication, "stop").mockResolvedValue(undefined);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      publication.simulateChallengeEvent();
      await vi.advanceTimersByTimeAsync(20 * 60_000);
    } finally {
      vi.useRealTimers();
    }
    expect(stop).toHaveBeenCalledOnce();
    publication.emit("challengeverification", { challengeSuccess: true });
    await vi.waitFor(() => expect(isPublishing(id)).toBe(false));
    expect(options.onError).not.toHaveBeenCalled();
    expect(options.onChallengeVerification).toHaveBeenCalledOnce();
    expect((await accountsDatabase.getAccountVotes(id))[commentCid].vote).toBe(1);
  });

  test("a stopped challenge releases a replaced client without a verdict", async () => {
    const account = currentAccount();
    const destroy = (account.pkc.destroy = vi.fn());
    const attempts = captureAttempts("createVote");
    await actions.publishVote({ communityAddress, commentCid, vote: 1, ...callbacks() });
    await vi.waitFor(() => expect(attempts).toHaveLength(1));
    await actions.setAccount({
      ...account,
      pkcOptions: { ...account.pkcOptions, ipfsGatewayUrls: ["https://gateway.example"] },
    });
    expect(destroy).not.toHaveBeenCalled();
    await attempts[0].publication.stop();
    await vi.waitFor(() => expect(destroy).toHaveBeenCalledTimes(1));
    expect(accountsStore.getState().accountsVotes[account.id][commentCid].vote).toBe(0);
  });

  test.each(publishActions)(
    "$method replays only the original signed fields and request data",
    async ({ method, run }) => {
      const attempts = captureAttempts(method);
      const options = callbacks();
      await run(options);
      await vi.waitFor(() => expect(attempts).toHaveLength(1));
      const first = attempts[0].publication;
      fail(first);
      await vi.waitFor(() => expect(attempts).toHaveLength(2));
      const replay = attempts[1].publication;
      expect(replay).not.toBe(first);
      expect(attempts[1].options).toEqual(first.raw.pubsubMessageToPublish);
      expect(replay.signature).toEqual(first.signature);
      expect(replay.challengeRequest).toEqual(first.challengeRequest);
      expect(options.onPublishingStateChange.mock.lastCall?.[0]).toBe("unconfirmed");
      expect(options.onError).not.toHaveBeenCalled();

      replay.simulateChallengeEvent();
      expect(options.onChallenge.mock.lastCall?.[1]).toBe(replay);
      await replay.publishChallengeAnswers({ "0": "4" });
      expect(options.onChallengeVerification.mock.lastCall?.[0].challengeSuccess).toBe(true);
      expect(options.onPublishingStateChange.mock.calls.map(([state]) => state)).not.toContain(
        "failed",
      );
      if (method === "createComment") {
        await vi.waitFor(async () => {
          const comments = await accountsDatabase.getAccountComments(currentAccount().id);
          expect(comments).toHaveLength(1);
          expect(comments[0].cid).toBe("post cid");
        });
      }
    },
  );

  test("abandoning a comment while the replay is being created keeps it unpublished", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const beforeReplay = vi.fn(() => gate);
    const attempts = captureAttempts("createComment", beforeReplay);
    const options = callbacks();
    await publishActions[0].run(options);
    await vi.waitFor(() => expect(attempts).toHaveLength(1));
    fail(attempts[0].publication);
    await vi.waitFor(() => expect(beforeReplay).toHaveBeenCalledOnce());
    const { result, unmount } = renderHook(() => useAccountComment({ commentIndex: 0 }));
    expect(result.current?.state).toBe("unconfirmed");
    attempts[0].publication.emit("publishingstatechange", "failed");
    expect(result.current?.state).toBe("unconfirmed");
    unmount();
    await actions.deleteComment(0);
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(attempts).toHaveLength(1);
    expect(options.onError).not.toHaveBeenCalled();
    expect(await accountsDatabase.getAccountComments(currentAccount().id)).toHaveLength(0);
  });

  test("a rejected replay creation is final and clears the unconfirmed state", async () => {
    const createError = Error("RPC client disconnected");
    const attempts = captureAttempts("createComment", async () => {
      throw createError;
    });
    const options = callbacks();
    await publishActions[0].run(options);
    await vi.waitFor(() => expect(attempts).toHaveLength(1));
    fail(attempts[0].publication);
    await vi.waitFor(() =>
      expect(options.onError).toHaveBeenCalledExactlyOnceWith(
        createError,
        attempts[0].publication,
        { final: true },
      ),
    );
    expect(options.onPublishingStateChange.mock.lastCall?.[0]).toBe("failed");
    const { result } = renderHook(() => useAccountComment({ commentIndex: 0 }));
    expect(result.current?.state).toBe("failed");
  });

  test("a second silent timeout ends the comment failed and persists the failure", async () => {
    const attempts = captureAttempts("createComment");
    const options = callbacks();
    await publishActions[0].run(options);
    await vi.waitFor(() => expect(attempts).toHaveLength(1));
    fail(attempts[0].publication);
    await vi.waitFor(() => expect(attempts).toHaveLength(2));
    const finalError = noResponse();
    fail(attempts[1].publication, finalError);
    expect(options.onError).toHaveBeenCalledExactlyOnceWith(finalError, attempts[1].publication, {
      final: true,
    });
    await vi.waitFor(async () => {
      const comments = await accountsDatabase.getAccountComments(currentAccount().id);
      expect(comments[0].publishingState).toBe("failed");
    });
    expect(attempts).toHaveLength(2);
  });

  test.each([
    ["pending", "before creation"],
    ["pending", "during creation"],
    ["verified", "before creation"],
    ["verified", "during creation"],
  ])("a newer %s vote prevents an older replay %s", async (status, timing) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const beforeReplay = vi.fn(() => gate);
    const attempts = captureAttempts("createVote", beforeReplay);
    const older = callbacks();
    const newer = callbacks();
    await publishActions[1].run(older);
    await vi.waitFor(() => expect(attempts).toHaveLength(1));
    const timeout = noResponse();
    if (timing === "during creation") {
      fail(attempts[0].publication, timeout);
      await vi.waitFor(() => expect(beforeReplay).toHaveBeenCalledOnce());
    }

    await publishActions[1].run({ ...newer, vote: -1 });
    await vi.waitFor(() => expect(attempts).toHaveLength(2));
    if (status === "verified") {
      attempts[1].publication.emit("challengeverification", { challengeSuccess: true });
    }
    if (timing === "before creation") fail(attempts[0].publication, timeout);
    release();
    await vi.waitFor(() =>
      expect(older.onError).toHaveBeenCalledExactlyOnceWith(timeout, attempts[0].publication, {
        final: true,
      }),
    );
    expect(beforeReplay).toHaveBeenCalledTimes(timing === "before creation" ? 0 : 1);
    expect(attempts).toHaveLength(2);
    expect(newer.onError).not.toHaveBeenCalled();
    expect(accountsStore.getState().accountsVotes[currentAccount().id][commentCid].vote).toBe(-1);
  });

  test.each([
    { action: publishActions[2], change: { spoiler: false } },
    { action: publishActions[3], change: { commentModeration: { locked: false } } },
    { action: publishActions[4], change: { title: "new title" } },
  ])("$action.method cannot replay over a newer edit", async ({ action, change }) => {
    const attempts = captureAttempts(action.method);
    const older = callbacks();
    const newer = callbacks();
    await action.run(older);
    await action.run({ ...newer, ...change });
    await vi.waitFor(() => expect(attempts).toHaveLength(2));
    attempts[1].publication.emit("challengeverification", { challengeSuccess: true });
    const timeout = noResponse();
    fail(attempts[0].publication, timeout);
    await vi.waitFor(() =>
      expect(older.onError).toHaveBeenCalledExactlyOnceWith(timeout, attempts[0].publication, {
        final: true,
      }),
    );
    expect(attempts).toHaveLength(2);
    expect(newer.onError).not.toHaveBeenCalled();
    const target = action.method === "createCommunityEdit" ? communityAddress : commentCid;
    expect(accountsStore.getState().accountsEdits[currentAccount().id][target]).toHaveLength(1);
  });

  test("a later community edit to another field does not suppress recovery", async () => {
    const attempts = captureAttempts("createCommunityEdit");
    const older = callbacks();
    await publishActions[4].run(older);
    await actions.publishCommunityEdit(communityAddress, {
      description: "updated",
      ...callbacks(),
    });
    await vi.waitFor(() => expect(attempts).toHaveLength(2));
    attempts[1].publication.emit("challengeverification", { challengeSuccess: true });
    fail(attempts[0].publication);
    await vi.waitFor(() => expect(attempts).toHaveLength(3));
    expect(attempts[2].options).toEqual(attempts[0].publication.raw.pubsubMessageToPublish);
    expect(older.onError).not.toHaveBeenCalled();
  });

  test("a challenge-free RPC replay releases early success once verification arrives", async () => {
    const attempts = captureAttempts("createComment");
    const options = callbacks();
    await publishActions[0].run(options);
    await vi.waitFor(() => expect(attempts).toHaveLength(1));
    fail(attempts[0].publication);
    await vi.waitFor(() => expect(attempts).toHaveLength(2));
    const replay = attempts[1].publication;
    replay.publishingState = "succeeded";
    replay.emit("publishingstatechange", "succeeded");
    expect(options.onPublishingStateChange.mock.lastCall?.[0]).toBe("unconfirmed");
    replay.emit("challengeverification", {
      challengeSuccess: true,
      commentUpdate: { cid: "post cid" },
    });
    expect(options.onPublishingStateChange.mock.lastCall?.[0]).toBe("succeeded");
    await vi.waitFor(() =>
      expect(accountsStore.getState().accountsComments[currentAccount().id][0].cid).toBe(
        "post cid",
      ),
    );
  });

  test("a duplicate stays accepted in memory when the terminal write fails", async () => {
    const attempts = captureAttempts("createComment");
    const options = callbacks();
    await publishActions[0].run(options);
    await vi.waitFor(() => expect(attempts).toHaveLength(1));
    fail(attempts[0].publication);
    await vi.waitFor(() => expect(attempts).toHaveLength(2));
    const save = vi
      .spyOn(accountsDatabase, "addAccountComment")
      .mockRejectedValueOnce(Error("storage full"));
    attempts[1].publication.emit("challengeverification", {
      challengeSuccess: false,
      reason: "Comment is duplicated",
    });
    expect(save).toHaveBeenCalledOnce();
    await Promise.resolve();
    const { result } = renderHook(() => useAccountComment({ commentIndex: 0 }));
    expect(result.current?.state).toBe("succeeded");
    expect(result.current?.cid).toBeUndefined();
    expect(options.onError).not.toHaveBeenCalled();
  });

  test("a replay duplicate without a CID keeps the account comment accepted after reload", async () => {
    const attempts = captureAttempts("createComment");
    const options = callbacks();
    await publishActions[0].run(options);
    await vi.waitFor(() => expect(attempts).toHaveLength(1));
    fail(attempts[0].publication);
    await vi.waitFor(() => expect(attempts).toHaveLength(2));
    const replay = attempts[1].publication;
    const verification = { challengeSuccess: false, reason: "Comment is duplicated" };
    replay.emit("challengeverification", verification);
    replay.emit("publishingstatechange", "failed");
    expect(options.onChallengeVerification.mock.lastCall?.[0]).toEqual({
      challengeSuccess: true,
      alreadyPublished: true,
      duplicateEvidence: verification,
    });
    expect(options.onPublishingStateChange.mock.lastCall?.[0]).toBe("succeeded");
    expect(options.onError).not.toHaveBeenCalled();
    await vi.waitFor(async () => {
      const stored = await accountsDatabase.getAccountComments(currentAccount().id);
      expect(stored[0].publishingState).toBe("already-published");
    });
    await testUtils.resetStores();
    const { result } = renderHook(() => useAccountComment({ commentIndex: 0 }));
    expect(result.current?.state).toBe("succeeded");
    expect(result.current?.cid).toBeUndefined();
  });
});
