import { act } from "@testing-library/react";
import testUtils from "../../lib/test-utils";
import * as accountsActionsInternal from "./accounts-actions-internal";
import accountsStore from "./accounts-store";
import accountsDatabase from "./accounts-database";
import PkcJsMock, { Comment } from "../../lib/pkc-js/pkc-js-mock";
import { setPkcJs } from "../../lib/pkc-js";

describe("accounts-actions-internal", () => {
  beforeAll(async () => {
    setPkcJs(PkcJsMock);
    await testUtils.resetDatabasesAndStores();
    testUtils.silenceReactWarnings();
  });

  afterAll(() => {
    testUtils.restoreAll();
  });

  const addStoredComment = async (cid: string, storedProps: any = {}) => {
    const account = Object.values(accountsStore.getState().accounts)[0];
    const storedComment = {
      cid,
      index: 0,
      accountId: account.id,
      timestamp: 1,
      title: "my post",
      communityAddress: "sub.bso",
      author: { address: account.author.address },
      ...storedProps,
    };
    await accountsDatabase.addAccountComment(account.id, storedComment as any);
    accountsStore.setState((s) => ({
      accountsComments: { ...s.accountsComments, [account.id]: [storedComment as any] },
      commentCidsToAccountsComments: {
        [cid]: { accountId: account.id, accountCommentIndex: 0 },
      },
    }));
    return { account, storedComment };
  };

  describe("ensureAccountEditsLoaded", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("merges fetched edits with optimistic edits added while lazy load is in flight", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      let resolveLoadedEdits: ((value: any) => void) | undefined;
      const getAccountEditsSpy = vi
        .spyOn(accountsDatabase, "getAccountEdits")
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveLoadedEdits = resolve;
            }) as any,
        );

      const loadPromise = accountsActionsInternal.ensureAccountEditsLoaded(account.id);
      const optimisticEdit = {
        commentCid: "cid-merge",
        content: "optimistic",
        timestamp: 20,
        clientId: "optimistic-1",
      };
      accountsStore.setState(({ accountsEdits }) => ({
        accountsEdits: {
          ...accountsEdits,
          [account.id]: {
            "cid-merge": [optimisticEdit],
          },
        },
      }));

      resolveLoadedEdits?.({
        "cid-merge": [{ commentCid: "cid-merge", spoiler: true, timestamp: 10 }],
        "cid-loaded": [{ commentCid: "cid-loaded", nsfw: true, timestamp: 15 }],
      });
      await loadPromise;

      expect(getAccountEditsSpy).toHaveBeenCalledWith(account.id);
      expect(accountsStore.getState().accountsEditsLoaded[account.id]).toBe(true);
      expect(accountsStore.getState().accountsEdits[account.id]["cid-merge"]).toEqual([
        { commentCid: "cid-merge", spoiler: true, timestamp: 10 },
        optimisticEdit,
      ]);
      expect(accountsStore.getState().accountsEdits[account.id]["cid-loaded"]).toEqual([
        { commentCid: "cid-loaded", nsfw: true, timestamp: 15 },
      ]);
    });
  });

  describe("startUpdatingAccountCommentOnCommentUpdateEvents", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("returns early when comment has no cid", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = { author: { address: "addr" }, timestamp: 1 } as any;
      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );
      expect(accountsStore.getState().accountsCommentsUpdating).toEqual({});
    });

    test("comment without .on: creates Comment via pkc.createComment", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const plainComment = {
        cid: "plain-cid",
        author: { address: account.author.address },
        communityAddress: "sub.bso",
        depth: 0,
      };
      await accountsDatabase.addAccountComment(account.id, {
        cid: "plain-cid",
        index: 0,
        accountId: account.id,
        timestamp: 1,
        author: { address: account.author.address },
      } as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [{ cid: "plain-cid", index: 0, accountId: account.id, timestamp: 1 }],
        },
        commentCidsToAccountsComments: {
          "plain-cid": { accountId: account.id, accountCommentIndex: 0 },
        },
      }));

      let createdComment: any;
      const origCreate = account.pkc.createComment.bind(account.pkc);
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        createdComment = await origCreate(opts);
        return createdComment;
      });

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        plainComment as any,
        account,
        0,
      );

      expect(account.pkc.createComment).toHaveBeenCalledWith(
        expect.objectContaining({
          cid: "plain-cid",
          author: expect.objectContaining({ address: account.author.address }),
          communityAddress: "sub.bso",
          depth: 0,
        }),
      );
      expect(createdComment.communityAddress).toBe("sub.bso");

      await act(async () => {
        createdComment.emit("update", { ...plainComment, cid: "plain-cid" });
      });

      await new Promise((r) => setTimeout(r, 50));
    });

    test("frozen live comment without communityAddress does not crash backfill fallback", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const updateListeners: Array<(c: any) => void> = [];
      const plainComment = Object.freeze({
        cid: "cid-frozen-community",
        on: (_: string, fn: (c: any) => void) => {
          updateListeners.push(fn);
        },
        emit: (_: string, c: any) => {
          updateListeners.forEach((fn) => fn(c));
        },
        removeAllListeners: () => {},
        stop: () => {},
        update: () => Promise.resolve(),
      });
      await accountsDatabase.addAccountComment(account.id, {
        cid: "cid-frozen-community",
        index: 0,
        accountId: account.id,
        timestamp: 1,
        author: { address: account.author.address },
        communityAddress: "sub.bso",
      } as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [
            {
              cid: "cid-frozen-community",
              index: 0,
              accountId: account.id,
              timestamp: 1,
              communityAddress: "sub.bso",
            },
          ],
        },
        commentCidsToAccountsComments: {
          "cid-frozen-community": { accountId: account.id, accountCommentIndex: 0 },
        },
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {},
        },
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        plainComment as any,
        account,
        0,
      );

      expect((plainComment as any).communityAddress).toBeUndefined();
    });

    test("returns early when account comment already updating", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = new Comment({ cid: "cid1", author: { address: account.author.address } });
      accountsStore.setState((s) => ({
        accountsCommentsUpdating: { ...s.accountsCommentsUpdating, [`${account.id}:cid1`]: true },
      }));
      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );
      expect(accountsStore.getState().accountsCommentsUpdating[`${account.id}:cid1`]).toBe(true);
    });

    test("account no longer has the comment: cleanup removeAllListeners/stop", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = new Comment({
        cid: "cid-orphan",
        author: { address: account.author.address },
      });
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [],
        },
        commentCidsToAccountsComments: {},
      }));

      const removeAllListenersSpy = vi.spyOn(comment, "removeAllListeners");
      const stopSpy = vi.spyOn(comment as any, "stop");

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );

      await act(async () => {
        comment.emit("update", { ...comment, cid: "cid-orphan" });
      });

      await new Promise((r) => setTimeout(r, 50));
      expect(removeAllListenersSpy).toHaveBeenCalled();
      expect(stopSpy).toHaveBeenCalled();
      expect(
        accountsStore.getState().accountsCommentsUpdating[`${account.id}:cid-orphan`],
      ).toBeUndefined();
    });

    test("removeAllListeners/stop throws: catch logs trace", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = new Comment({
        cid: "cid-throw",
        author: { address: account.author.address },
      });
      vi.spyOn(comment, "removeAllListeners").mockImplementation(() => {
        throw new Error("test throw");
      });
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [],
        },
        commentCidsToAccountsComments: {},
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );

      await act(async () => {
        comment.emit("update", { ...comment, cid: "cid-throw" });
      });

      await new Promise((r) => setTimeout(r, 50));
      vi.restoreAllMocks();
    });

    test("mapping cleanup when comment lacks removeAllListeners and stop (branches 66-67)", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const updateListeners: Array<(c: any) => void> = [];
      const plainComment = {
        cid: "cid-no-methods",
        on: (_: string, fn: (c: any) => void) => {
          updateListeners.push(fn);
        },
        emit: (_: string, c: any) => {
          updateListeners.forEach((fn) => fn(c));
        },
        update: () => Promise.resolve(),
      };
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [],
        },
        commentCidsToAccountsComments: {
          "cid-no-methods": { accountId: "other-id", accountCommentIndex: 0 },
        },
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        plainComment as any,
        account,
        0,
      );

      await act(async () => {
        (plainComment as any).emit("update", { cid: "cid-no-methods" });
      });

      await new Promise((r) => setTimeout(r, 50));
      expect(
        accountsStore.getState().accountsCommentsUpdating[`${account.id}:cid-no-methods`],
      ).toBeUndefined();
    });

    test("stop throws: catch logs trace (stop branch)", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = new Comment({
        cid: "cid-stop-throw",
        author: { address: account.author.address },
      });
      vi.spyOn(comment as any, "stop").mockImplementation(() => {
        throw new Error("stop throw");
      });
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [],
        },
        commentCidsToAccountsComments: {},
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );

      await act(async () => {
        comment.emit("update", { ...comment, cid: "cid-stop-throw" });
      });

      await new Promise((r) => setTimeout(r, 50));
      expect(
        accountsStore.getState().accountsCommentsUpdating[`${account.id}:cid-stop-throw`],
      ).toBeUndefined();
      vi.restoreAllMocks();
    });

    test("update with updatedComment.cid undefined: cleanup clears the comment's flag", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = new Comment({
        cid: "cid-undefined",
        author: { address: account.author.address },
      });
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [{ cid: "cid-undefined", index: 0, accountId: account.id, timestamp: 1 }],
        },
        commentCidsToAccountsComments: {
          "cid-undefined": { accountId: "other-id", accountCommentIndex: 0 },
        },
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );

      await act(async () => {
        comment.emit("update", { ...comment, cid: undefined });
      });

      await new Promise((r) => setTimeout(r, 50));
      expect(
        accountsStore.getState().accountsCommentsUpdating[`${account.id}:cid-undefined`],
      ).toBeUndefined();
    });

    test("update with replyPage.comments undefined: replyPage?.comments?.length || 0 branch (110)", async () => {
      const utilsMod = await import("../../lib/utils");
      vi.spyOn(utilsMod.default as any, "repliesAreValid").mockResolvedValue(true);

      const account = Object.values(accountsStore.getState().accounts)[0];
      const validReply = {
        cid: "reply-p1",
        author: { address: "r1" },
        communityAddress: "sub.bso",
        depth: 1,
        parentCid: "cid-undefined-comments",
      };
      const comment = new Comment({
        cid: "cid-undefined-comments",
        author: { address: account.author.address },
        communityAddress: "sub.bso",
        depth: 0,
      });
      (comment as any).replies = {
        pages: {
          page1: { comments: [validReply] },
          page2: { comments: undefined },
        },
      };
      await accountsDatabase.addAccountComment(account.id, {
        cid: "cid-undefined-comments",
        index: 0,
        accountId: account.id,
        timestamp: 1,
        author: { address: account.author.address },
      } as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [
            { cid: "cid-undefined-comments", index: 0, accountId: account.id, timestamp: 1 },
          ],
        },
        commentCidsToAccountsComments: {
          "cid-undefined-comments": { accountId: account.id, accountCommentIndex: 0 },
        },
        accountsCommentsReplies: { ...s.accountsCommentsReplies, [account.id]: {} },
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );

      const updatedComment = {
        cid: "cid-undefined-comments",
        communityAddress: "sub.bso",
        depth: 0,
        author: { address: account.author.address },
        replies: {
          pages: {
            page1: { comments: [validReply] },
            page2: { comments: undefined },
          },
        },
      };

      await act(async () => {
        comment.emit("update", updatedComment);
      });

      await new Promise((r) => setTimeout(r, 150));
      const replies = accountsStore.getState().accountsCommentsReplies[account.id] || {};
      expect(replies["reply-p1"]).toBeDefined();
    });

    test("update with replyPage null: replyPage?.comments?.length || 0 branch", async () => {
      const utilsMod = await import("../../lib/utils");
      vi.spyOn(utilsMod.default as any, "repliesAreValid").mockResolvedValue(true);

      const account = Object.values(accountsStore.getState().accounts)[0];
      const validReply = {
        cid: "reply-p1",
        author: { address: "r1" },
        communityAddress: "sub.bso",
        depth: 1,
        parentCid: "cid-null-page",
      };
      const comment = new Comment({
        cid: "cid-null-page",
        author: { address: account.author.address },
        communityAddress: "sub.bso",
        depth: 0,
      });
      (comment as any).replies = {
        pages: {
          page1: { comments: [validReply] },
          page2: null,
        },
      };
      await accountsDatabase.addAccountComment(account.id, {
        cid: "cid-null-page",
        index: 0,
        accountId: account.id,
        timestamp: 1,
        author: { address: account.author.address },
      } as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [{ cid: "cid-null-page", index: 0, accountId: account.id, timestamp: 1 }],
        },
        commentCidsToAccountsComments: {
          "cid-null-page": { accountId: account.id, accountCommentIndex: 0 },
        },
        accountsCommentsReplies: { ...s.accountsCommentsReplies, [account.id]: {} },
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );

      const updatedComment = {
        cid: "cid-null-page",
        communityAddress: "sub.bso",
        depth: 0,
        author: { address: account.author.address },
        replies: {
          pages: {
            page1: { comments: [validReply] },
            page2: null,
          },
        },
      };

      await act(async () => {
        comment.emit("update", updatedComment);
      });

      await new Promise((r) => setTimeout(r, 150));
      const replies = accountsStore.getState().accountsCommentsReplies[account.id] || {};
      expect(replies["reply-p1"]).toBeDefined();
    });

    test("mapping names another account and this one no longer has the comment: cleanup and return", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = new Comment({
        cid: "cid-wrong",
        author: { address: account.author.address },
      });
      await accountsDatabase.addAccountComment(account.id, {
        cid: "cid-wrong",
        index: 0,
        accountId: account.id,
        timestamp: 1,
        author: { address: account.author.address },
      } as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [],
        },
        commentCidsToAccountsComments: {
          "cid-wrong": { accountId: "other-account-id", accountCommentIndex: 0 },
        },
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );

      await act(async () => {
        comment.emit("update", { ...comment, cid: "cid-wrong" });
      });

      await new Promise((r) => setTimeout(r, 50));
      expect(
        accountsStore.getState().accountsCommentsUpdating[`${account.id}:cid-wrong`],
      ).toBeUndefined();
    });

    test("update with replies.pages undefined: uses empty object (branch 110)", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = new Comment({
        cid: "cid-no-pages",
        author: { address: account.author.address },
        communityAddress: "sub.bso",
        depth: 0,
      });
      (comment as any).replies = {};
      await accountsDatabase.addAccountComment(account.id, {
        cid: "cid-no-pages",
        index: 0,
        accountId: account.id,
        timestamp: 1,
        author: { address: account.author.address },
      } as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [{ cid: "cid-no-pages", index: 0, accountId: account.id, timestamp: 1 }],
        },
        commentCidsToAccountsComments: {
          "cid-no-pages": { accountId: account.id, accountCommentIndex: 0 },
        },
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );

      await act(async () => {
        comment.emit("update", {
          ...comment,
          cid: "cid-no-pages",
          replies: {},
        });
      });

      await new Promise((r) => setTimeout(r, 50));
    });

    test("moves history to the new client and ignores late events from the old client", async () => {
      const { account, storedComment } = await addStoredComment("edited-client");
      const comment = new Comment(storedComment);
      vi.spyOn(comment, "update").mockResolvedValue(undefined);
      const stop = vi.spyOn(comment, "stop");
      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );
      const lateUpdate = comment.listeners("update")[0];

      await accountsStore.getState().accountsActions.setAccount({
        ...account,
        pkcOptions: { ...account.pkcOptions, ipfsGatewayUrls: ["https://gateway.example"] },
      });
      expect(stop).toHaveBeenCalledTimes(1);
      expect(comment.listenerCount("update")).toBe(0);
      await vi.waitFor(() => {
        expect(accountsStore.getState().accountsComments[account.id][0].upvoteCount).toBe(3);
      });
      await lateUpdate({ ...storedComment, upvoteCount: 99 });
      expect(accountsStore.getState().accountsComments[account.id][0].upvoteCount).toBe(3);
    });

    test("a pending history request cannot revive a deleted account or use its successor", async () => {
      const { account, storedComment } = await addStoredComment("pending-client");
      const { accountsActions } = accountsStore.getState();
      await accountsActions.createAccount("remaining");
      const { accounts, accountNamesToAccountIds } = accountsStore.getState();
      const remaining = accounts[accountNamesToAccountIds.remaining];
      const createOnRemaining = vi.spyOn(remaining.pkc, "createComment");
      const destroy = (account.pkc.destroy = vi.fn());
      const pending = Promise.withResolvers<Comment>();
      vi.spyOn(account.pkc, "createComment").mockReturnValueOnce(pending.promise);
      const start = accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        storedComment,
        account,
        0,
      );
      await accountsActions.deleteAccount(account.name);
      expect(destroy).not.toHaveBeenCalled();
      expect(accountsStore.getState().accountsCommentsUpdating).toEqual({});

      const comment = new Comment(storedComment);
      const stop = vi.spyOn(comment, "stop");
      const update = vi.spyOn(comment, "update");
      pending.resolve(comment);
      await start;
      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        storedComment,
        account,
        0,
      );
      expect(stop).toHaveBeenCalledTimes(1);
      expect(update).not.toHaveBeenCalled();
      expect(createOnRemaining).not.toHaveBeenCalled();
      expect(destroy).toHaveBeenCalledTimes(1);
    });

    test("keeps updating a comment that two accounts hold, in both accounts", async () => {
      // e.g. a backup of an identity imported next to the account it was exported from
      const firstAccount = Object.values(accountsStore.getState().accounts)[0];
      await accountsStore.getState().accountsActions.createAccount("second account");
      const { accounts, accountNamesToAccountIds } = accountsStore.getState();
      const secondAccount = accounts[accountNamesToAccountIds["second account"]];
      const storedComment = {
        cid: "shared-cid",
        content: "shared",
        communityAddress: "sub.bso",
        timestamp: 1,
        author: { address: firstAccount.author.address },
      };
      for (const account of [firstAccount, secondAccount]) {
        await accountsDatabase.addAccountComment(account.id, storedComment as any);
      }
      accountsStore.setState((state) => ({
        accountsComments: {
          ...state.accountsComments,
          [firstAccount.id]: [{ ...storedComment, index: 0, accountId: firstAccount.id }],
          [secondAccount.id]: [{ ...storedComment, index: 0, accountId: secondAccount.id }],
        },
        // the cid mapping names only the last account holding the comment
        commentCidsToAccountsComments: {
          "shared-cid": { accountId: secondAccount.id, accountCommentIndex: 0 },
        },
      }));
      const firstComment = new Comment(storedComment);
      const secondComment = new Comment(storedComment);
      const firstStop = vi.spyOn(firstComment, "stop");
      const secondStop = vi.spyOn(secondComment, "stop");

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        firstComment,
        firstAccount,
        0,
      );
      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        secondComment,
        secondAccount,
        0,
      );

      // each comment emits one update with vote counts after comment.update()
      await vi.waitFor(() => {
        const { accountsComments } = accountsStore.getState();
        expect(accountsComments[firstAccount.id][0].upvoteCount).toBe(3);
        expect(accountsComments[secondAccount.id][0].upvoteCount).toBe(3);
      });
      expect(firstStop).not.toHaveBeenCalled();
      const persistedComments = await accountsDatabase.getAccountsComments([
        firstAccount.id,
        secondAccount.id,
      ]);
      expect(persistedComments[firstAccount.id][0].upvoteCount).toBe(3);
      expect(persistedComments[secondAccount.id][0].upvoteCount).toBe(3);

      await accountsStore.getState().accountsActions.deleteAccount(firstAccount.name);
      expect(firstStop).toHaveBeenCalledTimes(1);
      expect(secondStop).not.toHaveBeenCalled();
      expect(accountsStore.getState().accountsCommentsUpdating).toEqual({
        [`${secondAccount.id}:shared-cid`]: true,
      });
    });

    const watchReplies = async () => {
      const { account, storedComment } = await addStoredComment("watched-post");
      const comment = new Comment(storedComment);
      vi.spyOn(comment, "update").mockResolvedValue(undefined);
      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );
      const onUpdate = comment.listeners("update")[0];
      const refresh = async (upvoteCount = 1, displayName = "Alice", includeBob = true) => {
        const parent = { parentCid: storedComment.cid, communityAddress: "sub.bso", depth: 1 };
        const comments = [
          {
            ...parent,
            cid: "a",
            timestamp: 2,
            flair: null,
            author: { address: "alice", displayName },
          },
          { ...parent, cid: "b", timestamp: 3, author: { address: "bob" } },
        ];
        await onUpdate({
          ...storedComment,
          upvoteCount,
          depth: 0,
          replies: { pages: { best: { comments: includeBob ? comments : comments.slice(0, 1) } } },
        });
      };
      return { account, refresh };
    };

    test.each([true, false])(
      "a stale refresh keeps another tab's markedAsRead=%s",
      async (markedAsRead) => {
        const { account, refresh } = await watchReplies();
        await refresh();
        if (!markedAsRead) await accountsActionsInternal.markNotificationAsRead(account, "a");
        const stale = accountsStore.getState().accountsCommentsReplies;
        if (markedAsRead) await accountsActionsInternal.markNotificationAsRead(account, "a");
        else await accountsActionsInternal.markNotificationAsUnread(account, "a");

        // The second tab still has its original snapshot but shares the reply cache.
        accountsStore.setState({ accountsCommentsReplies: stale });
        expect(stale[account.id].a.markedAsRead).toBe(!markedAsRead);
        expect(stale[account.id].a.flair).toBeNull();
        await refresh(2, "Alicia");
        const expected = { markedAsRead, author: { displayName: "Alicia" } };
        expect(await accountsDatabase.getAccountCommentsReplies(account.id)).toMatchObject({
          a: expected,
        });
        expect(accountsStore.getState().accountsCommentsReplies[account.id].a).toMatchObject(
          expected,
        );
      },
    );

    test.each(["one", "all"])(
      "marking %s read from a stale tab keeps refreshed reply content",
      async (target) => {
        const { account, refresh } = await watchReplies();
        await refresh();
        const stale = accountsStore.getState().accountsCommentsReplies;
        await refresh(2, "Alicia");
        accountsStore.setState({ accountsCommentsReplies: stale });
        if (target === "one") await accountsActionsInternal.markNotificationAsRead(account, "a");
        else await accountsActionsInternal.markNotificationsAsRead(account);
        expect(await accountsDatabase.getAccountCommentsReplies(account.id)).toMatchObject({
          a: { markedAsRead: true, author: { displayName: "Alicia" } },
          b: { markedAsRead: target === "all" },
        });
      },
    );

    test("preserves unchanged comments and notifications while reflecting votes and nested reply changes", async () => {
      const { account, refresh } = await watchReplies();
      await refresh();
      await accountsActionsInternal.markNotificationAsRead(account, "a");
      const before = accountsStore.getState();
      const replies = before.accountsCommentsReplies[account.id];
      expect(replies.b).toBeDefined();

      await refresh();
      expect(accountsStore.getState()).toBe(before);

      await refresh(2);
      const voted = accountsStore.getState();
      expect(voted.accountsComments[account.id][0].upvoteCount).toBe(2);
      expect(voted.accountsCommentsReplies).toBe(before.accountsCommentsReplies);
      expect(voted.accountsDeletedNotifications).toBe(before.accountsDeletedNotifications);

      await refresh(2, "Alicia");
      const edited = accountsStore.getState();
      expect(edited.accountsComments).toBe(voted.accountsComments);
      expect(edited.accountsCommentsReplies[account.id].a).toMatchObject({
        author: { displayName: "Alicia" },
        markedAsRead: true,
      });
      expect(edited.accountsCommentsReplies[account.id].b).toBe(replies.b);
      expect(edited.accountsDeletedNotifications).toBe(before.accountsDeletedNotifications);
    });

    test("a slow reply validation keeps unique replies without undoing a newer edit", async () => {
      const { account, refresh } = await watchReplies();
      const validating = Promise.withResolvers<void>();
      const release = Promise.withResolvers<boolean>();
      const { default: utils } = await import("../../lib/utils");
      const validate = utils.repliesAreValid;
      utils.repliesAreValid = vi.fn(validate).mockImplementationOnce(() => {
        validating.resolve();
        return release.promise;
      });
      const older = refresh();
      await validating.promise;
      try {
        await refresh(2, "Alicia", false);
        await accountsActionsInternal.markNotificationAsRead(account, "a");
      } finally {
        release.resolve(true);
        utils.repliesAreValid = validate;
        await older;
      }

      const expected = {
        a: { author: { displayName: "Alicia" }, markedAsRead: true },
        b: { author: { address: "bob" }, markedAsRead: false },
      };
      expect
        .soft(accountsStore.getState().accountsCommentsReplies[account.id])
        .toMatchObject(expected);
      expect(await accountsDatabase.getAccountCommentsReplies(account.id)).toMatchObject(expected);
    });

    test("identical refresh retries a failed write and honors a concurrent cross-tab deletion", async () => {
      const { account, refresh } = await watchReplies();
      const persist = accountsDatabase.addAccountCommentReply;
      const spy = vi
        .spyOn(accountsDatabase, "addAccountCommentReply")
        .mockRejectedValueOnce(Error("disk full"));
      try {
        await refresh();
        const before = accountsStore.getState().accountsCommentsReplies;
        expect(before[account.id].a).toBeDefined();
        expect(await accountsDatabase.getAccountCommentsReplies(account.id)).not.toHaveProperty(
          "a",
        );

        await refresh();
        expect(accountsStore.getState().accountsCommentsReplies).toBe(before);
        expect(await accountsDatabase.getAccountCommentsReplies(account.id)).toHaveProperty("a");

        spy.mockImplementationOnce(async (id, reply, change) => {
          const saved = await persist(id, reply, change);
          await accountsDatabase.addAccountDeletedNotification(id, reply.cid);
          return saved;
        });
        await refresh();
        const after = accountsStore.getState();
        expect(after.accountsDeletedNotifications[account.id].a).toBe(true);
        expect(after.accountsCommentsReplies[account.id].a).toBeUndefined();
        expect(after.accountsCommentsReplies[account.id].b).toBe(before[account.id].b);
      } finally {
        spy.mockRestore();
      }
    });

    test("update with hasReplies and repliesAreValid: updates accountsCommentsReplies", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = new Comment({
        cid: "cid-replies",
        author: { address: account.author.address },
        communityAddress: "sub.bso",
        depth: 0,
      });
      const validReply = {
        cid: "reply-1",
        author: { address: "r1" },
        communityAddress: "sub.bso",
        depth: 1,
        parentCid: "cid-replies",
      };
      (comment as any).replies = {
        pages: {
          page1: { comments: [validReply] },
        },
      };
      await accountsDatabase.addAccountComment(account.id, {
        cid: "cid-replies",
        index: 0,
        accountId: account.id,
        timestamp: 1,
        author: { address: account.author.address },
      } as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [{ cid: "cid-replies", index: 0, accountId: account.id, timestamp: 1 }],
        },
        commentCidsToAccountsComments: {
          "cid-replies": { accountId: account.id, accountCommentIndex: 0 },
        },
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {},
        },
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );

      const updatedComment = {
        ...comment,
        cid: "cid-replies",
        communityAddress: "sub.bso",
        depth: 0,
        replies: {
          pages: {
            page1: { comments: [validReply] },
          },
        },
      };

      await act(async () => {
        comment.emit("update", updatedComment);
      });

      await new Promise((r) => setTimeout(r, 150));
      const replies = accountsStore.getState().accountsCommentsReplies[account.id] || {};
      expect(replies["reply-1"]).toBeDefined();
    });

    test("update backfills root communityAddress and preserves reply community fields", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = new Comment({
        cid: "cid-legacy-replies",
        author: { address: account.author.address },
        depth: 0,
      });
      const legacyReply = {
        cid: "reply-legacy",
        author: { address: "r1" },
        communityAddress: "sub.bso",
        depth: 1,
        parentCid: "cid-legacy-replies",
        timestamp: 2,
      };
      await accountsDatabase.addAccountComment(account.id, {
        cid: "cid-legacy-replies",
        index: 0,
        accountId: account.id,
        timestamp: 1,
        author: { address: account.author.address },
        communityAddress: "sub.bso",
      } as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [
            {
              cid: "cid-legacy-replies",
              index: 0,
              accountId: account.id,
              timestamp: 1,
              communityAddress: "sub.bso",
            },
          ],
        },
        commentCidsToAccountsComments: {
          "cid-legacy-replies": { accountId: account.id, accountCommentIndex: 0 },
        },
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {},
        },
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );

      expect(comment.communityAddress).toBe("sub.bso");

      await act(async () => {
        comment.emit("update", {
          cid: "cid-legacy-replies",
          author: { address: account.author.address },
          depth: 0,
          replies: {
            pages: {
              page1: { comments: [legacyReply] },
            },
          },
        });
      });

      await new Promise((r) => setTimeout(r, 150));

      const storedComment = accountsStore.getState().accountsComments[account.id]?.[0];
      expect(storedComment?.communityAddress).toBe("sub.bso");

      const replies = accountsStore.getState().accountsCommentsReplies[account.id] || {};
      expect(replies["reply-legacy"]).toBeDefined();
      expect(replies["reply-legacy"].communityAddress).toBe("sub.bso");
    });

    test("update with hasReplies but accountsCommentsReplies[account.id] missing: logs error", async () => {
      const utilsMod = await import("../../lib/utils");
      vi.spyOn(utilsMod.default as any, "repliesAreValid").mockResolvedValue(true);

      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = new Comment({
        cid: "cid-replies",
        author: { address: account.author.address },
        communityAddress: "sub.bso",
        depth: 0,
      });
      (comment as any).replies = {
        pages: {
          page1: {
            comments: [
              {
                cid: "reply-1",
                author: { address: "r1" },
                communityAddress: "sub.bso",
                depth: 1,
                parentCid: "cid-replies",
              },
            ],
          },
        },
      };
      await accountsDatabase.addAccountComment(account.id, {
        cid: "cid-replies",
        index: 0,
        accountId: account.id,
        timestamp: 1,
        author: { address: account.author.address },
      } as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [{ cid: "cid-replies", index: 0, accountId: account.id, timestamp: 1 }],
        },
        commentCidsToAccountsComments: {
          "cid-replies": { accountId: account.id, accountCommentIndex: 0 },
        },
        accountsCommentsReplies: {},
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );

      const updatedComment = {
        cid: "cid-replies",
        communityAddress: "sub.bso",
        depth: 0,
        author: { address: account.author.address },
        replies: {
          pages: {
            page1: {
              comments: [
                {
                  cid: "reply-1",
                  author: { address: "r1" },
                  communityAddress: "sub.bso",
                  depth: 1,
                  parentCid: "cid-replies",
                },
              ],
            },
          },
        },
      };

      await act(async () => {
        comment.emit("update", updatedComment);
      });

      await new Promise((r) => setTimeout(r, 150));
    });

    test("update with replyPage without comments: hits replyPage?.comments||0 branch", async () => {
      const utilsMod = await import("../../lib/utils");
      vi.spyOn(utilsMod.default as any, "repliesAreValid").mockResolvedValue(true);

      const account = Object.values(accountsStore.getState().accounts)[0];
      const subAddr = "sub-mixed-pages.bso";
      const comment = new Comment({
        cid: "cid-mixed-pages",
        author: { address: account.author.address },
        communityAddress: subAddr,
        depth: 0,
      });
      const validReply = {
        cid: "reply-from-p1",
        author: { address: "r1" },
        communityAddress: subAddr,
        depth: 1,
        parentCid: "cid-mixed-pages",
      };
      (comment as any).replies = {
        pages: {
          page1: { comments: [validReply] },
          page2: {},
        },
      };
      await accountsDatabase.addAccountComment(account.id, {
        cid: "cid-mixed-pages",
        index: 0,
        accountId: account.id,
        timestamp: 1,
        author: { address: account.author.address },
      } as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [{ cid: "cid-mixed-pages", index: 0, accountId: account.id, timestamp: 1 }],
        },
        commentCidsToAccountsComments: {
          "cid-mixed-pages": { accountId: account.id, accountCommentIndex: 0 },
        },
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {},
        },
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );

      const updatedComment = {
        cid: "cid-mixed-pages",
        communityAddress: subAddr,
        depth: 0,
        author: { address: account.author.address },
        replies: {
          pages: {
            page1: { comments: [validReply] },
            page2: {},
          },
        },
      };

      await act(async () => {
        comment.emit("update", updatedComment);
      });

      await new Promise((r) => setTimeout(r, 150));
      const replies = accountsStore.getState().accountsCommentsReplies[account.id] || {};
      expect(replies["reply-from-p1"]).toBeDefined();
    });

    test("update with reply markedAsRead: preserves markedAsRead", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = new Comment({
        cid: "cid-marked",
        author: { address: account.author.address },
        communityAddress: "sub.bso",
      });
      (comment as any).replies = {
        pages: {
          page1: { comments: [{ cid: "reply-read", author: { address: "r1" } }] },
        },
      };
      await accountsDatabase.addAccountComment(account.id, {
        cid: "cid-marked",
        index: 0,
        accountId: account.id,
        timestamp: 1,
        author: { address: account.author.address },
      } as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [{ cid: "cid-marked", index: 0, accountId: account.id, timestamp: 1 }],
        },
        commentCidsToAccountsComments: {
          "cid-marked": { accountId: account.id, accountCommentIndex: 0 },
        },
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: { "reply-read": { cid: "reply-read", markedAsRead: true } },
        },
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );

      const updatedComment = {
        ...comment,
        cid: "cid-marked",
        replies: {
          pages: {
            page1: { comments: [{ cid: "reply-read", author: { address: "r1" } }] },
          },
        },
      };

      await act(async () => {
        comment.emit("update", updatedComment);
      });

      await new Promise((r) => setTimeout(r, 150));
      const replies = accountsStore.getState().accountsCommentsReplies[account.id] || {};
      expect(replies["reply-read"]?.markedAsRead).toBe(true);
    });

    test("account deleted during update: logs error and returns empty", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = new Comment({ cid: "cid-del", author: { address: account.author.address } });
      await accountsDatabase.addAccountComment(account.id, {
        cid: "cid-del",
        index: 0,
        accountId: account.id,
        timestamp: 1,
        author: { address: account.author.address },
      } as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [{ cid: "cid-del", index: 0, accountId: account.id, timestamp: 1 }],
        },
        commentCidsToAccountsComments: {
          "cid-del": { accountId: account.id, accountCommentIndex: 0 },
        },
      }));

      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );

      accountsStore.setState(({ accountsComments }) => {
        const next = { ...accountsComments };
        delete next[account.id];
        return { accountsComments: next };
      });

      await act(async () => {
        comment.emit("update", { ...comment, cid: "cid-del" });
      });

      await new Promise((r) => setTimeout(r, 50));
    });
  });

  describe("addCidToAccountComment", () => {
    test("matching a claimed name and timestamp does not attach a different signer's cid", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const pending = {
        timestamp: 1,
        index: 0,
        accountId: account.id,
        author: { publicKey: account.signer.address, name: "same.bso", address: "same.bso" },
      };
      accountsStore.setState({ accountsComments: { [account.id]: [pending] } });
      await accountsActionsInternal.addCidToAccountComment({
        cid: "other",
        timestamp: 1,
        author: { publicKey: "other-key", name: "same.bso", address: "same.bso" },
      });
      expect(accountsStore.getState().accountsComments[account.id][0].cid).toBeUndefined();
    });
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("no-author: returns early when no account comments without cids for author", async () => {
      const comment = { cid: "new-cid", author: { address: "unknown-addr" }, timestamp: 999 };
      await accountsActionsInternal.addCidToAccountComment(comment as any);
      const { accountsComments } = accountsStore.getState();
      const allComments = Object.values(accountsComments).flat();
      expect(allComments.some((c: any) => c.cid === "new-cid")).toBe(false);
    });

    test("no-match: timestamp mismatch", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const ts = Math.floor(Date.now() / 1000);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [
            {
              timestamp: ts,
              index: 0,
              accountId: account.id,
              author: { publicKey: account.author.publicKey, address: account.author.address },
            },
          ],
        },
      }));

      const comment = {
        cid: "new-cid",
        author: { publicKey: account.author.publicKey, address: account.author.address },
        timestamp: ts + 100,
      };
      await accountsActionsInternal.addCidToAccountComment(comment as any);

      const comments = accountsStore.getState().accountsComments[account.id] || [];
      expect(comments[0]?.cid).toBeUndefined();
    });

    test("match: adds cid and updates mapping", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const ts = Math.floor(Date.now() / 1000);
      const pendingComment = {
        timestamp: ts,
        index: 0,
        accountId: account.id,
        author: { publicKey: account.author.publicKey, address: account.author.address },
      };
      await accountsDatabase.addAccountComment(account.id, pendingComment as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [pendingComment],
        },
      }));

      const comment = new Comment({
        cid: "matched-cid",
        author: { publicKey: account.author.publicKey, address: account.author.address },
        timestamp: ts,
      });
      const publicUpdate = vi.fn();
      comment.on("update", publicUpdate);
      const stop = vi.spyOn(comment, "stop");

      await accountsActionsInternal.addCidToAccountComment(comment);

      // A second arrival must not reuse the pending row after its CID was assigned.
      await accountsActionsInternal.addCidToAccountComment({
        cid: "later-cid",
        author: comment.author,
        timestamp: ts,
      });
      const comments = accountsStore.getState().accountsComments[account.id] || [];
      expect(comments[0]?.cid).toBe("matched-cid");
      expect(accountsStore.getState().commentCidsToAccountsComments["matched-cid"]).toEqual({
        accountId: account.id,
        accountCommentIndex: 0,
      });
      accountsActionsInternal.stopAccountCommentUpdates(account.id);
      expect(stop).not.toHaveBeenCalled();
      expect(comment.listeners("update")).toEqual([publicUpdate]);
    });

    test("failed comment update releases the account watcher", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const ts = Math.floor(Date.now() / 1000);
      const pendingComment = {
        timestamp: ts,
        index: 0,
        accountId: account.id,
        author: { publicKey: account.author.publicKey, address: account.author.address },
      };
      await accountsDatabase.addAccountComment(account.id, pendingComment as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [pendingComment],
        },
      }));

      const comment = new Comment({
        cid: "err-cid",
        author: { publicKey: account.author.publicKey, address: account.author.address },
        timestamp: ts,
      });
      const privateComment = new Comment({
        cid: comment.cid,
        author: comment.author,
        timestamp: ts,
      });
      vi.spyOn(account.pkc, "createComment").mockResolvedValueOnce(privateComment);
      vi.spyOn(privateComment, "update").mockRejectedValueOnce(new Error("update failed"));
      const stop = vi.spyOn(privateComment, "stop");

      await accountsActionsInternal.addCidToAccountComment(comment);

      await vi.waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
      expect(accountsStore.getState().accountsCommentsUpdating).toEqual({});
    });

    test("addCidToAccountComment startUpdatingAccountCommentOnCommentUpdateEvents rejects: catch logs error", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const ts = Math.floor(Date.now() / 1000);
      const pendingComment = {
        timestamp: ts,
        index: 0,
        accountId: account.id,
        author: { publicKey: account.author.publicKey, address: account.author.address },
      };
      await accountsDatabase.addAccountComment(account.id, pendingComment as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [pendingComment],
        },
      }));

      const plainComment = {
        cid: "plain-cid",
        author: { publicKey: account.author.publicKey, address: account.author.address },
        timestamp: ts,
      };
      vi.spyOn(account.pkc, "createComment").mockRejectedValueOnce(
        new Error("createComment failed"),
      );

      await accountsActionsInternal.addCidToAccountComment(plainComment as any);

      await vi.waitFor(() => expect(accountsStore.getState().accountsCommentsUpdating).toEqual({}));
    });

    test("pending comments: no accountsComments returns early", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      accountsStore.setState((s) => ({
        ...s,
        accountsComments: undefined as any,
      }));

      const comment = {
        cid: "c1",
        author: { publicKey: account.author.publicKey, address: account.author.address },
        timestamp: 1,
      };
      await accountsActionsInternal.addCidToAccountComment(comment as any);

      accountsStore.setState((s) => ({
        ...s,
        accountsComments: { [account.id]: [] },
      }));
    });

    test("pending comments: account without author skips", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const accountNoAuthor = { ...account, id: "no-author-id", author: {} };
      accountsStore.setState((s) => ({
        accounts: { ...s.accounts, [accountNoAuthor.id]: accountNoAuthor },
        accountsComments: {
          ...s.accountsComments,
          [accountNoAuthor.id]: [{ timestamp: 1, index: 0, accountId: accountNoAuthor.id }],
        },
      }));

      const comment = { cid: "c1", author: { address: "some-addr" }, timestamp: 1 };
      await accountsActionsInternal.addCidToAccountComment(comment as any);

      const comments = accountsStore.getState().accountsComments[accountNoAuthor.id] || [];
      expect(comments[0]?.cid).toBeUndefined();
    });

    test("pending comments: accountId in accountsComments but not in accounts continues (branch 261/262)", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          "orphan-account-id": [{ timestamp: 1, index: 0, accountId: "orphan-account-id" }],
        },
      }));

      const comment = {
        cid: "c1",
        author: { publicKey: account.author.publicKey, address: account.author.address },
        timestamp: 1,
      };
      await accountsActionsInternal.addCidToAccountComment(comment as any);
    });

    test("pending comments: accountComment with cid skips block (branch 261 false)", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [{ cid: "has-cid", timestamp: 1, index: 0, accountId: account.id }],
        },
      }));

      const comment = {
        cid: "c1",
        author: { publicKey: account.author.publicKey, address: account.author.address },
        timestamp: 1,
      };
      await accountsActionsInternal.addCidToAccountComment(comment as any);
    });

    test("pending comments: multiple accountComments without cid from same author (branch 266 false)", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const account2 = { ...account, id: "second-account-id" };
      await accountsDatabase.addAccountComment(account.id, {
        timestamp: 1,
        index: 0,
        accountId: account.id,
        author: { publicKey: account.author.publicKey, address: account.author.address },
      } as any);
      await accountsDatabase.addAccountComment(account2.id, {
        timestamp: 2,
        index: 0,
        accountId: account2.id,
        author: { address: account2.author.address },
      } as any);
      accountsStore.setState((s) => ({
        accounts: { ...s.accounts, [account2.id]: account2 },
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [{ timestamp: 1, index: 0, accountId: account.id }],
          [account2.id]: [{ timestamp: 2, index: 0, accountId: account2.id }],
        },
      }));

      const comment = {
        cid: "c1",
        author: { publicKey: account.author.publicKey, address: account.author.address },
        timestamp: 1,
      };
      await accountsActionsInternal.addCidToAccountComment(comment as any);
    });

    test("does not attach a CID to an ambiguous signer and timestamp across accounts", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const author = { publicKey: "shared-signer" };
      const pending = { timestamp: 42, index: 0, author };
      accountsStore.setState({
        accounts: { [account.id]: account, other: { ...account, id: "other" } },
        accountsComments: {
          [account.id]: [{ ...pending, accountId: account.id }],
          other: [{ ...pending, accountId: "other" }],
        },
      });
      const write = vi.spyOn(accountsDatabase, "addAccountComment").mockResolvedValue(undefined);
      try {
        await accountsActionsInternal.addCidToAccountComment({
          author,
          timestamp: 42,
          cid: "ambiguous",
        });
        expect(write).not.toHaveBeenCalled();
        expect(accountsStore.getState().commentCidsToAccountsComments.ambiguous).toBeUndefined();
      } finally {
        write.mockRestore();
      }
    });

    test("reuses the pending index without reading history again for unrelated comments", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const readAuthor = vi.fn(() => account.author);
      const readContent = vi.fn(() => "already published");
      const history = [
        {
          accountId: account.id,
          index: 0,
          cid: "published",
          get content() {
            return readContent();
          },
        },
        {
          accountId: account.id,
          index: 1,
          timestamp: 42,
          get author() {
            return readAuthor();
          },
        },
      ];
      accountsStore.setState({ accountsComments: { [account.id]: history } });

      for (const cid of ["first", "second", "third"]) {
        await accountsActionsInternal.addCidToAccountComment({
          cid,
          author: { publicKey: "other-key" },
          timestamp: 42,
        });
      }

      expect(readContent).not.toHaveBeenCalled();
      expect(readAuthor).toHaveBeenCalledTimes(1);
    });

    test("refreshes the fallback signer for a legacy pending row when only accounts change", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const pending = { accountId: account.id, index: 0, timestamp: 42 };
      await accountsDatabase.addAccountComment(account.id, pending);
      accountsStore.setState({ accountsComments: { [account.id]: [pending] } });
      const incoming = { cid: "match", timestamp: 42, author: account.author };
      accountsStore.setState({
        accounts: { [account.id]: { ...account, author: { publicKey: "previous-key" } } },
      });
      await accountsActionsInternal.addCidToAccountComment(incoming);
      expect(accountsStore.getState().accountsComments[account.id][0].cid).toBeUndefined();

      accountsStore.setState({ accounts: { [account.id]: account } });
      await accountsActionsInternal.addCidToAccountComment(incoming);
      expect(accountsStore.getState().accountsComments[account.id][0].cid).toBe("match");
    });
  });

  describe("markNotificationsAsRead", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("unread-only: marks only unread replies as read", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      accountsStore.setState((s) => ({
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {
            "reply-1": { cid: "reply-1", markedAsRead: false },
            "reply-2": { cid: "reply-2", markedAsRead: true },
          },
        },
      }));

      const before = accountsStore.getState();
      await accountsActionsInternal.markNotificationsAsRead(account);

      const { accountsCommentsReplies, accountsDeletedNotifications } = accountsStore.getState();
      const replies = accountsCommentsReplies[account.id];
      expect(replies["reply-1"]?.markedAsRead).toBe(true);
      expect(replies["reply-2"]).toBe(before.accountsCommentsReplies[account.id]["reply-2"]);
      expect(accountsDeletedNotifications).toBe(before.accountsDeletedNotifications);
    });

    test("all already read: no-op state update still runs", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      accountsStore.setState((s) => ({
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {
            "reply-1": { cid: "reply-1", markedAsRead: true },
          },
        },
      }));

      await accountsActionsInternal.markNotificationsAsRead(account);

      const replies = accountsStore.getState().accountsCommentsReplies[account.id] || {};
      expect(replies["reply-1"]?.markedAsRead).toBe(true);
    });

    test("skips and prunes cross-tab deleted notifications recorded in durable storage", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      await accountsDatabase.addAccountDeletedNotification(account.id, "reply-deleted");
      accountsStore.setState((s) => ({
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {
            "reply-1": { cid: "reply-1", markedAsRead: false, timestamp: 1 },
            "reply-deleted": { cid: "reply-deleted", markedAsRead: false, timestamp: 2 },
          },
        },
        accountsDeletedNotifications: {
          ...s.accountsDeletedNotifications,
          [account.id]: {},
        },
      }));

      await accountsActionsInternal.markNotificationsAsRead(account);

      const replies = accountsStore.getState().accountsCommentsReplies[account.id] || {};
      expect(replies["reply-1"]?.markedAsRead).toBe(true);
      expect(replies["reply-deleted"]).toBeUndefined();
      expect(
        accountsStore.getState().accountsDeletedNotifications[account.id]["reply-deleted"],
      ).toBe(true);

      // also prunes when the cross-tab deleted notification was the only unread entry
      await accountsDatabase.addAccountDeletedNotification(account.id, "reply-only-deleted");
      accountsStore.setState((s) => ({
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {
            ...s.accountsCommentsReplies[account.id],
            "reply-only-deleted": { cid: "reply-only-deleted", markedAsRead: false, timestamp: 3 },
          },
        },
      }));

      await accountsActionsInternal.markNotificationsAsRead(account);
      expect(
        accountsStore.getState().accountsCommentsReplies[account.id]["reply-only-deleted"],
      ).toBeUndefined();
      expect(
        accountsStore.getState().accountsDeletedNotifications[account.id]["reply-only-deleted"],
      ).toBe(true);
    });

    test("reconciles already-persisted replies into store when a later bulk-read write fails", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      accountsStore.setState((s) => ({
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {
            "reply-1": { cid: "reply-1", markedAsRead: false, timestamp: 1 },
            "reply-2": { cid: "reply-2", markedAsRead: false, timestamp: 2 },
          },
        },
      }));

      const origAddReply = accountsDatabase.addAccountCommentReply;
      const spy = vi
        .spyOn(accountsDatabase, "addAccountCommentReply")
        .mockImplementation(async (accountId, reply, change) => {
          if (reply.cid === "reply-2") {
            throw Error("disk full");
          }
          return origAddReply(accountId, reply, change);
        });

      try {
        await expect(accountsActionsInternal.markNotificationsAsRead(account)).rejects.toThrow(
          "disk full",
        );
        const replies = accountsStore.getState().accountsCommentsReplies[account.id];
        expect(replies["reply-1"]?.markedAsRead).toBe(true);
        expect(replies["reply-2"]?.markedAsRead).toBe(false);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe("individual notification read, unread and delete actions", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("markNotificationAsRead and markNotificationAsUnread update only the target reply and persist", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const reply1 = { cid: "reply-1", content: "one", timestamp: 1, markedAsRead: false };
      const reply2 = { cid: "reply-2", content: "two", timestamp: 2, markedAsRead: false };
      await accountsDatabase.addAccountCommentReply(account.id, reply1 as any);
      await accountsDatabase.addAccountCommentReply(account.id, reply2 as any);
      accountsStore.setState((s) => ({
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {
            "reply-1": reply1,
            "reply-2": reply2,
          },
        },
      }));

      await accountsActionsInternal.markNotificationAsRead(account, "reply-1");
      expect(
        accountsStore.getState().accountsCommentsReplies[account.id]["reply-1"]?.markedAsRead,
      ).toBe(true);
      expect(
        accountsStore.getState().accountsCommentsReplies[account.id]["reply-2"]?.markedAsRead,
      ).toBe(false);
      let persisted = await accountsDatabase.getAccountCommentsReplies(account.id);
      expect((persisted as any)["reply-1"]?.markedAsRead).toBe(true);
      expect((persisted as any)["reply-2"]?.markedAsRead).toBe(false);

      await accountsActionsInternal.markNotificationAsUnread(account, "reply-1");
      expect(
        accountsStore.getState().accountsCommentsReplies[account.id]["reply-1"]?.markedAsRead,
      ).toBe(false);
      persisted = await accountsDatabase.getAccountCommentsReplies(account.id);
      expect((persisted as any)["reply-1"]?.markedAsRead).toBe(false);
    });

    test("deleteNotification persists outside the reply LRU and never resurrects on updates, cross-tab refresh, or LRU clear", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = new Comment({
        cid: "cid-delete-persist",
        author: { address: account.author.address },
        communityAddress: "sub.bso",
        depth: 0,
      });
      await accountsDatabase.addAccountComment(account.id, {
        cid: "cid-delete-persist",
        index: 0,
        accountId: account.id,
        timestamp: 1,
        author: { address: account.author.address },
        communityAddress: "sub.bso",
      } as any);
      const reply1 = {
        cid: "reply-keep",
        content: "keep",
        author: { address: "r1" },
        communityAddress: "sub.bso",
        parentCid: "cid-delete-persist",
        timestamp: 10,
        markedAsRead: false,
      };
      const reply2 = {
        cid: "reply-remove",
        content: "remove",
        author: { address: "r2" },
        communityAddress: "sub.bso",
        parentCid: "cid-delete-persist",
        timestamp: 20,
        markedAsRead: false,
      };
      const replyCrossTabDeleted = {
        cid: "reply-cross-tab-deleted",
        content: "deleted in another tab",
        author: { address: "r4" },
        communityAddress: "sub.bso",
        parentCid: "cid-delete-persist",
        timestamp: 25,
        markedAsRead: false,
      };
      await accountsDatabase.addAccountCommentReply(account.id, reply1 as any);
      await accountsDatabase.addAccountCommentReply(account.id, reply2 as any);
      await accountsDatabase.addAccountCommentReply(account.id, replyCrossTabDeleted as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [
            {
              cid: "cid-delete-persist",
              index: 0,
              accountId: account.id,
              timestamp: 1,
              communityAddress: "sub.bso",
            },
          ],
        },
        commentCidsToAccountsComments: {
          "cid-delete-persist": { accountId: account.id, accountCommentIndex: 0 },
        },
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {
            "reply-keep": reply1,
            "reply-remove": reply2,
            "reply-cross-tab-deleted": replyCrossTabDeleted,
          },
        },
      }));

      await accountsActionsInternal.deleteNotification(account, "reply-remove");
      // marking a deleted notification unread must not resurrect it
      await accountsActionsInternal.markNotificationAsUnread(account, "reply-remove");
      await accountsActionsInternal.markNotificationAsRead(account, "reply-remove");

      expect(
        accountsStore.getState().accountsCommentsReplies[account.id]["reply-remove"],
      ).toBeUndefined();
      expect(
        accountsStore.getState().accountsDeletedNotifications[account.id]["reply-remove"],
      ).toBe(true);
      expect(
        accountsStore.getState().accountsCommentsReplies[account.id]["reply-keep"],
      ).toBeDefined();
      // protocol account comment history is untouched
      expect(accountsStore.getState().accountsComments[account.id].length).toBe(1);

      const persistedReplies = await accountsDatabase.getAccountCommentsReplies(account.id);
      expect((persistedReplies as any)["reply-remove"]).toBeUndefined();
      const persistedDeleted = await accountsDatabase.getAccountDeletedNotifications(account.id);
      expect(persistedDeleted["reply-remove"]).toBe(true);

      // simulate another tab deleting reply-cross-tab-deleted directly in durable storage
      await accountsDatabase.addAccountDeletedNotification(account.id, "reply-cross-tab-deleted");
      // simulate LRU eviction clearing the entire reply cache while durable deleted markers survive
      const localForageLru = (await import("../../lib/localforage-lru")).default;
      await localForageLru.clearInstance(
        accountsDatabase.getPerAccountDatabaseName("accountCommentsReplies", account.id),
      );
      expect(await accountsDatabase.getAccountDeletedNotifications(account.id)).toEqual({
        "reply-remove": true,
        "reply-cross-tab-deleted": true,
      });

      // refreshing the parent comment keeps both locally and cross-tab deleted replies hidden
      // while adding fresh replies
      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );
      await act(async () => {
        comment.emit("update", {
          cid: "cid-delete-persist",
          author: { address: account.author.address },
          communityAddress: "sub.bso",
          depth: 0,
          replies: {
            pages: {
              page1: {
                comments: [
                  reply1,
                  reply2,
                  replyCrossTabDeleted,
                  {
                    cid: "reply-new",
                    content: "fresh",
                    author: { address: "r3" },
                    communityAddress: "sub.bso",
                    parentCid: "cid-delete-persist",
                    timestamp: 30,
                  },
                ],
              },
            },
          },
        });
      });

      await vi.waitFor(() => {
        const afterRefresh = accountsStore.getState().accountsCommentsReplies[account.id];
        expect(afterRefresh["reply-new"]?.markedAsRead).toBe(false);
        expect(afterRefresh["reply-remove"]).toBeUndefined();
        expect(afterRefresh["reply-cross-tab-deleted"]).toBeUndefined();
      });
      expect(
        accountsStore.getState().accountsDeletedNotifications[account.id][
          "reply-cross-tab-deleted"
        ],
      ).toBe(true);
    });

    test("reply refresh continues persisting remaining replies when one reply write fails", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const comment = new Comment({
        cid: "cid-partial-refresh",
        author: { address: account.author.address },
        communityAddress: "sub.bso",
        depth: 0,
      });
      await accountsDatabase.addAccountComment(account.id, {
        cid: "cid-partial-refresh",
        index: 0,
        accountId: account.id,
        timestamp: 1,
        author: { address: account.author.address },
        communityAddress: "sub.bso",
      } as any);
      accountsStore.setState((s) => ({
        accountsComments: {
          ...s.accountsComments,
          [account.id]: [
            {
              cid: "cid-partial-refresh",
              index: 0,
              accountId: account.id,
              timestamp: 1,
              communityAddress: "sub.bso",
            },
          ],
        },
        commentCidsToAccountsComments: {
          "cid-partial-refresh": { accountId: account.id, accountCommentIndex: 0 },
        },
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {},
        },
      }));

      const origAddReply = accountsDatabase.addAccountCommentReply;
      const spy = vi
        .spyOn(accountsDatabase, "addAccountCommentReply")
        .mockImplementation(async (accountId, reply, change) => {
          if (reply.cid === "reply-fail") {
            throw Error("write error");
          }
          return origAddReply(accountId, reply, change);
        });

      try {
        await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
          comment,
          account,
          0,
        );
        await act(async () => {
          comment.emit("update", {
            cid: "cid-partial-refresh",
            author: { address: account.author.address },
            communityAddress: "sub.bso",
            depth: 0,
            replies: {
              pages: {
                page1: {
                  comments: [
                    {
                      cid: "reply-a",
                      communityAddress: "sub.bso",
                      parentCid: "cid-partial-refresh",
                      timestamp: 1,
                    },
                    {
                      cid: "reply-fail",
                      communityAddress: "sub.bso",
                      parentCid: "cid-partial-refresh",
                      timestamp: 2,
                    },
                    {
                      cid: "reply-c",
                      communityAddress: "sub.bso",
                      parentCid: "cid-partial-refresh",
                      timestamp: 3,
                    },
                  ],
                },
              },
            },
          });
        });

        await vi.waitFor(() => {
          const replies = accountsStore.getState().accountsCommentsReplies[account.id];
          expect(replies["reply-a"]).toBeDefined();
          expect(replies["reply-fail"]).toBeDefined();
          expect(replies["reply-c"]).toBeDefined();
        });
        const persistedReplies = await accountsDatabase.getAccountCommentsReplies(account.id);
        expect((persistedReplies as any)["reply-a"]).toBeDefined();
        expect((persistedReplies as any)["reply-c"]).toBeDefined();
        expect((persistedReplies as any)["reply-fail"]).toBeUndefined();
      } finally {
        spy.mockRestore();
      }
    });

    test("deleteNotification does not hide reply when durable deletion write fails", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const reply = { cid: "reply-durable-fail", timestamp: 1, markedAsRead: false };
      accountsStore.setState((s) => ({
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: { "reply-durable-fail": reply },
        },
      }));

      const spy = vi
        .spyOn(accountsDatabase, "addAccountDeletedNotification")
        .mockRejectedValueOnce(Error("storage quota exceeded"));

      try {
        await expect(
          accountsActionsInternal.deleteNotification(account, "reply-durable-fail"),
        ).rejects.toThrow("storage quota exceeded");
        expect(
          accountsStore.getState().accountsCommentsReplies[account.id]["reply-durable-fail"],
        ).toEqual(reply);
        expect(
          accountsStore.getState().accountsDeletedNotifications[account.id]?.["reply-durable-fail"],
        ).toBeUndefined();
      } finally {
        spy.mockRestore();
      }
    });

    test("deleteAllNotifications deletes all active replies for the target account only and reconciles partial failures", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      accountsStore.setState((s) => ({
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {
            "reply-1": { cid: "reply-1", timestamp: 1, markedAsRead: false },
            "reply-2": { cid: "reply-2", timestamp: 2, markedAsRead: true },
          },
          "other-account": {
            "reply-other": { cid: "reply-other", timestamp: 3, markedAsRead: false },
          },
        },
      }));

      const origAddDeleted = accountsDatabase.addAccountDeletedNotification;
      const spy = vi
        .spyOn(accountsDatabase, "addAccountDeletedNotification")
        .mockImplementationOnce((accountId, cid) => origAddDeleted(accountId, cid))
        .mockRejectedValueOnce(Error("second delete failed"));

      try {
        await expect(accountsActionsInternal.deleteAllNotifications(account)).rejects.toThrow(
          "second delete failed",
        );
        // first deletion succeeded and is already reconciled into store; second stays for retry
        expect(
          accountsStore.getState().accountsCommentsReplies[account.id]["reply-1"],
        ).toBeUndefined();
        expect(accountsStore.getState().accountsDeletedNotifications[account.id]["reply-1"]).toBe(
          true,
        );
        expect(
          accountsStore.getState().accountsCommentsReplies[account.id]["reply-2"],
        ).toBeDefined();
      } finally {
        spy.mockRestore();
      }

      // retry finishes the remaining deletion without touching other accounts
      await accountsActionsInternal.deleteAllNotifications(account);
      expect(accountsStore.getState().accountsCommentsReplies[account.id]).toEqual({});
      expect(accountsStore.getState().accountsDeletedNotifications[account.id]).toEqual({
        "reply-1": true,
        "reply-2": true,
      });
      expect(
        accountsStore.getState().accountsCommentsReplies["other-account"]["reply-other"],
      ).toBeDefined();
    });

    test("blocks new notification mutations while account deletion or store reset is active", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      accountsStore.setState((s) => ({
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {
            "reply-block": { cid: "reply-block", timestamp: 1, markedAsRead: false },
          },
        },
      }));

      accountsActionsInternal.beginDeletingAccountNotifications(account.id);
      try {
        await expect(
          accountsActionsInternal.markNotificationAsRead(account, "reply-block"),
        ).rejects.toThrow(/unavailable for notification updates/i);
        expect(
          accountsStore.getState().accountsCommentsReplies[account.id]["reply-block"]?.markedAsRead,
        ).toBe(false);
      } finally {
        accountsActionsInternal.endDeletingAccountNotifications(account.id);
      }

      accountsActionsInternal.beginResettingAccountNotifications();
      accountsActionsInternal.beginResettingAccountNotifications();
      try {
        accountsActionsInternal.endResettingAccountNotifications();
        // overlapping reset keeps admission closed until every active reset finishes
        await expect(accountsActionsInternal.deleteAllNotifications(account)).rejects.toThrow(
          /unavailable for notification updates/i,
        );
        expect(
          accountsStore.getState().accountsCommentsReplies[account.id]["reply-block"],
        ).toBeDefined();
      } finally {
        accountsActionsInternal.endResettingAccountNotifications();
      }
    });

    test("serializes overlapping read, unread and delete mutations in call order", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const reply = { cid: "reply-race", content: "race", timestamp: 1, markedAsRead: false };
      await accountsDatabase.addAccountCommentReply(account.id, reply as any);
      accountsStore.setState((s) => ({
        accountsCommentsReplies: {
          ...s.accountsCommentsReplies,
          [account.id]: {
            "reply-race": reply,
          },
        },
      }));

      const origAddReply = accountsDatabase.addAccountCommentReply;
      let releaseFirstWrite!: () => void;
      const firstWriteGate = new Promise<void>((resolve) => {
        releaseFirstWrite = resolve;
      });
      const recordedReplyWrites: boolean[] = [];
      let callCount = 0;
      const addReplySpy = vi
        .spyOn(accountsDatabase, "addAccountCommentReply")
        .mockImplementation(async (accountId, replyArg, change) => {
          callCount++;
          recordedReplyWrites.push(replyArg.markedAsRead);
          if (callCount === 1) {
            await firstWriteGate;
          }
          return origAddReply(accountId, replyArg, change);
        });

      const launchedPromises: Promise<unknown>[] = [];
      try {
        const readPromise = accountsActionsInternal.markNotificationAsRead(account, "reply-race");
        const unreadPromise = accountsActionsInternal.markNotificationAsUnread(
          account,
          "reply-race",
        );
        const deletePromise = accountsActionsInternal.deleteNotification(account, "reply-race");
        launchedPromises.push(readPromise, unreadPromise, deletePromise);

        await vi.waitFor(() => expect(callCount).toBe(1));
        releaseFirstWrite();
        await Promise.all(launchedPromises);

        expect(recordedReplyWrites).toEqual([true, false]);
        expect(
          accountsStore.getState().accountsCommentsReplies[account.id]["reply-race"],
        ).toBeUndefined();
        expect(
          accountsStore.getState().accountsDeletedNotifications[account.id]["reply-race"],
        ).toBe(true);
        const persistedReplies = await accountsDatabase.getAccountCommentsReplies(account.id);
        expect((persistedReplies as any)["reply-race"]).toBeUndefined();
        const persistedDeleted = await accountsDatabase.getAccountDeletedNotifications(account.id);
        expect(persistedDeleted["reply-race"]).toBe(true);
      } finally {
        releaseFirstWrite();
        await Promise.allSettled(launchedPromises);
        addReplySpy.mockRestore();
      }
    });

    test("validates arguments on individual and bulk notification actions", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      await expect(
        accountsActionsInternal.markNotificationAsRead({} as any, "reply-1"),
      ).rejects.toThrow(/invalid account argument/i);
      await expect(accountsActionsInternal.markNotificationAsRead(account, "")).rejects.toThrow(
        /invalid notificationCid argument/i,
      );
      await expect(
        accountsActionsInternal.markNotificationAsUnread(account, "" as any),
      ).rejects.toThrow(/invalid notificationCid argument/i);
      await expect(
        accountsActionsInternal.deleteNotification(account, undefined as any),
      ).rejects.toThrow(/invalid notificationCid argument/i);
      await expect(accountsActionsInternal.deleteAllNotifications({} as any)).rejects.toThrow(
        /invalid account argument/i,
      );
    });
  });

  describe("addCommunityRoleToAccountsCommunities", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("a resolver outage can retain an existing role but cannot grant or upgrade one", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const name = "moderator.bso";
      const resolveAuthorName = vi.fn().mockRejectedValue(Error("offline"));
      const admin = { role: "admin" };
      const community = { address: "sub.bso", roles: { [name]: admin } };
      const update = accountsActionsInternal.addCommunityRoleToAccountsCommunities;
      const roles = () => accountsStore.getState().accounts[account.id].communities;
      const save = vi.spyOn(accountsDatabase, "updateAccount").mockResolvedValue(null);
      accountsStore.setState({
        accounts: {
          [account.id]: {
            ...account,
            author: { ...account.author, name },
            pkc: { resolveAuthorName },
            communities: { "sub.bso": { role: admin } },
          },
        },
      });
      try {
        await update(community);
        await update({ ...community, address: "new.bso" });
        expect(roles()).toEqual({ "sub.bso": { role: admin } });
        expect(save).not.toHaveBeenCalled();
        await update({ ...community, roles: { [name]: { role: "owner" } } });
        expect(roles()).toEqual({});

        resolveAuthorName.mockResolvedValueOnce({ resolvedAuthorName: account.author.publicKey });
        await update(community);
        expect(roles()["sub.bso"].role).toEqual(admin);
        resolveAuthorName.mockResolvedValueOnce({ resolvedAuthorName: "another-key" });
        await update(community);
        expect(roles()).toEqual({});

        resolveAuthorName.mockResolvedValueOnce({ resolvedAuthorName: account.author.publicKey });
        await update(community);
        expect(roles()["sub.bso"].role).toEqual(admin);
        resolveAuthorName.mockResolvedValueOnce({ resolvedAuthorName: null });
        await update(community);
        expect(roles()).toEqual({});
      } finally {
        save.mockRestore();
      }
    });

    test("no community: returns early", async () => {
      await accountsActionsInternal.addCommunityRoleToAccountsCommunities(null as any);
      await accountsActionsInternal.addCommunityRoleToAccountsCommunities(undefined as any);
    });

    test("community with no roles property: treats as no roles (branch 337)", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const community = { address: "sub.bso" } as any;
      accountsStore.setState((s) => ({
        accounts: {
          ...s.accounts,
          [account.id]: {
            ...account,
            communities: { "sub.bso": { role: { role: "admin" } } },
          },
        },
      }));

      await accountsActionsInternal.addCommunityRoleToAccountsCommunities(community);

      const acc = accountsStore.getState().accounts[account.id];
      expect(acc?.communities?.["sub.bso"]).toBeUndefined();
    });

    test("community with no roles, account has no community: no-op (branch 340 false)", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const community = { address: "other.bso" } as any;
      accountsStore.setState((s) => ({
        accounts: {
          ...s.accounts,
          [account.id]: { ...account, communities: {} },
        },
      }));

      await accountsActionsInternal.addCommunityRoleToAccountsCommunities(community);

      const acc = accountsStore.getState().accounts[account.id];
      expect(acc?.communities?.["other.bso"]).toBeUndefined();
    });

    test("no-change: account already has role, no add/remove", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const community = {
        address: "sub.bso",
        roles: { [account.author.address]: { role: "admin" } },
      };
      accountsStore.setState((s) => ({
        accounts: {
          ...s.accounts,
          [account.id]: {
            ...account,
            communities: { "sub.bso": { role: { role: "admin" } } },
          },
        },
      }));

      await accountsActionsInternal.addCommunityRoleToAccountsCommunities(community as any);

      const acc = accountsStore.getState().accounts[account.id];
      expect(acc?.communities?.["sub.bso"]).toBeDefined();
    });

    test("add: adds role when community has role for account", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const community = {
        address: "new-sub.bso",
        roles: { [account.author.address]: { role: "moderator" } },
      };
      accountsStore.setState((s) => ({
        accounts: {
          ...s.accounts,
          [account.id]: { ...account, communities: {} },
        },
      }));

      await accountsActionsInternal.addCommunityRoleToAccountsCommunities(community as any);

      const acc = accountsStore.getState().accounts[account.id];
      expect(acc?.communities?.["new-sub.bso"]).toEqual({ role: { role: "moderator" } });
    });

    test("updates stored role when the community role changes", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const community = {
        address: "updated-role.bso",
        roles: { [account.author.address]: { role: "admin" } },
      };
      accountsStore.setState((s) => ({
        accounts: {
          ...s.accounts,
          [account.id]: {
            ...account,
            communities: { "updated-role.bso": { role: { role: "moderator" } } },
          },
        },
      }));

      await accountsActionsInternal.addCommunityRoleToAccountsCommunities(community as any);

      const acc = accountsStore.getState().accounts[account.id];
      expect(acc?.communities?.["updated-role.bso"]).toEqual({ role: { role: "admin" } });
    });

    test("remove: removes role when community no longer has role", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const community = {
        address: "old-sub.bso",
        roles: {},
      };
      accountsStore.setState((s) => ({
        accounts: {
          ...s.accounts,
          [account.id]: {
            ...account,
            communities: { "old-sub.bso": { role: { role: "admin" } } },
          },
        },
      }));

      await accountsActionsInternal.addCommunityRoleToAccountsCommunities(community as any);

      const acc = accountsStore.getState().accounts[account.id];
      expect(acc?.communities?.["old-sub.bso"]).toBeUndefined();
    });
  });

  describe("moderation notifications", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    const waitForUpdates = () => new Promise((r) => setTimeout(r, 150));

    const startUpdatingStoredComment = async (cid: string, storedProps: any) => {
      const { account, storedComment } = await addStoredComment(cid, storedProps);
      const comment = new Comment({
        cid,
        author: { address: account.author.address },
        communityAddress: "sub.bso",
      });
      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );
      return { account, comment, storedComment };
    };

    const emitUpdate = async (comment: any, props: any) => {
      await act(async () => {
        // set on the live comment, the mock emits its own update events with the same instance
        Object.assign(comment, props);
        comment.emit("update", comment);
      });
      await waitForUpdates();
    };

    const getModerationNotifications = async (accountId: string) => {
      const storeNotifications =
        accountsStore.getState().accountsComments[accountId][0].moderationNotifications;
      const databaseNotifications = (await accountsDatabase.getAccountComments(accountId))[0]
        .moderationNotifications;
      expect(databaseNotifications).toEqual(storeNotifications);
      return storeNotifications;
    };

    test("approved pending comment: stores an unread commentApproved notification", async () => {
      const { account, comment } = await startUpdatingStoredComment("cid-approved", {
        pendingApproval: true,
      });
      await emitUpdate(comment, { pendingApproval: false, approved: true, updatedAt: 50 });

      expect(await getModerationNotifications(account.id)).toEqual({
        commentApproved: { timestamp: 50, markedAsRead: false },
      });
    });

    test("disapproved pending comment: stores only commentDisapproved with the reason, not commentRemoved", async () => {
      const { account, comment } = await startUpdatingStoredComment("cid-disapproved", {
        pendingApproval: true,
      });
      // pkc-js sets removed on a disapproved comment it keeps
      await emitUpdate(comment, {
        pendingApproval: false,
        approved: false,
        removed: true,
        reason: "spam",
        updatedAt: 50,
      });

      expect(await getModerationNotifications(account.id)).toEqual({
        commentDisapproved: { timestamp: 50, markedAsRead: false, reason: "spam" },
      });
    });

    test("removed comment: stores commentRemoved with the reason, and a restore keeps it", async () => {
      const { account, comment } = await startUpdatingStoredComment("cid-removed", {});
      // Keep the mock's wall-clock vote out of this synthetic timeline.
      comment.updating = false;
      await emitUpdate(comment, { removed: true, reason: "off topic", updatedAt: 60 });
      const expected = {
        commentRemoved: { timestamp: 60, markedAsRead: false, reason: "off topic" },
      };
      expect(await getModerationNotifications(account.id)).toEqual(expected);

      await emitUpdate(comment, { removed: false, reason: undefined, updatedAt: 70 });
      expect(accountsStore.getState().accountsComments[account.id][0].removed).toBe(false);
      expect(await getModerationNotifications(account.id)).toEqual(expected);
    });

    test("a restore read before the removal is written keeps commentRemoved in the database", async () => {
      const { account, comment } = await startUpdatingStoredComment("cid-removed-restored", {});
      // no later update from the mock, which would rewrite the row from the store
      (comment as any).updating = false;
      await act(async () => {
        Object.assign(comment, { removed: true, reason: "off topic", updatedAt: 60 });
        comment.emit("update", comment);
        // the restore reads the store before the removal's write ends and the store has the removal
        Object.assign(comment, { removed: false, reason: undefined, updatedAt: 70 });
        comment.emit("update", comment);
      });
      await waitForUpdates();

      expect(accountsStore.getState().accountsComments[account.id][0].removed).toBe(false);
      expect(await getModerationNotifications(account.id)).toEqual({
        commentRemoved: { timestamp: 60, markedAsRead: false, reason: "off topic" },
      });
    });

    test("approval or removal already stored before the update: no notification", async () => {
      const approved = await startUpdatingStoredComment("cid-old-approval", {
        pendingApproval: false,
        approved: true,
        removed: true,
      });
      await emitUpdate(approved.comment, { approved: true, removed: true, updatedAt: 50 });

      const storedComment = accountsStore.getState().accountsComments[approved.account.id][0];
      expect(storedComment.approved).toBe(true);
      expect(storedComment.moderationNotifications).toBeUndefined();
    });

    test("later updates keep the stored notifications over the comment argument's older copy", async () => {
      const { account, storedComment } = await addStoredComment("cid-kept", {
        pendingApproval: false,
        approved: true,
        moderationNotifications: { commentApproved: { timestamp: 50, markedAsRead: true } },
      });
      // the comment argument was copied before the notification was read
      const comment = new Comment({
        ...storedComment,
        moderationNotifications: { commentApproved: { timestamp: 50, markedAsRead: false } },
      });
      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        0,
      );
      await emitUpdate(comment, { approved: true, replyCount: 5, updatedAt: 60 });

      expect(accountsStore.getState().accountsComments[account.id][0].replyCount).toBe(5);
      expect(await getModerationNotifications(account.id)).toEqual({
        commentApproved: { timestamp: 50, markedAsRead: true },
      });
    });

    test.each([
      ["arriving while marking as read", true],
      ["being written when marking as read", false],
    ])("update %s keeps the read state in store and database", async (_, markAsReadFirst) => {
      const { account, comment } = await startUpdatingStoredComment("cid-race", {
        pendingApproval: false,
        approved: true,
        moderationNotifications: { commentApproved: { timestamp: 50, markedAsRead: false } },
      });
      await act(async () => {
        const emit = () => {
          Object.assign(comment, { approved: true, replyCount: 7, updatedAt: 60 });
          comment.emit("update", comment);
        };
        if (!markAsReadFirst) {
          emit();
        }
        const markAsReadPromise = accountsActionsInternal.markNotificationAsRead(
          account,
          "cid-race",
          "commentApproved",
        );
        if (markAsReadFirst) {
          emit();
        }
        await markAsReadPromise;
      });
      await waitForUpdates();

      expect(await getModerationNotifications(account.id)).toEqual({
        commentApproved: { timestamp: 50, markedAsRead: true },
      });
      const databaseComment = (await accountsDatabase.getAccountComments(account.id))[0];
      expect(databaseComment.replyCount).toBe(7);
    });

    test("markNotificationAsRead and markNotificationAsUnread change only the target type", async () => {
      const { account } = await addStoredComment("cid-read", {
        moderationNotifications: {
          commentApproved: { timestamp: 50, markedAsRead: false },
          commentRemoved: { timestamp: 60, markedAsRead: false },
        },
      });

      await accountsActionsInternal.markNotificationAsRead(account, "cid-read", "commentRemoved");
      expect(await getModerationNotifications(account.id)).toEqual({
        commentApproved: { timestamp: 50, markedAsRead: false },
        commentRemoved: { timestamp: 60, markedAsRead: true },
      });

      await accountsActionsInternal.markNotificationAsUnread(account, "cid-read", "commentRemoved");
      expect(await getModerationNotifications(account.id)).toEqual({
        commentApproved: { timestamp: 50, markedAsRead: false },
        commentRemoved: { timestamp: 60, markedAsRead: false },
      });

      // a reply notification cid without a type does not touch moderation notifications
      await accountsActionsInternal.markNotificationAsRead(account, "cid-read");
      expect((await getModerationNotifications(account.id)).commentApproved.markedAsRead).toBe(
        false,
      );
    });

    test("deleteNotification persists a marker under the type key and keeps the comment's history", async () => {
      const { account } = await addStoredComment("cid-delete", {
        moderationNotifications: { commentRemoved: { timestamp: 60, markedAsRead: false } },
      });

      await accountsActionsInternal.deleteNotification(account, "cid-delete", "commentRemoved");

      expect(accountsStore.getState().accountsDeletedNotifications[account.id]).toEqual({
        "commentRemoved:cid-delete": true,
      });
      expect(
        await accountsDatabase.isAccountNotificationDeleted(
          account.id,
          "commentRemoved:cid-delete",
        ),
      ).toBe(true);
      expect(await accountsDatabase.isAccountNotificationDeleted(account.id, "cid-delete")).toBe(
        false,
      );
      expect((await getModerationNotifications(account.id)).commentRemoved).toBeTruthy();

      // a deleted notification can't be marked read
      await accountsActionsInternal.markNotificationAsRead(account, "cid-delete", "commentRemoved");
      expect((await getModerationNotifications(account.id)).commentRemoved.markedAsRead).toBe(
        false,
      );
    });

    test("a removal after a restore shows even when the first removal's notification was deleted", async () => {
      const { account, comment } = await startUpdatingStoredComment("cid-removed-again", {});
      // Keep the mock's wall-clock vote out of this synthetic timeline.
      comment.updating = false;
      const notificationKey = "commentRemoved:cid-removed-again";
      await emitUpdate(comment, { removed: true, reason: "rule 1", updatedAt: 60 });
      await accountsActionsInternal.deleteNotification(
        account,
        "cid-removed-again",
        "commentRemoved",
      );
      expect(accountsStore.getState().accountsDeletedNotifications[account.id]).toEqual({
        [notificationKey]: true,
      });

      await emitUpdate(comment, { removed: false, reason: undefined, updatedAt: 70 });
      await emitUpdate(comment, { removed: true, reason: "rule 2", updatedAt: 80 });

      expect(await getModerationNotifications(account.id)).toEqual({
        commentRemoved: { timestamp: 80, markedAsRead: false, reason: "rule 2" },
      });
      expect(accountsStore.getState().accountsDeletedNotifications[account.id]).toEqual({});
      expect(await accountsDatabase.isAccountNotificationDeleted(account.id, notificationKey)).toBe(
        false,
      );
    });

    test("a removal arriving before the restore is written replaces the dismissed removal", async () => {
      const cid = "cid-removed-again";
      const { account, comment } = await startUpdatingStoredComment(cid, {
        removed: true,
        moderationNotifications: { commentRemoved: { timestamp: 60, markedAsRead: false } },
      });
      comment.updating = false;
      await accountsActionsInternal.deleteNotification(account, cid, "commentRemoved");

      // pkc-js emits the same mutable instance for both updates.
      const onUpdate = comment.listeners("update")[0];
      const restore = onUpdate(Object.assign(comment, { removed: false, updatedAt: 70 }));
      const remove = onUpdate(
        Object.assign(comment, {
          removed: true,
          reason: "rule 2",
          updatedAt: 80,
        }),
      );
      await Promise.all([restore, remove]);

      expect.soft(await getModerationNotifications(account.id)).toEqual({
        commentRemoved: { timestamp: 80, markedAsRead: false, reason: "rule 2" },
      });
      expect.soft(accountsStore.getState().accountsDeletedNotifications[account.id]).toEqual({});
      expect(await accountsDatabase.getAccountDeletedNotifications(account.id)).toEqual({});
    });

    const watchRestoredComment = async () => {
      const cid = "restored";
      const { account, comment, storedComment } = await startUpdatingStoredComment(cid, {
        removed: false,
        moderationNotifications: { commentRemoved: { timestamp: 10, markedAsRead: false } },
      });
      comment.updating = false;
      const key = "commentRemoved:" + cid;
      const latest = { timestamp: 30, markedAsRead: false, reason: "second" };
      const removeAgain = (updatedAt = latest.timestamp) =>
        comment.listeners("update")[0]({
          ...storedComment,
          removed: true,
          updatedAt,
          reason: latest.reason,
        });
      const saveInOtherTab = () =>
        accountsDatabase.addAccountComment(
          account.id,
          {
            ...storedComment,
            removed: true,
            updatedAt: latest.timestamp,
            moderationNotifications: { commentRemoved: latest },
          },
          0,
        );
      return { account, cid, key, latest, removeAgain, saveInOtherTab };
    };

    test("reading a removal during a second removal's write leaves the second unread after reload", async () => {
      const { account, cid, latest, removeAgain } = await watchRestoredComment();
      const written = Promise.withResolvers<void>();
      const publish = Promise.withResolvers<void>();
      const save = accountsDatabase.addAccountComment;
      const delay = vi
        .spyOn(accountsDatabase, "addAccountComment")
        .mockImplementationOnce(async (...args) => {
          const saved = await save(...args);
          written.resolve();
          await publish.promise;
          return saved;
        });
      const update = removeAgain();
      try {
        await written.promise;
        await accountsActionsInternal.markNotificationAsRead(account, cid, "commentRemoved");
      } finally {
        publish.resolve();
        delay.mockRestore();
        await update;
      }
      expect(await getModerationNotifications(account.id)).toEqual({ commentRemoved: latest });
    });

    test.each([false, true])(
      "a delayed removal honors another tab's dismissal only for the same event (same: %s)",
      async (same) => {
        const { account, key, latest, removeAgain, saveInOtherTab } = await watchRestoredComment();
        if (same) await saveInOtherTab();
        await accountsDatabase.addAccountDeletedNotification(account.id, key);
        await removeAgain();

        expect(await getModerationNotifications(account.id)).toEqual({ commentRemoved: latest });
        const markers = same ? { [key]: true } : {};
        expect(await accountsDatabase.getAccountDeletedNotifications(account.id)).toEqual(markers);
        expect(accountsStore.getState().accountsDeletedNotifications[account.id]).toEqual(markers);
      },
    );

    test.each([false, true])(
      "dismissing an older removal cannot hide a later one saved in another tab (all: %s)",
      async (all) => {
        const { account, cid, saveInOtherTab } = await watchRestoredComment();
        await saveInOtherTab();
        if (all) await accountsActionsInternal.deleteAllNotifications(account);
        else await accountsActionsInternal.deleteNotification(account, cid, "commentRemoved");
        expect(await accountsDatabase.getAccountDeletedNotifications(account.id)).toEqual({});
      },
    );

    test.each([false, true])(
      "an update to an already removed comment keeps the original event (dismissed: %s)",
      async (dismissed) => {
        const { account, key, latest, saveInOtherTab, removeAgain } = await watchRestoredComment();
        await saveInOtherTab();
        if (dismissed) await accountsDatabase.addAccountDeletedNotification(account.id, key);
        else
          await accountsDatabase.updateAccountCommentModerationNotifications(
            account.id,
            0,
            "restored",
            () => ({
              commentRemoved: { ...latest, markedAsRead: true },
            }),
          );
        // The first update this tab sees is a subsequent vote, not a second removal.
        await removeAgain(40);
        expect(await getModerationNotifications(account.id)).toEqual({
          commentRemoved: { ...latest, markedAsRead: !dismissed },
        });
        const markers = dismissed ? { [key]: true } : {};
        expect(await accountsDatabase.getAccountDeletedNotifications(account.id)).toEqual(markers);
        expect(accountsStore.getState().accountsDeletedNotifications[account.id]).toEqual(markers);
      },
    );

    const watchShiftedComment = async () => {
      const { account, storedComment: first } = await addStoredComment("earlier");
      const moderationNotifications = { commentRemoved: { timestamp: 30, markedAsRead: false } };
      const second = {
        ...first,
        index: 1,
        cid: "later",
        timestamp: 2,
        removed: true,
        moderationNotifications,
      };
      await accountsDatabase.addAccountComment(account.id, second);
      accountsStore.setState({
        accountsComments: await accountsDatabase.getAccountsComments([account.id]),
      });
      const comment = new Comment(second);
      vi.spyOn(comment, "update").mockResolvedValue(undefined);
      await accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(
        comment,
        account,
        1,
      );

      // The other tab deletes the earlier row. This watcher still targets index 1.
      await accountsDatabase.deleteAccountComment(account.id, 0, first);
      const reply = {
        cid: "new-reply",
        parentCid: second.cid,
        depth: 1,
        timestamp: 35,
        author: { address: "peer" },
        communityAddress: second.communityAddress,
      };
      const replies = { pages: { best: { comments: [reply] } } };
      return {
        account,
        second,
        comment,
        moderationNotifications,
        key: "commentRemoved:later",
        replies,
      };
    };

    test("a shifted row keeps its moderation history and new replies", async () => {
      const { account, second, comment, moderationNotifications, replies } =
        await watchShiftedComment();
      await comment.listeners("update")[0]({
        ...second,
        depth: 0,
        updatedAt: 40,
        upvoteCount: 1,
        replies,
      });

      expect(await accountsDatabase.getAccountComments(account.id)).toMatchObject([
        { cid: second.cid, moderationNotifications },
      ]);
      expect(accountsStore.getState().accountsComments[account.id][1]).toMatchObject({
        cid: second.cid,
        moderationNotifications,
      });
      const expected = { "new-reply": { parentCid: second.cid, markedAsRead: false } };
      expect
        .soft(accountsStore.getState().accountsCommentsReplies[account.id])
        .toMatchObject(expected);
      expect(await accountsDatabase.getAccountCommentsReplies(account.id)).toMatchObject(expected);
    });

    test("a read follows the shifted comment without marking the new occupant of its slot", async () => {
      const { account, second, moderationNotifications } = await watchShiftedComment();
      await accountsDatabase.addAccountComment(account.id, { ...second, cid: "unrelated" });
      await accountsActionsInternal.markNotificationAsRead(
        account,
        second.cid,
        "commentRemoved",
        30,
      );

      expect(await accountsDatabase.getAccountComments(account.id)).toMatchObject([
        {
          cid: second.cid,
          moderationNotifications: { commentRemoved: { timestamp: 30, markedAsRead: true } },
        },
        { cid: "unrelated", moderationNotifications },
      ]);
    });

    test.each([false, true])("a dismissal follows a shifted comment (all: %s)", async (all) => {
      const { account, second, key } = await watchShiftedComment();
      if (all) await accountsActionsInternal.deleteAllNotifications(account);
      else
        await accountsActionsInternal.deleteNotification(account, second.cid, "commentRemoved", 30);
      expect(await accountsDatabase.getAccountDeletedNotifications(account.id)).toEqual({
        [key]: true,
      });
      expect(accountsStore.getState().accountsDeletedNotifications[account.id]).toEqual({
        [key]: true,
      });
    });

    test("a shifted comment can be restored and removed again", async () => {
      const { account, second, comment, key } = await watchShiftedComment();
      await accountsDatabase.addAccountDeletedNotification(account.id, key);
      const update = comment.listeners("update")[0];
      await update({ ...second, removed: false, updatedAt: 40 });
      await update({ ...second, removed: true, updatedAt: 50 });

      const expected = {
        cid: second.cid,
        moderationNotifications: { commentRemoved: { timestamp: 50, markedAsRead: false } },
      };
      expect(await accountsDatabase.getAccountComments(account.id)).toMatchObject([expected]);
      expect(accountsStore.getState().accountsComments[account.id][1]).toMatchObject(expected);
      expect(await accountsDatabase.getAccountDeletedNotifications(account.id)).toEqual({});
    });

    test("a deleted comment cannot be updated or dismissed through a reused slot", async () => {
      const { account, second, comment, moderationNotifications, replies } =
        await watchShiftedComment();
      await accountsDatabase.deleteAccountComment(account.id, 0, second);
      await accountsDatabase.addAccountComment(account.id, { ...second, cid: "unrelated" });
      await accountsActionsInternal.markNotificationAsRead(
        account,
        second.cid,
        "commentRemoved",
        30,
      );
      await accountsActionsInternal.deleteNotification(account, second.cid, "commentRemoved", 30);
      await comment.listeners("update")[0]({
        ...second,
        depth: 0,
        removed: false,
        updatedAt: 40,
        replies,
      });
      expect(await accountsDatabase.getAccountCommentsReplies(account.id)).toHaveProperty(
        "new-reply",
      );
      expect(await accountsDatabase.getAccountComments(account.id)).toMatchObject([
        { cid: "unrelated", removed: true, moderationNotifications },
      ]);
      expect(await accountsDatabase.getAccountDeletedNotifications(account.id)).toEqual({});
    });

    test.each([15, 35])(
      "an update at %s cannot undo a later restore or hide the next removal",
      async (updatedAt) => {
        const { account, key, latest, saveInOtherTab, removeAgain } = await watchRestoredComment();
        await saveInOtherTab();
        await accountsDatabase.addAccountDeletedNotification(account.id, key);
        const [stored] = await accountsDatabase.getAccountComments(account.id);
        const restored = { removed: false, updatedAt: 40 };
        await accountsDatabase.addAccountComment(account.id, { ...stored, ...restored }, 0);

        // An update after the removal at 30 can still predate its restore.
        await removeAgain(updatedAt);
        expect(await getModerationNotifications(account.id)).toEqual({ commentRemoved: latest });
        expect((await accountsDatabase.getAccountComments(account.id))[0]).toMatchObject(restored);
        expect(accountsStore.getState().accountsComments[account.id][0]).toMatchObject(restored);
        expect(accountsStore.getState().accountsDeletedNotifications[account.id]).toEqual({
          [key]: true,
        });

        await removeAgain(50);
        expect(await getModerationNotifications(account.id)).toEqual({
          commentRemoved: { ...latest, timestamp: 50 },
        });
        expect(await accountsDatabase.getAccountDeletedNotifications(account.id)).toEqual({});
        expect(accountsStore.getState().accountsDeletedNotifications[account.id]).toEqual({});
      },
    );

    test("markNotificationsAsRead and deleteAllNotifications include moderation notifications", async () => {
      const { account } = await addStoredComment("cid-all", {
        moderationNotifications: {
          commentApproved: { timestamp: 50, markedAsRead: false },
          commentRemoved: { timestamp: 60, markedAsRead: false },
        },
      });

      await accountsActionsInternal.markNotificationsAsRead(account);
      expect(await getModerationNotifications(account.id)).toEqual({
        commentApproved: { timestamp: 50, markedAsRead: true },
        commentRemoved: { timestamp: 60, markedAsRead: true },
      });

      await accountsActionsInternal.deleteAllNotifications(account);
      expect(accountsStore.getState().accountsDeletedNotifications[account.id]).toEqual({
        "commentApproved:cid-all": true,
        "commentRemoved:cid-all": true,
      });
      expect(await accountsDatabase.getAccountDeletedNotifications(account.id)).toEqual({
        "commentApproved:cid-all": true,
        "commentRemoved:cid-all": true,
      });
    });
  });
});
