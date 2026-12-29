import { act } from "@testing-library/react";
import testUtils, { renderHook } from "../../lib/test-utils";
import {
  useSubscribe,
  usePublishComment,
  usePublishCommentEdit,
  usePublishCommentModeration,
  usePublishCommunityEdit,
  usePublishVote,
  useBlock,
  useSaveComment,
  useAccount,
  useCreateCommunity,
  useExportCommunity,
  setPkcJs,
  useAccountVote,
  useAccountComments,
  useAccountComment,
  exportAccount,
} from "../..";
import {
  handlePublishErrorWhenAbandoned,
  handlePublishVoteError,
  withGuardActive,
} from "./actions";
import PkcJsMock, {
  PKC,
  Comment,
  CommentEdit,
  CommentModeration,
  CommunityEdit,
  Vote,
  Community,
  Pages,
  resetPkcJsMock,
  debugPkcJsMock,
} from "../../lib/pkc-js/pkc-js-mock";
import useAccountsStore from "../../stores/accounts";
import accountsDatabase from "../../stores/accounts/accounts-database";

describe("actions", () => {
  describe("handlePublishErrorWhenAbandoned", () => {
    test("returns early when activeRequestIdRef.current !== requestId (abandoned)", () => {
      const ref = { current: undefined as number | undefined };
      const setErrors = vi.fn();
      const onError = vi.fn();
      handlePublishErrorWhenAbandoned(ref, 1, new Error("test"), setErrors, onError);
      expect(setErrors).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
    });

    test("handlePublishVoteError sets errors and calls onError", () => {
      const setErrors = vi.fn();
      const onError = vi.fn();
      const err = new Error("vote failed");
      handlePublishVoteError(err, setErrors, onError);
      expect(setErrors).toHaveBeenCalledWith(expect.any(Function));
      expect(onError).toHaveBeenCalledWith(err, undefined, { final: true });
    });

    test("handlePublishVoteError when onError is undefined still sets errors", () => {
      const setErrors = vi.fn();
      const err = new Error("vote failed");
      handlePublishVoteError(err, setErrors);
      expect(setErrors).toHaveBeenCalledWith(expect.any(Function));
    });

    test("handlePublishErrorWhenAbandoned when onError is undefined still sets errors", () => {
      const ref = { current: 1 };
      const setErrors = vi.fn();
      const err = new Error("test");
      handlePublishErrorWhenAbandoned(ref, 1, err, setErrors);
      expect(setErrors).toHaveBeenCalledWith(expect.any(Function));
    });

    test("sets errors and calls onError when not abandoned", () => {
      const ref = { current: 1 };
      const setErrors = vi.fn();
      const onError = vi.fn();
      const err = new Error("test");
      handlePublishErrorWhenAbandoned(ref, 1, err, setErrors, onError);
      expect(setErrors).toHaveBeenCalledWith(expect.any(Function));
      expect(onError).toHaveBeenCalledWith(err, undefined, { final: true });
    });
  });

  describe("withGuardActive", () => {
    test("invokes fn when guard returns true", () => {
      const fn = vi.fn();
      const wrapped = withGuardActive(() => true, fn);
      wrapped("a", 1);
      expect(fn).toHaveBeenCalledWith("a", 1);
    });

    test("no-ops when guard returns false", () => {
      const fn = vi.fn();
      const wrapped = withGuardActive(() => false, fn);
      wrapped("a", 1);
      expect(fn).not.toHaveBeenCalled();
    });
  });

  beforeAll(async () => {
    // set pkc-js mock and reset dbs
    setPkcJs(PkcJsMock);
    await testUtils.resetDatabasesAndStores();

    testUtils.silenceReactWarnings();
  });
  afterAll(() => {
    testUtils.restoreAll();
  });

  describe("useSubscribe", () => {
    let rendered: any, waitFor: Function;

    beforeEach(async () => {
      rendered = renderHook<any, any>((useSubscribeOptionsArray = []) => {
        const result1 = useSubscribe(useSubscribeOptionsArray[0]);
        const result2 = useSubscribe(useSubscribeOptionsArray[1]);
        return [result1, result2];
      });
      waitFor = testUtils.createWaitFor(rendered);
    });

    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test(`subscribe and unsubscribe to community`, async () => {
      const communityAddress = "tosubscribeto.bso";
      const communityAddress2 = "tosubscribeto2.bso";

      expect(rendered.result.current[0].state).toBe("initializing");
      expect(rendered.result.current[0].subscribed).toBe(undefined);
      expect(typeof rendered.result.current[0].subscribe).toBe("function");
      expect(typeof rendered.result.current[0].unsubscribe).toBe("function");

      // get the default value
      rendered.rerender([{ communityAddress }]);
      await waitFor(() => typeof rendered.result.current[0].subscribed === "boolean");
      expect(rendered.result.current[0].state).toBe("ready");
      expect(rendered.result.current[0].subscribed).toBe(false);

      // subscribe to 1 sub
      await act(async () => {
        await rendered.result.current[0].subscribe();
      });
      await waitFor(() => rendered.result.current[0].subscribed === true);
      expect(rendered.result.current[0].subscribed).toEqual(true);

      // fail subscribing twice
      expect(rendered.result.current[0].errors.length).toBe(0);
      await act(async () => {
        await rendered.result.current[0].subscribe();
      });
      expect(rendered.result.current[0].errors.length).toBe(1);

      // unsubscribe
      await act(async () => {
        await rendered.result.current[0].unsubscribe();
      });
      await waitFor(() => rendered.result.current[0].subscribed === false);
      expect(rendered.result.current[0].subscribed).toEqual(false);

      // fail unsubscribing twice
      expect(rendered.result.current[0].errors.length).toBe(1);
      await act(async () => {
        await rendered.result.current[0].unsubscribe();
      });
      expect(rendered.result.current[0].errors.length).toBe(2);

      // subscribe to 2 subs
      rendered.rerender([{ communityAddress }, { communityAddress: communityAddress2 }]);
      await waitFor(() => rendered.result.current[0].state === "ready");
      await waitFor(() => rendered.result.current[1].state === "ready");
      expect(rendered.result.current[0].state).toBe("ready");
      expect(rendered.result.current[1].state).toBe("ready");
      expect(rendered.result.current[0].subscribed).toBe(false);
      expect(rendered.result.current[1].subscribed).toBe(false);

      await act(async () => {
        await rendered.result.current[0].subscribe();
        await rendered.result.current[1].subscribe();
      });
      await waitFor(() => rendered.result.current[0].subscribed === true);
      await waitFor(() => rendered.result.current[1].subscribed === true);
      expect(rendered.result.current[0].subscribed).toBe(true);
      expect(rendered.result.current[1].subscribed).toBe(true);

      // unsubscribe with 2 subs
      await act(async () => {
        await rendered.result.current[0].unsubscribe();
      });
      await waitFor(() => rendered.result.current[0].subscribed === false);
      expect(rendered.result.current[0].subscribed).toBe(false);
      expect(rendered.result.current[1].subscribed).toBe(true);

      // reset stores to force using the db
      await testUtils.resetStores();

      // subscribing persists in database after store reset
      const rendered2 = renderHook<any, any>(() =>
        useSubscribe({ communityAddress: communityAddress2 }),
      );
      const waitFor2 = testUtils.createWaitFor(rendered2);
      await waitFor2(() => rendered2.result.current.state === "ready");
      expect(rendered2.result.current.state).toBe("ready");
      expect(rendered2.result.current.subscribed).toBe(true);
    });

    test("useSubscribe onError callback when subscribe fails", async () => {
      const onError = vi.fn();
      rendered.rerender([{ communityAddress: "tosubscribeto.bso", onError }]);
      await waitFor(() => typeof rendered.result.current[0].subscribed === "boolean");

      await act(async () => {
        await rendered.result.current[0].subscribe();
      });
      await waitFor(() => rendered.result.current[0].subscribed === true);

      await act(async () => {
        await rendered.result.current[0].subscribe();
      });
      expect(rendered.result.current[0].errors.length).toBe(1);
      expect(onError).toHaveBeenCalledWith(expect.any(Error));
    });

    test("useSubscribe onError callback when unsubscribe fails", async () => {
      const onError = vi.fn();
      rendered.rerender([{ communityAddress: "tosubscribeto.bso", onError }]);
      await waitFor(() => typeof rendered.result.current[0].subscribed === "boolean");
      await act(async () => {
        await rendered.result.current[0].subscribe();
      });
      await waitFor(() => rendered.result.current[0].subscribed === true);
      await act(async () => {
        await rendered.result.current[0].unsubscribe();
      });
      await waitFor(() => rendered.result.current[0].subscribed === false);
      await act(async () => {
        await rendered.result.current[0].unsubscribe();
      });
      expect(rendered.result.current[0].errors.length).toBeGreaterThanOrEqual(1);
      expect(onError).toHaveBeenCalledWith(expect.any(Error));
    });
  });

  describe("useBlock", () => {
    let rendered: any, waitFor: Function;

    beforeEach(async () => {
      rendered = renderHook<any, any>((useBlockOptionsArray = []) => {
        const result1 = useBlock(useBlockOptionsArray[0]);
        const result2 = useBlock(useBlockOptionsArray[1]);
        return [result1, result2];
      });
      waitFor = testUtils.createWaitFor(rendered);
    });

    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test(`useBlock throws when both address and cid provided`, () => {
      expect(() => {
        renderHook(() => useBlock({ address: "addr.bso", cid: "QmCid" }));
      }).toThrow(/can't useBlock with both/);
    });

    test(`block and unblock two addresses (community addresses)`, async () => {
      const address = "address.bso";
      const address2 = "address2.bso";

      expect(rendered.result.current[0].state).toBe("initializing");
      expect(rendered.result.current[0].blocked).toBe(undefined);
      expect(typeof rendered.result.current[0].block).toBe("function");
      expect(typeof rendered.result.current[0].unblock).toBe("function");

      // get the default value
      rendered.rerender([{ address }]);
      await waitFor(() => typeof rendered.result.current[0].blocked === "boolean");
      expect(rendered.result.current[0].state).toBe("ready");
      expect(rendered.result.current[0].blocked).toBe(false);

      // block to 1 address
      await act(async () => {
        await rendered.result.current[0].block();
      });
      await waitFor(() => rendered.result.current[0].blocked === true);
      expect(rendered.result.current[0].blocked).toEqual(true);

      // fail blocking twice
      expect(rendered.result.current[0].errors.length).toBe(0);
      await act(async () => {
        await rendered.result.current[0].block();
      });
      expect(rendered.result.current[0].errors.length).toBe(1);

      // unblock
      await act(async () => {
        await rendered.result.current[0].unblock();
      });
      await waitFor(() => rendered.result.current[0].blocked === false);
      expect(rendered.result.current[0].blocked).toEqual(false);

      // fail unblocking twice
      expect(rendered.result.current[0].errors.length).toBe(1);
      await act(async () => {
        await rendered.result.current[0].unblock();
      });
      expect(rendered.result.current[0].errors.length).toBe(2);

      // block 2 addresses
      rendered.rerender([{ address }, { address: address2 }]);
      await waitFor(() => rendered.result.current[0].state === "ready");
      await waitFor(() => rendered.result.current[1].state === "ready");
      expect(rendered.result.current[0].state).toBe("ready");
      expect(rendered.result.current[1].state).toBe("ready");
      expect(rendered.result.current[0].blocked).toBe(false);
      expect(rendered.result.current[1].blocked).toBe(false);

      await act(async () => {
        await rendered.result.current[0].block();
        await rendered.result.current[1].block();
      });
      await waitFor(() => rendered.result.current[0].blocked === true);
      await waitFor(() => rendered.result.current[1].blocked === true);
      expect(rendered.result.current[0].blocked).toBe(true);
      expect(rendered.result.current[1].blocked).toBe(true);

      // unblock with 2 addresses
      await act(async () => {
        await rendered.result.current[0].unblock();
      });
      await waitFor(() => rendered.result.current[0].blocked === false);
      expect(rendered.result.current[0].blocked).toBe(false);
      expect(rendered.result.current[1].blocked).toBe(true);

      // reset stores to force using the db
      await testUtils.resetStores();

      // blocking persists in database after store reset
      const rendered2 = renderHook<any, any>(() => useBlock({ address: address2 }));
      const waitFor2 = testUtils.createWaitFor(rendered2);
      await waitFor2(() => rendered2.result.current.state === "ready");
      expect(rendered2.result.current.state).toBe("ready");
      expect(rendered2.result.current.blocked).toBe(true);
    });

    test(`block and unblock two cids (hide comment)`, async () => {
      const cid = "comment cid 1";
      const cid2 = "comment cid 2";

      expect(rendered.result.current[0].state).toBe("initializing");
      expect(rendered.result.current[0].blocked).toBe(undefined);
      expect(typeof rendered.result.current[0].block).toBe("function");
      expect(typeof rendered.result.current[0].unblock).toBe("function");

      // get the default value
      rendered.rerender([{ cid }]);
      await waitFor(() => typeof rendered.result.current[0].blocked === "boolean");
      expect(rendered.result.current[0].state).toBe("ready");
      expect(rendered.result.current[0].blocked).toBe(false);

      // block to 1 cid
      await act(async () => {
        await rendered.result.current[0].block();
      });
      await waitFor(() => rendered.result.current[0].blocked === true);
      expect(rendered.result.current[0].blocked).toEqual(true);

      // fail blocking twice
      expect(rendered.result.current[0].errors.length).toBe(0);
      await act(async () => {
        await rendered.result.current[0].block();
      });
      expect(rendered.result.current[0].errors.length).toBe(1);

      // unblock
      await act(async () => {
        await rendered.result.current[0].unblock();
      });
      await waitFor(() => rendered.result.current[0].blocked === false);
      expect(rendered.result.current[0].blocked).toEqual(false);

      // fail unblocking twice
      expect(rendered.result.current[0].errors.length).toBe(1);
      await act(async () => {
        await rendered.result.current[0].unblock();
      });
      expect(rendered.result.current[0].errors.length).toBe(2);

      // block 2 cids
      rendered.rerender([{ cid }, { cid: cid2 }]);
      await waitFor(() => rendered.result.current[0].state === "ready");
      await waitFor(() => rendered.result.current[1].state === "ready");
      expect(rendered.result.current[0].state).toBe("ready");
      expect(rendered.result.current[1].state).toBe("ready");
      expect(rendered.result.current[0].blocked).toBe(false);
      expect(rendered.result.current[1].blocked).toBe(false);

      await act(async () => {
        await rendered.result.current[0].block();
        await rendered.result.current[1].block();
      });
      await waitFor(() => rendered.result.current[0].blocked === true);
      await waitFor(() => rendered.result.current[1].blocked === true);
      expect(rendered.result.current[0].blocked).toBe(true);
      expect(rendered.result.current[1].blocked).toBe(true);

      // unblock with 2 cids
      await act(async () => {
        await rendered.result.current[0].unblock();
      });
      await waitFor(() => rendered.result.current[0].blocked === false);
      expect(rendered.result.current[0].blocked).toBe(false);
      expect(rendered.result.current[1].blocked).toBe(true);

      // reset stores to force using the db
      await testUtils.resetStores();

      // blocking persists in database after store reset
      const rendered2 = renderHook<any, any>(() => useBlock({ cid: cid2 }));
      const waitFor2 = testUtils.createWaitFor(rendered2);
      await waitFor2(() => rendered2.result.current.state === "ready");
      expect(rendered2.result.current.state).toBe("ready");
      expect(rendered2.result.current.blocked).toBe(true);
    });

    test("useBlock onError callback when block fails", async () => {
      const onError = vi.fn();
      rendered.rerender([{ address: "address.bso", onError }]);
      await waitFor(() => typeof rendered.result.current[0].blocked === "boolean");
      await act(async () => {
        await rendered.result.current[0].block();
      });
      await waitFor(() => rendered.result.current[0].blocked === true);
      await act(async () => {
        await rendered.result.current[0].block();
      });
      expect(rendered.result.current[0].errors.length).toBe(1);
      expect(onError).toHaveBeenCalledWith(expect.any(Error));
    });

    test("useBlock onError callback when unblock fails", async () => {
      const onError = vi.fn();
      rendered.rerender([{ address: "address.bso", onError }]);
      await waitFor(() => typeof rendered.result.current[0].blocked === "boolean");
      await act(async () => {
        await rendered.result.current[0].block();
      });
      await waitFor(() => rendered.result.current[0].blocked === true);
      await act(async () => {
        await rendered.result.current[0].unblock();
      });
      await waitFor(() => rendered.result.current[0].blocked === false);
      await act(async () => {
        await rendered.result.current[0].unblock();
      });
      expect(rendered.result.current[0].errors.length).toBe(1);
      expect(onError).toHaveBeenCalledWith(expect.any(Error));
    });
  });

  describe("useSaveComment", () => {
    let rendered: any, waitFor: Function;

    beforeEach(async () => {
      rendered = renderHook<any, any>((options = {}) => useSaveComment(options));
      waitFor = testUtils.createWaitFor(rendered);
    });

    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("saves, unsaves, orders, exports, and persists comments", async () => {
      expect(rendered.result.current.state).toBe("initializing");
      expect(rendered.result.current.saved).toBe(undefined);

      rendered.rerender({ commentCid: "comment-1" });
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.saved).toBe(false);

      await act(async () => {
        await rendered.result.current.saveComment();
      });
      await waitFor(() => rendered.result.current.saved === true);

      rendered.rerender({ commentCid: "comment-2" });
      await act(async () => {
        await rendered.result.current.saveComment();
      });
      await waitFor(() => rendered.result.current.saved === true);

      const exported = JSON.parse(await exportAccount());
      expect(exported.account.savedComments).toEqual(["comment-2", "comment-1"]);

      await act(async () => {
        await rendered.result.current.unsaveComment();
      });
      await waitFor(() => rendered.result.current.saved === false);

      await testUtils.resetStores();
      const persisted = renderHook(() => useSaveComment({ commentCid: "comment-1" }));
      const waitForPersisted = testUtils.createWaitFor(persisted);
      await waitForPersisted(() => persisted.result.current.state === "ready");
      expect(persisted.result.current.saved).toBe(true);
    });

    test("reports duplicate save and unsave errors", async () => {
      const onError = vi.fn();
      rendered.rerender({ commentCid: "comment-1", onError });
      await waitFor(() => rendered.result.current.state === "ready");

      await act(async () => {
        await rendered.result.current.saveComment();
        await rendered.result.current.saveComment();
      });
      expect(rendered.result.current.errors).toHaveLength(1);
      expect(onError).toHaveBeenCalledWith(expect.any(Error));

      await act(async () => {
        await rendered.result.current.unsaveComment();
        await rendered.result.current.unsaveComment();
      });
      expect(rendered.result.current.errors).toHaveLength(2);
      expect(onError).toHaveBeenCalledTimes(2);
    });

    test("reports persistence errors without changing saved state", async () => {
      const onError = vi.fn();
      const persistenceError = new Error("failed to persist saved comments");
      rendered.rerender({ commentCid: "comment-1", onError });
      await waitFor(() => rendered.result.current.state === "ready");

      const updateAccountSpy = vi
        .spyOn(accountsDatabase, "updateAccount")
        .mockRejectedValueOnce(persistenceError);
      await act(async () => {
        await rendered.result.current.saveComment();
      });

      expect(rendered.result.current.saved).toBe(false);
      expect(rendered.result.current.error).toBe(persistenceError);
      expect(onError).toHaveBeenCalledWith(persistenceError);
      updateAccountSpy.mockRestore();
    });

    test("serializes concurrent saves for the same account", async () => {
      rendered.rerender({ commentCid: "comment-1" });
      await waitFor(() => rendered.result.current.state === "ready");

      const originalUpdateAccount = accountsDatabase.updateAccount.bind(accountsDatabase);
      let releaseFirstSave: () => void = () => {};
      const firstSavePending = new Promise<void>((resolve) => {
        releaseFirstSave = resolve;
      });
      const updateAccountSpy = vi
        .spyOn(accountsDatabase, "updateAccount")
        .mockImplementationOnce(async (accountId, update) => {
          await firstSavePending;
          return originalUpdateAccount(accountId, update);
        });
      const accountsActions = useAccountsStore.getState().accountsActions;

      const firstSave = accountsActions.saveComment("comment-1");
      await vi.waitFor(() => expect(updateAccountSpy).toHaveBeenCalledTimes(1));
      const secondSave = accountsActions.saveComment("comment-2");
      expect(updateAccountSpy).toHaveBeenCalledTimes(1);

      releaseFirstSave();
      await Promise.all([firstSave, secondSave]);

      const exported = JSON.parse(await exportAccount());
      expect(exported.account.savedComments).toEqual(["comment-2", "comment-1"]);
      updateAccountSpy.mockRestore();
    });

    test("saves and unsaves a named non-active account", async () => {
      rendered.rerender({ commentCid: "active-comment" });
      await waitFor(() => rendered.result.current.state === "ready");
      const accountsActions = useAccountsStore.getState().accountsActions;
      const activeAccountId = useAccountsStore.getState().activeAccountId;

      await accountsActions.createAccount("Saved Account");
      expect(useAccountsStore.getState().activeAccountId).toBe(activeAccountId);

      await accountsActions.saveComment("named-comment", "Saved Account");
      const namedSaved = JSON.parse(await accountsActions.exportAccount("Saved Account"));
      const activeSaved = JSON.parse(await accountsActions.exportAccount());
      expect(namedSaved.account.savedComments).toEqual(["named-comment"]);
      expect(activeSaved.account.savedComments).toEqual([]);

      await accountsActions.unsaveComment("named-comment", "Saved Account");
      const namedUnsaved = JSON.parse(await accountsActions.exportAccount("Saved Account"));
      expect(namedUnsaved.account.savedComments).toEqual([]);
    });
  });

  describe("useCreateCommunity", () => {
    let rendered: any, waitFor: Function;

    beforeEach(async () => {
      rendered = renderHook<any, any>((useCreateCommunityOptions = []) => {
        const result1 = useCreateCommunity(useCreateCommunityOptions[0]);
        const result2 = useCreateCommunity(useCreateCommunityOptions[1]);
        return [result1, result2];
      });
      waitFor = testUtils.createWaitFor(rendered);
    });

    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test(`can create community`, async () => {
      expect(rendered.result.current[0].state).toBe("initializing");
      expect(rendered.result.current[0].createdCommunity).toBe(undefined);
      expect(typeof rendered.result.current[0].createCommunity).toBe("function");

      const options1 = {
        title: "title",
      };

      // add options
      rendered.rerender([options1]);
      await waitFor(() => rendered.result.current[0].state === "ready");
      expect(rendered.result.current[0].state).toBe("ready");
      expect(rendered.result.current[0].createdCommunity).toBe(undefined);

      // create community
      await act(async () => {
        await rendered.result.current[0].createCommunity();
      });
      await waitFor(() => rendered.result.current[0].createdCommunity);
      expect(rendered.result.current[0].state).toBe("succeeded");
      expect(rendered.result.current[0].createdCommunity?.title).toBe(options1.title);

      // useCreateCommunity 2 with same option not created
      rendered.rerender([options1, options1]);
      await waitFor(() => rendered.result.current[1].state === "ready");
      expect(rendered.result.current[1].state).toBe("ready");
      expect(rendered.result.current[1].createdCommunity).toBe(undefined);
    });

    test(`can error`, async () => {
      // mock the comment publish to error out
      const createCommunity = PKC.prototype.createCommunity;
      PKC.prototype.createCommunity = async () => {
        throw Error("create community error");
      };

      const options1 = {
        title: "title",
      };

      // add options
      rendered.rerender([options1]);
      await waitFor(() => rendered.result.current[0].state === "ready");
      expect(rendered.result.current[0].state).toBe("ready");
      expect(rendered.result.current[0].createdCommunity).toBe(undefined);

      // create community
      await act(async () => {
        await rendered.result.current[0].createCommunity();
      });
      // wait for error
      await waitFor(() => rendered.result.current[0].error);
      expect(rendered.result.current[0].error.message).toBe("create community error");
      expect(rendered.result.current[0].createdCommunity).toBe(undefined);
      expect(rendered.result.current[0].state).toBe("failed");
      expect(rendered.result.current[0].errors.length).toBe(1);

      // restore mock
      PKC.prototype.createCommunity = createCommunity;
    });

    test("createCommunity resolves to the community after the component unmounts", async () => {
      const createCommunity = PKC.prototype.createCommunity;
      let answer: Function = () => {};
      const nodeAnswers = new Promise<void>((resolve) => (answer = resolve));
      let instance: any;
      PKC.prototype.createCommunity = async function (options: any) {
        if (options.title) await nodeAnswers;
        const community = await createCommunity.call(this, options);
        // only the first one is the new community, the store then makes its own to watch it
        if (options.title) instance ??= community;
        return community;
      };
      try {
        rendered.rerender([{ title: "title" }]);
        await waitFor(() => rendered.result.current[0].state === "ready");

        let created: Promise<any> = Promise.resolve();
        act(() => {
          created = rendered.result.current[0].createCommunity();
        });
        rendered.unmount();
        answer();

        // the instance the client returned, so the caller can start it
        const community = await created;
        expect(community).toBeDefined();
        expect(community).toBe(instance);
      } finally {
        PKC.prototype.createCommunity = createCommunity;
      }
    });

    test("createCommunity resolves to undefined when create fails", async () => {
      const createCommunity = PKC.prototype.createCommunity;
      PKC.prototype.createCommunity = async () => {
        throw Error("create community error");
      };
      try {
        rendered.rerender([{ title: "title" }]);
        await waitFor(() => rendered.result.current[0].state === "ready");
        let community: any = "unset";
        await act(async () => {
          community = await rendered.result.current[0].createCommunity();
        });
        expect(community).toBe(undefined);
        await waitFor(() => rendered.result.current[0].error);
        expect(rendered.result.current[0].state).toBe("failed");
      } finally {
        PKC.prototype.createCommunity = createCommunity;
      }
    });

    test("useCreateCommunity onError callback when create fails", async () => {
      const createCommunity = PKC.prototype.createCommunity;
      PKC.prototype.createCommunity = async () => {
        throw Error("create community error");
      };

      const onError = vi.fn();
      rendered.rerender([{ title: "title", onError }]);
      await waitFor(() => rendered.result.current[0].state === "ready");

      await act(async () => {
        await rendered.result.current[0].createCommunity();
      });
      await waitFor(() => rendered.result.current[0].error);
      expect(onError).toHaveBeenCalledWith(expect.any(Error));

      PKC.prototype.createCommunity = createCommunity;
    });
  });

  describe("useExportCommunity", () => {
    let rendered: any, waitFor: Function;

    beforeEach(async () => {
      rendered = renderHook<any, any>((options = []) => {
        const result1 = useExportCommunity(options[0]);
        const result2 = useExportCommunity(options[1]);
        return [result1, result2];
      });
      waitFor = testUtils.createWaitFor(rendered);
    });

    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("can export one community", async () => {
      const communityAddress = "export-one.bso";
      expect(rendered.result.current[0].communityExports).toEqual([]);
      expect(typeof rendered.result.current[0].exportCommunity).toBe("function");

      rendered.rerender([{ communityAddress }]);
      await waitFor(() => rendered.result.current[0].state === "ready");

      let finishedExports: any;
      await act(async () => {
        finishedExports = await rendered.result.current[0].exportCommunity();
      });

      expect(rendered.result.current[0].state).toBe("succeeded");
      expect(finishedExports).toMatchObject([
        {
          communityAddress,
          exportId: `${communityAddress} export 1`,
          progress: 1,
          url: `file://${communityAddress}.zip`,
        },
      ]);
      expect(rendered.result.current[0].communityExports).toEqual(finishedExports);
      expect(rendered.result.current[0].error).toBe(undefined);
    });

    test("is initializing while the account is unavailable", () => {
      const activeAccountId = useAccountsStore.getState().activeAccountId;
      useAccountsStore.setState({ activeAccountId: undefined });

      try {
        const initializing = renderHook(() =>
          useExportCommunity({ communityAddress: "initializing-export.bso" }),
        );
        expect(initializing.result.current.state).toBe("initializing");
      } finally {
        useAccountsStore.setState({ activeAccountId });
      }
    });

    test("returns initializing and hides stale exports when the account becomes unavailable", async () => {
      rendered.rerender([{ communityAddress: "logout-export.bso" }]);
      await waitFor(() => rendered.result.current[0].state === "ready");

      await act(async () => {
        await rendered.result.current[0].exportCommunity();
      });
      await waitFor(() => rendered.result.current[0].state === "succeeded");

      const activeAccountId = useAccountsStore.getState().activeAccountId;
      try {
        await act(async () => {
          useAccountsStore.setState({ activeAccountId: undefined });
        });

        expect(rendered.result.current[0].state).toBe("initializing");
        expect(rendered.result.current[0].communityExports).toEqual([]);
      } finally {
        useAccountsStore.setState({ activeAccountId });
      }
    });

    test("returns ready and hides stale exports when export targets change", async () => {
      rendered.rerender([{ communityAddress: "old-export-target.bso" }]);
      await waitFor(() => rendered.result.current[0].state === "ready");

      await act(async () => {
        await rendered.result.current[0].exportCommunity();
      });
      await waitFor(() => rendered.result.current[0].state === "succeeded");

      rendered.rerender([{ communityAddress: "new-export-target.bso" }]);

      expect(rendered.result.current[0].state).toBe("ready");
      expect(rendered.result.current[0].communityExports).toEqual([]);

      rendered.rerender([{ communityAddress: "old-export-target.bso" }]);

      expect(rendered.result.current[0].state).toBe("ready");
      expect(rendered.result.current[0].communityExports).toEqual([]);
    });

    // holds each exportCommunity() call of the store until its returned release() is called
    const gateExportCommunity = () => {
      const originalExportCommunity = useAccountsStore.getState().accountsActions.exportCommunity;
      const releases: Function[] = [];
      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          exportCommunity: async (...args: any[]) => {
            await new Promise((resolve) => releases.push(resolve));
            return (originalExportCommunity as any)(...args);
          },
        },
      }));
      const restore = () =>
        useAccountsStore.setState((state: any) => ({
          ...state,
          accountsActions: { ...state.accountsActions, exportCommunity: originalExportCommunity },
        }));
      return { releases, restore };
    };

    test("a late export of earlier options does not show as the current export", async () => {
      const { releases, restore } = gateExportCommunity();
      try {
        rendered.rerender([{ communityAddress: "first-export-target.bso" }]);
        await waitFor(() => rendered.result.current[0].state === "ready");
        let firstExport!: Promise<void>;
        act(() => {
          firstExport = rendered.result.current[0].exportCommunity();
        });
        rendered.rerender([{ communityAddress: "second-export-target.bso" }]);
        let secondExport!: Promise<void>;
        act(() => {
          secondExport = rendered.result.current[0].exportCommunity();
        });
        await waitFor(() => releases.length === 2);

        releases[0]();
        await act(async () => {
          await firstExport;
        });
        expect(rendered.result.current[0].state).toBe("exporting");
        expect(rendered.result.current[0].communityExports).toEqual([]);

        releases[1]();
        await act(async () => {
          await secondExport;
        });
        expect(rendered.result.current[0].state).toBe("succeeded");
        expect(rendered.result.current[0].communityExports).toMatchObject([
          expect.objectContaining({ communityAddress: "second-export-target.bso" }),
        ]);
      } finally {
        restore();
      }
    });

    test("a new export does not show the previous export while it runs", async () => {
      rendered.rerender([{ communityAddress: "previous-export-target.bso" }]);
      await waitFor(() => rendered.result.current[0].state === "ready");
      await act(async () => {
        await rendered.result.current[0].exportCommunity();
      });
      await waitFor(() => rendered.result.current[0].state === "succeeded");

      const { releases, restore } = gateExportCommunity();
      try {
        rendered.rerender([{ communityAddress: "next-export-target.bso" }]);
        let nextExport!: Promise<void>;
        act(() => {
          nextExport = rendered.result.current[0].exportCommunity();
        });
        await waitFor(() => releases.length === 1);
        expect(rendered.result.current[0].state).toBe("exporting");
        expect(rendered.result.current[0].communityExports).toEqual([]);

        releases[0]();
        await act(async () => {
          await nextExport;
        });
      } finally {
        restore();
      }
    });

    test("can export multiple communities", async () => {
      const communityAddresses = ["export-many-1.bso", "export-many-2.bso"];
      rendered.rerender([{ communityAddresses }]);
      await waitFor(() => rendered.result.current[0].state === "ready");

      await act(async () => {
        await rendered.result.current[0].exportCommunity();
      });

      await waitFor(() => rendered.result.current[0].state === "succeeded");
      expect(rendered.result.current[0].communityExports).toMatchObject([
        {
          communityAddress: communityAddresses[0],
          exportId: `${communityAddresses[0]} export 1`,
        },
        {
          communityAddress: communityAddresses[1],
          exportId: `${communityAddresses[1]} export 1`,
        },
      ]);
    });

    test("exports listed account communities when no address is provided", async () => {
      await act(async () => {
        await useAccountsStore.getState().accountsActions.createCommunity({ title: "Export all" });
      });

      rendered.rerender([undefined]);
      await waitFor(() => rendered.result.current[0].state === "ready");
      await act(async () => {
        await rendered.result.current[0].exportCommunity();
      });

      await waitFor(() => rendered.result.current[0].state === "succeeded");
      expect(rendered.result.current[0].communityExports).toMatchObject([
        {
          communityAddress: "list community address 1",
          exportId: "list community address 1 export 1",
        },
        {
          communityAddress: "list community address 2",
          exportId: "list community address 2 export 1",
        },
        {
          communityAddress: "created community address",
          exportId: "created community address export 1",
        },
      ]);
    });

    test("useExportCommunity onError callback when export fails", async () => {
      const original = useAccountsStore.getState().accountsActions.exportCommunity;
      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          exportCommunity: async () => {
            throw Error("store exportCommunity error");
          },
        },
      }));

      const onError = vi.fn();
      rendered.rerender([{ communityAddress: "export-error.bso", onError }]);
      await waitFor(() => rendered.result.current[0].state === "ready");

      await act(async () => {
        await rendered.result.current[0].exportCommunity();
      });

      expect(rendered.result.current[0].state).toBe("failed");
      expect(rendered.result.current[0].errors.length).toBe(1);
      expect(rendered.result.current[0].error.message).toBe("store exportCommunity error");
      expect(onError).toHaveBeenCalledWith(expect.any(Error));

      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          exportCommunity: original,
        },
      }));
    });
  });

  // retry usePublish because publishing state is flaky
  describe("usePublishComment", { retry: 3 }, () => {
    let rendered: any, waitFor: Function;

    beforeEach(async () => {
      rendered = renderHook<any, any>((options) => {
        const result = usePublishComment(options);
        return result;
      });
      waitFor = testUtils.createWaitFor(rendered);
    });

    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test(`publishChallengeAnswers throws when challenge not yet received`, async () => {
      const publishCommentOptions = {
        communityAddress: "12D3KooW... acions.test",
        parentCid: "Qm... acions.test",
        content: "content",
      };
      rendered.rerender(publishCommentOptions);
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.challenge).toBeUndefined();
      await expect(rendered.result.current.publishChallengeAnswers({ "0": "4" })).rejects.toThrow(
        /can't call publishChallengeAnswers/,
      );
    });

    test(`publishChallengeAnswers rejects missing or empty answers, then accepts a record`, async () => {
      const publishCommentOptions = {
        communityAddress: "12D3KooW... acions.test",
        parentCid: "Qm... acions.test",
        content: "empty answers acions.test",
      };
      rendered.rerender(publishCommentOptions);
      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishComment();
      });
      await waitFor(() => rendered.result.current.challenge);

      const publishChallengeAnswers: any = rendered.result.current.publishChallengeAnswers;
      for (const emptyAnswers of [undefined, [], {}, { challengeAnswers: {} }]) {
        await expect(publishChallengeAnswers(emptyAnswers)).rejects.toThrow(
          /non-empty record of answers keyed by challenge index/,
        );
      }
      expect(rendered.result.current.state).toBe("waiting-challenge-answers");

      act(() => {
        rendered.result.current.publishChallengeAnswers({ "0": "4" });
      });
      await waitFor(() => rendered.result.current.challengeVerification);
      expect(rendered.result.current.challengeVerification.challengeSuccess).toBe(true);
    });

    test(`can publish comment`, async () => {
      const onPendingComment = vi.fn();
      const onChallenge = vi.fn();
      const onChallengeVerification = vi.fn();
      const publishCommentOptions = {
        communityAddress: "12D3KooW... acions.test",
        parentCid: "Qm... acions.test",
        content: "some content acions.test",
        onPendingComment,
        onChallenge,
        onChallengeVerification,
      };
      rendered.rerender(publishCommentOptions);

      // wait for ready
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");

      // publish
      await act(async () => {
        await rendered.result.current.publishComment();
      });

      await waitFor(() => rendered.result.current.state === "publishing-challenge-request");
      expect(rendered.result.current.state).toBe("publishing-challenge-request");

      // wait for challenge
      await waitFor(() => rendered.result.current.challenge);
      expect(rendered.result.current.error).toBe(undefined);
      expect(rendered.result.current.challenge.challenges).toEqual({
        "0": { challenge: "2+2=?", type: "text" },
      });
      expect(rendered.result.current.state).toBe("waiting-challenge-answers");

      // publish challenge verification
      act(() => {
        rendered.result.current.publishChallengeAnswers({ "0": "4" });
      });

      await waitFor(
        () =>
          rendered.result.current.state === "publishing-challenge-answer" ||
          rendered.result.current.state === "waiting-challenge-verification" ||
          rendered.result.current.state === "succeeded",
      );

      // wait for challenge verification
      await waitFor(() => rendered.result.current.challengeVerification);
      expect(rendered.result.current.state).toBe("succeeded");
      expect(typeof rendered.result.current.index).toBe("number");
      expect(rendered.result.current.challengeVerification.challengeSuccess).toBe(true);
      expect(rendered.result.current.error).toBe(undefined);

      // check callbacks
      expect(onPendingComment).toHaveBeenCalledWith(
        expect.any(Number),
        expect.objectContaining({
          content: "some content acions.test",
          communityAddress: "12D3KooW... acions.test",
        }),
      );
      expect(onChallenge.mock.calls[0][0].type).toBe("CHALLENGE");
      expect(typeof onChallenge.mock.calls[0][1].timestamp).toBe("number");
      expect(onChallengeVerification.mock.calls[0][0].type).toBe("CHALLENGEVERIFICATION");
      expect(typeof onChallengeVerification.mock.calls[0][1].timestamp).toBe("number");
    });

    test("publishes a gallery-only reply and retains its media in pending and stored history", async () => {
      const gallery = [
        {
          url: "https://example.com/image.png",
          htmlTagName: "img",
          width: 640,
          height: 480,
          alt: "Image",
          futureField: "preserved",
        },
        { url: "https://example.com/video.mp4", htmlTagName: "video" },
        { url: "https://example.com/audio.mp3", htmlTagName: "audio" },
      ];
      const onPendingComment = vi.fn();
      const onChallenge = vi.fn();
      rendered.rerender({
        communityAddress: "gallery-community",
        parentCid: "gallery-parent",
        postCid: "gallery-parent",
        gallery,
        onPendingComment,
        onChallenge,
      });
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");
      await act(async () => {
        await rendered.result.current.publishComment();
      });
      expect(onPendingComment).toHaveBeenCalledWith(
        expect.any(Number),
        expect.objectContaining({ gallery }),
      );
      await waitFor(() => rendered.result.current.challenge);
      expect(onChallenge.mock.calls[0][1].gallery).toEqual(gallery);
      expect(onChallenge.mock.calls[0][1].content).toBeUndefined();
      await act(async () => {
        await rendered.result.current.publishChallengeAnswers({ "0": "4" });
      });
      await waitFor(() => rendered.result.current.state === "succeeded");
      expect(rendered.result.current.state).toBe("succeeded");
      const { activeAccountId, accountsComments } = useAccountsStore.getState();
      const index = rendered.result.current.index;
      expect(accountsComments[activeAccountId!][index].gallery).toEqual(gallery);
      const stored = await accountsDatabase.getAccountComments(activeAccountId!);
      expect(stored[index].gallery).toEqual(gallery);
    });

    test("publish comment without onChallengeVerification completes successfully", async () => {
      const onChallenge = vi.fn((challenge: any, comment: any) =>
        comment.publishChallengeAnswers({ "0": "4" }),
      );
      const publishCommentOptions = {
        communityAddress: "12D3KooW... acions.test",
        parentCid: "Qm... acions.test",
        content: "no onChallengeVerification test",
        onChallenge,
      };
      rendered.rerender(publishCommentOptions);

      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishComment();
      });

      await waitFor(() => rendered.result.current.challenge);
      act(() => {
        rendered.result.current.publishChallengeAnswers({ "0": "4" });
      });

      await waitFor(() => rendered.result.current.state === "succeeded");
      expect(rendered.result.current.state).toBe("succeeded");
      expect(typeof rendered.result.current.index).toBe("number");
    });

    test("onPendingComment does not run after abandoning the active publish", async () => {
      const originalPublishComment = useAccountsStore.getState().accountsActions.publishComment;
      const originalDeleteComment = useAccountsStore.getState().accountsActions.deleteComment;
      let forwardedOptions: any;
      let resolvePublish!: (value: { index: number }) => void;
      const pendingPublish = new Promise<{ index: number }>((resolve) => {
        resolvePublish = resolve;
      });
      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          deleteComment: async () => {},
          publishComment: (options: any) => {
            forwardedOptions = options;
            return pendingPublish;
          },
        },
      }));
      const onPendingComment = vi.fn();
      const abandonPendingComment = vi.fn(async () => {});

      try {
        rendered.rerender({
          communityAddress: "12D3KooW... actions.test abandon pending callback",
          content: "abandon pending callback",
          onPendingComment,
        });
        await waitFor(() => rendered.result.current.state === "ready");
        let publishPromise!: Promise<void>;
        act(() => {
          publishPromise = rendered.result.current.publishComment();
        });
        await waitFor(() => forwardedOptions);

        let abandonPromise!: Promise<void>;
        act(() => {
          abandonPromise = rendered.result.current.abandonPublish();
        });
        forwardedOptions.onPendingComment(0, { content: "too late" });
        expect(onPendingComment).not.toHaveBeenCalled();
        forwardedOptions._onPendingCommentIndex(0, { content: "too late" }, abandonPendingComment);
        await abandonPromise;
        expect(abandonPendingComment).toHaveBeenCalledOnce();

        resolvePublish({ index: 0 });
        await act(async () => {
          await publishPromise;
        });
      } finally {
        useAccountsStore.setState((state: any) => ({
          ...state,
          accountsActions: {
            ...state.accountsActions,
            publishComment: originalPublishComment,
            deleteComment: originalDeleteComment,
          },
        }));
      }
    });

    test("abandon from onPendingComment removes the comment after persistence starts", async () => {
      let abandonPromise: Promise<void> | undefined;
      const onPendingComment = vi.fn(() => {
        abandonPromise = rendered.result.current.abandonPublish();
      });

      rendered.rerender({
        communityAddress: "12D3KooW... actions.test abandon from pending callback",
        content: "abandon from pending callback",
        onPendingComment,
      });
      await waitFor(() => rendered.result.current.state === "ready");

      let publishPromise!: Promise<void>;
      act(() => {
        publishPromise = rendered.result.current.publishComment();
      });
      await waitFor(() => onPendingComment.mock.calls.length === 1);
      await act(async () => {
        await abandonPromise;
        await publishPromise;
      });

      await waitFor(() => rendered.result.current.state === "ready");
      await waitFor(() => {
        const { accountsComments, activeAccountId } = useAccountsStore.getState();
        return activeAccountId && accountsComments[activeAccountId]?.length === 0;
      });
      expect(rendered.result.current.index).toBeUndefined();
    });

    test("abandon from onPendingComment resolves after deferred deletion", async () => {
      const originalPublishComment = useAccountsStore.getState().accountsActions.publishComment;
      const originalDeleteComment = useAccountsStore.getState().accountsActions.deleteComment;
      let forwardedOptions: any;
      let resolvePublish!: (value: { index: number }) => void;
      let releaseDelete!: () => void;
      const pendingPublish = new Promise<{ index: number }>((resolve) => {
        resolvePublish = resolve;
      });
      const deleteBlocked = new Promise<void>((resolve) => {
        releaseDelete = resolve;
      });
      const deleteComment = vi.fn(async () => {});
      const abandonPendingComment = vi.fn(async () => {
        await deleteBlocked;
      });
      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          deleteComment,
          publishComment: (publishOptions: any) => {
            forwardedOptions = publishOptions;
            publishOptions.onPendingComment(1, { content: "pending deletion" });
            return pendingPublish;
          },
        },
      }));
      let abandonPromise: Promise<void> | undefined;

      try {
        rendered.rerender({
          communityAddress: "12D3KooW... actions.test deferred abandon",
          content: "pending deletion",
          onPendingComment: () => {
            abandonPromise = rendered.result.current.abandonPublish();
          },
        });
        await waitFor(() => rendered.result.current.state === "ready");
        let publishPromise!: Promise<void>;
        act(() => {
          publishPromise = rendered.result.current.publishComment();
        });
        await waitFor(() => abandonPromise !== undefined && forwardedOptions);

        let abandonSettled = false;
        void abandonPromise?.then(() => {
          abandonSettled = true;
        });
        forwardedOptions._onPendingCommentIndex(
          1,
          { content: "pending deletion" },
          abandonPendingComment,
        );
        await Promise.resolve();
        expect(abandonPendingComment).toHaveBeenCalledOnce();
        expect(deleteComment).not.toHaveBeenCalled();
        expect(abandonSettled).toBe(false);

        releaseDelete();
        await abandonPromise;
        expect(abandonSettled).toBe(true);
        resolvePublish({ index: 1 });
        await publishPromise;
      } finally {
        useAccountsStore.setState((state: any) => ({
          ...state,
          accountsActions: {
            ...state.accountsActions,
            publishComment: originalPublishComment,
            deleteComment: originalDeleteComment,
          },
        }));
      }
    });

    test("abandon from a second publish does not delete the previous comment", async () => {
      rendered.rerender({
        communityAddress: "12D3KooW... actions.test sequential pending callbacks",
        content: "first sequential comment",
        onChallenge: (_challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
      });
      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishComment();
      });
      await waitFor(() => rendered.result.current.state === "succeeded");
      await waitFor(() => {
        const { accountsComments, activeAccountId } = useAccountsStore.getState();
        return activeAccountId && accountsComments[activeAccountId]?.length === 1;
      });

      let abandonPromise: Promise<void> | undefined;
      rendered.rerender({
        communityAddress: "12D3KooW... actions.test sequential pending callbacks",
        content: "second sequential comment",
        onPendingComment: () => {
          abandonPromise = rendered.result.current.abandonPublish();
        },
      });
      let publishPromise!: Promise<void>;
      act(() => {
        publishPromise = rendered.result.current.publishComment();
      });
      await waitFor(() => abandonPromise !== undefined);
      await act(async () => {
        await abandonPromise;
        await publishPromise;
      });

      const { accountsComments, activeAccountId } = useAccountsStore.getState();
      expect(activeAccountId && accountsComments[activeAccountId]).toEqual([
        expect.objectContaining({ content: "first sequential comment" }),
      ]);
    });

    test("publish callbacks continue after the hook unmounts", async () => {
      const originalPublishComment = useAccountsStore.getState().accountsActions.publishComment;
      const originalDeleteComment = useAccountsStore.getState().accountsActions.deleteComment;
      let forwardedOptions: any;
      let resolvePublish!: (value: { index: number }) => void;
      const pendingPublish = new Promise<{ index: number }>((resolve) => {
        resolvePublish = resolve;
      });
      const deleteComment = vi.fn(async () => {});
      const abandonPendingComment = vi.fn(async () => {});
      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          deleteComment,
          publishComment: (options: any) => {
            forwardedOptions = options;
            return pendingPublish;
          },
        },
      }));
      const onPendingComment = vi.fn();
      let abandonPromise: Promise<void> | undefined;
      let abandonPublish: (() => Promise<void>) | undefined;
      const onChallenge = vi.fn(() => {
        abandonPromise = abandonPublish?.();
      });

      try {
        rendered.rerender({
          communityAddress: "12D3KooW... actions.test unmount pending callback",
          content: "unmount pending callback",
          onPendingComment,
          onChallenge,
        });
        await waitFor(() => rendered.result.current.state === "ready");
        let publishPromise!: Promise<void>;
        act(() => {
          publishPromise = rendered.result.current.publishComment();
        });
        await waitFor(() => forwardedOptions);
        abandonPublish = rendered.result.current.abandonPublish;

        rendered.unmount();
        forwardedOptions.onPendingComment(0, { content: "too late" });
        forwardedOptions._onPendingCommentIndex(0, { content: "too late" }, abandonPendingComment);
        forwardedOptions.onChallenge({ type: "CHALLENGE" }, { content: "too late" });
        expect(onPendingComment).toHaveBeenCalledWith(0, { content: "too late" });
        expect(onChallenge).toHaveBeenCalledWith(
          { type: "CHALLENGE" },
          { content: "too late" },
          expect.any(Function),
        );
        await abandonPromise;
        expect(abandonPendingComment).toHaveBeenCalledOnce();
        expect(deleteComment).not.toHaveBeenCalled();

        resolvePublish({ index: 0 });
        await publishPromise;
      } finally {
        useAccountsStore.setState((state: any) => ({
          ...state,
          accountsActions: {
            ...state.accountsActions,
            publishComment: originalPublishComment,
            deleteComment: originalDeleteComment,
          },
        }));
      }
    });

    test(`abandon during waiting-challenge-answers removes pending local comment and returns hook state to ready`, async () => {
      const publishCommentOptions = {
        communityAddress: "12D3KooW... acions.test",
        parentCid: "Qm... acions.test",
        content: "abandon test content",
      };
      rendered.rerender(publishCommentOptions);

      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");

      await act(async () => {
        await rendered.result.current.publishComment();
      });

      await waitFor(() => rendered.result.current.state === "waiting-challenge-answers");
      expect(rendered.result.current.state).toBe("waiting-challenge-answers");
      expect(typeof rendered.result.current.index).toBe("number");
      expect(rendered.result.current.challenge).toBeDefined();

      const renderedWithComments = renderHook(() => useAccountComments());
      const waitForComments = testUtils.createWaitFor(renderedWithComments);
      await waitForComments(() => renderedWithComments.result.current.accountComments?.length >= 1);
      expect(renderedWithComments.result.current.accountComments.length).toBe(1);
      expect(renderedWithComments.result.current.accountComments[0].content).toBe(
        "abandon test content",
      );

      await act(async () => {
        await rendered.result.current.abandonPublish();
      });

      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");
      expect(rendered.result.current.index).toBe(undefined);
      expect(rendered.result.current.challenge).toBe(undefined);
      expect(rendered.result.current.challengeVerification).toBe(undefined);

      // pending comment was removed from store
      renderedWithComments.rerender();
      await waitForComments(
        () => renderedWithComments.result.current.accountComments?.length === 0,
      );
      expect(renderedWithComments.result.current.accountComments.length).toBe(0);
    });

    test(`abandon from onChallenge removes pending local comment even if publishComment() has not resolved yet`, async () => {
      const originalPublishComment = useAccountsStore.getState().accountsActions.publishComment;
      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          publishComment: async (...args: any[]) => {
            const pendingComment = await originalPublishComment(...args);
            // Ensure onChallenge can fire before usePublishComment receives the returned index.
            await new Promise((resolve) => setTimeout(resolve, 50));
            return pendingComment;
          },
        },
      }));

      const renderedWithComments = renderHook(() => useAccountComments());
      const waitForComments = testUtils.createWaitFor(renderedWithComments);
      let challengeCalls = 0;

      const publishCommentOptions = {
        communityAddress: "12D3KooW... actions.test early abandon",
        parentCid: "Qm... actions.test early abandon",
        content: "abandon onChallenge test content",
        onChallenge: async () => {
          challengeCalls += 1;
          expect(rendered.result.current.index).toBe(undefined);
          await rendered.result.current.abandonPublish();
        },
      };
      rendered.rerender(publishCommentOptions);

      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishComment();
      });

      await waitFor(() => challengeCalls === 1);
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.index).toBe(undefined);
      expect(rendered.result.current.challenge).toBe(undefined);
      expect(rendered.result.current.challengeVerification).toBe(undefined);

      renderedWithComments.rerender();
      await waitForComments(
        () => renderedWithComments.result.current.accountComments?.length === 0,
      );
      expect(renderedWithComments.result.current.accountComments.length).toBe(0);

      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          publishComment: originalPublishComment,
        },
      }));
    });

    test(`abandon before publishComment rejects: catch block early-return does not set errors`, async () => {
      const originalPublishComment = useAccountsStore.getState().accountsActions.publishComment;
      let rejectPublish: (e: Error) => void = () => {};
      const rejectPromise = new Promise<never>((_, reject) => {
        rejectPublish = reject;
      });
      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          publishComment: () => rejectPromise,
        },
      }));

      const publishCommentOptions = {
        communityAddress: "12D3KooW... actions.test",
        parentCid: "Qm... actions.test",
        content: "abandon before reject test",
      };
      rendered.rerender(publishCommentOptions);

      await waitFor(() => rendered.result.current.state === "ready");
      let publishPromise!: Promise<void>;
      act(() => {
        publishPromise = rendered.result.current.publishComment();
      });
      let abandonPromise!: Promise<void>;
      act(() => {
        abandonPromise = rendered.result.current.abandonPublish();
      });
      rejectPublish(new Error("publish failed"));
      await Promise.all([publishPromise, abandonPromise]);
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(rendered.result.current.errors.length).toBe(0);

      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          publishComment: originalPublishComment,
        },
      }));
    });

    test("usePublishComment catch when publishComment throws (not abandoned) sets errors and calls onError", async () => {
      const originalPublishComment = useAccountsStore.getState().accountsActions.publishComment;
      const onError = vi.fn();
      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          publishComment: () => Promise.reject(new Error("publish failed")),
        },
      }));

      const publishCommentOptions = {
        communityAddress: "12D3KooW... actions.test",
        parentCid: "Qm... actions.test",
        content: "catch test",
        onError,
      };
      rendered.rerender(publishCommentOptions);

      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishComment();
      });
      await waitFor(() => rendered.result.current.errors.length >= 1);
      expect(rendered.result.current.errors.length).toBe(1);
      expect(onError).toHaveBeenCalledWith(expect.any(Error), undefined, { final: true });
      expect(onError).toHaveBeenCalledTimes(1);
      await expect(rendered.result.current.abandonPublish()).resolves.toBeUndefined();

      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          publishComment: originalPublishComment,
        },
      }));
    });

    test("usePublishComment catch when publishComment throws without onError still sets errors", async () => {
      const originalPublishComment = useAccountsStore.getState().accountsActions.publishComment;
      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          publishComment: () => Promise.reject(new Error("publish failed")),
        },
      }));

      const publishCommentOptions = {
        communityAddress: "12D3KooW... actions.test",
        parentCid: "Qm... actions.test",
        content: "catch no onError test",
      };
      rendered.rerender(publishCommentOptions);

      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishComment();
      });
      await waitFor(() => rendered.result.current.errors.length >= 1);
      expect(rendered.result.current.errors.length).toBe(1);

      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          publishComment: originalPublishComment,
        },
      }));
    });

    // publishes a comment whose challenge is never answered, so it stays pending
    const publishPendingComment = (content: string, accountName?: string) =>
      act(async () => {
        await useAccountsStore.getState().accountsActions.publishComment(
          {
            communityAddress: "12D3KooW... actions.test shifted",
            content,
            onChallenge: async () => {},
            onChallengeVerification: async () => {},
          },
          accountName,
        );
      });
    const getAccountCommentContents = (accountId: string) =>
      useAccountsStore.getState().accountsComments[accountId].map((comment) => comment.content);

    test("abandon removes its own comment after an earlier comment of the account was deleted", async () => {
      const { activeAccountId, accountsActions } = useAccountsStore.getState();
      await publishPendingComment("earlier comment");
      rendered.rerender({
        communityAddress: "12D3KooW... actions.test shifted",
        content: "hook comment",
        onChallenge: async () => {},
      });
      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishComment();
      });
      await waitFor(() => rendered.result.current.index === 1);
      await publishPendingComment("later comment");

      await act(async () => {
        await accountsActions.deleteComment(0);
      });
      await act(async () => {
        await rendered.result.current.abandonPublish();
      });

      expect(getAccountCommentContents(activeAccountId!)).toEqual(["later comment"]);
    });

    test("index follows the pending comment when an earlier comment of the account is deleted", async () => {
      const { accountsActions } = useAccountsStore.getState();
      await publishPendingComment("earlier comment");
      rendered.rerender({
        communityAddress: "12D3KooW... actions.test shifted",
        content: "hook comment",
        onChallenge: async () => {},
      });
      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishComment();
      });
      await waitFor(() => rendered.result.current.index === 1);

      await act(async () => {
        await accountsActions.deleteComment(0);
      });

      await waitFor(() => rendered.result.current.index === 0);
      expect(rendered.result.current.index).toBe(0);
    });

    test("abandon removes its comment from the account that published it after the active account changes", async () => {
      const { activeAccountId: publishingAccountId, accountsActions } = useAccountsStore.getState();
      await act(async () => {
        await accountsActions.createAccount("Other Account");
      });
      const otherAccountId = useAccountsStore.getState().accountNamesToAccountIds["Other Account"];
      await publishPendingComment("other account comment", "Other Account");
      rendered.rerender({
        communityAddress: "12D3KooW... actions.test shifted",
        content: "hook comment",
        onChallenge: async () => {},
      });
      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishComment();
      });
      await waitFor(() => rendered.result.current.index === 0);

      await act(async () => {
        await accountsActions.setActiveAccount("Other Account");
      });
      await act(async () => {
        await rendered.result.current.abandonPublish();
      });

      expect(getAccountCommentContents(publishingAccountId!)).toEqual([]);
      expect(getAccountCommentContents(otherAccountId)).toEqual(["other account comment"]);
    });

    test("a second publish keeps the hook state on the second publication", async () => {
      const challenges: any[][] = [];
      const onChallenge = async (...args: any[]) => {
        challenges.push(args);
      };
      rendered.rerender({
        communityAddress: "12D3KooW... actions.test overlapping",
        content: "first overlapping",
        onChallenge,
      });
      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishComment();
      });
      await waitFor(() => challenges.length === 1);
      rendered.rerender({
        communityAddress: "12D3KooW... actions.test overlapping",
        content: "second overlapping",
        onChallenge,
      });
      await act(async () => {
        await rendered.result.current.publishComment();
      });
      await waitFor(() => rendered.result.current.state === "waiting-challenge-answers");
      expect(challenges.length).toBe(2);

      // the first publication succeeds while the hook shows the second one
      await act(async () => {
        await challenges[0][1].publishChallengeAnswers({ "0": "4" });
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      await act(async () => {});

      expect(rendered.result.current.index).toBe(1);
      expect(rendered.result.current.challengeVerification).toBe(undefined);
      expect(rendered.result.current.state).toBe("waiting-challenge-answers");
    });

    test("onChallenge receives an abandon for its own publication", async () => {
      const { activeAccountId } = useAccountsStore.getState();
      const challenges: any[][] = [];
      const onChallenge = async (...args: any[]) => {
        challenges.push(args);
      };
      rendered.rerender({
        communityAddress: "12D3KooW... actions.test overlapping",
        content: "first overlapping",
        onChallenge,
      });
      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishComment();
      });
      await waitFor(() => challenges.length === 1);
      rendered.rerender({
        communityAddress: "12D3KooW... actions.test overlapping",
        content: "second overlapping",
        onChallenge,
      });
      await act(async () => {
        await rendered.result.current.publishComment();
      });
      await waitFor(() => challenges.length === 2);

      // cancelling the first challenge abandons the first publication only
      await act(async () => {
        await challenges[0][2]();
      });

      expect(getAccountCommentContents(activeAccountId!)).toEqual(["second overlapping"]);
      await waitFor(() => rendered.result.current.index === 0);
      expect(rendered.result.current.index).toBe(0);
      expect(rendered.result.current.challenge).toBe(challenges[1][0]);
      expect(rendered.result.current.state).toBe("waiting-challenge-answers");
    });

    test("abandon after the publication succeeded keeps the published comment", async () => {
      const { activeAccountId } = useAccountsStore.getState();
      rendered.rerender({
        communityAddress: "12D3KooW... actions.test",
        content: "published before abandon",
        onChallenge: (_challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
      });
      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishComment();
      });
      await waitFor(() => rendered.result.current.state === "succeeded");
      await waitFor(() => useAccountsStore.getState().accountsComments[activeAccountId!][0]?.cid);

      await act(async () => {
        await rendered.result.current.abandonPublish();
      });

      expect(getAccountCommentContents(activeAccountId!)).toEqual(["published before abandon"]);
    });

    test(`abandon is idempotent-safe (second call no-ops or fails predictably, does not corrupt state)`, async () => {
      const publishCommentOptions = {
        communityAddress: "12D3KooW... acions.test",
        parentCid: "Qm... acions.test",
        content: "idempotent abandon test",
      };
      rendered.rerender(publishCommentOptions);

      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishComment();
      });

      await waitFor(() => rendered.result.current.state === "waiting-challenge-answers");
      expect(rendered.result.current.state).toBe("waiting-challenge-answers");

      await act(async () => {
        await rendered.result.current.abandonPublish();
      });
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");
      expect(rendered.result.current.index).toBe(undefined);

      // second abandon: no-op, state remains ready
      await act(async () => {
        await rendered.result.current.abandonPublish();
      });
      expect(rendered.result.current.state).toBe("ready");
      expect(rendered.result.current.index).toBe(undefined);
      expect(rendered.result.current.challenge).toBe(undefined);
    });

    test(`can publish post`, async () => {
      const onChallenge = vi.fn();
      const onChallengeVerification = vi.fn();
      const publishCommentOptions = {
        communityAddress: "12D3KooW... acions.test",
        parentCid: "Qm... acions.test",
        title: "some title acions.test",
        link: "some link acions.test",
        onChallenge,
        onChallengeVerification,
      };
      rendered.rerender(publishCommentOptions);

      // wait for ready
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");

      // publish
      await act(async () => {
        await rendered.result.current.publishComment();
      });

      await waitFor(() => rendered.result.current.state === "publishing-challenge-request");
      expect(rendered.result.current.state).toBe("publishing-challenge-request");

      // wait for challenge
      await waitFor(() => rendered.result.current.challenge);
      expect(rendered.result.current.error).toBe(undefined);
      expect(rendered.result.current.challenge.challenges).toEqual({
        "0": { challenge: "2+2=?", type: "text" },
      });
      expect(rendered.result.current.state).toBe("waiting-challenge-answers");

      // publish challenge verification
      act(() => {
        rendered.result.current.publishChallengeAnswers({ "0": "4" });
      });

      await waitFor(
        () =>
          rendered.result.current.state === "publishing-challenge-answer" ||
          rendered.result.current.state === "waiting-challenge-verification" ||
          rendered.result.current.state === "succeeded",
      );

      // wait for challenge verification
      await waitFor(() => rendered.result.current.challengeVerification);
      expect(rendered.result.current.state).toBe("succeeded");
      expect(typeof rendered.result.current.index).toBe("number");
      expect(rendered.result.current.challengeVerification.challengeSuccess).toBe(true);
      expect(rendered.result.current.error).toBe(undefined);

      // check callbacks
      expect(onChallenge.mock.calls[0][0].type).toBe("CHALLENGE");
      expect(typeof onChallenge.mock.calls[0][1].timestamp).toBe("number");
      expect(onChallengeVerification.mock.calls[0][0].type).toBe("CHALLENGEVERIFICATION");
      expect(typeof onChallengeVerification.mock.calls[0][1].timestamp).toBe("number");
    });

    test(`can error`, async () => {
      // mock the comment publish to error out
      const commentPublish = Comment.prototype.publish;
      Comment.prototype.publish = async function () {
        this.emit("error", Error("emit error"));
        throw Error("publish error");
      };
      try {
        const onError = vi.fn();
        const publishCommentOptions = {
          communityAddress: "12D3KooW... acions.test",
          parentCid: "Qm... acions.test",
          content: "some content acions.test",
          onError,
        };
        rendered.rerender(publishCommentOptions);

        // wait for ready
        await waitFor(() => rendered.result.current.state === "ready");
        expect(rendered.result.current.state).toBe("ready");
        expect(rendered.result.current.error).toBe(undefined);

        // publish
        await act(async () => {
          await rendered.result.current.publishComment();
        });

        // wait for error
        await waitFor(() => rendered.result.current.errors.length === 2);
        expect(rendered.result.current.errors.length).toBe(2);
        expect(rendered.result.current.error.message).toBe("publish error");
        expect(rendered.result.current.errors[0].message).toBe("emit error");
        expect(rendered.result.current.errors[1].message).toBe("publish error");

        // check callbacks: the emitted error did not stop the publication, the rejection ended it
        expect(onError).toHaveBeenCalledTimes(2);
        expect(onError.mock.calls[0][0].message).toBe("emit error");
        expect(onError.mock.calls[0][2]).toEqual({ final: false });
        expect(onError.mock.calls[1][0].message).toBe("publish error");
        expect(onError.mock.calls[1][2]).toEqual({ final: true });
      } finally {
        // restore mock
        Comment.prototype.publish = commentPublish;
      }
    });

    test(`ends failed when pkc-js fails a publication the community never answered`, async () => {
      // since pkc-js 0.0.154 a publication that gets no response ends with an error instead of
      // stopping silently: the teardown emits the stopped state, then the error is emitted with
      // publishingState already "failed", then the publishingState change
      const noResponseCode =
        "ERR_PUBSUB_DID_NOT_RECEIVE_RESPONSE_AFTER_PUBLISHING_CHALLENGE_REQUEST";
      const commentPublish = Comment.prototype.publish;
      Comment.prototype.publish = async function () {
        this.state = "publishing";
        this.publishingState = "waiting-challenge";
        this.emit("statechange", "publishing");
        this.emit("publishingstatechange", "waiting-challenge");
        setTimeout(() => {
          this.state = "stopped";
          this.emit("statechange", "stopped");
          this.publishingState = "failed";
          this.emit("error", Object.assign(Error("no response"), { code: noResponseCode }));
          this.emit("publishingstatechange", "failed");
        }, 20);
      };
      try {
        const onError = vi.fn();
        rendered.rerender({
          communityAddress: "12D3KooW... acions.test",
          parentCid: "Qm... acions.test",
          content: "no response acions.test",
          onError,
        });
        await waitFor(() => rendered.result.current.state === "ready");
        await act(async () => {
          await rendered.result.current.publishComment();
        });

        await waitFor(() => rendered.result.current.state === "failed");
        expect(rendered.result.current.state).toBe("failed");
        expect(rendered.result.current.error?.code).toBe(noResponseCode);
        expect(rendered.result.current.errors.length).toBe(1);
        expect(onError).toHaveBeenCalledTimes(1);

        const index = rendered.result.current.index;
        expect(typeof index).toBe("number");
        const { accountsComments, activeAccountId } = useAccountsStore.getState();
        const accountComment = accountsComments[activeAccountId!][index];
        expect(accountComment.state).toBe("stopped");
        expect(accountComment.publishingState).toBe("failed");

        // failed at once, not pending until the pending comment expires
        const renderedWithComments = renderHook(() => useAccountComments());
        const waitForComments = testUtils.createWaitFor(renderedWithComments);
        await waitForComments(
          () => renderedWithComments.result.current.accountComments?.[index]?.state === "failed",
        );
        expect(renderedWithComments.result.current.accountComments[index].state).toBe("failed");
      } finally {
        Comment.prototype.publish = commentPublish;
      }
    });

    test(`keeps the account comment pending after an error pkc-js recovers from`, async () => {
      const recoverableError = Error("could not decrypt the challenge");
      const publications: any[] = [];
      const simulateChallengeEvent = Comment.prototype.simulateChallengeEvent;
      const spy = vi
        .spyOn(Comment.prototype, "simulateChallengeEvent")
        .mockImplementation(function (this: any) {
          publications.push(this);
          this.simulateRecoverableErrorEvent(recoverableError);
          simulateChallengeEvent.call(this);
        });
      try {
        const onChallenge = vi.fn();
        rendered.rerender({
          communityAddress: "12D3KooW... acions.test",
          content: "recovered error acions.test",
          // the challenge is not answered, so the publication keeps publishing
          onChallenge,
        });
        await waitFor(() => rendered.result.current.state === "ready");
        await act(async () => {
          await rendered.result.current.publishComment();
        });
        await waitFor(() => rendered.result.current.challenge);
        expect(onChallenge).toHaveBeenCalledTimes(1);
        const index = rendered.result.current.index;
        expect(typeof index).toBe("number");

        const renderedAccountComment = renderHook(() => ({
          accountComments: useAccountComments(),
          accountComment: useAccountComment({ commentIndex: index }),
        }));
        const waitForAccountComment = testUtils.createWaitFor(renderedAccountComment);
        await waitForAccountComment(
          () => renderedAccountComment.result.current.accountComment.error,
        );
        expect(renderedAccountComment.result.current.accountComment.error).toBe(recoverableError);
        expect(renderedAccountComment.result.current.accountComment.state).toBe("pending");
        expect(
          renderedAccountComment.result.current.accountComments.accountComments[index].state,
        ).toBe("pending");

        // the publication then fails, in pkc-js order
        const finalError = Error("no response");
        await act(async () => {
          const [comment] = publications;
          comment.state = "stopped";
          comment.emit("statechange", "stopped");
          await new Promise((resolve) => setTimeout(resolve, 10));
          comment.publishingState = "failed";
          comment.emit("error", finalError);
          comment.emit("publishingstatechange", "failed");
        });
        await waitForAccountComment(
          () => renderedAccountComment.result.current.accountComment.state === "failed",
        );
        expect(renderedAccountComment.result.current.accountComment.state).toBe("failed");
        expect(renderedAccountComment.result.current.accountComment.errors).toEqual([
          recoverableError,
          finalError,
        ]);
        expect(
          renderedAccountComment.result.current.accountComments.accountComments[index].state,
        ).toBe("failed");
      } finally {
        spy.mockRestore();
      }
    });
  });

  // retry usePublish because publishing state is flaky
  describe("usePublishCommentEdit", { retry: 3 }, () => {
    let rendered: any, waitFor: Function;

    beforeEach(async () => {
      rendered = renderHook<any, any>((options) => {
        const result = usePublishCommentEdit(options);
        return result;
      });
      waitFor = testUtils.createWaitFor(rendered);
    });

    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test(`can publish comment edit`, async () => {
      const onChallenge = vi.fn();
      const onChallengeVerification = vi.fn();
      const publishCommentEditOptions = {
        communityAddress: "12D3KooW... acions.test",
        commentCid: "Qm... acions.test",
        spoiler: true,
        onChallenge,
        onChallengeVerification,
      };
      rendered.rerender(publishCommentEditOptions);

      // wait for ready
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");

      // publish
      await act(async () => {
        await rendered.result.current.publishCommentEdit();
      });

      await waitFor(() => rendered.result.current.state === "publishing-challenge-request");
      expect(rendered.result.current.state).toBe("publishing-challenge-request");

      // wait for challenge
      await waitFor(() => rendered.result.current.challenge);
      expect(rendered.result.current.error).toBe(undefined);
      expect(rendered.result.current.challenge.challenges).toEqual({
        "0": { challenge: "2+2=?", type: "text" },
      });

      // publish challenge verification
      act(() => {
        rendered.result.current.publishChallengeAnswers({ "0": "4" });
      });

      await waitFor(
        () =>
          rendered.result.current.state === "publishing-challenge-answer" ||
          rendered.result.current.state === "waiting-challenge-verification" ||
          rendered.result.current.state === "succeeded",
      );

      // wait for challenge verification
      await waitFor(() => rendered.result.current.challengeVerification);
      expect(rendered.result.current.state).toBe("succeeded");
      expect(rendered.result.current.challengeVerification.challengeSuccess).toBe(true);
      expect(rendered.result.current.error).toBe(undefined);

      // check callbacks
      expect(onChallenge.mock.calls[0][0].type).toBe("CHALLENGE");
      expect(typeof onChallenge.mock.calls[0][1]).not.toBe(undefined);
      expect(onChallengeVerification.mock.calls[0][0].type).toBe("CHALLENGEVERIFICATION");
      expect(typeof onChallengeVerification.mock.calls[0][1]).not.toBe(undefined);
    });

    test(`can error`, async () => {
      // mock the comment edit publish to error out
      const commentEditPublish = CommentEdit.prototype.publish;
      CommentEdit.prototype.publish = async function () {
        this.emit("error", Error("emit error"));
        throw Error("publish error");
      };

      const onError = vi.fn();
      const publishCommentEditOptions = {
        communityAddress: "12D3KooW... acions.test",
        commentCid: "Qm... acions.test",
        spoiler: true,
        onError,
      };
      rendered.rerender(publishCommentEditOptions);

      // wait for ready
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");
      expect(rendered.result.current.error).toBe(undefined);

      // publish
      await act(async () => {
        await rendered.result.current.publishCommentEdit();
      });

      // wait for error
      await waitFor(() => rendered.result.current.errors.length === 2);
      expect(rendered.result.current.errors.length).toBe(2);
      expect(rendered.result.current.error.message).toBe("publish error");
      expect(rendered.result.current.errors[0].message).toBe("emit error");
      expect(rendered.result.current.errors[1].message).toBe("publish error");

      // check callbacks
      expect(onError.mock.calls[0][0].message).toBe("emit error");
      expect(onError.mock.calls[1][0].message).toBe("publish error");

      // restore mock
      CommentEdit.prototype.publish = commentEditPublish;
    });

    test("usePublishCommentEdit hook catch and onError when store throws", async () => {
      const originalPublishCommentEdit =
        useAccountsStore.getState().accountsActions.publishCommentEdit;
      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          publishCommentEdit: async () => {
            throw Error("store publishCommentEdit error");
          },
        },
      }));

      const onError = vi.fn();
      rendered.rerender({
        communityAddress: "12D3KooW... acions.test",
        commentCid: "Qm... acions.test",
        spoiler: true,
        onError,
      });
      await waitFor(() => rendered.result.current.state === "ready");

      await act(async () => {
        await rendered.result.current.publishCommentEdit();
      });

      expect(rendered.result.current.errors.length).toBe(1);
      expect(onError).toHaveBeenCalledWith(expect.any(Error), undefined, { final: true });
      expect(onError).toHaveBeenCalledTimes(1);

      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          publishCommentEdit: originalPublishCommentEdit,
        },
      }));
    });
  });

  // retry usePublish because publishing state is flaky
  describe("usePublishCommentModeration", { retry: 3 }, () => {
    let rendered: any, waitFor: Function;

    beforeEach(async () => {
      rendered = renderHook<any, any>((options) => {
        const result = usePublishCommentModeration(options);
        return result;
      });
      waitFor = testUtils.createWaitFor(rendered);
    });

    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test(`can publish comment moderation`, async () => {
      const onChallenge = vi.fn();
      const onChallengeVerification = vi.fn();
      const publishCommentModerationOptions = {
        communityAddress: "12D3KooW... acions.test",
        commentCid: "Qm... acions.test",
        commentModeration: { locked: true },
        onChallenge,
        onChallengeVerification,
      };
      rendered.rerender(publishCommentModerationOptions);

      // wait for ready
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");

      // publish
      await act(async () => {
        await rendered.result.current.publishCommentModeration();
      });

      await waitFor(() => rendered.result.current.state === "publishing-challenge-request");
      expect(rendered.result.current.state).toBe("publishing-challenge-request");

      // wait for challenge
      await waitFor(() => rendered.result.current.challenge);
      expect(rendered.result.current.error).toBe(undefined);
      expect(rendered.result.current.challenge.challenges).toEqual({
        "0": { challenge: "2+2=?", type: "text" },
      });

      // publish challenge verification
      act(() => {
        rendered.result.current.publishChallengeAnswers({ "0": "4" });
      });

      await waitFor(
        () =>
          rendered.result.current.state === "publishing-challenge-answer" ||
          rendered.result.current.state === "waiting-challenge-verification" ||
          rendered.result.current.state === "succeeded",
      );

      // wait for challenge verification
      await waitFor(() => rendered.result.current.challengeVerification);
      expect(rendered.result.current.state).toBe("succeeded");
      expect(rendered.result.current.challengeVerification.challengeSuccess).toBe(true);
      expect(rendered.result.current.error).toBe(undefined);

      // check callbacks
      expect(onChallenge.mock.calls[0][0].type).toBe("CHALLENGE");
      expect(typeof onChallenge.mock.calls[0][1]).not.toBe(undefined);
      expect(onChallengeVerification.mock.calls[0][0].type).toBe("CHALLENGEVERIFICATION");
      expect(typeof onChallengeVerification.mock.calls[0][1]).not.toBe(undefined);
    });

    test("can publish purge comment moderation", async () => {
      const onChallenge = vi.fn();
      const onChallengeVerification = vi.fn();
      const publishCommentModerationOptions = {
        communityAddress: "12D3KooW... acions.test",
        commentCid: "Qm... acions.test",
        commentModeration: { purged: true },
        onChallenge,
        onChallengeVerification,
      };
      rendered.rerender(publishCommentModerationOptions);

      // wait for ready
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");

      // publish
      await act(async () => {
        await rendered.result.current.publishCommentModeration();
      });

      await waitFor(() => rendered.result.current.state === "publishing-challenge-request");
      expect(rendered.result.current.state).toBe("publishing-challenge-request");

      // wait for challenge
      await waitFor(() => rendered.result.current.challenge);
      expect(rendered.result.current.error).toBe(undefined);
      expect(rendered.result.current.challenge.challenges).toEqual({
        "0": { challenge: "2+2=?", type: "text" },
      });

      // publish challenge verification
      act(() => {
        rendered.result.current.publishChallengeAnswers({ "0": "4" });
      });

      await waitFor(
        () =>
          rendered.result.current.state === "publishing-challenge-answer" ||
          rendered.result.current.state === "waiting-challenge-verification" ||
          rendered.result.current.state === "succeeded",
      );

      // wait for challenge verification
      await waitFor(() => rendered.result.current.challengeVerification);
      expect(rendered.result.current.state).toBe("succeeded");
      expect(rendered.result.current.challengeVerification.challengeSuccess).toBe(true);
      expect(rendered.result.current.error).toBe(undefined);

      // check callbacks
      expect(onChallenge.mock.calls[0][0].type).toBe("CHALLENGE");
      expect(typeof onChallenge.mock.calls[0][1]).not.toBe(undefined);
      expect(onChallengeVerification.mock.calls[0][0].type).toBe("CHALLENGEVERIFICATION");
      expect(typeof onChallengeVerification.mock.calls[0][1]).not.toBe(undefined);
    });

    test(`can error`, async () => {
      // mock the comment edit publish to error out
      const commentModerationPublish = CommentModeration.prototype.publish;
      CommentModeration.prototype.publish = async function () {
        this.emit("error", Error("emit error"));
        throw Error("publish error");
      };

      const onError = vi.fn();
      const publishCommentModerationOptions = {
        communityAddress: "12D3KooW... acions.test",
        commentCid: "Qm... acions.test",
        commentModeration: { locked: true },
        onError,
      };
      rendered.rerender(publishCommentModerationOptions);

      // wait for ready
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");
      expect(rendered.result.current.error).toBe(undefined);

      // publish
      await act(async () => {
        await rendered.result.current.publishCommentModeration();
      });

      // wait for error
      await waitFor(() => rendered.result.current.errors.length === 2);
      expect(rendered.result.current.errors.length).toBe(2);
      expect(rendered.result.current.error.message).toBe("publish error");
      expect(rendered.result.current.errors[0].message).toBe("emit error");
      expect(rendered.result.current.errors[1].message).toBe("publish error");

      // check callbacks
      expect(onError.mock.calls[0][0].message).toBe("emit error");
      expect(onError.mock.calls[1][0].message).toBe("publish error");

      // restore mock
      CommentModeration.prototype.publish = commentModerationPublish;
    });

    test("usePublishCommentModeration hook catch and onError when store throws", async () => {
      const original = useAccountsStore.getState().accountsActions.publishCommentModeration;
      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          publishCommentModeration: async () => {
            throw Error("store publishCommentModeration error");
          },
        },
      }));

      const onError = vi.fn();
      rendered.rerender({
        communityAddress: "12D3KooW... acions.test",
        commentCid: "Qm... acions.test",
        commentModeration: { locked: true },
        onError,
      });
      await waitFor(() => rendered.result.current.state === "ready");

      await act(async () => {
        await rendered.result.current.publishCommentModeration();
      });

      expect(rendered.result.current.errors.length).toBe(1);
      expect(onError).toHaveBeenCalledWith(expect.any(Error), undefined, { final: true });
      expect(onError).toHaveBeenCalledTimes(1);

      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          publishCommentModeration: original,
        },
      }));
    });
  });

  // retry usePublish because publishing state is flaky
  describe("usePublishCommunityEdit", { retry: 3 }, () => {
    let rendered: any, waitFor: Function;

    beforeEach(async () => {
      rendered = renderHook<any, any>((options) => {
        const result = usePublishCommunityEdit(options);
        return result;
      });
      waitFor = testUtils.createWaitFor(rendered);
    });

    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test(`can publish community edit`, async () => {
      const onChallenge = vi.fn();
      const onChallengeVerification = vi.fn();
      const publishCommunityEditOptions = {
        communityAddress: "12D3KooW... acions.test",
        title: "new title",
        onChallenge,
        onChallengeVerification,
      };
      rendered.rerender(publishCommunityEditOptions);

      // wait for ready
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");

      // publish
      await act(async () => {
        await rendered.result.current.publishCommunityEdit();
      });

      await waitFor(() => rendered.result.current.state === "publishing-challenge-request");
      expect(rendered.result.current.state).toBe("publishing-challenge-request");

      // wait for challenge
      await waitFor(() => rendered.result.current.challenge);
      expect(rendered.result.current.error).toBe(undefined);
      expect(rendered.result.current.challenge.challenges).toEqual({
        "0": { challenge: "2+2=?", type: "text" },
      });

      // publish challenge verification
      act(() => {
        rendered.result.current.publishChallengeAnswers({ "0": "4" });
      });

      await waitFor(
        () =>
          rendered.result.current.state === "publishing-challenge-answer" ||
          rendered.result.current.state === "waiting-challenge-verification" ||
          rendered.result.current.state === "succeeded",
      );

      // wait for challenge verification
      await waitFor(() => rendered.result.current.challengeVerification);
      expect(rendered.result.current.state).toBe("succeeded");
      expect(rendered.result.current.challengeVerification.challengeSuccess).toBe(true);
      expect(rendered.result.current.error).toBe(undefined);

      // check callbacks
      expect(onChallenge.mock.calls[0][0].type).toBe("CHALLENGE");
      expect(typeof onChallenge.mock.calls[0][1]).not.toBe(undefined);
      expect(onChallengeVerification.mock.calls[0][0].type).toBe("CHALLENGEVERIFICATION");
      expect(typeof onChallengeVerification.mock.calls[0][1]).not.toBe(undefined);
    });

    test(`can error`, async () => {
      // mock the community edit publish to error out
      const communityEditPublish = CommunityEdit.prototype.publish;
      CommunityEdit.prototype.publish = async function () {
        this.emit("error", Error("emit error"));
        throw Error("publish error");
      };

      const onError = vi.fn();
      const publishCommunityEditOptions = {
        communityAddress: "12D3KooW... acions.test",
        title: "new title",
        onError,
      };
      rendered.rerender(publishCommunityEditOptions);

      // wait for ready
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");
      expect(rendered.result.current.error).toBe(undefined);

      // publish
      await act(async () => {
        await rendered.result.current.publishCommunityEdit();
      });

      // wait for error
      await waitFor(() => rendered.result.current.errors.length === 2);
      expect(rendered.result.current.errors.length).toBe(2);
      expect(rendered.result.current.error.message).toBe("publish error");
      expect(rendered.result.current.errors[0].message).toBe("emit error");
      expect(rendered.result.current.errors[1].message).toBe("publish error");

      // check callbacks
      expect(onError.mock.calls[0][0].message).toBe("emit error");
      expect(onError.mock.calls[1][0].message).toBe("publish error");

      // restore mock
      CommunityEdit.prototype.publish = communityEditPublish;
    });

    test("usePublishCommunityEdit hook catch and onError when store throws", async () => {
      const original = useAccountsStore.getState().accountsActions.publishCommunityEdit;
      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          publishCommunityEdit: async () => {
            throw Error("store publishCommunityEdit error");
          },
        },
      }));

      const onError = vi.fn();
      rendered.rerender({
        communityAddress: "12D3KooW... acions.test",
        title: "new title",
        onError,
      });
      await waitFor(() => rendered.result.current.state === "ready");

      await act(async () => {
        await rendered.result.current.publishCommunityEdit();
      });

      expect(rendered.result.current.errors.length).toBe(1);
      expect(onError).toHaveBeenCalledWith(expect.any(Error), undefined, { final: true });
      expect(onError).toHaveBeenCalledTimes(1);

      useAccountsStore.setState((state: any) => ({
        ...state,
        accountsActions: {
          ...state.accountsActions,
          publishCommunityEdit: original,
        },
      }));
    });
  });

  // retry usePublish because publishing state is flaky
  describe("publish hooks state across publications", { retry: 3 }, () => {
    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    // the hooks read accountsActions during render, so flush the rerender before publishing again
    const setStoreAction = (actionName: string, action: any) =>
      act(async () => {
        useAccountsStore.setState((state: any) => ({
          ...state,
          accountsActions: { ...state.accountsActions, [actionName]: action },
        }));
      });
    const communityAddress = "12D3KooW... acions.test";
    const publishHooks = [
      {
        name: "usePublishComment",
        useHook: usePublishComment,
        publish: "publishComment",
        Publication: Comment,
        options: { communityAddress, content: "republished content" },
      },
      {
        name: "usePublishVote",
        useHook: usePublishVote,
        publish: "publishVote",
        Publication: Vote,
        options: { communityAddress, commentCid: "Qm... republished vote", vote: 1 },
      },
      {
        name: "usePublishCommentEdit",
        useHook: usePublishCommentEdit,
        publish: "publishCommentEdit",
        Publication: CommentEdit,
        options: { communityAddress, commentCid: "Qm... acions.test", spoiler: true },
      },
      {
        name: "usePublishCommentModeration",
        useHook: usePublishCommentModeration,
        publish: "publishCommentModeration",
        Publication: CommentModeration,
        options: {
          communityAddress,
          commentCid: "Qm... acions.test",
          commentModeration: { locked: true },
        },
      },
      {
        name: "usePublishCommunityEdit",
        useHook: usePublishCommunityEdit,
        publish: "publishCommunityEdit",
        Publication: CommunityEdit,
        options: { communityAddress, title: "new title" },
      },
    ];

    // like pkc-js for a failure that ends the publish, e.g. no response: the publication stops,
    // the teardown is awaited, then the error is emitted with publishingState "failed", then the
    // publishingState change
    const emitPublishFailure = async (publication: any, error: Error) => {
      publication.state = "stopped";
      publication.emit("statechange", "stopped");
      await new Promise((resolve) => setTimeout(resolve, 10));
      const previousPublishingState = publication.publishingState;
      publication.publishingState = "failed";
      publication.emit("error", error);
      // only a change is reported
      if (previousPublishingState !== "failed") {
        publication.emit("publishingstatechange", "failed");
      }
    };
    // renders a publish hook and records every state it rendered
    const renderPublishHook = (useHook: any, options: any) => {
      const states: string[] = [];
      const rendered = renderHook<any, any>(() => {
        const result = useHook(options);
        states.push(result.state);
        return result;
      });
      return { rendered, states, waitFor: testUtils.createWaitFor(rendered) };
    };

    test.each(publishHooks)(
      "$name reports an error pkc-js recovers from as not final and does not end failed",
      async ({ useHook, publish, Publication, options }) => {
        const recoverableError = Object.assign(Error("could not decrypt the challenge"), {
          code: "ERR_PUBLICATION_FAILED_TO_DECRYPT_CHALLENGE",
        });
        const simulateChallengeEvent = Publication.prototype.simulateChallengeEvent;
        const publications: any[] = [];
        // a challenge it cannot decrypt arrives first, then one it can
        const spy = vi
          .spyOn(Publication.prototype, "simulateChallengeEvent")
          .mockImplementation(function (this: any) {
            publications.push(this);
            this.simulateRecoverableErrorEvent(recoverableError);
            setTimeout(() => simulateChallengeEvent.call(this), 50);
          });
        try {
          const onError = vi.fn();
          const { rendered, states, waitFor } = renderPublishHook(useHook, {
            ...options,
            onChallenge: (_challenge: any, publication: any) =>
              publication.publishChallengeAnswers({ "0": "4" }),
            onError,
          });
          await waitFor(() => rendered.result.current.state === "ready");
          await act(async () => {
            await rendered.result.current[publish]();
          });
          await waitFor(() => rendered.result.current.errors.length === 1);
          // the publication is still publishing
          expect(rendered.result.current.state).not.toBe("failed");
          await waitFor(() => rendered.result.current.state === "succeeded");

          expect(rendered.result.current.state).toBe("succeeded");
          expect(states).not.toContain("failed");
          // still exposed
          expect(rendered.result.current.error).toBe(recoverableError);
          expect(rendered.result.current.errors).toEqual([recoverableError]);
          expect(onError).toHaveBeenCalledTimes(1);
          expect(onError).toHaveBeenCalledWith(recoverableError, publications[0], {
            final: false,
          });
        } finally {
          spy.mockRestore();
        }
      },
    );

    test.each(publishHooks)(
      "$name reports an error that ended the publication as final and ends failed",
      async ({ useHook, publish, Publication, options }) => {
        const finalError = Object.assign(Error("no response"), {
          code: "ERR_PUBSUB_DID_NOT_RECEIVE_RESPONSE_AFTER_PUBLISHING_CHALLENGE_REQUEST",
        });
        const publications: any[] = [];
        const spy = vi
          .spyOn(Publication.prototype, "simulateChallengeEvent")
          .mockImplementation(function (this: any) {
            publications.push(this);
            emitPublishFailure(this, finalError);
          });
        try {
          const onError = vi.fn();
          const { rendered, waitFor } = renderPublishHook(useHook, { ...options, onError });
          await waitFor(() => rendered.result.current.state === "ready");
          await act(async () => {
            await rendered.result.current[publish]();
          });
          await waitFor(() => rendered.result.current.state === "failed");

          expect(rendered.result.current.state).toBe("failed");
          expect(rendered.result.current.error).toBe(finalError);
          expect(onError).toHaveBeenCalledTimes(1);
          expect(onError).toHaveBeenCalledWith(finalError, publications[0], { final: true });
        } finally {
          spy.mockRestore();
        }
      },
    );

    test.each(publishHooks)(
      "$name ends failed when a publication whose failed state pkc-js recovered from then fails",
      async ({ useHook, publish, Publication, options }) => {
        const recoverableError = Error("could not decrypt the challenge");
        const finalError = Error("no response");
        const spy = vi
          .spyOn(Publication.prototype, "simulateChallengeEvent")
          .mockImplementation(function (this: any) {
            this.simulateRecoverableErrorEvent(recoverableError);
            // the failure keeps publishingState "failed", so pkc-js reports no publishingState change
            setTimeout(() => emitPublishFailure(this, finalError), 20);
          });
        try {
          const onError = vi.fn();
          const { rendered, waitFor } = renderPublishHook(useHook, { ...options, onError });
          await waitFor(() => rendered.result.current.state === "ready");
          await act(async () => {
            await rendered.result.current[publish]();
          });
          await waitFor(() => rendered.result.current.errors.length === 2);
          await waitFor(() => rendered.result.current.state === "failed");

          expect(rendered.result.current.state).toBe("failed");
          expect(rendered.result.current.error).toBe(finalError);
          expect(onError.mock.calls.map(([error, , info]) => [error, info])).toEqual([
            [recoverableError, { final: false }],
            [finalError, { final: true }],
          ]);
        } finally {
          spy.mockRestore();
        }
      },
    );

    test.each(publishHooks)(
      "$name ends failed when the community fails to load before publish() rejects",
      async ({ useHook, publish, Publication, options }) => {
        // like pkc-js: the community's failure is reported as publishingState "failed" while
        // publishing, then the publication stops and publish() rejects
        const communityError = Error("community failed to load");
        const spy = vi
          .spyOn(Publication.prototype, "publish")
          .mockImplementation(async function (this: any) {
            this.state = "publishing";
            this.emit("statechange", "publishing");
            this.publishingState = "failed";
            this.emit("publishingstatechange", "failed");
            await new Promise((resolve) => setTimeout(resolve, 20));
            this.state = "stopped";
            this.emit("statechange", "stopped");
            throw communityError;
          });
        try {
          const onError = vi.fn();
          const { rendered, waitFor } = renderPublishHook(useHook, { ...options, onError });
          await waitFor(() => rendered.result.current.state === "ready");
          await act(async () => {
            await rendered.result.current[publish]();
          });
          await waitFor(() => rendered.result.current.state === "failed");

          expect(rendered.result.current.state).toBe("failed");
          expect(rendered.result.current.error).toBe(communityError);
          expect(onError).toHaveBeenCalledTimes(1);
          expect(onError.mock.calls[0][2]).toEqual({ final: true });
        } finally {
          spy.mockRestore();
        }
      },
    );

    test.each(publishHooks)(
      "$name ends failed when pkc-js refuses an author wallet proof before sending",
      async ({ useHook, publish, Publication, options }) => {
        // like pkc-js 0.0.155 and later: an invalid BSIP-22 author.wallets proof stops the
        // publication and rejects publish(), with no publishingState change and no error event
        const walletError = Object.assign(Error("invalid author wallet proof"), {
          code: "ERR_AUTHOR_WALLET_PROOF_IS_INVALID",
        });
        const spy = vi
          .spyOn(Publication.prototype, "publish")
          .mockImplementation(async function (this: any) {
            this.state = "publishing";
            this.emit("statechange", "publishing");
            await new Promise((resolve) => setTimeout(resolve, 20));
            this.state = "stopped";
            this.emit("statechange", "stopped");
            throw walletError;
          });
        try {
          const onError = vi.fn();
          const { rendered, waitFor } = renderPublishHook(useHook, { ...options, onError });
          await waitFor(() => rendered.result.current.state === "ready");
          await act(async () => {
            await rendered.result.current[publish]();
          });
          await waitFor(() => rendered.result.current.state === "failed");

          expect(rendered.result.current.state).toBe("failed");
          expect(rendered.result.current.error).toBe(walletError);
          expect(onError).toHaveBeenCalledTimes(1);
          expect(onError.mock.calls[0][2]).toEqual({ final: true });
        } finally {
          spy.mockRestore();
        }
      },
    );

    test.each(publishHooks.slice(2))(
      "$name keeps a newer publication's result when an earlier one fails later",
      async ({ useHook, publish, options }) => {
        const finalError = Error("no response");
        const publications: any[] = [];
        const onChallenge = vi.fn((_challenge: any, publication: any) =>
          publications.push(publication),
        );
        const onError = vi.fn();
        const { rendered, waitFor } = renderPublishHook(useHook, {
          ...options,
          onChallenge,
          onError,
        });
        await waitFor(() => rendered.result.current.state === "ready");
        // the first publication waits for its challenge answers while the second one starts
        await act(async () => {
          await rendered.result.current[publish]();
        });
        await waitFor(() => publications.length === 1);
        await act(async () => {
          await rendered.result.current[publish]();
        });
        await waitFor(() => publications.length === 2);

        // the first one fails, then the second one succeeds
        await act(async () => {
          await emitPublishFailure(publications[0], finalError);
        });
        await act(async () => {
          await publications[1].publishChallengeAnswers({ "0": "4" });
        });
        await waitFor(() => rendered.result.current.state === "succeeded");

        expect(rendered.result.current.state).toBe("succeeded");
        expect(rendered.result.current.challengeVerification?.challengeSuccess).toBe(true);
        expect(rendered.result.current.errors).toEqual([]);
        // the app still gets the earlier publication's callbacks
        expect(onChallenge).toHaveBeenCalledTimes(2);
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(finalError, publications[0], { final: true });
      },
    );

    test.each(publishHooks)(
      "$name reports a rejected publish() as final and ends failed",
      async ({ useHook, publish, Publication, options }) => {
        // e.g. signing or the RPC publish call failed: pkc-js leaves state "publishing" and emits no error
        const preflightError = Error("signing failed");
        const publications: any[] = [];
        const spy = vi
          .spyOn(Publication.prototype, "publish")
          .mockImplementation(function (this: any) {
            publications.push(this);
            return this.simulatePreflightPublishError(preflightError);
          });
        try {
          const onError = vi.fn();
          const { rendered, waitFor } = renderPublishHook(useHook, { ...options, onError });
          await waitFor(() => rendered.result.current.state === "ready");
          await act(async () => {
            await rendered.result.current[publish]();
          });
          await waitFor(() => rendered.result.current.errors.length === 1);
          await waitFor(() => rendered.result.current.state === "failed");

          // the publish is over, although pkc-js reported no "failed" publishing state
          expect(rendered.result.current.state).toBe("failed");
          expect(rendered.result.current.error).toBe(preflightError);
          expect(onError).toHaveBeenCalledTimes(1);
          expect(onError).toHaveBeenCalledWith(preflightError, publications[0], { final: true });
        } finally {
          spy.mockRestore();
        }
      },
    );

    test.each(publishHooks)(
      "$name stays failed when pkc-js reports a publishing state after the error that ended the publish",
      async ({ useHook, publish, Publication, options }) => {
        // over RPC, pkc-js ends the publish with the server's publishingState, emitting the error
        // first and then the publishingState change, e.g. "stopped" when signing failed there
        const serverError = Object.assign(Error("signing failed on the RPC server"), {
          details: { publishThrowError: true, newState: "stopped", newPublishingState: "stopped" },
        });
        const spy = vi
          .spyOn(Publication.prototype, "publish")
          .mockImplementation(async function (this: any) {
            this.state = "publishing";
            this.emit("statechange", "publishing");
            this.publishingState = "fetching-community-ipns";
            this.emit("publishingstatechange", "fetching-community-ipns");
            await new Promise((resolve) => setTimeout(resolve, 20));
            this.state = "stopped";
            this.emit("statechange", "stopped");
            this.publishingState = "stopped";
            this.emit("error", serverError);
            this.emit("publishingstatechange", "stopped");
          });
        try {
          const onError = vi.fn();
          const { rendered, states, waitFor } = renderPublishHook(useHook, { ...options, onError });
          await waitFor(() => rendered.result.current.state === "ready");
          await act(async () => {
            await rendered.result.current[publish]();
          });
          await waitFor(() => rendered.result.current.errors.length === 1);
          await new Promise((resolve) => setTimeout(resolve, 50));

          expect(onError.mock.calls[0][2]).toEqual({ final: true });
          expect(states).toContain("failed");
          expect(rendered.result.current.state).toBe("failed");
        } finally {
          spy.mockRestore();
        }
      },
    );

    test.each(publishHooks)(
      "$name reports a rejected publish as failed without the previous publication's result",
      async ({ useHook, publish, options }) => {
        const onError = vi.fn();
        const rendered = renderHook<any, any>(() =>
          (useHook as any)({
            ...options,
            onChallenge: (_challenge: any, publication: any) =>
              publication.publishChallengeAnswers({ "0": "4" }),
            onError,
          }),
        );
        const waitFor = testUtils.createWaitFor(rendered);
        await waitFor(() => rendered.result.current.state === "ready");
        await act(async () => {
          await rendered.result.current[publish]();
        });
        await waitFor(() => rendered.result.current.state === "succeeded");
        expect(rendered.result.current.challengeVerification?.challengeSuccess).toBe(true);

        const originalAction = (useAccountsStore.getState().accountsActions as any)[publish];
        await setStoreAction(publish, async () => {
          throw Error("store rejected the publication");
        });
        try {
          await act(async () => {
            await rendered.result.current[publish]();
          });
        } finally {
          await setStoreAction(publish, originalAction);
        }
        expect(rendered.result.current.state).toBe("failed");
        expect(rendered.result.current.error?.message).toBe("store rejected the publication");
        expect(rendered.result.current.challenge).toBe(undefined);
        expect(rendered.result.current.challengeVerification).toBe(undefined);
        // no publication was created
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(rendered.result.current.error, undefined, {
          final: true,
        });

        // a successful retry does not keep the failed attempt's error
        await act(async () => {
          await rendered.result.current[publish]();
        });
        await waitFor(() => rendered.result.current.state === "succeeded");
        expect(rendered.result.current.state).toBe("succeeded");
        expect(rendered.result.current.error).toBe(undefined);
        expect(rendered.result.current.errors).toEqual([]);
      },
    );

    test.each(publishHooks)(
      "$name exposes automatic challenge retries without replacing the verification or state",
      async ({ useHook, publish, options }) => {
        const publication = { publishChallengeAnswers: async () => {} };
        const failed = { type: "CHALLENGEVERIFICATION", challengeSuccess: false };
        const retryChallenge = { type: "CHALLENGE", challenges: { "0": { type: "text" } } };
        const onChallengeVerification = vi.fn();
        const originalAction = (useAccountsStore.getState().accountsActions as any)[publish];
        let current: any;
        await setStoreAction(publish, async (...args: any[]) => {
          current = args.find((arg) => typeof arg?.onChallenge === "function");
        });
        try {
          const rendered = renderHook<any, any>(() =>
            (useHook as any)({ ...options, onChallengeVerification }),
          );
          const waitFor = testUtils.createWaitFor(rendered);
          await waitFor(() => rendered.result.current.state === "ready");
          const result = () => rendered.result.current;
          const retry = () =>
            current.onChallengeVerification(failed, publication, { isRetrying: true });
          await act(async () => {
            await result()[publish]();
          });
          expect(result().isRetrying).toBe(false);
          await act(async () => {
            current.onChallenge({ type: "CHALLENGE" }, publication);
            current.onPublishingStateChange("failed", publication);
            await retry();
          });
          expect(onChallengeVerification).toHaveBeenCalledWith(failed, publication, {
            isRetrying: true,
          });
          expect(result().isRetrying).toBe(true);
          expect(result().state).toBe("failed");
          expect(result().challengeVerification).toBe(failed);
          await act(async () => {
            await current.onError(Error("recoverable"), publication, { final: false });
          });
          expect(result().isRetrying).toBe(true);
          await act(async () => {
            await current.onChallenge(retryChallenge, publication);
          });
          expect(result().isRetrying).toBe(false);
          expect(result().challenge).toBe(retryChallenge);
          expect(result().challengeVerification).toBeUndefined();
          await act(async () => {
            await retry();
          });
          await act(async () => {
            await current.onError(Error("republish failed"), publication, { final: true });
          });
          expect(result().isRetrying).toBe(false);
          expect(result().challengeVerification).toBe(failed);
          await act(async () => {
            await result()[publish]();
          });
          await act(async () => {
            await retry();
          });
          expect(result().isRetrying).toBe(true);
          const previous = current;
          await act(async () => {
            await result()[publish]();
          });
          expect(result().isRetrying).toBe(false);
          await act(async () => {
            await previous.onChallengeVerification(failed, publication, { isRetrying: true });
          });
          expect(result().isRetrying).toBe(false);
          await act(async () => {
            await retry();
          });
          await act(async () => {
            await current.onChallengeVerification({ challengeSuccess: true }, publication, {
              isRetrying: false,
            });
          });
          expect(result().isRetrying).toBe(false);
          if (result().abandonPublish) {
            await act(async () => {
              await retry();
            });
            await act(async () => {
              await result().abandonPublish();
            });
            expect(result().isRetrying).toBe(false);
          }
        } finally {
          await setStoreAction(publish, originalAction);
        }
      },
    );

    test("usePublishVote keeps the errors of a vote it no longer tracks out of its result", async () => {
      const publishVoteOptions: any[] = [];
      const originalAction = useAccountsStore.getState().accountsActions.publishVote;
      await setStoreAction("publishVote", async (options: any) => {
        publishVoteOptions.push(options);
      });
      try {
        const onError = vi.fn();
        const rendered = renderHook<any, any>(() =>
          usePublishVote({ ...publishHooks[1].options, onError } as any),
        );
        const waitFor = testUtils.createWaitFor(rendered);
        await waitFor(() => rendered.result.current.state === "ready");
        await act(async () => {
          await rendered.result.current.publishVote();
        });
        await act(async () => {
          await rendered.result.current.publishVote();
        });
        // the first vote fails after publishVote() was called again
        await act(async () => {
          await publishVoteOptions[0].onError(Error("first vote failed"));
        });
        expect(rendered.result.current.errors).toEqual([]);

        // the second vote fails after it was abandoned
        await act(async () => {
          await rendered.result.current.abandonPublish();
        });
        await act(async () => {
          await publishVoteOptions[1].onError(Error("abandoned vote failed"));
        });
        expect(rendered.result.current.errors).toEqual([]);
        expect(rendered.result.current.state).toBe("ready");
        // the app's onError still receives both
        expect(onError.mock.calls.map(([error]) => error.message)).toEqual([
          "first vote failed",
          "abandoned vote failed",
        ]);
      } finally {
        await setStoreAction("publishVote", originalAction);
      }
    });
  });

  // retry usePublish because publishing state is flaky
  describe("usePublishVote", { retry: 3 }, () => {
    let rendered: any, waitFor: Function;

    beforeEach(async () => {
      rendered = renderHook<any, any>((options) => {
        const result = usePublishVote(options);
        const accountVote = useAccountVote({ commentCid: options?.commentCid });
        return { ...result, accountVote };
      });
      waitFor = testUtils.createWaitFor(rendered);
    });

    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test(`abandonPublish reverts the account vote and clears the challenge`, async () => {
      const publishVoteOptions = {
        communityAddress: "12D3KooW... acions.test",
        commentCid: "Qm... abandon.test",
        vote: 1,
        // never answer the challenge so the vote stays abandonable
        onChallenge: vi.fn(),
        onChallengeVerification: vi.fn(),
      };
      rendered.rerender(publishVoteOptions);
      await waitFor(() => rendered.result.current.state === "ready");

      await act(async () => {
        await rendered.result.current.publishVote();
      });
      await waitFor(() => rendered.result.current.challenge !== undefined);
      expect(rendered.result.current.accountVote.vote).toBe(1);

      await act(async () => {
        await rendered.result.current.abandonPublish();
      });

      await waitFor(() => rendered.result.current.accountVote.vote === 0);
      expect(rendered.result.current.accountVote.vote).toBe(0);
      expect(rendered.result.current.challenge).toBe(undefined);
      // the "stopped" publishing state emitted by the stopped publication is ignored
      expect(rendered.result.current.state).toBe("ready");
      expect(publishVoteOptions.onChallengeVerification).not.toHaveBeenCalled();
    });

    test(`abandoned vote's late events do not leak into the next publish`, async () => {
      const votes: any[] = [];
      const publishVoteOptions = {
        communityAddress: "12D3KooW... acions.test",
        commentCid: "Qm... leak.test",
        vote: 1,
        onChallenge: (_challenge: any, vote: any) => votes.push(vote),
        onChallengeVerification: vi.fn(),
      };
      rendered.rerender(publishVoteOptions);
      await waitFor(() => rendered.result.current.state === "ready");

      await act(async () => {
        await rendered.result.current.publishVote();
      });
      await waitFor(() => rendered.result.current.challenge !== undefined);
      await act(async () => {
        await rendered.result.current.abandonPublish();
      });
      await act(async () => {
        await rendered.result.current.publishVote();
      });
      await waitFor(() => rendered.result.current.challenge !== undefined);
      expect(votes.length).toBe(2);
      expect(rendered.result.current.state).toBe("waiting-challenge-answers");

      // a late event from the abandoned publication must not touch the new publication's state
      await act(async () => {
        votes[0].emit("publishingstatechange", "stopped");
      });
      expect(rendered.result.current.state).toBe("waiting-challenge-answers");
    });

    test(`abandonPublish while the community's wordfilters load stops the vote`, async () => {
      const votePublish = vi.spyOn(Vote.prototype, "publish");
      const commentCid = "Qm... abandon while loading.test";
      const publishVoteOptions = {
        communityAddress: "12D3KooW... abandon while loading.test",
        commentCid,
        vote: 1,
        onChallenge: vi.fn(),
        onChallengeVerification: vi.fn(),
      };
      try {
        rendered.rerender(publishVoteOptions);
        await waitFor(() => rendered.result.current.state === "ready");

        let publishPromise!: Promise<void>;
        act(() => {
          publishPromise = rendered.result.current.publishVote();
        });
        await act(async () => {
          await rendered.result.current.abandonPublish();
        });
        await act(async () => {
          await publishPromise;
        });
        await new Promise((resolve) => setTimeout(resolve, 100));

        const { accountsVotes, activeAccountId } = useAccountsStore.getState();
        expect(accountsVotes[activeAccountId!]?.[commentCid]).toBe(undefined);
        expect(votePublish).not.toHaveBeenCalled();
        expect(rendered.result.current.state).toBe("ready");
      } finally {
        votePublish.mockRestore();
      }
    });

    test(`abandonPublish stops the vote of the account that published it after the active account changes`, async () => {
      const { activeAccountId: publishingAccountId, accountsActions } = useAccountsStore.getState();
      const commentCid = "Qm... abandon after switch.test";
      rendered.rerender({
        communityAddress: "12D3KooW... acions.test",
        commentCid,
        vote: 1,
        onChallenge: vi.fn(),
        onChallengeVerification: vi.fn(),
      });
      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishVote();
      });
      await waitFor(() => rendered.result.current.challenge !== undefined);

      await act(async () => {
        await accountsActions.createAccount("Other Account");
        await accountsActions.setActiveAccount("Other Account");
      });
      await act(async () => {
        await rendered.result.current.abandonPublish();
      });

      const { accountsVotes } = useAccountsStore.getState();
      expect(accountsVotes[publishingAccountId!][commentCid].vote).toBe(0);
    });

    test(`abandonPublish without a commentCid does not throw`, async () => {
      rendered.rerender({ communityAddress: "12D3KooW... acions.test", vote: 1 });
      await waitFor(() => rendered.result.current.state === "ready");
      await expect(rendered.result.current.abandonPublish()).resolves.toBeUndefined();
    });

    test(`publishChallengeAnswers throws when challenge not yet received`, async () => {
      const publishVoteOptions = {
        communityAddress: "12D3KooW... acions.test",
        commentCid: "Qm... acions.test",
        vote: 1,
      };
      rendered.rerender(publishVoteOptions);
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.challenge).toBeUndefined();
      await expect(rendered.result.current.publishChallengeAnswers({ "0": "4" })).rejects.toThrow(
        /can't call publishChallengeAnswers/,
      );
    });

    test(`can publish vote`, async () => {
      const onChallenge = vi.fn();
      const onChallengeVerification = vi.fn();
      const publishVoteOptions = {
        communityAddress: "12D3KooW... acions.test",
        commentCid: "Qm... acions.test",
        vote: 1,
        onChallenge,
        onChallengeVerification,
      };
      rendered.rerender(publishVoteOptions);

      // wait for ready
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");
      expect(rendered.result.current.accountVote.vote).toBe(undefined);

      // publish
      await act(async () => {
        await rendered.result.current.publishVote();
      });

      await waitFor(() => rendered.result.current.state === "publishing-challenge-request");
      expect(rendered.result.current.state).toBe("publishing-challenge-request");
      expect(rendered.result.current.accountVote.vote).toBe(1);

      // wait for challenge
      await waitFor(() => rendered.result.current.challenge);
      expect(rendered.result.current.error).toBe(undefined);
      expect(rendered.result.current.challenge.challenges).toEqual({
        "0": { challenge: "2+2=?", type: "text" },
      });

      // publish challenge verification
      act(() => {
        rendered.result.current.publishChallengeAnswers({ "0": "4" });
      });

      await waitFor(
        () =>
          rendered.result.current.state === "publishing-challenge-answer" ||
          rendered.result.current.state === "waiting-challenge-verification" ||
          rendered.result.current.state === "succeeded",
      );

      // wait for challenge verification
      await waitFor(() => rendered.result.current.challengeVerification);
      expect(rendered.result.current.state).toBe("succeeded");
      expect(rendered.result.current.challengeVerification.challengeSuccess).toBe(true);
      expect(rendered.result.current.error).toBe(undefined);
      expect(rendered.result.current.accountVote.vote).toBe(1);

      // check callbacks
      expect(onChallenge.mock.calls[0][0].type).toBe("CHALLENGE");
      expect(typeof onChallenge.mock.calls[0][1]).not.toBe(undefined);
      expect(onChallengeVerification.mock.calls[0][0].type).toBe("CHALLENGEVERIFICATION");
      expect(typeof onChallengeVerification.mock.calls[0][1]).not.toBe(undefined);
    });

    test(`can error`, async () => {
      // mock the vote publish to error out
      const votePublish = Vote.prototype.publish;
      Vote.prototype.publish = async function () {
        this.emit("error", Error("emit error"));
        throw Error("publish error");
      };

      const onError = vi.fn();
      const publishVoteOptions = {
        communityAddress: "12D3KooW... acions.test",
        commentCid: "Qm... acions.test",
        vote: 1,
        onError,
      };
      rendered.rerender(publishVoteOptions);

      // wait for ready
      await waitFor(() => rendered.result.current.state === "ready");
      expect(rendered.result.current.state).toBe("ready");
      expect(rendered.result.current.error).toBe(undefined);

      // publish
      await act(async () => {
        await rendered.result.current.publishVote();
      });

      // wait for error
      expect(rendered.result.current.errors.length).toBe(2);
      expect(rendered.result.current.error.message).toBe("publish error");
      expect(rendered.result.current.errors[0].message).toBe("emit error");
      expect(rendered.result.current.errors[1].message).toBe("publish error");

      // check callbacks
      expect(onError.mock.calls[0][0].message).toBe("emit error");
      expect(onError.mock.calls[1][0].message).toBe("publish error");

      // restore mock
      Vote.prototype.publish = votePublish;
    });

    test("usePublishVote catch when publishVote throws", async () => {
      const original = useAccountsStore.getState().accountsActions.publishVote;
      useAccountsStore.setState((s: any) => ({
        ...s,
        accountsActions: {
          ...s.accountsActions,
          publishVote: async () => {
            throw Error("publishVote threw");
          },
        },
      }));

      const testRendered = renderHook(() =>
        usePublishVote({
          communityAddress: "12D3KooW... acions.test",
          commentCid: "Qm... acions.test",
          vote: 1,
        }),
      );
      const testWaitFor = testUtils.createWaitFor(testRendered);
      await testWaitFor(() => testRendered.result.current.state === "ready");
      await act(async () => {
        await testRendered.result.current.publishVote();
      });
      expect(testRendered.result.current.errors.length).toBe(1);
      expect(testRendered.result.current.error?.message).toBe("publishVote threw");

      useAccountsStore.setState((s: any) => ({
        ...s,
        accountsActions: { ...s.accountsActions, publishVote: original },
      }));
    });

    test("publishVote with no onChallenge/onChallengeVerification completes successfully", async () => {
      const publishVoteOptions = {
        communityAddress: "12D3KooW... acions.test",
        commentCid: "Qm... acions.test",
        vote: 1,
      };
      rendered.rerender(publishVoteOptions);
      await waitFor(() => rendered.result.current.state === "ready");
      await act(async () => {
        await rendered.result.current.publishVote();
      });
      await waitFor(() => rendered.result.current.challenge);
      act(() => rendered.result.current.publishChallengeAnswers({ "0": "4" }));
      await waitFor(() => rendered.result.current.state === "succeeded");
      expect(rendered.result.current.error).toBe(undefined);
    });
  });
});
