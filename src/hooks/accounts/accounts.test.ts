import { act } from "@testing-library/react";
import { ethers } from "ethers";
import testUtils, { renderHook } from "../../lib/test-utils";
import { AccountComment, AccountVote } from "../../types";
import {
  useAccount,
  useBlock,
  useSaveComment,
  useSubscribe,
  useAccounts,
  useAccountComment,
  useAccountComments,
  useIsAccountComment,
  isAccountComment,
  useAccountVotes,
  useAccountVote,
  useAccountEdits,
  useEditedComment,
  useAccountCommunities,
  UseAccountCommentsOptions,
  useComment,
  useNotifications,
  useFeed,
  useCommunity,
  usePubsubSubscribe,
  setPkcJs,
} from "../..";
import commentsStore from "../../stores/comments";
import * as accountsActions from "../../stores/accounts/accounts-actions";
import accountsDatabase from "../../stores/accounts/accounts-database";
import { COMMENT_MODERATION_AUTHOR_SUMMARY_KEY } from "../../stores/accounts/utils";
import PkcJsMock, {
  PKC,
  Comment,
  Community,
  Pages,
  resetPkcJsMock,
  debugPkcJsMock,
} from "../../lib/pkc-js/pkc-js-mock";
import accountsStore from "../../stores/accounts";
import communitiesStore from "../../stores/communities";
import chain from "../../lib/chain";
import { getWalletMessageToSign } from "../../lib/chain/author-wallet-proof";

const toCommunity = (communityAddress?: string) =>
  communityAddress ? ({ address: communityAddress } as any) : undefined;
const toCommunities = (communityAddresses?: string[]) =>
  communityAddresses?.map((communityAddress) => ({ address: communityAddress }) as any);

describe("accounts", () => {
  beforeAll(async () => {
    // set pkc-js mock and reset dbs
    setPkcJs(PkcJsMock);
    await testUtils.resetDatabasesAndStores();

    testUtils.silenceReactWarnings();
  });
  afterAll(() => {
    testUtils.restoreAll();
  });

  describe("no accounts in database", () => {
    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("shares the history scan but keeps each reader's karma and inbox private", async () => {
      const first = renderHook(() => useAccount(), { trackHistory: true });
      await testUtils.createWaitFor(first)(() => first.result.current.id);
      const { id } = first.result.current;
      const upvotes = vi.fn(() => 4);
      const post = {
        accountId: id,
        index: 0,
        cid: "post",
        communityAddress: "one",
        get upvoteCount() {
          return upvotes();
        },
      };
      const one = { cid: "one", timestamp: 1, markedAsRead: false };
      const two = { cid: "two", timestamp: 2, markedAsRead: false };
      act(() =>
        accountsStore.setState({
          accountsComments: { [id]: [post] },
          accountsCommentsReplies: { [id]: { one, two } },
        }),
      );
      const scans = upvotes.mock.calls.length;
      expect(scans).toBeGreaterThan(0);
      const other = renderHook(() => useAccount());
      const all = renderHook(() => useAccounts());
      const inbox = renderHook(() => useNotifications());
      const secondInbox = renderHook(() => useNotifications());
      expect(upvotes).toHaveBeenCalledTimes(scans);
      expect(first.result.current.unreadNotificationCount).toBe(2);
      const untouched = inbox.result.current.notifications[1];
      first.result.current.karma.score = 99;
      first.result.current.karmaByCommunity.one.score = 99;
      secondInbox.result.current.notifications[1].markedAsRead = true;
      secondInbox.result.current.notifications.pop();
      expect(other.result.current.karma.score).toBe(4);
      expect(all.result.current.accounts[0].karmaByCommunity.one.score).toBe(4);
      expect(untouched.markedAsRead).toBe(false);
      expect(inbox.result.current.notifications).toHaveLength(2);

      const renders = first.result.all.length;
      const edited = { ...two, content: "updated" };
      act(() =>
        accountsStore.setState({ accountsCommentsReplies: { [id]: { one, two: edited } } }),
      );
      expect(first.result.all).toHaveLength(renders);
      expect(inbox.result.current.notifications[0].content).toBe("updated");
      expect(inbox.result.current.notifications[1]).toBe(untouched);
      act(() =>
        accountsStore.setState({
          accountsCommentsReplies: { [id]: { one, two: { ...edited, markedAsRead: true } } },
        }),
      );
      expect(first.result.current.unreadNotificationCount).toBe(1);
      expect(all.result.current.accounts[0].unreadNotificationCount).toBe(1);
      expect(inbox.result.current.notifications[0].markedAsRead).toBe(true);
      expect(inbox.result.current.notifications[1]).toBe(untouched);
      expect(upvotes).toHaveBeenCalledTimes(scans);
      act(() => accountsStore.setState({ accountsDeletedNotifications: { [id]: { one: true } } }));
      expect(first.result.current.unreadNotificationCount).toBe(0);
      expect(inbox.result.current.notifications.map((n) => n.cid)).toEqual(["two"]);
    });

    test("switches active readers, keeps named readers and skips inbox updates for stored fields", async () => {
      const active = renderHook(() => useAccount());
      await testUtils.createWaitFor(active)(() => active.result.current.id);
      const { id, name } = active.result.current;
      const named = renderHook(() => useAccount({ accountName: name }));
      const settings = renderHook(
        () => ({
          blocked: useBlock({ cid: "target" }).blocked,
          saved: useSaveComment({ commentCid: "target" }).saved,
          subscribed: useSubscribe({ communityAddress: "one" }).subscribed,
        }),
        { trackHistory: true },
      );
      const before = settings.result.all.length;
      const post = {
        accountId: id,
        index: 0,
        cid: "post",
        communityAddress: "one",
        upvoteCount: 3,
        moderationNotifications: { commentRemoved: { timestamp: 1, markedAsRead: false } },
      };
      act(() => accountsStore.setState({ accountsComments: { [id]: [post] } }));
      expect(active.result.current.unreadNotificationCount).toBe(1);
      expect(settings.result.all).toHaveLength(before);
      const { accounts, accountNamesToAccountIds, accountsCommentsReplies } =
        accountsStore.getState();
      const second = {
        ...accounts[id],
        id: "second",
        name: "second",
        blockedCids: { target: true },
        savedComments: ["target"],
        subscriptions: ["one"],
      };
      act(() =>
        accountsStore.setState({
          accounts: { ...accounts, second },
          accountNamesToAccountIds: { ...accountNamesToAccountIds, second: "second" },
          activeAccountId: "second",
          accountsComments: { [id]: [post], second: [] },
          accountsCommentsReplies: { ...accountsCommentsReplies, second: {} },
        }),
      );
      expect(active.result.current.id).toBe("second");
      expect(active.result.current.unreadNotificationCount).toBe(0);
      expect(active.result.current.karma.score).toBe(0);
      expect(settings.result.current).toEqual({ blocked: true, saved: true, subscribed: true });
      expect(named.result.current.unreadNotificationCount).toBe(1);
      expect(named.result.current.karma.score).toBe(3);
      act(() =>
        accountsStore.setState({
          accountsComments: { [id]: [{ ...post, upvoteCount: 5 }], second: [] },
          accountsDeletedNotifications: { [id]: { "commentRemoved:post": true } },
        }),
      );
      expect(named.result.current.unreadNotificationCount).toBe(0);
      expect(named.result.current.karma.score).toBe(5);
      act(() => accountsStore.setState({ activeAccountId: id }));
      expect(active.result.current.karma.score).toBe(5);
      expect(settings.result.current).toEqual({ blocked: false, saved: false, subscribed: false });
    });

    test("generate default account on load", async () => {
      // on first render, the account is undefined because it's not yet loaded from database
      const rendered = renderHook(() => useAccount());
      const waitFor = testUtils.createWaitFor(rendered);

      // on second render, you get the default generated account
      await waitFor(() => rendered.result.current.name);
      const account = rendered.result.current;
      expect(account.name).toBe("Account dress");
      expect(account.author.displayName).toBe(undefined);
      expect(typeof account.author.address).toBe("string");
      expect(typeof account.author.shortAddress).toBe("string");
      expect(Array.isArray(account.subscriptions)).toBe(true);
      expect(account.blockedAddresses && typeof account.blockedAddresses === "object").toBe(true);
      expect(account.blockedCids && typeof account.blockedCids === "object").toBe(true);
      expect(Array.isArray(account.savedComments)).toBe(true);
      expect(account.pkc && typeof account.pkc === "object").toBe(true);
      expect(account.pkcOptions && typeof account.pkcOptions === "object").toBe(true);
      expect(account.pkcOptions.libp2pJsClientsOptions).toEqual([{ key: "libp2pjs" }]);
      expect(account.pkcOptions.ipfsGatewayUrls).toBeUndefined();
      expect(account.pkcOptions.pubsubKuboRpcClientsOptions).toBeUndefined();
      expect(account.pkcOptions.kuboRpcClientsOptions).toBe(undefined);
    });

    test(`default pkc options are not saved to database`, async () => {
      const pkcOptions = { kuboRpcClientsOptions: ["http://one:5001/api/v0"] };
      // @ts-ignore
      window.defaultPkcOptions = pkcOptions;

      // re-init accounts after changing pkc defaults
      await testUtils.resetDatabasesAndStores();

      const rendered = renderHook(() => {
        const account = useAccount();
        const { setAccount } = accountsActions;
        return { account, setAccount };
      });
      const waitFor = testUtils.createWaitFor(rendered);

      // reloaded accounts have new default pkc options
      await waitFor(
        () =>
          rendered.result.current.account.pkcOptions.kuboRpcClientsOptions[0] ===
          pkcOptions.kuboRpcClientsOptions[0],
      );
      expect(rendered.result.current.account.pkcOptions.kuboRpcClientsOptions[0]).toBe(
        pkcOptions.kuboRpcClientsOptions[0],
      );

      // set account with new default pkc options
      await act(async () => {
        const author = { ...rendered.result.current.account.author, displayName: "john" };
        const account = { ...rendered.result.current.account, author };
        await rendered.result.current.setAccount(account);
      });

      // account has new default pkc options
      await waitFor(() => rendered.result.current.account.author.displayName === "john");
      expect(rendered.result.current.account.author.displayName).toBe("john");
      expect(rendered.result.current.account.pkcOptions.kuboRpcClientsOptions[0]).toBe(
        pkcOptions.kuboRpcClientsOptions[0],
      );

      // change default pkc options and reload accounts
      pkcOptions.kuboRpcClientsOptions = ["http://two:5001/api/v0"];
      await testUtils.resetStores();

      // on second render get the account from database
      const rendered2 = renderHook(() => {
        const account = useAccount();
        return { account };
      });
      const waitFor2 = testUtils.createWaitFor(rendered2);
      await waitFor2(() => rendered2.result.current.account);

      // account pkc options were not saved, has new default pkc options
      expect(rendered2.result.current.account.pkcOptions.kuboRpcClientsOptions[0]).toBe(
        pkcOptions.kuboRpcClientsOptions[0],
      );
      expect(rendered2.result.current.account.author.displayName).toBe("john");

      // @ts-ignore
      delete window.defaultPkcOptions;
    });

    // test.todo('default generated account has all the data defined in schema, like signer, author, pkcOptions, etc')

    test("useAccount and useAccounts expose createdAt, which survives a reload", async () => {
      const before = Math.floor(Date.now() / 1000);
      // generate the default account after `before`: the previous test's reset generated one earlier
      await testUtils.resetDatabasesAndStores();
      const render = () =>
        renderHook<any, any>(() => {
          const account = useAccount();
          const { accounts } = useAccounts();
          return { account, accounts };
        });
      let rendered = render();
      await testUtils.createWaitFor(rendered)(() => rendered.result.current.account);
      const { createdAt } = rendered.result.current.account;
      expect(createdAt).toBeGreaterThanOrEqual(before);
      expect(createdAt).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
      expect(rendered.result.current.accounts[0].createdAt).toBe(createdAt);

      await testUtils.resetStores();
      rendered = render();
      await testUtils.createWaitFor(rendered)(() => rendered.result.current.account);
      expect(rendered.result.current.account.createdAt).toBe(createdAt);
    });

    test("create new accounts", async () => {
      const rendered = renderHook<any, any>((accountName) => {
        const account = useAccount({ accountName });
        const { createAccount } = accountsActions;
        return { account, createAccount };
      });
      const waitFor = testUtils.createWaitFor(rendered);

      // on second render, you get the default generated account
      await waitFor(() => rendered.result.current.account.name);
      expect(rendered.result.current.account.name).toBe("Account dress");
      expect(typeof rendered.result.current.createAccount).toBe("function");

      await act(async () => {
        // create 'Account dress 2'
        await rendered.result.current.createAccount();
        // create 'Account dress 3'
        await rendered.result.current.createAccount();
        // create account 'custom name'
        await rendered.result.current.createAccount("custom name");
      });

      // get created accounts by name
      rendered.rerender("Account dress");
      expect(rendered.result.current.account.name).toBe("Account dress");
      rendered.rerender("Account dress 2");
      expect(rendered.result.current.account.name).toBe("Account dress 2");
      rendered.rerender("Account dress 3");
      expect(rendered.result.current.account.name).toBe("Account dress 3");
      rendered.rerender("Account dress 4");
      expect(rendered.result.current.account).toBe(undefined);
      rendered.rerender("custom name");
      expect(rendered.result.current.account.name).toBe("custom name");

      // reset stores to force using the db
      await testUtils.resetStores();

      // render second store with empty state to check if accounts saved to database
      const rendered2 = renderHook<any, any>((accountName) => useAccount({ accountName }));
      const waitFor2 = testUtils.createWaitFor(rendered2);

      // accounts not yet loaded from database
      await waitFor2(() => rendered2.result.current.name);

      // default active account is account 1
      expect(rendered2.result.current.name).toBe("Account dress");
      // get all accounts by name
      rendered2.rerender("Account dress");
      expect(rendered2.result.current.name).toBe("Account dress");
      rendered2.rerender("Account dress 2");
      expect(rendered2.result.current.name).toBe("Account dress 2");
      rendered2.rerender("Account dress 3");
      expect(rendered2.result.current.name).toBe("Account dress 3");
      rendered2.rerender("Account dress 4");
      expect(rendered2.result.current).toBe(undefined);
      rendered2.rerender("custom name");
      expect(rendered2.result.current.name).toBe("custom name");
    });

    test("usePubsubSubscribe before account loads returns initializing", () => {
      const rendered = renderHook(() =>
        usePubsubSubscribe({
          accountName: "NonExistentAccount",
          communityAddress: "sub.bso",
        }),
      );
      expect(rendered.result.current.state).toBe("initializing");
    });

    test("usePubsubSubscribe", async () => {
      const rendered = renderHook<any, any>((communityAddress) => {
        const result = usePubsubSubscribe({ communityAddress });
        return { result };
      });
      const waitFor = testUtils.createWaitFor(rendered);

      rendered.rerender("community-address.bso");
      await waitFor(() => rendered.result.current.result.state === "succeeded");
      expect(rendered.result.current.result.state).toBe("succeeded");
    });

    test("hooks share a pending topic and wait for an old unsubscribe before rejoining", async () => {
      const { accounts, activeAccountId } = accountsStore.getState();
      const client = accounts[activeAccountId!].pkc;
      let finishSubscribe!: () => void;
      let finishUnsubscribe!: () => void;
      const subscribing = new Promise<void>((resolve) => {
        finishSubscribe = resolve;
      });
      const unsubscribing = new Promise<void>((resolve) => {
        finishUnsubscribe = resolve;
      });
      client.pubsubSubscribe = vi
        .fn()
        .mockResolvedValue(undefined)
        .mockReturnValueOnce(subscribing);
      client.pubsubUnsubscribe = vi
        .fn()
        .mockResolvedValue(undefined)
        .mockReturnValueOnce(unsubscribing);
      const mount = () => renderHook(() => usePubsubSubscribe({ communityAddress: "shared.bso" }));
      const first = mount();
      first.unmount();
      const second = mount();
      const third = mount();
      expect(client.pubsubSubscribe).toHaveBeenCalledTimes(1);
      await act(async () => {
        finishSubscribe();
      });
      expect(second.result.current.state).toBe("succeeded");
      expect(third.result.current.state).toBe("succeeded");
      second.unmount();
      expect(client.pubsubUnsubscribe).not.toHaveBeenCalled();
      third.unmount();
      await vi.waitFor(() => expect(client.pubsubUnsubscribe).toHaveBeenCalledTimes(1));
      const returning = mount();
      expect(client.pubsubSubscribe).toHaveBeenCalledTimes(1);
      await act(async () => {
        finishUnsubscribe();
      });
      expect(client.pubsubSubscribe).toHaveBeenCalledTimes(2);
      expect(returning.result.current.state).toBe("succeeded");
      returning.unmount();
      await vi.waitFor(() => expect(client.pubsubUnsubscribe).toHaveBeenCalledTimes(2));
    });

    test("replacing a client waits for its pending topic subscription to close", async () => {
      const { accounts, activeAccountId } = accountsStore.getState();
      const account = accounts[activeAccountId!];
      let subscribed!: () => void;
      const waiting = new Promise<void>((resolve) => {
        subscribed = resolve;
      });
      const client = account.pkc;
      client.pubsubSubscribe = vi.fn(() => waiting);
      client.pubsubUnsubscribe = vi.fn(async () => {});
      client.destroy = vi.fn();
      const rendered = renderHook(() => usePubsubSubscribe({ communityAddress: "busy.bso" }));
      expect(client.pubsubSubscribe).toHaveBeenCalledWith("busy.bso");
      await act(async () => {
        await accountsActions.setAccount({
          ...account,
          pkcOptions: { ...account.pkcOptions, ipfsGatewayUrls: ["https://gateway.example"] },
        });
      });
      expect(client.destroy).not.toHaveBeenCalled();
      subscribed();
      await vi.waitFor(() => expect(client.destroy).toHaveBeenCalledTimes(1));
      expect(client.pubsubUnsubscribe).toHaveBeenCalledWith("busy.bso");
      expect(client.pubsubUnsubscribe.mock.invocationCallOrder[0]).toBeLessThan(
        client.destroy.mock.invocationCallOrder[0],
      );
      rendered.unmount();
    });

    test("usePubsubSubscribe pubsubSubscribe error", async () => {
      const originalPubsubSubscribe = PKC.prototype.pubsubSubscribe;
      PKC.prototype.pubsubSubscribe = async () => {
        throw Error("pubsub subscribe error");
      };
      try {
        const rendered = renderHook<any, any>(() =>
          usePubsubSubscribe({ communityAddress: "error-sub.bso" }),
        );
        const waitFor = testUtils.createWaitFor(rendered);

        await waitFor(() => rendered.result.current.state === "failed");
        expect(rendered.result.current.state).toBe("failed");
        expect(rendered.result.current.error?.message).toBe("pubsub subscribe error");
      } finally {
        PKC.prototype.pubsubSubscribe = originalPubsubSubscribe;
      }
    });

    test("usePubsubSubscribe pubsubUnsubscribe error on unmount", async () => {
      const originalPubsubUnsubscribe = PKC.prototype.pubsubUnsubscribe;
      PKC.prototype.pubsubUnsubscribe = async () => {
        throw Error("pubsub unsubscribe error");
      };
      try {
        const rendered = renderHook<any, any>(() =>
          usePubsubSubscribe({ communityAddress: "unsub-error.bso" }),
        );
        const waitFor = testUtils.createWaitFor(rendered);

        await waitFor(() => rendered.result.current.state === "succeeded");
        rendered.unmount();
        await new Promise((r) => setTimeout(r, 50));
      } finally {
        PKC.prototype.pubsubUnsubscribe = originalPubsubUnsubscribe;
      }
    });

    test("useNotifications actions when account not initialized record errors and call onError", async () => {
      const onError = vi.fn();
      const rendered = renderHook<any, any>(() =>
        useNotifications({ accountName: "nonexistent-account-xyz", onError }),
      );
      const waitFor = testUtils.createWaitFor(rendered);

      await waitFor(() => rendered.result.current.state === "initializing");
      expect(typeof rendered.result.current.markAsRead).toBe("function");
      expect(typeof rendered.result.current.markAsUnread).toBe("function");
      expect(typeof rendered.result.current.deleteNotification).toBe("function");
      expect(typeof rendered.result.current.deleteAllNotifications).toBe("function");

      await act(async () => {
        await rendered.result.current.markAsRead();
      });
      expect(rendered.result.current.errors.length).toBe(1);
      expect(rendered.result.current.error?.message).toMatch(/not initalized/i);

      await act(async () => {
        await rendered.result.current.markAsUnread("reply-1");
      });
      expect(rendered.result.current.errors.length).toBe(2);
      expect(rendered.result.current.error?.message).toMatch(/mark as unread/i);

      await act(async () => {
        await rendered.result.current.deleteNotification("reply-1");
      });
      expect(rendered.result.current.errors.length).toBe(3);
      expect(rendered.result.current.error?.message).toMatch(/delete notification/i);

      await act(async () => {
        await rendered.result.current.deleteAllNotifications();
      });
      expect(rendered.result.current.errors.length).toBe(4);
      expect(rendered.result.current.error?.message).toMatch(/delete all notifications/i);
      expect(onError).toHaveBeenCalledTimes(4);
    });
  });

  describe("multiple accounts in database", () => {
    let rendered: any, waitFor: Function;

    beforeEach(async () => {
      // on first render, the account is undefined because it's not yet loaded from database
      rendered = renderHook<any, any>((accountName) => {
        const account = useAccount({ accountName });
        const { accounts } = useAccounts();
        const { accountComments } = useAccountComments();
        const { accountVotes } = useAccountVotes();
        const { accountEdits } = useAccountEdits();
        return {
          account,
          accounts,
          accountComments,
          accountVotes,
          accountEdits,
          ...accountsActions,
        };
      });
      waitFor = testUtils.createWaitFor(rendered);

      // on second render, you get the default generated account
      await waitFor(() => rendered.result.current.account.name);
      expect(rendered.result.current.account.name).toBe("Account dress");
      expect(typeof rendered.result.current.createAccount).toBe("function");

      await act(async () => {
        // create 'Account dress 2'
        await rendered.result.current.createAccount();
        // create 'Account dress 3'
        await rendered.result.current.createAccount();
        // create account 'custom name'
        await rendered.result.current.createAccount("custom name");
      });
    });

    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("change which account is active", async () => {
      // active account is Account dress
      expect(rendered.result.current.account.name).toBe("Account dress");
      expect(typeof rendered.result.current.setActiveAccount).toBe("function");

      // change active account
      await act(async () => {
        await rendered.result.current.setActiveAccount("Account dress 2");
      });
      expect(rendered.result.current.account.name).toBe("Account dress 2");

      // change active account
      await act(async () => {
        await rendered.result.current.setActiveAccount("custom name");
      });
      expect(rendered.result.current.account.name).toBe("custom name");

      // reset stores to force using the db
      await testUtils.resetStores();

      // render second store with empty state to check if accounts saved to database
      const rendered2 = renderHook<any, any>(() => useAccount());
      const waitFor2 = testUtils.createWaitFor(rendered2);

      // accounts not yet loaded from database
      await waitFor2(() => rendered2.result.current.name);

      // active account is still 'custom name'
      expect(rendered2.result.current.name).toBe("custom name");
    });

    test(`fail to get account that doesn't exist`, () => {
      expect(rendered.result.current.account.name).toBe("Account dress");
      rendered.rerender("account that does not exist");
      expect(rendered.result.current.account).toBe(undefined);
      rendered.rerender("Account dress");
      expect(rendered.result.current.account.name).toBe("Account dress");
    });

    test(`useAccounts have shortAddresses`, async () => {
      expect(typeof rendered.result.current.accounts[0].author.shortAddress).toBe("string");
      expect(typeof rendered.result.current.accounts[1].author.shortAddress).toBe("string");
    });

    test(`fail to create account with name that already exists`, async () => {
      expect(typeof rendered.result.current.account.name).toBe("string");
      await act(async () => {
        await expect(() =>
          rendered.result.current.createAccount(rendered.result.current.account.name),
        ).rejects.toThrow(
          `account name '${rendered.result.current.account.name}' already exists in database`,
        );
      });
    });

    test("edit non active account display name", async () => {
      rendered.rerender("Account dress 2");
      expect(rendered.result.current.account.name).toBe("Account dress 2");
      expect(rendered.result.current.account.author.displayName).toBe(undefined);
      const newAccount = JSON.parse(JSON.stringify({ ...rendered.result.current.account }));
      newAccount.author.displayName = "display name john";
      await act(async () => {
        await rendered.result.current.setAccount(newAccount);
      });
      expect(rendered.result.current.account.author.displayName).toBe("display name john");

      // reset stores to force using the db
      await testUtils.resetStores();

      // render second store with empty state to check if account change saved to database
      const rendered2 = renderHook<any, any>(() => useAccount({ accountName: "Account dress 2" }));
      const waitFor2 = testUtils.createWaitFor(rendered2);

      // accounts not yet loaded from database
      await waitFor2(() => rendered2.result.current.name);

      // active account display name is still 'display name john'
      expect(rendered2.result.current.author.displayName).toBe("display name john");
    });

    test("edit active account name and display name", async () => {
      expect(rendered.result.current.account.name).toBe("Account dress");
      expect(rendered.result.current.account.author.displayName).toBe(undefined);
      const newAccount = JSON.parse(JSON.stringify({ ...rendered.result.current.account }));
      newAccount.author.displayName = "display name john";
      newAccount.name = "account name john";
      await act(async () => {
        await rendered.result.current.setAccount(newAccount);
      });
      expect(rendered.result.current.account.author.displayName).toBe("display name john");
      expect(rendered.result.current.account.name).toBe("account name john");

      // reset stores to force using the db
      await testUtils.resetStores();

      // render second store with empty state to check if account change saved to database
      const rendered2 = renderHook<any, any>(() => useAccount());
      const waitFor2 = testUtils.createWaitFor(rendered2);

      // accounts not yet loaded from database
      await waitFor2(() => rendered2.result.current.name);

      // active account is still 'account name john'
      expect(rendered2.result.current.name).toBe("account name john");
    });

    test("fail to edit account with wrong account id", async () => {
      const newAccount = JSON.parse(JSON.stringify({ ...rendered.result.current.account }));
      newAccount.author.displayName = "display name john";
      newAccount.id = "something incorrect";
      await act(async () => {
        await expect(rendered.result.current.setAccount(newAccount)).rejects.toThrow(
          `cannot set account with account.id 'something incorrect' id does not exist in database`,
        );
      });
    });

    // test.todo('edited account can still sign and publish comments')

    // test.todo(`fail to edit account.author.address that doesn't match signer private key`)

    // test.todo(`fail to edit account.signer.address that doesn't match signer private key`)

    describe("account comments, account votes, account edits in database", () => {
      const communityAddress = "community address";

      beforeEach(async () => {
        let challengeVerificationCount = 0;
        const publishCommentEditOptions = {
          communityAddress,
          spoiler: true,
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => challengeVerificationCount++,
        };
        const publishCommentOptions = {
          communityAddress,
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => challengeVerificationCount++,
        };
        const publishVoteOptions = {
          communityAddress,
          vote: 1,
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => challengeVerificationCount++,
        };
        await act(async () => {
          await accountsActions.publishComment({ ...publishCommentOptions, content: "content 1" });
          // wait for account comment to have cid, for comment.author.previousCommentCid tests
          await waitFor(() => rendered.result.current.accountComments[0]?.cid);

          await accountsActions.publishComment({ ...publishCommentOptions, content: "content 2" });
          await accountsActions.publishVote({ ...publishVoteOptions, commentCid: "comment cid 1" });
          await accountsActions.publishVote({ ...publishVoteOptions, commentCid: "comment cid 2" });
          await accountsActions.publishCommentEdit({
            ...publishCommentEditOptions,
            commentCid: "comment cid 1",
          });
          await accountsActions.publishCommentEdit({
            ...publishCommentEditOptions,
            commentCid: "comment cid 2",
          });
        });
        await waitFor(() => challengeVerificationCount === 6);
        expect(challengeVerificationCount).toBe(6);
      });

      afterEach(async () => {
        await testUtils.resetDatabasesAndStores();
      });

      test("account votes and edits have shortCommunityAddress", async () => {
        const shortCommunityAddress = PkcJsMock.getShortAddress({ address: communityAddress });
        await waitFor(
          () =>
            rendered.result.current.accountVotes.length === 2 &&
            rendered.result.current.accountEdits.length === 2,
        );
        for (const publication of [
          ...rendered.result.current.accountVotes,
          ...rendered.result.current.accountEdits,
        ]) {
          expect(publication.communityAddress).toBe(communityAddress);
          expect(publication.shortCommunityAddress).toBe(shortCommunityAddress);
          // votes and edits don't store their author, so there is no author.shortAddress to add
          expect(publication.author).toBeUndefined();
        }

        // useAccountVote and the filters get the same records
        const filter = (publication: any) =>
          publication.shortCommunityAddress === shortCommunityAddress;
        const rendered2 = renderHook<any, any>(() => ({
          vote: useAccountVote({ commentCid: "comment cid 1" }),
          noVote: useAccountVote({ commentCid: "never voted cid" }),
          filteredVotes: useAccountVotes({ filter }).accountVotes,
          filteredEdits: useAccountEdits({ filter }).accountEdits,
        }));
        await testUtils.createWaitFor(rendered2)(
          () => rendered2.result.current.filteredEdits.length === 2,
        );
        expect(rendered2.result.current.vote.shortCommunityAddress).toBe(shortCommunityAddress);
        expect(rendered2.result.current.noVote.shortCommunityAddress).toBeUndefined();
        expect(rendered2.result.current.filteredVotes.length).toBe(2);
        expect(rendered2.result.current.filteredEdits.length).toBe(2);

        // the records keep their identity between renders
        const { filteredVotes, filteredEdits } = rendered2.result.current;
        rendered2.rerender();
        expect(rendered2.result.current.filteredVotes[0]).toBe(filteredVotes[0]);
        expect(rendered2.result.current.filteredEdits[0]).toBe(filteredEdits[0]);
      });

      test("stored account votes and edits get shortCommunityAddress without being rewritten", async () => {
        const shortCommunityAddress = PkcJsMock.getShortAddress({ address: communityAddress });
        await waitFor(
          () =>
            rendered.result.current.accountVotes.length === 2 &&
            rendered.result.current.accountEdits.length === 2,
        );
        const accountName = rendered.result.current.account.name;
        const getStoredHistory = async () => {
          const { accountVotes, accountEdits } = JSON.parse(
            await accountsActions.exportAccount(accountName),
          );
          return { accountVotes, accountEdits };
        };
        // local history is stored without the field, like the history of earlier versions
        const storedHistory = await getStoredHistory();
        expect(storedHistory.accountVotes.length).toBe(2);
        expect(storedHistory.accountEdits.length).toBe(2);
        for (const publication of [...storedHistory.accountVotes, ...storedHistory.accountEdits]) {
          expect(publication).not.toHaveProperty("shortCommunityAddress");
        }

        // reset stores to force using the db
        await testUtils.resetStores();
        const rendered2 = renderHook<any, any>(() => ({
          accountVotes: useAccountVotes().accountVotes,
          accountEdits: useAccountEdits().accountEdits,
          editedComment: useEditedComment({
            comment: { cid: "comment cid 1", communityAddress, spoiler: true },
          }),
        }));
        await testUtils.createWaitFor(rendered2)(
          () =>
            rendered2.result.current.accountVotes.length === 2 &&
            rendered2.result.current.accountEdits.length === 2,
        );
        for (const publication of [
          ...rendered2.result.current.accountVotes,
          ...rendered2.result.current.accountEdits,
        ]) {
          expect(publication.shortCommunityAddress).toBe(shortCommunityAddress);
        }
        // the derived field is not an edited property of the comment
        expect(rendered2.result.current.editedComment.succeededEdits).toEqual({ spoiler: true });
        expect(rendered2.result.current.editedComment.pendingEdits).toEqual({});
        expect(await getStoredHistory()).toEqual(storedHistory);
      });

      test("published comment has comment.author.previousCommentCid", async () => {
        await waitFor(() => rendered.result.current.accountComments.length >= 2);
        expect(rendered.result.current.accountComments[0].author.previousCommentCid).toBe(
          undefined,
        );
        expect(rendered.result.current.accountComments[0].cid).toBe("content 1 cid");
        expect(rendered.result.current.accountComments[1].author.previousCommentCid).toBe(
          "content 1 cid",
        );
      });

      test("export account", async () => {
        let exportedJson: any, exported: any;
        await act(async () => {
          exportedJson = await rendered.result.current.exportAccount();
        });
        try {
          exported = JSON.parse(exportedJson);
        } catch (e) {
          console.error(e);
        }
        expect(typeof exportedJson).toBe("string");
        expect(typeof exported?.account?.id).toBe("string");
        expect(typeof exported?.account?.signer?.privateKey).toBe("string");
        expect(exported?.account?.author?.wallets?.sol).toBeUndefined();

        // account.pkc has been removed
        expect(exported?.account.pkc).toBe(undefined);

        // exported account comments
        expect(exported?.accountComments?.[0]?.content).toBe("content 1");
        expect(exported?.accountComments?.[1]?.content).toBe("content 2");

        // exported account votes
        expect(exported?.accountVotes?.[0]?.commentCid).toBe("comment cid 1");
        expect(exported?.accountVotes?.[1]?.commentCid).toBe("comment cid 2");

        // exported account edits
        expect(exported?.accountEdits?.[0]?.commentCid).toBe("comment cid 1");
        expect(exported?.accountEdits?.[1]?.commentCid).toBe("comment cid 2");
      });

      test("import account", async () => {
        let exported: any;
        await act(async () => {
          try {
            exported = JSON.parse(await rendered.result.current.exportAccount());
          } catch (e) {}
        });
        expect(typeof exported?.account?.id).toBe("string");
        expect(typeof exported?.account?.signer?.privateKey).toBe("string");
        // account.pkc has been removed
        expect(exported?.account.pkc).toBe(undefined);

        // a backup from another device: the pkc-js mock gives every account the same signer, and a
        // backup with a key already on this device merges into that account instead
        exported.account.signer = { ...exported.account.signer, privateKey: "another device key" };
        exported.account.author.name = "imported author name";
        exported.account.name = "imported account name";
        exported.account.id = "imported account id"; // this should get reset
        await act(async () => {
          await rendered.result.current.importAccount(JSON.stringify(exported));
        });
        rendered.rerender(exported?.account.name);

        await waitFor(
          () => rendered.result.current.account.author.name === exported?.account.author.name,
        );
        expect(rendered.result.current.account?.author?.name).toBe(exported?.account.author.name);
        expect(rendered.result.current.account?.name).toBe(exported?.account.name);
        // account.id has been reset
        expect(typeof rendered.result.current.account?.id).toBe("string");
        expect(rendered.result.current.account?.id).not.toBe(exported?.account.id);
        // account.pkc has been initialized
        expect(typeof rendered.result.current.account?.pkc?.getCommunity).toBe("function");

        // has account comments, votes, edits
        await waitFor(() => rendered.result.current.accountComments?.[0]?.content === "content 1");
        expect(rendered.result.current.accountComments?.[0]?.content).toBe("content 1");
        expect(rendered.result.current.accountComments?.[1]?.content).toBe("content 2");
        await waitFor(
          () => rendered.result.current.accountVotes?.[0]?.commentCid === "comment cid 1",
        );
        expect(rendered.result.current.accountVotes?.[0]?.commentCid).toBe("comment cid 1");
        expect(rendered.result.current.accountVotes?.[1]?.commentCid).toBe("comment cid 2");
        await waitFor(
          () => rendered.result.current.accountEdits?.[0]?.commentCid === "comment cid 1",
        );
        expect(rendered.result.current.accountEdits?.[0]?.commentCid).toBe("comment cid 1");
        expect(rendered.result.current.accountEdits?.[1]?.commentCid).toBe("comment cid 2");

        // reset stores to force using the db
        await testUtils.resetStores();

        // imported account persists in database after store reset
        const rendered2 = renderHook<any, any>(() => {
          const account = useAccount({ accountName: exported?.account.name });
          const { accountComments } = useAccountComments({ accountName: exported?.account.name });
          const { accountVotes } = useAccountVotes({ accountName: exported?.account.name });
          const { accountEdits } = useAccountEdits({ accountName: exported?.account.name });
          return { account, accountComments, accountVotes, accountEdits };
        });
        const waitFor2 = testUtils.createWaitFor(rendered2);
        await waitFor2(() => rendered2.result.current.account.name === exported?.account.name);
        expect(rendered2.result.current.account.author?.name).toBe(exported?.account.author.name);
        expect(rendered2.result.current.account.name).toBe(exported?.account.name);
        // account.id has been reset
        expect(typeof rendered2.result.current.account.id).toBe("string");
        expect(rendered2.result.current.account.id).not.toBe(exported?.account.id);
        // account.pkc has been initialized
        expect(typeof rendered2.result.current.account.pkc?.getCommunity).toBe("function");

        // has account comments, votes, edits
        await waitFor2(
          () => rendered2.result.current.accountComments?.[0]?.content === "content 1",
        );
        expect(rendered2.result.current.accountComments?.[0]?.content).toBe("content 1");
        expect(rendered2.result.current.accountComments?.[1]?.content).toBe("content 2");
        await waitFor2(
          () => rendered2.result.current.accountVotes?.[0]?.commentCid === "comment cid 1",
        );
        expect(rendered2.result.current.accountVotes?.[0]?.commentCid).toBe("comment cid 1");
        expect(rendered2.result.current.accountVotes?.[1]?.commentCid).toBe("comment cid 2");
        await waitFor2(
          () => rendered2.result.current.accountEdits?.[0]?.commentCid === "comment cid 1",
        );
        expect(rendered2.result.current.accountEdits?.[0]?.commentCid).toBe("comment cid 1");
        expect(rendered2.result.current.accountEdits?.[1]?.commentCid).toBe("comment cid 2");
      });

      test(`import account with duplicate account name uses the next available suffix`, async () => {
        let exported: any;
        await act(async () => {
          try {
            exported = JSON.parse(await rendered.result.current.exportAccount());
          } catch (e) {}
        });
        expect(typeof exported?.account?.id).toBe("string");
        expect(typeof exported?.account?.signer?.privateKey).toBe("string");

        // a backup from another device: the pkc-js mock gives every account the same signer, and a
        // backup with a key already on this device merges into that account instead
        exported.account.signer = { ...exported.account.signer, privateKey: "another device key" };
        exported.account.author.name = "imported author name";
        exported.account.id = "imported account id"; // this should get reset
        await act(async () => {
          await rendered.result.current.importAccount(JSON.stringify(exported));
        });
        // Account dress, Account dress 2, and Account dress 3 already exist, so the import uses Account dress 4
        rendered.rerender(exported?.account.name + " 4");

        await waitFor(
          () => rendered.result.current.account.author.name === exported?.account.author.name,
        );
        expect(rendered.result.current.account?.author?.name).toBe(exported?.account.author.name);
      });

      test(`import account with duplicate account id succeeds because account id is reset on import`, async () => {
        let exported: any;
        await act(async () => {
          try {
            exported = JSON.parse(await rendered.result.current.exportAccount());
          } catch (e) {}
        });
        expect(typeof exported?.account?.id).toBe("string");
        expect(typeof exported?.account?.signer?.privateKey).toBe("string");

        // a backup from another device: the pkc-js mock gives every account the same signer, and a
        // backup with a key already on this device merges into that account instead
        exported.account.signer = { ...exported.account.signer, privateKey: "another device key" };
        exported.account.name = "imported account name";
        await act(async () => {
          await rendered.result.current.importAccount(JSON.stringify(exported));
        });
        rendered.rerender(exported?.account.name);

        await waitFor(() => rendered.result.current.account.id);
        expect(rendered.result.current.account?.name).toBe(exported?.account.name);
        expect(rendered.result.current.account?.id).not.toBe(exported?.account.id);
      });
    });

    describe("deleteComment", () => {
      const communityAddress = "12D3KooW... deleteComment.test";

      test("useAccountComments with filter logs when accountComments and options present", async () => {
        const filter = (c: AccountComment) => !!c.content;
        const renderedWithFilter = renderHook<any, any>(() => useAccountComments({ filter }));
        const waitForFilter = testUtils.createWaitFor(renderedWithFilter);
        await waitForFilter(() => renderedWithFilter.result.current.state === "succeeded");
        expect(Array.isArray(renderedWithFilter.result.current.accountComments)).toBe(true);
      });

      test("useAccountComments interval callback updates state when pending becomes failed", async () => {
        const now = Math.round(Date.now() / 1000);
        const recentTimestamp = now - 60;
        accountsStore.setState((state: any) => {
          const accountId = state.activeAccountId || Object.keys(state.accounts)[0];
          const existing = state.accountsComments?.[accountId] || [];
          return {
            ...state,
            accountsComments: {
              ...state.accountsComments,
              [accountId]: [
                ...existing,
                {
                  timestamp: recentTimestamp,
                  communityAddress: "test.bso",
                  content: "pending",
                  index: existing.length,
                },
              ],
            },
          };
        });

        vi.useFakeTimers();
        try {
          const intervalRendered = renderHook(() => useAccountComments());
          const waitForInterval = testUtils.createWaitFor(intervalRendered);
          await waitForInterval(() => intervalRendered.result.current.accountComments?.length >= 1);
          expect(
            intervalRendered.result.current.accountComments.some((c: any) => c.state === "pending"),
          ).toBe(true);

          vi.advanceTimersByTime(21 * 60 * 1000);
          await act(async () => {});

          expect(
            intervalRendered.result.current.accountComments.some((c: any) => c.state === "failed"),
          ).toBe(true);
        } finally {
          vi.useRealTimers();
        }
      });

      test("haveAccountCommentStatesChanged detects stable and changed states", async () => {
        const hooks = await import("./accounts");
        expect(hooks.haveAccountCommentStatesChanged(["pending"], ["pending"])).toBe(false);
        expect(hooks.haveAccountCommentStatesChanged(["failed"], ["pending"])).toBe(true);
      });

      test(`deleteComment(index) removes pending comment, reindexes list, and persists after store reset`, async () => {
        const publishCommentOptions = {
          communityAddress,
          parentCid: "Qm...",
          content: "pending to delete",
          onChallenge: () => {},
          onChallengeVerification: () => {},
        };
        let pendingComment: any;
        await act(async () => {
          pendingComment = await rendered.result.current.publishComment(publishCommentOptions);
        });
        expect(pendingComment.index).toBe(0);
        await waitFor(() => rendered.result.current.accountComments?.length >= 1);
        expect(rendered.result.current.accountComments[0].content).toBe("pending to delete");

        await act(async () => {
          await rendered.result.current.deleteComment(0);
        });
        await waitFor(() => rendered.result.current.accountComments?.length === 0);
        expect(rendered.result.current.accountComments.length).toBe(0);

        await testUtils.resetStores();
        const rendered2 = renderHook<any, any>(() => useAccountComments());
        const waitFor2 = testUtils.createWaitFor(rendered2);
        await waitFor2(() => rendered2.result.current.state === "succeeded");
        expect(rendered2.result.current.accountComments.length).toBe(0);
      });

      test(`deleteComment(cid) removes succeeded comment and reindexes/mapping remains correct`, async () => {
        const publishCommentOptions = {
          communityAddress,
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
        };
        let cvCount = 0;
        const opts = {
          ...publishCommentOptions,
          onChallengeVerification: () => cvCount++,
        };
        await act(async () => {
          await rendered.result.current.publishComment({ ...opts, content: "first" });
          await waitFor(() => rendered.result.current.accountComments?.[0]?.cid);
          await rendered.result.current.publishComment({ ...opts, content: "second" });
          await rendered.result.current.publishComment({ ...opts, content: "third" });
        });
        await waitFor(() => cvCount === 3);
        expect(rendered.result.current.accountComments.length).toBe(3);
        const firstCid = rendered.result.current.accountComments[0].cid;
        const secondCid = rendered.result.current.accountComments[1].cid;
        const thirdCid = rendered.result.current.accountComments[2].cid;

        await act(async () => {
          await rendered.result.current.deleteComment(secondCid);
        });
        await waitFor(() => rendered.result.current.accountComments?.length === 2);
        expect(rendered.result.current.accountComments.length).toBe(2);
        expect(rendered.result.current.accountComments[0].content).toBe("first");
        expect(rendered.result.current.accountComments[0].cid).toBe(firstCid);
        expect(rendered.result.current.accountComments[0].index).toBe(0);
        expect(rendered.result.current.accountComments[1].content).toBe("third");
        expect(rendered.result.current.accountComments[1].cid).toBe(thirdCid);
        expect(rendered.result.current.accountComments[1].index).toBe(1);

        const renderedComment = renderHook(() => useAccountComment({ commentIndex: 0 }));
        const waitForComment = testUtils.createWaitFor(renderedComment);
        await waitForComment(() => renderedComment.result.current.cid);
        expect(renderedComment.result.current.cid).toBe(firstCid);
      });

      test(`deleting one entry while another pending publish exists does not cause wrong comment mutation from later publish callbacks`, async () => {
        let cvCount = 0;
        const publishCommentOptions = {
          communityAddress,
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => cvCount++,
        };
        await act(async () => {
          await rendered.result.current.publishComment({
            ...publishCommentOptions,
            content: "to delete",
          });
          await waitFor(() => rendered.result.current.accountComments?.length >= 1);
          await rendered.result.current.publishComment({
            ...publishCommentOptions,
            content: "to keep",
          });
        });
        await waitFor(() => rendered.result.current.accountComments?.length === 2);
        expect(rendered.result.current.accountComments[0].content).toBe("to delete");
        expect(rendered.result.current.accountComments[1].content).toBe("to keep");
        expect(rendered.result.current.accountComments[1].cid).toBeUndefined();

        await act(async () => {
          await rendered.result.current.deleteComment(0);
        });
        await waitFor(() => rendered.result.current.accountComments?.length === 1);
        expect(rendered.result.current.accountComments[0].content).toBe("to keep");

        await waitFor(() => cvCount === 2);
        await waitFor(() => rendered.result.current.accountComments?.[0]?.cid);
        expect(rendered.result.current.accountComments.length).toBe(1);
        expect(rendered.result.current.accountComments[0].content).toBe("to keep");
        expect(rendered.result.current.accountComments[0].cid).toBe("to keep cid");
      });
    });

    test(`change account order`, async () => {
      expect(rendered.result.current.accounts[0].name).toBe("Account dress");
      expect(rendered.result.current.accounts[1].name).toBe("Account dress 2");
      expect(rendered.result.current.accounts[2].name).toBe("Account dress 3");
      expect(rendered.result.current.accounts[3].name).toBe("custom name");
      await act(async () => {
        await expect(() =>
          rendered.result.current.setAccountsOrder([
            "wrong account name",
            "Account dress 3",
            "Account dress 2",
            "Account dress",
          ]),
        ).rejects.toThrow();
        await rendered.result.current.setAccountsOrder([
          "custom name",
          "Account dress 3",
          "Account dress 2",
          "Account dress",
        ]);
      });
      expect(rendered.result.current.accounts[0].name).toBe("custom name");
      expect(rendered.result.current.accounts[1].name).toBe("Account dress 3");
      expect(rendered.result.current.accounts[2].name).toBe("Account dress 2");
      expect(rendered.result.current.accounts[3].name).toBe("Account dress");

      // reset stores to force using the db
      await testUtils.resetStores();

      // render second store with empty state to check if saved to database
      const rendered2 = renderHook<any, any>(() => useAccounts());
      const waitFor2 = testUtils.createWaitFor(rendered2);
      await waitFor2(() => rendered2.result.current.accounts[0].name);

      expect(rendered2.result.current.accounts[0].name).toBe("custom name");
      expect(rendered2.result.current.accounts[1].name).toBe("Account dress 3");
      expect(rendered2.result.current.accounts[2].name).toBe("Account dress 2");
      expect(rendered2.result.current.accounts[3].name).toBe("Account dress");
    });

    test(`delete account non-active account`, async () => {
      const activeAccountIdBefore = rendered.result.current.account.id;
      const accountCountBefore = rendered.result.current.accounts.length;
      await act(async () => {
        await rendered.result.current.deleteAccount("Account dress 2");
      });

      // deleting a non-active account doesn't affect the active account
      await waitFor(() => rendered.result.current.accounts.length === accountCountBefore - 1);
      expect(rendered.result.current.account.id).toBe(activeAccountIdBefore);

      // check that account is deleted
      rendered.rerender("Account dress 2");
      await waitFor(() => rendered.result.current.account === undefined);
      await waitFor(() => rendered.result.current.accounts.length === accountCountBefore - 1);
      expect(rendered.result.current.account).toBe(undefined);
      expect(rendered.result.current.accounts.length).toBe(accountCountBefore - 1);
      expect(rendered.result.current.accounts[0].name).toBe("Account dress");
      expect(rendered.result.current.accounts[1].name).toBe("Account dress 3");
      expect(rendered.result.current.accounts[2].name).toBe("custom name");

      // reset stores to force using the db
      await testUtils.resetStores();

      // account deleted persists in database after store reset
      const rendered2 = renderHook<any, any>(() => useAccounts());
      const waitFor2 = testUtils.createWaitFor(rendered2);
      await waitFor2(() => rendered2.result.current.accounts.length > 0);
      expect(rendered2.result.current.accounts.length).toBe(accountCountBefore - 1);
      expect(rendered2.result.current.accounts[0].name).toBe("Account dress");
      expect(rendered2.result.current.accounts[1].name).toBe("Account dress 3");
      expect(rendered2.result.current.accounts[2].name).toBe("custom name");
    });

    test(`delete active account, active account switches to second account in accountNames`, async () => {
      const activeAccountIdBefore = rendered.result.current.account.id;
      const accountCountBefore = rendered.result.current.accounts.length;
      await act(async () => {
        await rendered.result.current.deleteAccount();
      });

      // deleting active account 'Account dress' switches active account to 'Account dress 2'
      await waitFor(() => rendered.result.current.accounts.length === accountCountBefore - 1);
      expect(rendered.result.current.account.id).not.toBe(activeAccountIdBefore);
      expect(rendered.result.current.account.name).toBe("Account dress 2");
      expect(rendered.result.current.accounts.length).toBe(accountCountBefore - 1);

      // check that account is deleted
      rendered.rerender("Account dress");
      await waitFor(() => rendered.result.current.account === undefined);
      await waitFor(() => rendered.result.current.accounts.length === accountCountBefore - 1);
      expect(rendered.result.current.account).toBe(undefined);
      expect(rendered.result.current.accounts.length).toBe(accountCountBefore - 1);
      expect(rendered.result.current.accounts[0].name).toBe("Account dress 2");
      expect(rendered.result.current.accounts[1].name).toBe("Account dress 3");
      expect(rendered.result.current.accounts[2].name).toBe("custom name");

      // reset stores to force using the db
      await testUtils.resetStores();

      // account deleted persists in database after store reset
      const rendered2 = renderHook<any, any>(() => useAccounts());
      const waitFor2 = testUtils.createWaitFor(rendered2);
      await waitFor2(() => rendered2.result.current.accounts.length > 0);
      expect(rendered2.result.current.accounts.length).toBe(accountCountBefore - 1);
      expect(rendered2.result.current.accounts[0].name).toBe("Account dress 2");
      expect(rendered2.result.current.accounts[1].name).toBe("Account dress 3");
      expect(rendered2.result.current.accounts[2].name).toBe("custom name");
    });

    test(`delete all accounts and create a new one, which becomes active`, async () => {
      let accountCount = rendered.result.current.accounts.length;
      while (accountCount--) {
        await act(async () => {
          await rendered.result.current.deleteAccount();
        });
        await waitFor(() => rendered.result.current.accounts.length === accountCount);
      }

      // all accounts have been deleted
      expect(rendered.result.current.accounts.length).toBe(0);

      // create new account
      await act(async () => {
        await rendered.result.current.createAccount();
      });
      await waitFor(() => rendered.result.current.accounts.length === 1);
      await waitFor(() => rendered.result.current.account);
      expect(rendered.result.current.accounts.length).toBe(1);
      expect(rendered.result.current.account.name).toBe("Account dress");
    });

    test(`subscribe and unsubscribe to community`, async () => {
      const communityAddress = "tosubscribeto.bso";
      const communityAddress2 = "tosubscribeto2.bso";

      // subscribe to 1 sub
      await act(async () => {
        await rendered.result.current.subscribe(communityAddress);
      });
      await waitFor(() => rendered.result.current.account.subscriptions.length === 1);
      expect(rendered.result.current.account.subscriptions).toEqual([communityAddress]);

      // fail subscribing twice
      await act(async () => {
        await expect(() => rendered.result.current.subscribe(communityAddress)).rejects.toThrow();
      });

      // unsubscribe
      await act(async () => {
        await rendered.result.current.unsubscribe(communityAddress);
      });
      await waitFor(() => rendered.result.current.account.subscriptions.length === 0);
      expect(rendered.result.current.account.subscriptions).toEqual([]);

      // fail unsubscribing twice
      await act(async () => {
        await expect(() => rendered.result.current.unsubscribe(communityAddress)).rejects.toThrow();
      });

      // subscribe to 2 subs
      await act(async () => {
        await rendered.result.current.subscribe(communityAddress);
        await rendered.result.current.subscribe(communityAddress2);
      });
      await waitFor(() => rendered.result.current.account.subscriptions.length === 2);
      expect(rendered.result.current.account.subscriptions).toEqual([
        communityAddress,
        communityAddress2,
      ]);

      // unsubscribe with 2 subs
      await act(async () => {
        await rendered.result.current.unsubscribe(communityAddress);
      });
      await waitFor(() => rendered.result.current.account.subscriptions.length === 1);
      expect(rendered.result.current.account.subscriptions).toEqual([communityAddress2]);

      // reset stores to force using the db
      await testUtils.resetStores();

      // subscribing persists in database after store reset
      const rendered2 = renderHook<any, any>(() => useAccount());
      const waitFor2 = testUtils.createWaitFor(rendered2);
      await waitFor2(() => rendered2.result.current.subscriptions.length === 1);
      expect(rendered2.result.current.subscriptions).toEqual([communityAddress2]);
    });

    test(`block and unblock to address`, async () => {
      const address1 = "community.bso";
      const address2 = "author.bso";

      // block address 1
      await act(async () => {
        await rendered.result.current.blockAddress(address1);
      });
      await waitFor(
        () => Object.keys(rendered.result.current.account.blockedAddresses).length === 1,
      );
      expect(rendered.result.current.account.blockedAddresses).toEqual({ [address1]: true });

      // fail subscribing twice
      await act(async () => {
        await expect(() => rendered.result.current.blockAddress(address1)).rejects.toThrow();
      });

      // unblock
      await act(async () => {
        await rendered.result.current.unblockAddress(address1);
      });
      await waitFor(
        () => Object.keys(rendered.result.current.account.blockedAddresses).length === 0,
      );
      expect(rendered.result.current.account.blockedAddresses).toEqual({});

      // fail unblocking twice
      await act(async () => {
        await expect(() => rendered.result.current.unblockAddress(address1)).rejects.toThrow();
      });

      // block address 1 and 2
      await act(async () => {
        await rendered.result.current.blockAddress(address1);
        await rendered.result.current.blockAddress(address2);
      });
      await waitFor(
        () => Object.keys(rendered.result.current.account.blockedAddresses).length === 2,
      );
      expect(rendered.result.current.account.blockedAddresses).toEqual({
        [address1]: true,
        [address2]: true,
      });

      // unblock with 2 blocked addresses
      await act(async () => {
        await rendered.result.current.unblockAddress(address1);
      });
      await waitFor(
        () => Object.keys(rendered.result.current.account.blockedAddresses).length === 1,
      );
      expect(rendered.result.current.account.blockedAddresses).toEqual({ [address2]: true });

      // reset stores to force using the db
      await testUtils.resetStores();

      // blocking persists in database after store reset
      const rendered2 = renderHook<any, any>(() => useAccount());
      const waitFor2 = testUtils.createWaitFor(rendered2);
      await waitFor2(() => Object.keys(rendered2.result.current.blockedAddresses).length === 1);
      expect(rendered2.result.current.blockedAddresses).toEqual({ [address2]: true });
    });

    // already implemented but not tested
    // test.todo('deleting account deletes account comments')

    // already implemented but not tested
    // test.todo('deleting account deletes account votes')
  });

  describe("no comments or votes in database", () => {
    let rendered: any, waitFor: any;
    const render = async () => {
      // on first render, the account is undefined because it's not yet loaded from database
      rendered = renderHook<any, any>((accountName) => {
        const account = useAccount({ accountName });
        const { accountEdits } = useAccountEdits({ accountName });
        return { account, accountEdits, ...accountsActions };
      });
      waitFor = testUtils.createWaitFor(rendered);

      // on second render, you get the default generated account
      await waitFor(() => rendered.result.current.account.name);
      expect(rendered.result.current.account.name).toBe("Account dress");
      expect(typeof rendered.result.current.publishComment).toBe("function");
      expect(typeof rendered.result.current.publishVote).toBe("function");
    };

    describe(`create comment`, () => {
      beforeAll(async () => {
        await render();
      });
      afterAll(async () => {
        await testUtils.resetDatabasesAndStores();
      });

      const onChallenge = vi.fn();
      const onChallengeVerification = vi.fn();

      test("publish comment", async () => {
        const publishCommentOptions = {
          communityAddress: "12D3KooW...",
          parentCid: "Qm...",
          content: "some content",
          onChallenge,
          onChallengeVerification,
        };
        let pendingComment: any;
        await act(async () => {
          pendingComment = await rendered.result.current.publishComment(publishCommentOptions);
        });
        expect(pendingComment.index).toBe(0);
      });

      let comment: any;

      test("onChallenge gets called", async () => {
        // onChallenge gets call backed once
        await waitFor(() => onChallenge.mock.calls.length === 1);
        expect(onChallenge.mock.calls.length).toBe(1);

        // onChallenge arguments are [challenge, comment]
        const challenge = onChallenge.mock.calls[0][0];
        comment = onChallenge.mock.calls[0][1];
        expect(challenge.type).toBe("CHALLENGE");
        expect(challenge.challenges).toEqual({ "0": { challenge: "2+2=?", type: "text" } });
        expect(typeof comment.publishChallengeAnswers).toBe("function");
      });

      test("onChallengeVerification gets called", async () => {
        // publish challenge answer and wait for verification
        comment.publishChallengeAnswers({ "0": "4" });
        await waitFor(() => onChallengeVerification.mock.calls.length === 1);

        expect(onChallengeVerification.mock.calls.length).toBe(1);
        const challengeVerification = onChallengeVerification.mock.calls[0][0];
        const commentVerified = onChallengeVerification.mock.calls[0][1];
        expect(challengeVerification.type).toBe("CHALLENGEVERIFICATION");
        expect(commentVerified.constructor.name).toBe("Comment");

        // commentCidsToAccountsComments is set after challenge verification
        const { commentCidsToAccountsComments } = accountsStore.getState();
        expect(commentCidsToAccountsComments["some content cid"].accountId).toBe(
          rendered.result.current.account.id,
        );
        expect(commentCidsToAccountsComments["some content cid"].accountCommentIndex).toBe(0);
      });

      test("useComment can use the published account comment", async () => {
        // make sure we use the account comment and not get comment
        const getComment = PKC.prototype.getComment;
        PKC.prototype.getComment = async () => {
          throw Error("failed getting comment");
        };

        const rendered2 = renderHook<any, any>((commentCid) => useComment({ commentCid }));
        rendered2.rerender("some content cid");
        await waitFor(() => rendered2.result.current.content === "some content");
        expect(rendered2.result.current.content).toBe("some content");
        // account comment should already have cid
        expect(rendered2.result.current.cid).toBe("some content cid");
        // account comment should have index
        expect(rendered2.result.current.index).toBe(0);

        // retry with reset store to see if can use account comment from db
        await testUtils.resetStores();

        const rendered3 = renderHook<any, any>((commentCid) => useComment({ commentCid }));
        rendered3.rerender("some content cid");
        await waitFor(() => rendered3.result.current.content === "some content");
        expect(rendered3.result.current.content).toBe("some content");
        // account comment should already have cid
        expect(rendered3.result.current.cid).toBe("some content cid");
        // account comment should have index
        expect(rendered3.result.current.index).toBe(0);

        // restore mock
        PKC.prototype.getComment = getComment;
      });
    });

    describe("failed comment after a reload", () => {
      beforeEach(async () => {
        await testUtils.resetDatabasesAndStores();
      });
      afterAll(async () => {
        await testUtils.resetDatabasesAndStores();
      });

      // changes each created comment before it is published
      const mockCreateComment = (change: (comment: any) => void) => {
        const { accounts, activeAccountId } = accountsStore.getState();
        const pkc = accounts[activeAccountId!].pkc;
        const createComment = pkc.createComment.bind(pkc);
        return vi.spyOn(pkc, "createComment").mockImplementation(async (options: any) => {
          const comment = await createComment(options);
          change(comment);
          return comment;
        });
      };

      const expectFailedAfterReload = async () => {
        const rendered = renderHook<any, any>(() => useAccountComment({ commentIndex: 0 }));
        const waitFor = testUtils.createWaitFor(rendered);
        await waitFor(() => rendered.result.current.state === "failed");
        expect(rendered.result.current.state).toBe("failed");
        rendered.unmount();

        // a reload cancels publishing and reads the comment from the database
        await testUtils.resetStores();
        const reloaded = renderHook<any, any>(() => useAccountComment({ commentIndex: 0 }));
        const waitForReloaded = testUtils.createWaitFor(reloaded);
        await waitForReloaded(() => reloaded.result.current.content === "failed content");
        expect(reloaded.result.current.content).toBe("failed content");
        expect(reloaded.result.current.timestamp).toBeGreaterThan(
          Math.round(Date.now() / 1000) - 60,
        );
        expect(reloaded.result.current.state).toBe("failed");
      };

      test("a comment the community rejected stays failed", async () => {
        const createComment = mockCreateComment((comment) => {
          // like pkc-js for a challenge exchange the community ended, e.g. after its challenge
          // exchange ttl: the states are set, then the verification and the state events are emitted
          comment.simulateChallengeVerificationEvent = function () {
            this.state = "stopped";
            this.publishingState = "failed";
            this.emit("challengeverification", {
              type: "CHALLENGEVERIFICATION",
              challengeSuccess: false,
              reason:
                "The community did not receive a challenge answer within the challenge exchange ttl",
            });
            this.emit("statechange", "stopped");
            this.emit("publishingstatechange", "failed");
          };
        });
        try {
          await act(async () => {
            await accountsActions.publishComment({
              communityAddress: "12D3KooW...",
              content: "failed content",
              onChallenge: (_challenge: any, comment: any) =>
                comment.publishChallengeAnswers({ "0": "4" }),
              onChallengeVerification: () => {},
            });
          });
          await expectFailedAfterReload();
        } finally {
          createComment.mockRestore();
        }
      });

      test("a comment whose publish ended with an error stays failed", async () => {
        const createComment = mockCreateComment((comment) => {
          vi.spyOn(comment, "publish").mockRejectedValue(new Error("publish failed"));
        });
        try {
          await act(async () => {
            await accountsActions.publishComment({
              communityAddress: "12D3KooW...",
              content: "failed content",
              onChallenge: () => {},
              onChallengeVerification: () => {},
              onError: () => {},
            });
          });
          await expectFailedAfterReload();
        } finally {
          createComment.mockRestore();
        }
      });
    });

    describe(`create vote`, () => {
      beforeAll(async () => {
        await render();
      });
      afterAll(async () => {
        await testUtils.resetDatabasesAndStores();
      });

      const onChallenge = vi.fn();
      const onChallengeVerification = vi.fn();

      test("publish vote", async () => {
        const publishVoteOptions = {
          communityAddress: "12D3KooW...",
          commentCid: "Qm...",
          vote: 1,
          onChallenge,
          onChallengeVerification,
        };
        await act(async () => {
          await rendered.result.current.publishVote(publishVoteOptions);
        });
      });

      let vote: any;

      test("onChallenge gets called", async () => {
        // onChallenge gets call backed once
        await waitFor(() => onChallenge.mock.calls.length === 1);
        expect(onChallenge.mock.calls.length).toBe(1);

        // onChallenge arguments are [challenge, comment]
        const challenge = onChallenge.mock.calls[0][0];
        vote = onChallenge.mock.calls[0][1];
        expect(challenge.type).toBe("CHALLENGE");
        expect(challenge.challenges).toEqual({ "0": { challenge: "2+2=?", type: "text" } });
        expect(typeof vote.publishChallengeAnswers).toBe("function");
      });

      test("onChallengeVerification gets called", async () => {
        // publish challenge answer and wait for verification
        vote.publishChallengeAnswers({ "0": "4" });
        await waitFor(() => onChallengeVerification.mock.calls.length === 1);

        expect(onChallengeVerification.mock.calls.length).toBe(1);
        const challengeVerification = onChallengeVerification.mock.calls[0][0];
        const voteVerified = onChallengeVerification.mock.calls[0][1];
        expect(challengeVerification.type).toBe("CHALLENGEVERIFICATION");
        expect(voteVerified.constructor.name).toBe("Vote");
      });
    });

    describe(`create comment edit`, () => {
      beforeAll(async () => {
        await render();
      });
      afterAll(async () => {
        await testUtils.resetDatabasesAndStores();
      });

      const onChallenge = vi.fn();
      const onChallengeVerification = vi.fn();

      test("publish comment edit", async () => {
        const commentEditOptions = {
          communityAddress: "12D3KooW...",
          commentCid: "Qm...",
          spoiler: true,
          onChallenge,
          onChallengeVerification,
        };
        await act(async () => {
          await rendered.result.current.publishCommentEdit(commentEditOptions);
        });
      });

      let commentEdit: any;

      test("onChallenge gets called", async () => {
        // onChallenge gets call backed once
        await waitFor(() => onChallenge.mock.calls.length === 1);
        expect(onChallenge.mock.calls.length).toBe(1);

        // onChallenge arguments are [challenge, comment]
        const challenge = onChallenge.mock.calls[0][0];
        commentEdit = onChallenge.mock.calls[0][1];
        expect(challenge.type).toBe("CHALLENGE");
        expect(challenge.challenges).toEqual({ "0": { challenge: "2+2=?", type: "text" } });
        expect(typeof commentEdit.publishChallengeAnswers).toBe("function");
      });

      test("onChallengeVerification gets called", async () => {
        // publish challenge answer and wait for verification
        commentEdit.publishChallengeAnswers({ "0": "4" });
        await waitFor(() => onChallengeVerification.mock.calls.length === 1);

        expect(onChallengeVerification.mock.calls.length).toBe(1);
        const challengeVerification = onChallengeVerification.mock.calls[0][0];
        const commentEditVerified = onChallengeVerification.mock.calls[0][1];
        expect(challengeVerification.type).toBe("CHALLENGEVERIFICATION");
        expect(commentEditVerified.constructor.name).toBe("CommentEdit");
      });

      test("account edits has comment edit", async () => {
        await waitFor(() => rendered.result.current.accountEdits.length === 1);
        expect(rendered.result.current.accountEdits.length).toBe(1);
        expect(rendered.result.current.accountEdits[0].spoiler).toBe(true);
        expect(typeof rendered.result.current.accountEdits[0].timestamp).toBe("number");

        // reset stores to force using the db
        await testUtils.resetStores();
        const rendered2 = renderHook<any, any>(() => useAccountEdits());
        await waitFor(() => rendered2.result.current.accountEdits.length === 1);
        expect(rendered2.result.current.accountEdits.length).toBe(1);
        expect(rendered2.result.current.accountEdits[0].spoiler).toBe(true);
        expect(typeof rendered2.result.current.accountEdits[0].timestamp).toBe("number");
      });

      test("useAccountEdits lazily hydrates cold edit history after store reset", async () => {
        await waitFor(() => rendered.result.current.accountEdits.length === 1);
        await testUtils.resetStores();

        const rendered2 = renderHook<any, any>(() => useAccountEdits());
        expect(rendered2.result.current.state).toBe("initializing");

        await waitFor(() => rendered2.result.current.accountEdits.length === 1);
        expect(rendered2.result.current.state).toBe("succeeded");
        expect(rendered2.result.current.accountEdits[0].spoiler).toBe(true);
      });

      test.each([
        ["an error", new Error("lazy load failed")],
        ["a non-error", "lazy load failed"],
      ])(
        "useAccountEdits reports failed when the lazy load rejects with %s",
        async (_, rejection) => {
          const store = await import("../../stores/accounts");
          const accountId = store.default.getState().activeAccountId!;
          const internal = store.default.getState().accountsActionsInternal;
          const previousLoaded = store.default.getState().accountsEditsLoaded[accountId];
          const mockedEnsure = vi.fn().mockRejectedValueOnce(rejection);
          store.default.setState({
            accountsEditsLoaded: {
              ...store.default.getState().accountsEditsLoaded,
              [accountId]: false,
            },
            accountsActionsInternal: {
              ...internal,
              ensureAccountEditsLoaded: mockedEnsure,
            },
          });

          try {
            const rendered2 = renderHook<any, any>(() => useAccountEdits());
            const waitFor = testUtils.createWaitFor(rendered2);
            expect(rendered2.result.current.state).toBe("initializing");
            await waitFor(() => mockedEnsure.mock.calls.length === 1);
            expect(mockedEnsure).toHaveBeenCalledWith(accountId);
            await waitFor(() => rendered2.result.current.state === "failed");
            expect(rendered2.result.current.state).toBe("failed");
            expect(rendered2.result.current.error?.message).toBe("lazy load failed");
            expect(rendered2.result.current.errors).toHaveLength(1);
          } finally {
            store.default.setState({
              accountsActionsInternal: internal,
              accountsEditsLoaded: {
                ...store.default.getState().accountsEditsLoaded,
                [accountId]: previousLoaded,
              },
            });
          }
        },
      );

      test("useAccountEdits drops a failed lazy load once another load starts", async () => {
        const store = await import("../../stores/accounts");
        const accountId = store.default.getState().activeAccountId!;
        const accountName = store.default.getState().accounts[accountId].name;
        const internal = store.default.getState().accountsActionsInternal;
        const previousLoaded = store.default.getState().accountsEditsLoaded[accountId];
        // the first load rejects, the next ones keep loading
        const mockedEnsure = vi
          .fn()
          .mockRejectedValueOnce(new Error("lazy load failed"))
          .mockImplementation(() => new Promise(() => {}));
        store.default.setState({
          accountsEditsLoaded: {
            ...store.default.getState().accountsEditsLoaded,
            [accountId]: false,
          },
          accountsActionsInternal: { ...internal, ensureAccountEditsLoaded: mockedEnsure },
        });

        try {
          const rendered2 = renderHook<any, any>((name) => useAccountEdits({ accountName: name }), {
            initialProps: accountName,
          });
          const waitFor = testUtils.createWaitFor(rendered2);
          await waitFor(() => rendered2.result.current.state === "failed");
          expect(rendered2.result.current.state).toBe("failed");

          // switching to another account and back loads the edits again
          rendered2.rerender("nonexistent account name");
          rendered2.rerender(accountName);
          await waitFor(() => mockedEnsure.mock.calls.length === 2);
          expect(mockedEnsure).toHaveBeenCalledTimes(2);
          expect(rendered2.result.current.state).toBe("initializing");
          expect(rendered2.result.current.errors).toEqual([]);
        } finally {
          store.default.setState({
            accountsActionsInternal: internal,
            accountsEditsLoaded: {
              ...store.default.getState().accountsEditsLoaded,
              [accountId]: previousLoaded,
            },
          });
        }
      });

      test("useAccountEdits ignores the rejection of a load it switched away from", async () => {
        const store = await import("../../stores/accounts");
        const accountId = store.default.getState().activeAccountId!;
        const accountName = store.default.getState().accounts[accountId].name;
        const otherAccountName = "useAccountEdits other account";
        const otherAccountId = "useAccountEdits-other-account-id";
        const internal = store.default.getState().accountsActionsInternal;
        const previousLoaded = store.default.getState().accountsEditsLoaded[accountId];
        const previousAccountNamesToAccountIds = store.default.getState().accountNamesToAccountIds;
        let rejectFirstLoad: (error: Error) => void = () => {};
        const mockedEnsure = vi.fn((loadAccountId: string) =>
          loadAccountId === accountId
            ? new Promise<void>((_, reject) => (rejectFirstLoad = reject))
            : Promise.reject(new Error("other account load failed")),
        );
        store.default.setState({
          accountNamesToAccountIds: {
            ...previousAccountNamesToAccountIds,
            [otherAccountName]: otherAccountId,
          },
          accountsEditsLoaded: {
            ...store.default.getState().accountsEditsLoaded,
            [accountId]: false,
          },
          accountsActionsInternal: { ...internal, ensureAccountEditsLoaded: mockedEnsure },
        });

        try {
          const rendered2 = renderHook<any, any>((name) => useAccountEdits({ accountName: name }), {
            initialProps: accountName,
          });
          const waitFor = testUtils.createWaitFor(rendered2);
          await waitFor(() => mockedEnsure.mock.calls.length === 1);
          expect(mockedEnsure).toHaveBeenCalledWith(accountId);

          rendered2.rerender(otherAccountName);
          await waitFor(() => rendered2.result.current.state === "failed");
          expect(rendered2.result.current.state).toBe("failed");
          expect(rendered2.result.current.error?.message).toBe("other account load failed");

          // the load of the previous account fails after it
          await act(async () => {
            rejectFirstLoad(new Error("superseded load failed"));
          });
          expect(rendered2.result.current.state).toBe("failed");
          expect(rendered2.result.current.error?.message).toBe("other account load failed");
        } finally {
          store.default.setState({
            accountNamesToAccountIds: previousAccountNamesToAccountIds,
            accountsActionsInternal: internal,
            accountsEditsLoaded: {
              ...store.default.getState().accountsEditsLoaded,
              [accountId]: previousLoaded,
            },
          });
        }
      });

      test("useAccountEdits with filter", async () => {
        await waitFor(() => rendered.result.current.accountEdits.length === 1);
        const filter = (edit: any) => edit.spoiler === true;
        const renderedWithFilter = renderHook<any, any>(() =>
          useAccountEdits({ accountName: "Account dress", filter }),
        );
        await waitFor(() => renderedWithFilter.result.current.accountEdits.length === 1);
        expect(renderedWithFilter.result.current.accountEdits.length).toBe(1);
        expect(renderedWithFilter.result.current.accountEdits[0].spoiler).toBe(true);
      });

      test("useEditedComment has edited comment", async () => {
        const rendered2 = renderHook<any, any>(() => {
          const comment = useComment({ commentCid: "Qm..." });
          return { comment, ...useEditedComment({ comment }) };
        });
        const waitForEditedComment = testUtils.createWaitFor(rendered2);
        await waitForEditedComment(() => rendered2.result.current.comment.cid === "Qm...");
        await waitForEditedComment(() => rendered2.result.current.editedComment);
        expect(rendered2.result.current.editedComment).not.toBe(undefined);
        expect(
          rendered2.result.current.pendingEdits.spoiler ||
            rendered2.result.current.succeededEdits.spoiler,
        ).toBe(true);
        expect(rendered2.result.current.state).toMatch(/pending|succeeded/);
      });
    });

    describe(`create community edit`, () => {
      beforeAll(async () => {
        await render();
      });
      afterAll(async () => {
        await testUtils.resetDatabasesAndStores();
      });

      const onChallenge = vi.fn();
      const onChallengeVerification = vi.fn();

      test("publish community edit", async () => {
        const communityAddress = "12D3KooW...";
        const publishCommunityEditOptions = {
          title: "edited title",
          onChallenge,
          onChallengeVerification,
        };
        await act(async () => {
          await rendered.result.current.publishCommunityEdit(
            communityAddress,
            publishCommunityEditOptions,
          );
        });
      });

      let communityEdit: any;

      test("onChallenge gets called", async () => {
        // onChallenge gets call backed once
        await waitFor(() => onChallenge.mock.calls.length === 1);
        expect(onChallenge.mock.calls.length).toBe(1);

        // onChallenge arguments are [challenge, comment]
        const challenge = onChallenge.mock.calls[0][0];
        communityEdit = onChallenge.mock.calls[0][1];
        expect(challenge.type).toBe("CHALLENGE");
        expect(challenge.challenges).toEqual({ "0": { challenge: "2+2=?", type: "text" } });
        expect(typeof communityEdit.publishChallengeAnswers).toBe("function");
      });

      test("onChallengeVerification gets called", async () => {
        // publish challenge answer and wait for verification
        communityEdit.publishChallengeAnswers({ "0": "4" });
        await waitFor(() => onChallengeVerification.mock.calls.length === 1);

        expect(onChallengeVerification.mock.calls.length).toBe(1);
        const challengeVerification = onChallengeVerification.mock.calls[0][0];
        const communityEditVerified = onChallengeVerification.mock.calls[0][1];
        expect(challengeVerification.type).toBe("CHALLENGEVERIFICATION");
        expect(communityEditVerified.constructor.name).toBe("CommunityEdit");
      });
    });
  });

  describe("multiple comments and votes in database", () => {
    let onChallenge: any;
    let onChallengeVerification: any;
    let publishOptions: any;
    let rendered: any;
    let waitFor: any;

    beforeEach(async () => {
      onChallenge = vi.fn();
      onChallengeVerification = vi.fn();
      publishOptions = { onChallenge, onChallengeVerification };
      rendered = renderHook<any, any>((props: any) => {
        const account = useAccount({ accountName: props?.accountName });
        const { accountComments } = useAccountComments({
          accountName: props?.accountName,
          filter: props?.filter,
        });
        const { accountVotes } = useAccountVotes({
          accountName: props?.accountName,
          filter: props?.filter,
        });
        const accountVote = useAccountVote({
          accountName: props?.accountName,
          commentCid: props?.commentCid,
        });
        return { account, accountComments, accountVotes, accountVote, ...accountsActions };
      });
      waitFor = testUtils.createWaitFor(rendered);

      await waitFor(() => rendered.result.current.account.name);
      expect(rendered.result.current.account.name).toBe("Account dress");
      expect(typeof rendered.result.current.publishComment).toBe("function");
      expect(typeof rendered.result.current.publishVote).toBe("function");

      await act(async () => {
        await rendered.result.current.publishComment({
          ...publishOptions,
          title: "title 1",
          content: "content 1",
          parentCid: "parent comment cid 1",
          postCid: "post cid 1",
          communityAddress: "community address 1",
        });
        await rendered.result.current.publishComment({
          ...publishOptions,
          title: "title 2",
          content: "content 2",
          communityAddress: "community address 1",
        });
        await rendered.result.current.publishComment({
          ...publishOptions,
          title: "title 3",
          content: "content 3",
          communityAddress: "community address 2",
        });
        await rendered.result.current.publishVote({
          ...publishOptions,
          vote: 1,
          commentCid: "comment cid 1",
          communityAddress: "community address 1",
        });
        await rendered.result.current.publishVote({
          ...publishOptions,
          vote: 1,
          commentCid: "comment cid 2",
          communityAddress: "community address 1",
        });
        await rendered.result.current.publishVote({
          ...publishOptions,
          vote: 1,
          commentCid: "comment cid 3",
          communityAddress: "community address 2",
        });
      });
    });

    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    const expectAccountCommentsToHaveIndexAndAccountId = (
      accountComments: any[],
      accountId?: string,
    ) => {
      for (const [i, accountComment] of accountComments.entries()) {
        expect(accountComment.index).toBe(i);
        if (accountId) {
          expect(accountComment.accountId).toBe(accountId);
        } else {
          expect(typeof accountComment.accountId).toBe("string");
        }
      }
    };

    test("useAccountComment with comment that has error returns error", async () => {
      const state = accountsStore.getState() as any;
      const accountId = state.activeAccountId || Object.keys(state.accounts)[0];
      const existing = state.accountsComments?.[accountId] || [];
      const failedIndex = existing.length;
      accountsStore.setState((s: any) => ({
        ...s,
        accountsComments: {
          ...s.accountsComments,
          [accountId]: [
            ...(s.accountsComments?.[accountId] || []),
            {
              timestamp: Math.floor(Date.now() / 1000),
              communityAddress: "test.bso",
              content: "failed",
              index: failedIndex,
              // a publish error that ended the publication, e.g. a rejected publish()
              state: "stopped",
              error: Error("publish failed"),
              errors: [Error("publish failed")],
            },
          ],
        },
      }));
      const renderedErr = renderHook(() => useAccountComment({ commentIndex: failedIndex }));
      const waitForErr = testUtils.createWaitFor(renderedErr);
      await waitForErr(() => renderedErr.result.current.error !== undefined);
      expect(renderedErr.result.current.error?.message).toBe("publish failed");
      expect(renderedErr.result.current.errors).toHaveLength(1);
      expect(renderedErr.result.current.state).toBe("failed");
    });

    test("useAccountComment keeps pending with an error pkc-js recovered from while publishing", async () => {
      const state = accountsStore.getState() as any;
      const accountId = state.activeAccountId || Object.keys(state.accounts)[0];
      const existing = state.accountsComments?.[accountId] || [];
      const pendingIndex = existing.length;
      accountsStore.setState((s: any) => ({
        ...s,
        accountsComments: {
          ...s.accountsComments,
          [accountId]: [
            ...(s.accountsComments?.[accountId] || []),
            {
              timestamp: Math.floor(Date.now() / 1000),
              communityAddress: "test.bso",
              content: "still publishing",
              index: pendingIndex,
              state: "publishing",
              publishingState: "failed",
              error: Error("could not decrypt the challenge"),
              errors: [Error("could not decrypt the challenge")],
            },
          ],
        },
      }));
      const renderedPending = renderHook(() => useAccountComment({ commentIndex: pendingIndex }));
      const waitForPending = testUtils.createWaitFor(renderedPending);
      await waitForPending(() => renderedPending.result.current.error !== undefined);
      expect(renderedPending.result.current.error?.message).toBe("could not decrypt the challenge");
      expect(renderedPending.result.current.state).toBe("pending");
    });

    test("useAccountComment keeps pending a comment that succeeded after an error pkc-js recovered from", async () => {
      const state = accountsStore.getState() as any;
      const accountId = state.activeAccountId || Object.keys(state.accounts)[0];
      const existing = state.accountsComments?.[accountId] || [];
      const succeededIndex = existing.length;
      accountsStore.setState((s: any) => ({
        ...s,
        accountsComments: {
          ...s.accountsComments,
          [accountId]: [
            ...(s.accountsComments?.[accountId] || []),
            {
              timestamp: Math.floor(Date.now() / 1000),
              communityAddress: "test.bso",
              content: "verified, cid not saved yet",
              index: succeededIndex,
              // the verification arrived, the row with its cid is still being saved
              state: "stopped",
              publishingState: "succeeded",
              error: Error("could not decrypt the challenge"),
              errors: [Error("could not decrypt the challenge")],
            },
          ],
        },
      }));
      const rendered = renderHook(() => useAccountComment({ commentIndex: succeededIndex }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.error !== undefined);
      expect(rendered.result.current.state).toBe("pending");
    });

    test("useAccountComment keeps pending when publishingState is failed but publication state is not stopped", async () => {
      const state = accountsStore.getState() as any;
      const accountId = state.activeAccountId || Object.keys(state.accounts)[0];
      const existing = state.accountsComments?.[accountId] || [];
      const failedIndex = existing.length;
      accountsStore.setState((s: any) => ({
        ...s,
        accountsComments: {
          ...s.accountsComments,
          [accountId]: [
            ...(s.accountsComments?.[accountId] || []),
            {
              timestamp: Math.floor(Date.now() / 1000),
              communityAddress: "test.bso",
              content: "still retrying",
              index: failedIndex,
              publishingState: "failed",
              state: "publishing",
            },
          ],
        },
      }));
      const renderedPending = renderHook(() => useAccountComment({ commentIndex: failedIndex }));
      const waitForPending = testUtils.createWaitFor(renderedPending);
      await waitForPending(() => renderedPending.result.current.state === "pending");
      expect(renderedPending.result.current.state).toBe("pending");
    });

    test("useAccountComment shows failed when publishingState is failed and publication state is stopped", async () => {
      const state = accountsStore.getState() as any;
      const accountId = state.activeAccountId || Object.keys(state.accounts)[0];
      const existing = state.accountsComments?.[accountId] || [];
      const failedIndex = existing.length;
      accountsStore.setState((s: any) => ({
        ...s,
        accountsComments: {
          ...s.accountsComments,
          [accountId]: [
            ...(s.accountsComments?.[accountId] || []),
            {
              timestamp: Math.floor(Date.now() / 1000),
              communityAddress: "test.bso",
              content: "failed",
              index: failedIndex,
              publishingState: "failed",
              state: "stopped",
            },
          ],
        },
      }));
      const renderedFailed = renderHook(() => useAccountComment({ commentIndex: failedIndex }));
      const waitForFailed = testUtils.createWaitFor(renderedFailed);
      await waitForFailed(() => renderedFailed.result.current.state === "failed");
      expect(renderedFailed.result.current.state).toBe("failed");
    });

    test("useAccountComment turns a stale pending comment failed without another render", async () => {
      const state = accountsStore.getState() as any;
      const accountId = state.activeAccountId || Object.keys(state.accounts)[0];
      const pendingIndex = (state.accountsComments?.[accountId] || []).length;
      vi.useFakeTimers();
      try {
        // pending for 30 more seconds
        const timestamp = Math.round(Date.now() / 1000) - (20 * 60 - 30);
        accountsStore.setState((s: any) => ({
          ...s,
          accountsComments: {
            ...s.accountsComments,
            [accountId]: [
              ...(s.accountsComments?.[accountId] || []),
              { timestamp, communityAddress: "test.bso", content: "stalls", index: pendingIndex },
            ],
          },
        }));
        const rendered = renderHook(() => useAccountComment({ commentIndex: pendingIndex }));
        expect(rendered.result.current.state).toBe("pending");

        await act(async () => {
          vi.advanceTimersByTime(31 * 1000);
        });

        expect(rendered.result.current.state).toBe("failed");
      } finally {
        vi.useRealTimers();
      }
    });

    test("useAccountVote with no commentCid returns initializing", async () => {
      const rendered = renderHook(() => useAccountVote({ accountName: "Account dress" }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.state !== undefined);
      expect(rendered.result.current.state).toBe("initializing");
    });

    test(`useAccountComment single comment`, async () => {
      const rendered2 = renderHook<any, any>((props) => useAccountComment(props));
      rendered2.rerender({ commentIndex: 0 });
      await waitFor(() => rendered2.result.current.content === "content 1");
      expect(rendered2.result.current.content).toBe("content 1");
      expect(rendered2.result.current.index).toBe(0);
      expect(rendered2.result.current.state).toBe("pending");

      rendered2.rerender({ commentIndex: 10 });
      await waitFor(() => rendered2.result.current.content === undefined);
      expect(rendered2.result.current.content).toBe(undefined);
      expect(rendered2.result.current.index).toBe(undefined);

      rendered2.rerender({ commentIndex: 2 });
      await waitFor(() => rendered2.result.current.content === "content 3");
      expect(rendered2.result.current.content).toBe("content 3");
      expect(rendered2.result.current.index).toBe(2);

      rendered2.rerender({});
      await waitFor(() => rendered2.result.current.content === undefined);
      expect(rendered2.result.current.content).toBe(undefined);
      expect(rendered2.result.current.index).toBe(undefined);
    });

    test("account comment hooks restore missing local author identity from the owning account", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      accountsStore.setState((state: any) => ({
        ...state,
        accounts: {
          ...state.accounts,
          [accountId]: {
            ...state.accounts[accountId],
            author: {
              ...state.accounts[accountId].author,
              displayName: "Account Author",
              avatar: "account-avatar.png",
              flair: { label: "account flair" },
            },
          },
        },
        accountsComments: {
          ...state.accountsComments,
          [accountId]: state.accountsComments[accountId].map(
            (accountComment: any, index: number) => {
              if (index === 0) {
                return {
                  ...accountComment,
                  author: { displayName: "Anonymous", shortAddress: "stale-short-address" },
                };
              }
              if (index === 1) {
                return {
                  ...accountComment,
                  author: { address: "existing author address", displayName: "Existing Author" },
                };
              }
              return accountComment;
            },
          ),
        },
      }));

      const accountAuthor = accountsStore.getState().accounts[accountId].author;
      const rendered2 = renderHook(() => {
        const accountComment = useAccountComment({ commentIndex: 0 });
        const accountComments = useAccountComments({ commentIndices: [0, 1] });
        return { accountComment, accountComments };
      });
      const waitForRestoredAuthor = testUtils.createWaitFor(rendered2);

      await waitForRestoredAuthor(
        () => rendered2.result.current.accountComment.author?.address === accountAuthor.address,
      );

      const restoredComment = rendered2.result.current.accountComment;
      expect(restoredComment.author.address).toBe(accountAuthor.address);
      expect(typeof restoredComment.author.shortAddress).toBe("string");
      expect(restoredComment.author.shortAddress).not.toBe("stale-short-address");
      expect(restoredComment.author.displayName).toBe("Anonymous");
      expect(restoredComment.author.avatar).toBe("account-avatar.png");
      expect(restoredComment.author.flair).toEqual({ label: "account flair" });

      const [restoredListComment, existingAuthorComment] =
        rendered2.result.current.accountComments.accountComments;
      expect(restoredListComment.author.address).toBe(accountAuthor.address);
      expect(restoredListComment.author.displayName).toBe("Anonymous");
      expect(existingAuthorComment.author.address).toBe("existing author address");
      expect(existingAuthorComment.author.displayName).toBe("Existing Author");
      expect(
        accountsStore.getState().accountsComments[accountId][0].author.address,
      ).toBeUndefined();
    });

    test("account comment hooks do not attach the account identity to pseudonymous comments", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      const pseudonymousAuthor = { community: { postScore: 0, replyScore: 0 } };
      accountsStore.setState((state: any) => ({
        ...state,
        accountsComments: {
          ...state.accountsComments,
          [accountId]: state.accountsComments[accountId].map((accountComment: any, index: number) =>
            index === 0
              ? { ...accountComment, pseudonymityMode: "per-post", author: pseudonymousAuthor }
              : accountComment,
          ),
        },
      }));

      const rendered2 = renderHook(() => {
        const accountComment = useAccountComment({ commentIndex: 0 });
        const accountComments = useAccountComments({ commentIndices: [0] });
        return { accountComment, accountComments };
      });
      const waitForPseudonymousComment = testUtils.createWaitFor(rendered2);
      await waitForPseudonymousComment(
        () => rendered2.result.current.accountComment.pseudonymityMode === "per-post",
      );

      expect(rendered2.result.current.accountComment.author).toEqual(pseudonymousAuthor);
      expect(rendered2.result.current.accountComments.accountComments[0].author).toEqual(
        pseudonymousAuthor,
      );
    });

    test(`get all account comments`, async () => {
      expect(rendered.result.current.accountComments.length).toBe(3);
      expect(rendered.result.current.accountComments[0].content).toBe("content 1");
      expect(rendered.result.current.accountComments[1].content).toBe("content 2");
      expect(rendered.result.current.accountComments[2].content).toBe("content 3");
      expectAccountCommentsToHaveIndexAndAccountId(
        rendered.result.current.accountComments,
        rendered.result.current.account.id,
      );
    });

    test(`account comments have states`, async () => {
      expect(rendered.result.current.accountComments.length).toBe(3);
      expect(rendered.result.current.accountComments[0].state).toBe("pending");
      expect(rendered.result.current.accountComments[1].state).toBe("pending");
      expect(rendered.result.current.accountComments[2].state).toBe("pending");
    });

    test(`pending account comments have depth and short addresses`, async () => {
      expect(rendered.result.current.accountComments.length).toBe(3);
      expect(rendered.result.current.accountComments[1].depth).toBe(0);
      expect(rendered.result.current.accountComments[2].depth).toBe(0);
      expect(rendered.result.current.accountComments[0].shortCommunityAddress).not.toBe(undefined);
      expect(rendered.result.current.accountComments[1].shortCommunityAddress).not.toBe(undefined);
      expect(rendered.result.current.accountComments[2].shortCommunityAddress).not.toBe(undefined);
      expect(rendered.result.current.accountComments[0].author.shortAddress).not.toBe(undefined);
      expect(rendered.result.current.accountComments[1].author.shortAddress).not.toBe(undefined);
      expect(rendered.result.current.accountComments[2].author.shortAddress).not.toBe(undefined);
    });

    test(`account comments have publishing states`, async () => {
      expect(rendered.result.current.accountComments.length).toBe(3);
      // state is 'waiting-challenge-answers' because the test setup doesn't call publishChallengeAnswers
      await waitFor(
        () =>
          rendered.result.current.accountComments[0].publishingState ===
          "waiting-challenge-answers",
      );
      expect(rendered.result.current.accountComments[0].publishingState).toBe(
        "waiting-challenge-answers",
      );
      await waitFor(
        () =>
          rendered.result.current.accountComments[1].publishingState ===
          "waiting-challenge-answers",
      );
      expect(rendered.result.current.accountComments[1].publishingState).toBe(
        "waiting-challenge-answers",
      );
      await waitFor(
        () =>
          rendered.result.current.accountComments[2].publishingState ===
          "waiting-challenge-answers",
      );
      expect(rendered.result.current.accountComments[2].publishingState).toBe(
        "waiting-challenge-answers",
      );
    });

    test(`get account comment and add cid to it when receive challengeVerification`, async () => {
      expect(rendered.result.current.accountComments.length).toBe(3);
      expect(rendered.result.current.accountComments[0].content).toBe("content 1");
      expect(rendered.result.current.accountComments[1].content).toBe("content 2");
      expect(rendered.result.current.accountComments[2].content).toBe("content 3");

      // wait for all on challenge to be called
      await waitFor(() => onChallenge.mock.calls.length === 6);

      // publish challenge answers for comment 1 and 2
      onChallenge.mock.calls[0][1].publishChallengeAnswers({ "0": "4" });
      onChallenge.mock.calls[1][1].publishChallengeAnswers({ "0": "4" });

      // wait for all on challengeverification to be called
      await waitFor(() => onChallengeVerification.mock.calls.length === 2);

      expect(rendered.result.current.accountComments.length).toBe(3);
      expect(rendered.result.current.accountComments[0].content).toBe("content 1");
      expect(rendered.result.current.accountComments[1].content).toBe("content 2");
      expect(rendered.result.current.accountComments[2].content).toBe("content 3");
      expect(rendered.result.current.accountComments[0].cid).toBe("content 1 cid");
      expect(rendered.result.current.accountComments[1].cid).toBe("content 2 cid");
      expect(rendered.result.current.accountComments[2].cid).toBe(undefined);
      expect(rendered.result.current.accountComments[0].state).toBe("succeeded");
      expect(rendered.result.current.accountComments[1].state).toBe("succeeded");
      expect(rendered.result.current.accountComments[2].state).toBe("pending");
      expectAccountCommentsToHaveIndexAndAccountId(
        rendered.result.current.accountComments,
        rendered.result.current.account.id,
      );

      // check if cids are in database after getting a new store
      const activeAccountId = rendered.result.current.account.id;
      // reset stores to force using the db
      await testUtils.resetStores();
      const rendered2 = renderHook<any, any>(() => useAccountComments());
      const waitFor2 = testUtils.createWaitFor(rendered2);
      await waitFor2(() => rendered2.result.current.accountComments.length);

      expect(rendered2.result.current.accountComments.length).toBe(3);
      expect(rendered2.result.current.accountComments[0].content).toBe("content 1");
      expect(rendered2.result.current.accountComments[1].content).toBe("content 2");
      expect(rendered2.result.current.accountComments[2].content).toBe("content 3");
      expect(rendered2.result.current.accountComments[0].cid).toBe("content 1 cid");
      expect(rendered2.result.current.accountComments[1].cid).toBe("content 2 cid");
      expect(rendered2.result.current.accountComments[2].cid).toBe(undefined);
      expectAccountCommentsToHaveIndexAndAccountId(
        rendered2.result.current.accountComments,
        activeAccountId,
      );
    });

    // this test seems to depend on a race condition and must be retried
    // most likely not a bug with the hook
    test(
      `cid gets added to account comment after fetched in useComment`,
      { retry: 20 },
      async () => {
        testUtils.silenceWaitForWarning = true;

        const rendered = renderHook<any, any>((commentCid) => {
          const { accountComments } = useAccountComments();
          const comment = useComment({ commentCid });
          return accountComments;
        });
        await waitFor(() => rendered.result.current[0].content);

        expect(rendered.result.current[0].content).toBe("content 1");
        expect(rendered.result.current[1].content).toBe("content 2");
        expect(rendered.result.current[0].cid).toBe(undefined);
        expect(rendered.result.current[1].cid).toBe(undefined);
        expectAccountCommentsToHaveIndexAndAccountId(rendered.result.current);

        // mock the comment to get from pkc.getComment()
        // to simulate getting a comment that the account published
        const commentToGet = PKC.prototype.commentToGet;
        PKC.prototype.commentToGet = () => ({
          author: rendered.result.current[0].author,
          timestamp: rendered.result.current[0].timestamp,
          content: rendered.result.current[0].content,
        });

        rendered.rerender("content 1 cid");
        await waitFor(() => !!rendered.result.current[0].cid);

        expect(rendered.result.current[0].content).toBe("content 1");
        expect(rendered.result.current[1].content).toBe("content 2");
        expect(rendered.result.current[0].cid).toBe("content 1 cid");
        expect(rendered.result.current[1].cid).toBe(undefined);
        expectAccountCommentsToHaveIndexAndAccountId(rendered.result.current);

        // make sure the account comment starts updating by checking if it received upvotes
        await waitFor(() => typeof rendered.result.current[0].upvoteCount === "number");
        expect(rendered.result.current[0].upvoteCount).toBe(3);

        // mock the second comment to get from pkc.getComment()
        PKC.prototype.commentToGet = () => ({
          author: rendered.result.current[1].author,
          timestamp: rendered.result.current[1].timestamp,
          content: rendered.result.current[1].content,
        });

        rendered.rerender("content 2 cid");
        await waitFor(() => !!rendered.result.current[1].cid);

        expect(rendered.result.current[0].content).toBe("content 1");
        expect(rendered.result.current[1].content).toBe("content 2");
        expect(rendered.result.current[0].cid).toBe("content 1 cid");
        expect(rendered.result.current[1].cid).toBe("content 2 cid");
        expectAccountCommentsToHaveIndexAndAccountId(rendered.result.current);

        // restore mock
        PKC.prototype.commentToGet = commentToGet;

        // reset stores to force using the db
        await testUtils.resetStores();

        // check if cids are still in database after new store
        const rendered2 = renderHook<any, any>(() => useAccountComments());
        const waitFor2 = testUtils.createWaitFor(rendered2);
        await waitFor2(() => rendered2.result.current[0].cid);

        expect(rendered2.result.current.accountComments[0].cid).toBe("content 1 cid");
        expect(rendered2.result.current.accountComments[1].cid).toBe("content 2 cid");
        expect(rendered2.result.current.accountComments[2].cid).toBe(undefined);
        expectAccountCommentsToHaveIndexAndAccountId(rendered2.result.current.accountComments);

        testUtils.silenceWaitForWarning = false;
      },
    );

    test(`cid gets added to account comment after feed is fetched`, async () => {
      const getPage = Pages.prototype.getPage;

      const rendered = renderHook<any, any>((props?) => {
        const { feed } = useFeed({
          communities: toCommunities(props?.communityAddresses),
          sortType: "new",
        });
        const { accountComments } = useAccountComments();
        return { accountComments, feed };
      });
      const waitFor = testUtils.createWaitFor(rendered);

      // wait for account comments to render
      await waitFor(() => rendered.result.current.accountComments?.length > 0);

      // The first two publications can share a signer, timestamp and community.
      // Return the second post, so matching the first row by timestamp cannot pass.
      const post = rendered.result.current.accountComments[1];
      Pages.prototype.getPage = async () => ({
        comments: [
          {
            cid: "cid from feed",
            timestamp: post.timestamp,
            author: post.author,
            communityAddress: post.communityAddress,
            content: post.content,
            title: post.title,
          },
        ],
        nextCid: undefined,
      });
      rendered.rerender({ communityAddresses: [post.communityAddress] });

      await waitFor(() => rendered.result.current.feed?.length > 0);
      await waitFor(() => rendered.result.current.accountComments[1].cid === "cid from feed");
      expect(rendered.result.current.accountComments[1].cid).toBe("cid from feed");
      expect(rendered.result.current.accountComments[0].cid).toBeUndefined();

      // restore mock
      Pages.prototype.getPage = getPage;
    });

    test(`account comments are stored to database`, async () => {
      // reset stores to force using the db
      await testUtils.resetStores();

      // render with new store to see if still in database
      const rendered2 = renderHook<any, any>(() => useAccountComments());
      const waitFor2 = testUtils.createWaitFor(rendered2);
      await waitFor2(() => rendered2.result.current.accountComments.length);

      expect(rendered2.result.current.accountComments.length).toBe(3);
      expect(rendered2.result.current.accountComments[0].content).toBe("content 1");
      expect(rendered2.result.current.accountComments[1].content).toBe("content 2");
      expect(rendered2.result.current.accountComments[2].content).toBe("content 3");
      expectAccountCommentsToHaveIndexAndAccountId(rendered2.result.current.accountComments);
    });

    test(`account has no karma before comments are published`, async () => {
      expect(rendered.result.current.account.karma.score).toBe(0);
      expect(rendered.result.current.account.karma.upvoteCount).toBe(0);
      expect(rendered.result.current.account.karma.downvoteCount).toBe(0);
      expect(rendered.result.current.account.karma.replyScore).toBe(0);
      expect(rendered.result.current.account.karma.replyUpvoteCount).toBe(0);
      expect(rendered.result.current.account.karma.replyDownvoteCount).toBe(0);
      expect(rendered.result.current.account.karma.postScore).toBe(0);
      expect(rendered.result.current.account.karma.postUpvoteCount).toBe(0);
      expect(rendered.result.current.account.karma.postDownvoteCount).toBe(0);
    });

    test(`account has karma after comments are published`, async () => {
      await waitFor(() =>
        Boolean(
          onChallenge.mock.calls[0] && onChallenge.mock.calls[1] && onChallenge.mock.calls[2],
        ),
      );

      // answer challenges to get the comments published
      onChallenge.mock.calls[0][1].publishChallengeAnswers({ "0": "4" });
      onChallenge.mock.calls[1][1].publishChallengeAnswers({ "0": "4" });
      onChallenge.mock.calls[2][1].publishChallengeAnswers({ "0": "4" });

      await waitFor(() => rendered.result.current.account.karma.upvoteCount >= 9);
      expect(rendered.result.current.account.karma.score).toBe(6);
      expect(rendered.result.current.account.karma.upvoteCount).toBe(9);
      expect(rendered.result.current.account.karma.downvoteCount).toBe(3);
      expect(rendered.result.current.account.karma.replyScore).toBe(2);
      expect(rendered.result.current.account.karma.replyUpvoteCount).toBe(3);
      expect(rendered.result.current.account.karma.replyDownvoteCount).toBe(1);
      expect(rendered.result.current.account.karma.postScore).toBe(4);
      expect(rendered.result.current.account.karma.postUpvoteCount).toBe(6);
      expect(rendered.result.current.account.karma.postDownvoteCount).toBe(2);

      // reset stores to force using the db
      await testUtils.resetStores();

      // get the karma from database by creating new store
      const rendered2 = renderHook<any, any>(() => {
        const account = useAccount();
        const { accountComments } = useAccountComments();
        return { account, accountComments };
      });
      const waitFor2 = testUtils.createWaitFor(rendered2);

      await waitFor2(
        () =>
          rendered2.result.current.account.karma.upvoteCount === 9 &&
          rendered2.result.current.account.karma.score === 6,
      );
      expect(rendered2.result.current.account.karma.score).toBe(6);
      expect(rendered2.result.current.account.karma.upvoteCount).toBe(9);
      expect(rendered2.result.current.account.karma.downvoteCount).toBe(3);
      expect(rendered2.result.current.account.karma.replyScore).toBe(2);
      expect(rendered2.result.current.account.karma.replyUpvoteCount).toBe(3);
      expect(rendered2.result.current.account.karma.replyDownvoteCount).toBe(1);
      expect(rendered2.result.current.account.karma.postScore).toBe(4);
      expect(rendered2.result.current.account.karma.postUpvoteCount).toBe(6);
      expect(rendered2.result.current.account.karma.postDownvoteCount).toBe(2);
    });

    test(`get all account votes`, async () => {
      expect(rendered.result.current.accountVotes.length).toBe(3);
      expect(rendered.result.current.accountVotes[0].commentCid).toBe("comment cid 1");
      expect(rendered.result.current.accountVotes[1].commentCid).toBe("comment cid 2");
      expect(rendered.result.current.accountVotes[2].commentCid).toBe("comment cid 3");
    });

    test(`account votes are stored to database`, async () => {
      // reset stores to force using the db
      await testUtils.resetStores();

      // render with new store to see if still in database
      const rendered2 = renderHook<any, any>(() => useAccountVotes());
      const waitFor2 = testUtils.createWaitFor(rendered2);

      await waitFor2(() => rendered2.result.current.accountVotes.length);
      expect(rendered2.result.current.accountVotes.length).toBe(3);
      expect(rendered2.result.current.accountVotes[0].commentCid).toBe("comment cid 1");
      expect(rendered2.result.current.accountVotes[1].commentCid).toBe("comment cid 2");
      expect(rendered2.result.current.accountVotes[2].commentCid).toBe("comment cid 3");
    });

    test(`get all comments and votes from different account name`, async () => {
      await act(async () => {
        await rendered.result.current.createAccount();
        await rendered.result.current.setActiveAccount("Account dress 2");
        await rendered.result.current.publishComment({
          ...publishOptions,
          title: "account 2 title 1",
          content: "account 2 content 1",
          communityAddress: "account 2 community address 1",
        });
        await rendered.result.current.publishVote({
          ...publishOptions,
          vote: 1,
          commentCid: "account 2 comment cid 1",
          communityAddress: "account 2 community address 1",
        });
      });
      expect(rendered.result.current.accountComments.length).toBe(1);
      expect(rendered.result.current.accountVotes.length).toBe(1);
      expect(rendered.result.current.accountComments[0].content).toBe("account 2 content 1");
      expect(rendered.result.current.accountVotes[0].commentCid).toBe("account 2 comment cid 1");

      await act(async () => {
        await rendered.result.current.setActiveAccount("Account dress");
      });
      // no comments were added to 'Account dress'
      expect(rendered.result.current.accountComments.length).toBe(3);
      expect(rendered.result.current.accountVotes.length).toBe(3);

      // reset stores to force using the db
      await testUtils.resetStores();

      // render with new store to see if still in database
      const rendered2 = renderHook<any, any>(() => {
        const { accountComments } = useAccountComments({ accountName: "Account dress 2" });
        const { accountVotes } = useAccountVotes({ accountName: "Account dress 2" });
        return { accountComments, accountVotes };
      });
      const waitFor2 = testUtils.createWaitFor(rendered2);

      await waitFor2(() => rendered2.result.current.accountComments.length);
      expect(rendered2.result.current.accountComments.length).toBe(1);
      expect(rendered2.result.current.accountVotes.length).toBe(1);
      expect(rendered2.result.current.accountComments[0].content).toBe("account 2 content 1");
      expect(rendered2.result.current.accountVotes[0].commentCid).toBe("account 2 comment cid 1");
    });

    test(`get account comments in a post`, () => {
      rendered.rerender({ filter: (comment: AccountComment) => comment.postCid === "post cid 1" });
      expect(rendered.result.current.accountComments.length).toBe(1);
      expect(rendered.result.current.accountVotes.length).toBe(0);
      expect(rendered.result.current.accountComments[0].postCid).toBe("post cid 1");
    });

    test(`get account replies to a comment`, () => {
      rendered.rerender({
        filter: (comment: AccountComment) => comment.parentCid === "parent comment cid 1",
      });
      expect(rendered.result.current.accountComments.length).toBe(1);
      expect(rendered.result.current.accountVotes.length).toBe(0);
      expect(rendered.result.current.accountComments[0].parentCid).toBe("parent comment cid 1");
    });

    test(`get account posts in a community`, () => {
      rendered.rerender({
        filter: (comment: AccountComment) =>
          comment.communityAddress === "community address 1" && !comment.parentCid,
      });
      expect(rendered.result.current.accountComments.length).toBe(1);
      expect(rendered.result.current.accountVotes.length).toBe(2);
      expect(rendered.result.current.accountComments[0].parentCid).toBe(undefined);
    });

    test(`get account posts and comments in a community`, () => {
      rendered.rerender({
        filter: (comment: AccountComment) => comment.communityAddress === "community address 1",
      });
      expect(rendered.result.current.accountComments.length).toBe(2);
      expect(rendered.result.current.accountVotes.length).toBe(2);
      expect(rendered.result.current.accountComments[0].parentCid).toBe("parent comment cid 1");
      expect(rendered.result.current.accountComments[1].parentCid).toBe(undefined);
    });

    test(`get all account posts`, () => {
      rendered.rerender({ filter: (comment: AccountComment) => !comment.parentCid });
      expect(rendered.result.current.accountComments.length).toBe(2);
      expect(rendered.result.current.accountVotes.length).toBe(3);
      expect(rendered.result.current.accountComments[0].parentCid).toBe(undefined);
      expect(rendered.result.current.accountComments[1].parentCid).toBe(undefined);
    });

    test("useAccountComments supports indexed query helpers and useAccountComment supports commentCid", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      accountsStore.setState((state: any) => ({
        ...state,
        accountsComments: {
          ...state.accountsComments,
          [accountId]: state.accountsComments[accountId].map((accountComment: any, index: number) =>
            index === 0 ? { ...accountComment, cid: "own-comment-cid" } : accountComment,
          ),
        },
        commentCidsToAccountsComments: {
          ...state.commentCidsToAccountsComments,
          "own-comment-cid": { accountId, accountCommentIndex: 0 },
        },
      }));

      const rendered2 = renderHook<any, any>(() => {
        const recentCommunityComments = useAccountComments({
          communityAddress: "community address 1",
          sortType: "new",
          pageSize: 1,
        });
        const commentByCid = useAccountComments({ commentCid: "own-comment-cid" });
        const indexedComments = useAccountComments({ commentIndices: [1, 0] });
        const parentReplies = useAccountComments({ parentCid: "parent comment cid 1" });
        const accountCommentByCid = useAccountComment({ commentCid: "own-comment-cid" });
        return {
          recentCommunityComments,
          commentByCid,
          indexedComments,
          parentReplies,
          accountCommentByCid,
        };
      });

      await waitFor(
        () =>
          rendered2.result.current.recentCommunityComments.accountComments.length === 1 &&
          rendered2.result.current.commentByCid.accountComments.length === 1 &&
          rendered2.result.current.parentReplies.accountComments.length === 1 &&
          rendered2.result.current.indexedComments.accountComments.length === 2,
      );

      expect(rendered2.result.current.recentCommunityComments.accountComments[0].parentCid).toBe(
        undefined,
      );
      expect(rendered2.result.current.commentByCid.accountComments[0].cid).toBe("own-comment-cid");
      expect(rendered2.result.current.indexedComments.accountComments[0].index).toBe(1);
      expect(rendered2.result.current.indexedComments.accountComments[1].index).toBe(0);
      expect(rendered2.result.current.parentReplies.accountComments[0].parentCid).toBe(
        "parent comment cid 1",
      );
      expect(rendered2.result.current.accountCommentByCid.cid).toBe("own-comment-cid");
      expect(rendered2.result.current.accountCommentByCid.state).toBe("succeeded");
    });

    test("useAccountComments falls back to full scans when indexes are missing", () => {
      const accountId = accountsStore.getState().activeAccountId!;
      accountsStore.setState((state: any) => ({
        ...state,
        accountsCommentsIndexes: {
          ...state.accountsCommentsIndexes,
          [accountId]: { byCommunityAddress: {}, byParentCid: {} },
        },
      }));

      const rendered2 = renderHook<any, any>(() => {
        const communityComments = useAccountComments({ communityAddress: "community address 1" });
        const parentReplies = useAccountComments({ parentCid: "parent comment cid 1" });
        return { communityComments, parentReplies };
      });

      expect(rendered2.result.current.communityComments.accountComments[0].communityAddress).toBe(
        "community address 1",
      );
      expect(rendered2.result.current.parentReplies.accountComments[0].parentCid).toBe(
        "parent comment cid 1",
      );
    });

    test("useAccountComments newerThan and pagination options narrow results", () => {
      const now = Math.floor(Date.now() / 1000);
      const accountId = accountsStore.getState().activeAccountId!;
      accountsStore.setState((state: any) => ({
        ...state,
        accountsComments: {
          ...state.accountsComments,
          [accountId]: state.accountsComments[accountId].map(
            (accountComment: any, index: number) => ({
              ...accountComment,
              timestamp: now - 300 + index * 100,
            }),
          ),
        },
      }));

      const rendered2 = renderHook<any, any>(() =>
        useAccountComments({ newerThan: 150, sortType: "new", page: 0, pageSize: 1 }),
      );

      expect(rendered2.result.current.accountComments).toHaveLength(1);
      expect(rendered2.result.current.accountComments[0].timestamp).toBe(now - 100);
    });

    test("useAccountComments orders by time when merged older comments come after newer ones", () => {
      const now = Math.floor(Date.now() / 1000);
      const accountId = accountsStore.getState().activeAccountId!;
      const accountComments = accountsStore.getState().accountsComments[accountId];
      expect(accountComments.length).toBeGreaterThan(1);
      // like a backup's older comments appended after this device's comments
      accountsStore.setState((state: any) => ({
        ...state,
        accountsComments: {
          ...state.accountsComments,
          [accountId]: accountComments.map((accountComment: any, index: number) => ({
            ...accountComment,
            timestamp: now - index * 100,
          })),
        },
      }));

      const rendered2 = renderHook<any, any>(() => ({
        newest: useAccountComments({ sortType: "new" }),
        oldest: useAccountComments(),
      }));

      const newestTimestamps = rendered2.result.current.newest.accountComments.map(
        ({ timestamp }: any) => timestamp,
      );
      expect(newestTimestamps).toEqual([...newestTimestamps].sort((a, b) => b - a));
      const oldestTimestamps = rendered2.result.current.oldest.accountComments.map(
        ({ timestamp }: any) => timestamp,
      );
      expect(oldestTimestamps).toEqual([...oldestTimestamps].sort((a, b) => a - b));
    });

    test("useAccountComments newerThan Infinity and missing commentCid keep compatibility", () => {
      const rendered2 = renderHook<any, any>(() => {
        const allComments = useAccountComments({ newerThan: Infinity });
        const missingComment = useAccountComments({ commentCid: "missing-own-comment-cid" });
        return { allComments, missingComment };
      });

      expect(rendered2.result.current.allComments.accountComments.length).toBeGreaterThan(0);
      expect(rendered2.result.current.missingComment.accountComments).toEqual([]);
    });

    test("useAccountComments and useAccountVotes keep order alias compatibility", () => {
      const now = Math.floor(Date.now() / 1000);
      const accountId = accountsStore.getState().activeAccountId!;
      accountsStore.setState((state: any) => ({
        ...state,
        accountsComments: {
          ...state.accountsComments,
          [accountId]: state.accountsComments[accountId].map(
            (accountComment: any, index: number) => ({
              ...accountComment,
              timestamp: now - 300 + index * 100,
            }),
          ),
        },
        accountsVotes: {
          ...state.accountsVotes,
          [accountId]: {
            "comment cid 1": {
              ...state.accountsVotes[accountId]["comment cid 1"],
              vote: 1,
              timestamp: now,
            },
            "comment cid 2": {
              ...state.accountsVotes[accountId]["comment cid 2"],
              vote: -1,
              timestamp: now - 100,
            },
            "comment cid 3": {
              ...state.accountsVotes[accountId]["comment cid 3"],
              vote: 1,
              timestamp: now - 200,
            },
          },
        },
      }));

      const rendered2 = renderHook<any, any>(() => {
        const comments = useAccountComments({ order: "desc", page: 0, pageSize: 1 });
        const votes = useAccountVotes({ order: "desc", page: 0, pageSize: 1 });
        return { comments, votes };
      });

      expect(rendered2.result.current.comments.accountComments[0].timestamp).toBe(now - 100);
      expect(rendered2.result.current.votes.accountVotes[0].commentCid).toBe("comment cid 1");
    });

    test("useAccountVotes supports additive filters and pagination", () => {
      const now = Math.floor(Date.now() / 1000);
      const accountId = accountsStore.getState().activeAccountId!;
      accountsStore.setState((state: any) => ({
        ...state,
        accountsVotes: {
          ...state.accountsVotes,
          [accountId]: {
            "comment cid 1": {
              ...state.accountsVotes[accountId]["comment cid 1"],
              vote: 1,
              communityAddress: "community address 1",
              timestamp: now,
            },
            "comment cid 2": {
              ...state.accountsVotes[accountId]["comment cid 2"],
              vote: -1,
              communityAddress: "community address 1",
              timestamp: now - 100,
            },
            "comment cid 3": {
              ...state.accountsVotes[accountId]["comment cid 3"],
              vote: 1,
              communityAddress: "community address 2",
              timestamp: now - 200,
            },
          },
        },
      }));

      const rendered2 = renderHook<any, any>(() =>
        useAccountVotes({
          vote: 1,
          communityAddress: "community address 1",
          newerThan: 50,
          sortType: "new",
          page: 0,
          pageSize: 1,
        }),
      );
      expect(rendered2.result.current.accountVotes).toHaveLength(1);
      expect(rendered2.result.current.accountVotes[0].commentCid).toBe("comment cid 1");

      const rendered3 = renderHook<any, any>(() =>
        useAccountVotes({ sortType: "new", page: 1, pageSize: 1 }),
      );
      expect(rendered3.result.current.accountVotes).toHaveLength(1);
      expect(rendered3.result.current.accountVotes[0].commentCid).toBe("comment cid 2");
    });

    test("useAccountVotes commentCid and newerThan Infinity keep compatibility", () => {
      const rendered2 = renderHook<any, any>(() => {
        const voteByCid = useAccountVotes({ commentCid: "comment cid 1" });
        const allVotes = useAccountVotes({ newerThan: Infinity });
        return { voteByCid, allVotes };
      });

      expect(rendered2.result.current.voteByCid.accountVotes[0].commentCid).toBe("comment cid 1");
      expect(rendered2.result.current.allVotes.accountVotes.length).toBeGreaterThan(0);
    });

    test("useAccountVotes sorts by timestamp before applying sortType and pagination", () => {
      const now = Math.floor(Date.now() / 1000);
      const accountId = accountsStore.getState().activeAccountId!;
      accountsStore.setState((state: any) => ({
        ...state,
        accountsVotes: {
          ...state.accountsVotes,
          [accountId]: {
            "older-cid": {
              ...state.accountsVotes[accountId]["comment cid 1"],
              commentCid: "older-cid",
              vote: 1,
              timestamp: now,
            },
            "middle-cid": {
              ...state.accountsVotes[accountId]["comment cid 2"],
              commentCid: "middle-cid",
              vote: 1,
              timestamp: now - 100,
            },
            "newer-cid": {
              ...state.accountsVotes[accountId]["comment cid 3"],
              commentCid: "newer-cid",
              vote: 1,
              timestamp: now - 200,
            },
          },
        },
      }));

      const rendered2 = renderHook<any, any>(() =>
        useAccountVotes({ sortType: "new", page: 0, pageSize: 1 }),
      );

      expect(rendered2.result.current.accountVotes[0].commentCid).toBe("older-cid");
    });

    test(`get account vote on a specific comment`, () => {
      rendered.rerender({
        filter: (vote: AccountVote) => vote.commentCid === "comment cid 3",
        commentCid: "comment cid 3",
      });
      expect(rendered.result.current.accountComments.length).toBe(0);
      expect(rendered.result.current.accountVotes.length).toBe(1);
      expect(rendered.result.current.accountVotes[0].commentCid).toBe("comment cid 3");
      expect(typeof rendered.result.current.accountVotes[0].timestamp).toBe("number");

      // useAccountVote
      expect(rendered.result.current.accountVote.commentCid).toBe("comment cid 3");
      expect(rendered.result.current.accountVote.vote).toBe(1);
      expect(typeof rendered.result.current.accountVote.timestamp).toBe("number");
    });
  });

  describe("one comment in database", () => {
    let rendered: any, waitFor: any;
    const updatingComments: any = [];
    const commentUpdate = Comment.prototype.update;

    beforeEach(async () => {
      updatingComments.length = 0;
      // mock the comment update to get able to access the comment from test
      Comment.prototype.update = function () {
        updatingComments.push(this);
        return commentUpdate.bind(this)();
      };

      rendered = renderHook<any, any>((props?: any) => {
        const account = useAccount(props);
        const accounts = useAccounts();
        const { accountComments } = useAccountComments(props);
        const {
          notifications,
          markAsRead,
          markAsUnread,
          deleteNotification,
          deleteAllNotifications,
          error,
          errors,
        } = useNotifications(props);
        const { publishComment } = accountsActions;
        return {
          account,
          accounts,
          accountComments,
          notifications,
          markAsRead,
          markAsUnread,
          deleteNotification,
          deleteAllNotifications,
          error,
          errors,
          publishComment,
        };
      });
      waitFor = testUtils.createWaitFor(rendered);

      await waitFor(() => rendered.result.current.account?.name);
      expect(rendered.result.current.account?.name).toBe("Account dress");
      expect(rendered.result.current.notifications).toEqual([]);
      expect(typeof rendered.result.current.markAsRead).toBe("function");
      expect(typeof rendered.result.current.markAsUnread).toBe("function");
      expect(typeof rendered.result.current.deleteNotification).toBe("function");
      expect(typeof rendered.result.current.deleteAllNotifications).toBe("function");
      expect(typeof rendered.result.current.publishComment).toBe("function");

      await act(async () => {
        await rendered.result.current.publishComment({
          title: "title 1",
          content: "content 1",
          parentCid: "parent comment cid 1",
          postCid: "post cid 1",
          communityAddress: "community address 1",
          // @ts-ignore
          onChallenge: (challenge, comment) => comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });
    });

    afterEach(async () => {
      Comment.prototype.update = commentUpdate;
      await testUtils.resetDatabasesAndStores();
    });

    test("get notifications", async () => {
      await waitFor(() => updatingComments.length > 0);
      // we should have published 1 comment and it should be updating at this point
      expect(updatingComments.length).toBe(1);
      const comment = updatingComments[0];
      expect(rendered.result.current.notifications).toEqual([]);
      expect(rendered.result.current.account.unreadNotificationCount).toBe(0);
      expect(rendered.result.current.accounts.accounts[0].unreadNotificationCount).toBe(0);

      act(() => {
        // update the comment with replies to see get notifications
        comment.depth = 0;
        const depth = comment.depth + 1;
        const communityAddress = comment.communityAddress;
        const parentCid = comment.cid;
        comment.replies = {
          pages: {
            topAll: {
              nextCid: undefined,
              comments: [
                { cid: "reply cid 1", timestamp: 1, depth, communityAddress, parentCid },
                { cid: "reply cid 2", timestamp: 2, depth, communityAddress, parentCid },
                { cid: "reply cid 3", timestamp: 3, depth, communityAddress, parentCid },
              ],
            },
          },
        };
        comment.emit("update", comment);
      });

      // wait for notifications, should be sorted by highest/newest timestamp
      await waitFor(() => rendered.result.current.notifications.length > 0);

      expect(rendered.result.current.notifications.length).toBe(3);
      expect(rendered.result.current.notifications[0].cid).toBe("reply cid 3");
      expect(rendered.result.current.notifications[1].cid).toBe("reply cid 2");
      expect(rendered.result.current.notifications[2].cid).toBe("reply cid 1");
      expect(rendered.result.current.notifications[0].markedAsRead).toBe(false);
      expect(rendered.result.current.notifications[1].markedAsRead).toBe(false);
      expect(rendered.result.current.notifications[2].markedAsRead).toBe(false);
      expect(rendered.result.current.account.unreadNotificationCount).toBe(3);
      expect(rendered.result.current.accounts.accounts[0].unreadNotificationCount).toBe(3);

      await act(async () => {
        // mark the notifications as read
        await rendered.result.current.markAsRead();
      });

      // should be marked as read
      await waitFor(() => rendered.result.current.notifications[0].markedAsRead === true);

      expect(rendered.result.current.notifications.length).toBe(3);
      expect(rendered.result.current.notifications[0].cid).toBe("reply cid 3");
      expect(rendered.result.current.notifications[1].cid).toBe("reply cid 2");
      expect(rendered.result.current.notifications[2].cid).toBe("reply cid 1");
      expect(rendered.result.current.notifications[0].markedAsRead).toBe(true);
      expect(rendered.result.current.notifications[1].markedAsRead).toBe(true);
      expect(rendered.result.current.notifications[2].markedAsRead).toBe(true);
      expect(rendered.result.current.account.unreadNotificationCount).toBe(0);
      expect(rendered.result.current.accounts.accounts[0].unreadNotificationCount).toBe(0);

      act(() => {
        // update the comment with one unread reply and one read reply
        comment.depth = 0;
        const depth = comment.depth + 1;
        comment.communityAddress = "blocked community address";
        const communityAddress = comment.communityAddress;
        const parentCid = comment.cid;
        comment.replies = {
          pages: {
            topAll: {
              nextCid: undefined,
              comments: [
                {
                  cid: "reply cid 3",
                  timestamp: 3,
                  depth,
                  communityAddress,
                  parentCid,
                  postCid: "blocked post cid",
                },
                {
                  cid: "reply cid 4",
                  timestamp: 4,
                  depth,
                  communityAddress,
                  parentCid,
                  author: { address: "blocked author address" },
                },
              ],
            },
          },
        };
        comment.emit("update", comment);
      });

      // comment 3 should be marked as read, comment 4 should not
      await waitFor(() => rendered.result.current.notifications.length >= 4);

      expect(rendered.result.current.notifications.length).toBe(4);
      expect(rendered.result.current.notifications[0].cid).toBe("reply cid 4");
      expect(rendered.result.current.notifications[1].cid).toBe("reply cid 3");
      expect(rendered.result.current.notifications[2].cid).toBe("reply cid 2");
      expect(rendered.result.current.notifications[3].cid).toBe("reply cid 1");
      expect(rendered.result.current.notifications[0].markedAsRead).toBe(false);
      expect(rendered.result.current.notifications[1].markedAsRead).toBe(true);
      expect(rendered.result.current.notifications[2].markedAsRead).toBe(true);
      expect(rendered.result.current.notifications[3].markedAsRead).toBe(true);
      expect(rendered.result.current.account.unreadNotificationCount).toBe(1);
      expect(rendered.result.current.accounts.accounts[0].unreadNotificationCount).toBe(1);

      // block addresses
      await act(async () => {
        await accountsActions.blockAddress("blocked community address");
        await accountsActions.blockAddress("blocked author address");
      });
      await waitFor(() => rendered.result.current.notifications.length === 2);
      expect(rendered.result.current.notifications.length).toBe(2);
      expect(rendered.result.current.notifications[0].cid).toBe("reply cid 2");
      expect(rendered.result.current.notifications[1].cid).toBe("reply cid 1");
      expect(rendered.result.current.accounts.accounts[0].unreadNotificationCount).toBe(0);

      // unblock addresses
      await act(async () => {
        await accountsActions.unblockAddress("blocked community address");
        await accountsActions.unblockAddress("blocked author address");
      });
      await waitFor(() => rendered.result.current.notifications.length === 4);
      expect(rendered.result.current.notifications.length).toBe(4);
      expect(rendered.result.current.notifications[0].cid).toBe("reply cid 4");
      expect(rendered.result.current.notifications[1].cid).toBe("reply cid 3");
      expect(rendered.result.current.notifications[2].cid).toBe("reply cid 2");
      expect(rendered.result.current.notifications[3].cid).toBe("reply cid 1");
      expect(rendered.result.current.accounts.accounts[0].unreadNotificationCount).toBe(1);

      // block cids
      await act(async () => {
        await accountsActions.blockCid("blocked post cid");
        await accountsActions.blockCid("reply cid 2");
        await accountsActions.blockCid("reply cid 4");
      });
      await waitFor(() => rendered.result.current.notifications.length === 1);
      expect(rendered.result.current.notifications.length).toBe(1);
      expect(rendered.result.current.notifications[0].cid).toBe("reply cid 1");
      expect(rendered.result.current.accounts.accounts[0].unreadNotificationCount).toBe(0);

      // unblock cids
      await act(async () => {
        await accountsActions.unblockCid("blocked post cid");
        await accountsActions.unblockCid("reply cid 2");
        await accountsActions.unblockCid("reply cid 4");
      });
      await waitFor(() => rendered.result.current.notifications.length === 4);
      expect(rendered.result.current.notifications.length).toBe(4);
      expect(rendered.result.current.notifications[0].cid).toBe("reply cid 4");
      expect(rendered.result.current.notifications[1].cid).toBe("reply cid 3");
      expect(rendered.result.current.notifications[2].cid).toBe("reply cid 2");
      expect(rendered.result.current.notifications[3].cid).toBe("reply cid 1");
      expect(rendered.result.current.accounts.accounts[0].unreadNotificationCount).toBe(1);

      // reset stores to force using the db
      await testUtils.resetStores();

      // check to see if in database after refreshing with a new store
      const rendered2 = renderHook<any, any>(() => useNotifications());
      const waitFor2 = testUtils.createWaitFor(rendered2);
      await waitFor2(() => rendered2.result.current.notifications.length >= 4);

      expect(rendered2.result.current.notifications.length).toBe(4);
      expect(rendered2.result.current.notifications[0].cid).toBe("reply cid 4");
      expect(rendered2.result.current.notifications[1].cid).toBe("reply cid 3");
      expect(rendered2.result.current.notifications[2].cid).toBe("reply cid 2");
      expect(rendered2.result.current.notifications[3].cid).toBe("reply cid 1");
      expect(rendered2.result.current.notifications[0].markedAsRead).toBe(false);
      expect(rendered2.result.current.notifications[1].markedAsRead).toBe(true);
      expect(rendered2.result.current.notifications[2].markedAsRead).toBe(true);
      expect(rendered2.result.current.notifications[3].markedAsRead).toBe(true);
    });

    test("individual read, unread, single delete, and deleteAllNotifications persist across reload and refresh without deleting protocol comments", async () => {
      await waitFor(() => updatingComments.length > 0);
      const comment = updatingComments[0];
      const depth = 1;
      const communityAddress = comment.communityAddress;
      const parentCid = comment.cid;
      const reply1 = { cid: "reply cid 1", timestamp: 1, depth, communityAddress, parentCid };
      const reply2 = { cid: "reply cid 2", timestamp: 2, depth, communityAddress, parentCid };
      const reply3 = { cid: "reply cid 3", timestamp: 3, depth, communityAddress, parentCid };

      // seed commentsStore to verify notification removal never mutates protocol comments
      commentsStore.setState((state) => ({
        comments: {
          ...state.comments,
          [reply1.cid]: { ...reply1, content: "protocol reply 1" },
          [reply2.cid]: { ...reply2, content: "protocol reply 2" },
          [reply3.cid]: { ...reply3, content: "protocol reply 3" },
        },
      }));

      const emitReplies = (targetComment: any, replies: any[]) => {
        targetComment.depth = 0;
        targetComment.replies = {
          pages: {
            topAll: {
              nextCid: undefined,
              comments: replies,
            },
          },
        };
        targetComment.emit("update", targetComment);
      };

      act(() => {
        emitReplies(comment, [reply1, reply2, reply3]);
      });

      await waitFor(() => rendered.result.current.notifications.length === 3);
      expect(rendered.result.current.account.unreadNotificationCount).toBe(3);
      expect(rendered.result.current.accounts.accounts[0].unreadNotificationCount).toBe(3);

      // mark a single notification read by object, leaving the other two unread
      await act(async () => {
        await rendered.result.current.markAsRead(rendered.result.current.notifications[0]);
      });
      await waitFor(() => rendered.result.current.notifications[0].markedAsRead === true);
      expect(
        rendered.result.current.notifications.map((n: any) => [n.cid, n.markedAsRead]),
      ).toEqual([
        ["reply cid 3", true],
        ["reply cid 2", false],
        ["reply cid 1", false],
      ]);
      expect(rendered.result.current.account.unreadNotificationCount).toBe(2);
      expect(rendered.result.current.accounts.accounts[0].unreadNotificationCount).toBe(2);

      // mark a single notification read by cid string
      await act(async () => {
        await rendered.result.current.markAsRead("reply cid 1");
      });
      expect(
        rendered.result.current.notifications.map((n: any) => [n.cid, n.markedAsRead]),
      ).toEqual([
        ["reply cid 3", true],
        ["reply cid 2", false],
        ["reply cid 1", true],
      ]);
      expect(rendered.result.current.account.unreadNotificationCount).toBe(1);

      // mark a single read notification back to unread (by object and by cid)
      await act(async () => {
        await rendered.result.current.markAsUnread(rendered.result.current.notifications[0]);
      });
      expect(
        rendered.result.current.notifications.map((n: any) => [n.cid, n.markedAsRead]),
      ).toEqual([
        ["reply cid 3", false],
        ["reply cid 2", false],
        ["reply cid 1", true],
      ]);
      expect(rendered.result.current.account.unreadNotificationCount).toBe(2);
      expect(rendered.result.current.accounts.accounts[0].unreadNotificationCount).toBe(2);

      // passing a genuine React SyntheticEvent or native Event (even with a cid property) to
      // markAsRead marks all unread notifications read, whereas an arbitrary object with target
      // and preventDefault is rejected as an invalid notification target
      await act(async () => {
        await rendered.result.current.markAsRead({
          preventDefault: () => {},
          target: {},
        } as any);
      });
      expect(rendered.result.current.errors.length).toBe(1);
      expect(rendered.result.current.account.unreadNotificationCount).toBe(2);

      const customEventWithCid = new Event("click") as Event & { cid?: string };
      customEventWithCid.cid = "reply cid 3";
      await act(async () => {
        await rendered.result.current.markAsRead(customEventWithCid as any);
      });
      expect(
        rendered.result.current.notifications.map((n: any) => [n.cid, n.markedAsRead]),
      ).toEqual([
        ["reply cid 3", true],
        ["reply cid 2", true],
        ["reply cid 1", true],
      ]);
      expect(rendered.result.current.account.unreadNotificationCount).toBe(0);

      await act(async () => {
        await rendered.result.current.markAsUnread("reply cid 3");
        await rendered.result.current.markAsUnread("reply cid 2");
      });
      expect(rendered.result.current.account.unreadNotificationCount).toBe(2);

      // cross-realm native Event (e.g. iframe click) also preserves bulk markAsRead
      const crossRealmEvent = {
        [Symbol.toStringTag]: "MouseEvent",
        type: "click",
        isTrusted: true,
        preventDefault: () => {},
      };
      await act(async () => {
        await rendered.result.current.markAsRead(crossRealmEvent as any);
      });
      expect(rendered.result.current.account.unreadNotificationCount).toBe(0);

      await act(async () => {
        await rendered.result.current.markAsUnread("reply cid 3");
        await rendered.result.current.markAsUnread("reply cid 2");
      });
      expect(rendered.result.current.account.unreadNotificationCount).toBe(2);

      await act(async () => {
        await rendered.result.current.markAsRead({
          preventDefault: () => {},
          stopPropagation: () => {},
          isDefaultPrevented: () => false,
          isPropagationStopped: () => false,
          nativeEvent: new Event("click"),
          target: {},
        });
      });
      expect(
        rendered.result.current.notifications.map((n: any) => [n.cid, n.markedAsRead]),
      ).toEqual([
        ["reply cid 3", true],
        ["reply cid 2", true],
        ["reply cid 1", true],
      ]);
      expect(rendered.result.current.account.unreadNotificationCount).toBe(0);

      // mark reply 2 unread by cid string, then delete reply 3 (read) by object and reply 2 (unread) by cid
      await act(async () => {
        await rendered.result.current.markAsUnread("reply cid 2");
      });
      expect(rendered.result.current.account.unreadNotificationCount).toBe(1);

      // invalid targets record errors without modifying notification state
      await act(async () => {
        await rendered.result.current.markAsRead({} as any);
        await rendered.result.current.markAsRead("" as any);
        await rendered.result.current.markAsUnread(undefined as any);
        await rendered.result.current.deleteNotification({ cid: 123 } as any);
      });
      expect(rendered.result.current.errors.length).toBe(5);
      expect(rendered.result.current.notifications.length).toBe(3);

      // delete reply 3 (read) and reply 2 (unread)
      await act(async () => {
        await rendered.result.current.deleteNotification(rendered.result.current.notifications[0]);
      });
      expect(rendered.result.current.notifications.map((n: any) => n.cid)).toEqual([
        "reply cid 2",
        "reply cid 1",
      ]);
      expect(rendered.result.current.account.unreadNotificationCount).toBe(1);

      await act(async () => {
        await rendered.result.current.deleteNotification("reply cid 2");
      });
      expect(
        rendered.result.current.notifications.map((n: any) => [n.cid, n.markedAsRead]),
      ).toEqual([["reply cid 1", true]]);
      expect(rendered.result.current.account.unreadNotificationCount).toBe(0);
      expect(rendered.result.current.accounts.accounts[0].unreadNotificationCount).toBe(0);

      // mark remaining reply 1 unread so we verify unread state + deletions both survive reload and refresh
      await act(async () => {
        await rendered.result.current.markAsUnread("reply cid 1");
      });
      expect(rendered.result.current.account.unreadNotificationCount).toBe(1);

      // protocol comments and own account comments remain untouched
      expect(rendered.result.current.accountComments.length).toBe(1);
      expect(commentsStore.getState().comments[reply2.cid]?.deleted).toBeUndefined();
      expect(commentsStore.getState().comments[reply3.cid]?.deleted).toBeUndefined();
      expect(commentsStore.getState().comments[reply2.cid]?.content).toBe("protocol reply 2");
      expect(commentsStore.getState().comments[reply3.cid]?.content).toBe("protocol reply 3");

      // reload stores from IndexedDB and verify deleted notifications stay gone and unread state persists
      updatingComments.length = 0;
      await testUtils.resetStores();

      const renderedReloaded = renderHook<any, any>(() => {
        const account = useAccount();
        const notificationsResult = useNotifications();
        return { account, ...notificationsResult };
      });
      const waitForReloaded = testUtils.createWaitFor(renderedReloaded);
      await waitForReloaded(() => renderedReloaded.result.current.notifications.length === 1);
      expect(
        renderedReloaded.result.current.notifications.map((n: any) => [n.cid, n.markedAsRead]),
      ).toEqual([["reply cid 1", false]]);
      expect(renderedReloaded.result.current.account.unreadNotificationCount).toBe(1);

      // refresh the parent comment with the old deleted replies plus a brand-new reply 4
      await waitForReloaded(() => updatingComments.length > 0);
      const reloadedComment = updatingComments[0];
      const reply4 = { cid: "reply cid 4", timestamp: 4, depth, communityAddress, parentCid };
      act(() => {
        emitReplies(reloadedComment, [reply1, reply2, reply3, reply4]);
      });

      await waitForReloaded(() => renderedReloaded.result.current.notifications.length === 2);
      expect(
        renderedReloaded.result.current.notifications.map((n: any) => [n.cid, n.markedAsRead]),
      ).toEqual([
        ["reply cid 4", false],
        ["reply cid 1", false],
      ]);
      expect(renderedReloaded.result.current.account.unreadNotificationCount).toBe(2);

      // deleteAllNotifications removes all notifications for this account only
      await act(async () => {
        await accountsActions.createAccount("Account 2");
      });
      const account2Id = accountsStore.getState().accountNamesToAccountIds["Account 2"];
      accountsStore.setState((state) => ({
        accountsCommentsReplies: {
          ...state.accountsCommentsReplies,
          [account2Id]: {
            "other-reply": {
              cid: "other-reply",
              timestamp: 10,
              communityAddress,
              parentCid: "other-parent",
              markedAsRead: false,
            },
          },
        },
      }));

      await act(async () => {
        await renderedReloaded.result.current.deleteAllNotifications();
      });
      expect(renderedReloaded.result.current.notifications).toEqual([]);
      expect(renderedReloaded.result.current.account.unreadNotificationCount).toBe(0);
      expect(
        accountsStore.getState().accountsCommentsReplies[account2Id]["other-reply"],
      ).toBeDefined();

      // reload again and refresh with all old replies plus reply 5: only reply 5 should appear
      updatingComments.length = 0;
      await testUtils.resetStores();

      const renderedAfterDeleteAll = renderHook<any, any>(() => {
        const account = useAccount();
        const notificationsResult = useNotifications();
        return { account, ...notificationsResult };
      });
      const waitForAfterDeleteAll = testUtils.createWaitFor(renderedAfterDeleteAll);
      await waitForAfterDeleteAll(() => renderedAfterDeleteAll.result.current.account?.name);
      expect(renderedAfterDeleteAll.result.current.notifications).toEqual([]);
      expect(renderedAfterDeleteAll.result.current.account.unreadNotificationCount).toBe(0);

      await waitForAfterDeleteAll(() => updatingComments.length > 0);
      const reply5 = { cid: "reply cid 5", timestamp: 5, depth, communityAddress, parentCid };
      act(() => {
        emitReplies(updatingComments[0], [reply1, reply2, reply3, reply4, reply5]);
      });

      await waitForAfterDeleteAll(
        () => renderedAfterDeleteAll.result.current.notifications.length === 1,
      );
      expect(
        renderedAfterDeleteAll.result.current.notifications.map((n: any) => [
          n.cid,
          n.markedAsRead,
        ]),
      ).toEqual([["reply cid 5", false]]);
      expect(renderedAfterDeleteAll.result.current.account.unreadNotificationCount).toBe(1);
    });

    test("useNotifications scopes errors per account and still calls the original onError after account switch", async () => {
      await act(async () => {
        await accountsActions.createAccount("Account B");
      });
      const accountAName = rendered.result.current.account.name;
      const onErrorA = vi.fn();
      const onErrorB = vi.fn();

      const scoped = renderHook<any, any>(
        (props: { accountName: string; onError: (error: Error) => void }) =>
          useNotifications(props),
        { initialProps: { accountName: accountAName, onError: onErrorA } },
      );
      const waitForScoped = testUtils.createWaitFor(scoped);
      await waitForScoped(() => scoped.result.current.state === "succeeded");

      const accountAId = accountsStore.getState().accountNamesToAccountIds[accountAName];
      accountsStore.setState((state) => ({
        accountsCommentsReplies: {
          ...state.accountsCommentsReplies,
          [accountAId]: {
            "reply-fail-scoped": {
              cid: "reply-fail-scoped",
              timestamp: 1,
              markedAsRead: false,
            },
          },
        },
      }));

      let rejectDelete: ((error: Error) => void) | undefined;
      const deleteSpy = vi
        .spyOn(accountsStore.getState().accountsActionsInternal, "deleteNotification")
        .mockImplementationOnce(
          () =>
            new Promise<void>((_resolve, reject) => {
              rejectDelete = reject;
            }),
        );

      try {
        const pendingDelete = scoped.result.current.deleteNotification("reply-fail-scoped");
        // switch hook to Account B before Account A's action fails
        act(() => {
          scoped.rerender({ accountName: "Account B", onError: onErrorB });
        });
        await waitForScoped(() => scoped.result.current.state === "succeeded");

        await act(async () => {
          rejectDelete?.(Error("account A failure"));
          await pendingDelete;
        });

        expect(onErrorA).toHaveBeenCalledTimes(1);
        expect(onErrorB).not.toHaveBeenCalled();
        expect(scoped.result.current.errors).toEqual([]);
        expect(scoped.result.current.error).toBeUndefined();

        // switching back to Account A shows Account A's recorded error
        act(() => {
          scoped.rerender({ accountName: accountAName, onError: onErrorA });
        });
        expect(scoped.result.current.errors.length).toBe(1);
        expect(scoped.result.current.error?.message).toBe("account A failure");
      } finally {
        deleteSpy.mockRestore();
      }
    });

    test("old moderation objects cannot change a later removal with the same CID", async () => {
      await waitFor(() => updatingComments.length > 0);
      const comment = updatingComments[0];
      comment.updating = false;
      const start = comment.updatedAt ?? 0;
      const update = comment.listeners("update")[0];
      const setRemoved = async (removed: boolean, updatedAt: number) =>
        act(async () => update(Object.assign(comment, { removed, updatedAt })));
      await setRemoved(true, start + 10);
      const old = rendered.result.current.notifications[0];
      expect(old.timestamp).toBe(start + 10);
      await setRemoved(false, start + 15);
      await setRemoved(true, start + 20);
      expect(rendered.result.current.notifications[0].timestamp).toBe(start + 20);
      await act(async () => rendered.result.current.markAsRead(old));
      expect(rendered.result.current.notifications[0]).toMatchObject({
        timestamp: start + 20,
        markedAsRead: false,
      });
      await act(async () => rendered.result.current.deleteNotification(old));
      expect(rendered.result.current.notifications).toHaveLength(1);
      expect(rendered.result.current.errors).toEqual([]);
    });

    test("moderation notifications when mods approve and later remove a pending comment", async () => {
      await waitFor(() => updatingComments.length > 0);
      const comment = updatingComments[0];
      comment.updating = false;
      const start = comment.updatedAt ?? 0;
      const accountId = rendered.result.current.account.id;
      const getStoredComment = () => accountsStore.getState().accountsComments[accountId][0];

      // the community sent the comment to its mod queue
      act(() => {
        comment.pendingApproval = true;
        comment.emit("update", comment);
      });
      await waitFor(() => getStoredComment().pendingApproval === true);
      expect(rendered.result.current.notifications).toEqual([]);

      // a mod approved it
      act(() => {
        comment.pendingApproval = false;
        comment.approved = true;
        comment.updatedAt = start + 100;
        comment.emit("update", comment);
      });
      await waitFor(() => rendered.result.current.notifications.length === 1);
      const approvedNotification = rendered.result.current.notifications[0];
      expect(approvedNotification.type).toBe("commentApproved");
      expect(approvedNotification.cid).toBe(comment.cid);
      expect(approvedNotification.communityAddress).toBe("community address 1");
      expect(approvedNotification.timestamp).toBe(start + 100);
      expect(approvedNotification.markedAsRead).toBe(false);
      expect(approvedNotification.comment.title).toBe("title 1");
      expect(rendered.result.current.account.unreadNotificationCount).toBe(1);
      expect(rendered.result.current.accounts.accounts[0].unreadNotificationCount).toBe(1);

      // later updates to the comment show in the notification's comment, without a new notification
      act(() => {
        comment.replyCount = 3;
        comment.updatedAt = start + 150;
        comment.emit("update", comment);
      });
      await waitFor(() => getStoredComment().replyCount === 3);
      await waitFor(() => rendered.result.current.notifications[0].comment.replyCount === 3);
      expect(rendered.result.current.notifications[0].comment.replyCount).toBe(3);
      expect(rendered.result.current.notifications.length).toBe(1);
      expect(rendered.result.current.notifications[0].timestamp).toBe(start + 100);

      // a mod removed it later
      act(() => {
        comment.removed = true;
        comment.reason = "rule 2";
        comment.updatedAt = start + 200;
        comment.emit("update", comment);
      });
      await waitFor(() => rendered.result.current.notifications.length === 2);
      const removedNotification = rendered.result.current.notifications[0];
      expect(removedNotification.type).toBe("commentRemoved");
      expect(removedNotification.reason).toBe("rule 2");
      expect(rendered.result.current.account.unreadNotificationCount).toBe(2);

      // per-notification actions take the notification object
      await act(async () => {
        await rendered.result.current.markAsRead(removedNotification);
      });
      await waitFor(() => rendered.result.current.notifications[0].markedAsRead === true);
      expect(rendered.result.current.notifications[1].markedAsRead).toBe(false);
      expect(rendered.result.current.account.unreadNotificationCount).toBe(1);

      await act(async () => {
        await rendered.result.current.deleteNotification(approvedNotification);
      });
      await waitFor(() => rendered.result.current.notifications.length === 1);
      expect(rendered.result.current.notifications[0].type).toBe("commentRemoved");
      expect(rendered.result.current.account.unreadNotificationCount).toBe(0);
      expect(rendered.result.current.errors).toEqual([]);

      // reset stores to force using the db
      await testUtils.resetStores();
      const rendered2 = renderHook<any, any>(() => useNotifications());
      const waitFor2 = testUtils.createWaitFor(rendered2);
      await waitFor2(() => rendered2.result.current.notifications.length === 1);
      expect(rendered2.result.current.notifications[0].type).toBe("commentRemoved");
      expect(rendered2.result.current.notifications[0].markedAsRead).toBe(true);
    });
  });

  // roles tests depend on race conditions as part of the test
  // so not possible to make them deterministic, add a retry
  // the hooks don't have the race condition, only the tests do
  describe("useAccountCommunities", { retry: 20 }, () => {
    test("useAccountCommunities returns initializing when no account", () => {
      const rendered = renderHook(() =>
        useAccountCommunities({ accountName: "NonExistentAccount" }),
      );
      expect(rendered.result.current.state).toBe("initializing");
    });

    test("useAccountCommunities with account that has no communities", async () => {
      const rendered = renderHook(() => {
        const account = useAccount();
        const { setAccount } = accountsActions;
        const { accountCommunities, state } = useAccountCommunities();
        return { account, setAccount, accountCommunities, state };
      });
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.account.name);
      const { account, setAccount } = rendered.result.current;
      await act(async () => {
        await setAccount({ ...account, communities: {} });
      });
      await waitFor(() => rendered.result.current.accountCommunities !== undefined);
      expect(rendered.result.current.state).toBe("succeeded");
    });

    test("useAccountCommunities keeps owner communities scoped to the requested account", async () => {
      await act(async () => {
        await accountsActions.createAccount("Account dress 2");
        await accountsActions.setActiveAccount("Account dress");
      });

      const state = accountsStore.getState();
      const activeAccount = state.accounts[state.activeAccountId];
      const account2 = state.accounts[state.accountNamesToAccountIds["Account dress 2"]];

      Object.defineProperty(activeAccount.pkc, "communities", {
        configurable: true,
        get: () => ["active owner community"],
      });
      Object.defineProperty(account2.pkc, "communities", {
        configurable: true,
        get: () => ["account 2 owner community"],
      });

      try {
        const rendered = renderHook<any, any>(() =>
          useAccountCommunities({ accountName: "Account dress 2" }),
        );
        const waitFor = testUtils.createWaitFor(rendered, { timeout: 4000 });

        await waitFor(
          () =>
            rendered.result.current.accountCommunities["account 2 owner community"]?.role?.role ===
            "owner",
        );
        expect(
          rendered.result.current.accountCommunities["account 2 owner community"]?.role?.role,
        ).toBe("owner");
        expect(
          rendered.result.current.accountCommunities["active owner community"],
        ).toBeUndefined();
      } finally {
        delete (activeAccount.pkc as any).communities;
        delete (account2.pkc as any).communities;
      }
    });

    describe("with setup", () => {
      beforeAll(() => {
        testUtils.silenceWaitForWarning = true;
      });
      afterAll(() => {
        testUtils.silenceWaitForWarning = false;
      });
      afterEach(async () => {
        rendered?.unmount();
        await testUtils.resetDatabasesAndStores();
      });

      let rendered: any;
      let waitFor: Function;

      beforeEach(async () => {
        rendered = renderHook<any, { onlyIfCached?: boolean }>((options) => {
          const { accountCommunities, state, error, errors } = useAccountCommunities(options);
          const account = useAccount();
          const { setAccount } = accountsActions;
          return { accountCommunities, state, error, errors, setAccount, account };
        });
        waitFor = testUtils.createWaitFor(rendered);

        await waitFor(() => rendered.result.current.account.name);
        const { account, setAccount } = rendered.result.current;
        const role = { role: "moderator" };
        const communities = { "community address 1": { role } };
        await act(async () => {
          await setAccount({ ...account, communities });
        });
      });

      test("returns owner communities", async () => {
        await waitFor(() => rendered.result.current.accountCommunities["list community address 1"]);
        expect(
          rendered.result.current.accountCommunities["list community address 1"].role.role,
        ).toBe("owner");
        expect(
          rendered.result.current.accountCommunities["list community address 2"].role.role,
        ).toBe("owner");
      });

      test("not yet fetched accounts communities have address", async () => {
        await waitFor(() => rendered.result.current.accountCommunities["list community address 1"]);
        expect(rendered.result.current.accountCommunities["list community address 1"].address).toBe(
          "list community address 1",
        );
        expect(rendered.result.current.accountCommunities["list community address 2"].address).toBe(
          "list community address 2",
        );
      });

      test("returns moderator communities after setting them", async () => {
        await waitFor(
          () =>
            rendered.result.current.accountCommunities["community address 1"].role.role ===
            "moderator",
        );
        expect(rendered.result.current.accountCommunities["community address 1"].role.role).toBe(
          "moderator",
        );
        await waitFor(() => rendered.result.current.accountCommunities["list community address 1"]);
        expect(
          rendered.result.current.accountCommunities["list community address 1"].role.role,
        ).toBe("owner");
        expect(
          rendered.result.current.accountCommunities["list community address 2"].role.role,
        ).toBe("owner");
      });

      test("keeps each account community under its stored spelling", async () => {
        const { account, setAccount } = rendered.result.current;
        const role = { role: "moderator" };
        await act(async () => {
          await setAccount({
            ...account,
            communities: {
              "music-posting.eth": { role },
              "music-posting.bso": { role },
            },
          });
        });

        await waitFor(() => rendered.result.current.accountCommunities["music-posting.bso"]);
        const accountCommunityKeys = Object.keys(rendered.result.current.accountCommunities);
        expect(accountCommunityKeys).toContain("music-posting.bso");
        expect(accountCommunityKeys).toContain("music-posting.eth");
        expect(rendered.result.current.accountCommunities["music-posting.eth"].address).toBe(
          "music-posting.eth",
        );
        expect(rendered.result.current.accountCommunities["music-posting.bso"].address).toBe(
          "music-posting.bso",
        );
      });

      test("remove community role to account.communities[communityAddress].role after encountering it removed a community", async () => {
        await waitFor(() => rendered.result.current.accountCommunities["community address 1"]);
        expect(rendered.result.current.accountCommunities["community address 1"].role.role).toBe(
          "moderator",
        );
        // community address 1 doesn't have account.author.address as role, so it gets removed from accountCommunities
        // after a render
        await waitFor(() => !rendered.result.current.accountCommunities["community address 1"]);
        expect(rendered.result.current.accountCommunities["community address 1"]).toBe(undefined);
      });

      test("useAccountCommunities reflects in-flight community fetches", async () => {
        await waitFor(() => rendered.result.current.accountCommunities["community address 1"]);
        const { account, setAccount } = rendered.result.current;
        rendered.rerender({ onlyIfCached: true });

        await act(async () => {
          await setAccount({
            ...account,
            communities: {
              ...account.communities,
              "slow community address": { role: { role: "moderator" } },
            },
          });
        });

        await waitFor(
          () =>
            rendered.result.current.accountCommunities["slow community address"] &&
            rendered.result.current.state === "fetching-ipns",
        );
        expect(rendered.result.current.state).toBe("fetching-ipns");
      });

      test("useAccountCommunities propagates failed community fetches", async () => {
        await waitFor(() => rendered.result.current.accountCommunities["community address 1"]);
        const { account, setAccount } = rendered.result.current;
        rendered.rerender({ onlyIfCached: true });

        await act(async () => {
          await setAccount({
            ...account,
            communities: {
              ...account.communities,
              "failing community address": { role: { role: "moderator" } },
            },
          });
          communitiesStore.setState((state: any) => ({
            errors: {
              ...state.errors,
              "failing community address": [new Error("community fetch failed")],
            },
          }));
        });

        await waitFor(() => rendered.result.current.state === "failed");
        expect(rendered.result.current.state).toBe("failed");
        expect(rendered.result.current.error?.message).toBe("community fetch failed");
        expect(rendered.result.current.errors.map((error: Error) => error.message)).toContain(
          "community fetch failed",
        );
      });
    });

    test("add community role to account.communities[communityAddress].role after encountering it in a community", async () => {
      // don't use the same setup or test doesnt work

      // mock the roles on a new community
      const state = accountsStore.getState();
      const moderatorPublicKey = state.accounts[state.activeAccountId!].signer.address;
      const moderatingCommunityAddress = "moderating community address";
      const rolesToGet = Community.prototype.rolesToGet;
      Community.prototype.rolesToGet = () => ({
        [moderatorPublicKey]: { role: "moderator" },
      });

      const rendered = renderHook<any, any>((communityAddress) => {
        const { accountCommunities } = useAccountCommunities();
        const account = useAccount();
        const { setAccount } = accountsActions;
        const community = useCommunity({ community: toCommunity(communityAddress) });
        return { accountCommunities, setAccount, account };
      });
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.account);

      // change author address
      await act(async () => {
        await rendered.result.current.setAccount({
          ...rendered.result.current.account,
          author: { ...rendered.result.current.account.author, name: "moderator.bso" },
        });
      });
      await waitFor(() => rendered.result.current.account.author.name === "moderator.bso");
      // account communities are not yet added, will be added after we fetch the sub
      expect(rendered.result.current.accountCommunities[moderatingCommunityAddress]).toBe(
        undefined,
      );
      expect(rendered.result.current.account.communities[moderatingCommunityAddress]).toBe(
        undefined,
      );

      // fetch the moderating community from the moderator account
      rendered.rerender(moderatingCommunityAddress);
      await waitFor(() => rendered.result.current.accountCommunities[moderatingCommunityAddress]);
      expect(rendered.result.current.accountCommunities[moderatingCommunityAddress].role.role).toBe(
        "moderator",
      );
      await waitFor(() => rendered.result.current.account.communities[moderatingCommunityAddress]);
      expect(
        rendered.result.current.account.communities[moderatingCommunityAddress].role.role,
      ).toBe("moderator");

      // unmock the roles
      Community.prototype.rolesToGet = rolesToGet;
    });
  });

  describe("create owner community", () => {
    let rendered: any;
    let waitFor: Function;

    beforeAll(() => {
      resetPkcJsMock();
    });

    beforeEach(async () => {
      rendered = renderHook<any, any>((communityAddress?: string) => {
        const account = useAccount();
        const { accountCommunities } = useAccountCommunities();
        const community = useCommunity({ community: toCommunity(communityAddress) });
        return { account, community, accountCommunities, ...accountsActions };
      });
      waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.account);
    });

    afterEach(() => {
      resetPkcJsMock();
    });

    test("create owner community and edit it", async () => {
      const createdCommunityAddress = "created community address";
      let community: any;
      await act(async () => {
        community = await rendered.result.current.createCommunity();
      });
      expect(community?.address).toBe(createdCommunityAddress);

      // wait for community to be added to account communities (optional chaining for React 19 batching)
      await waitFor(
        () =>
          rendered.result.current.accountCommunities[createdCommunityAddress]?.role?.role ===
          "owner",
      );
      await act(async () => {});
      expect(rendered.result.current.accountCommunities[createdCommunityAddress]?.role?.role).toBe(
        "owner",
      );

      // can useCommunity
      rendered.rerender(createdCommunityAddress);
      await waitFor(() => rendered.result.current.community);
      expect(rendered.result.current.community.address).toBe(createdCommunityAddress);
      // TODO: figure out why next line unreliable in CI
      // expect(rendered.result.current.community.title).toBe(undefined)

      // publishCommunityEdit
      const editedTitle = "edited title";
      const onChallenge = vi.fn();
      const onChallengeVerification = vi.fn();
      await act(async () => {
        await rendered.result.current.publishCommunityEdit(createdCommunityAddress, {
          title: editedTitle,
          onChallenge,
          onChallengeVerification,
        });
      });

      // onChallengeVerification should be called with success even if the sub is edited locally
      await waitFor(() => onChallengeVerification.mock.calls.length === 1);
      expect(onChallengeVerification).toBeCalledTimes(1);
      expect(onChallengeVerification.mock.calls[0][0].challengeSuccess).toBe(true);

      // useCommunity is edited
      await waitFor(() => rendered.result.current.community.title === editedTitle);
      expect(rendered.result.current.community.address).toBe(createdCommunityAddress);
      expect(rendered.result.current.community.title).toBe(editedTitle);

      // edit address
      const editedAddress = "edited.bso";
      await act(async () => {
        await rendered.result.current.publishCommunityEdit(createdCommunityAddress, {
          address: editedAddress,
          title: editedTitle,
          onChallenge,
          onChallengeVerification,
        });
      });

      // useCommunity(previousAddress) address is edited
      await waitFor(() => rendered.result.current.community.address === editedAddress);
      expect(rendered.result.current.community.address).toBe(editedAddress);
      expect(rendered.result.current.community.title).toBe(editedTitle);

      // useCommunity(currentAddress) address is edited
      rendered.rerender("doesnt exist");
      await waitFor(() => rendered.result.current.community.address === "doesnt exist");
      expect(rendered.result.current.community.address).toBe("doesnt exist");
      rendered.rerender(editedAddress);
      await waitFor(() => rendered.result.current.community.address === editedAddress);
      expect(rendered.result.current.community.address).toBe(editedAddress);
      expect(rendered.result.current.community.title).toBe(editedTitle);
    });

    test("create owner community and delete it", async () => {
      const createdCommunityAddress = "created community address";
      let community: any;
      await act(async () => {
        community = await rendered.result.current.createCommunity();
      });
      expect(community?.address).toBe(createdCommunityAddress);

      // can useCommunity
      rendered.rerender(createdCommunityAddress);
      await waitFor(() => rendered.result.current.community);
      expect(rendered.result.current.community.address).toBe(createdCommunityAddress);
      expect(rendered.result.current.community.title).toBe(undefined);

      // delete it
      await act(async () => {
        await rendered.result.current.deleteCommunity(createdCommunityAddress);
      });

      // useCommunity is edited
      await waitFor(() => rendered.result.current.community.address === undefined);
      expect(rendered.result.current.community.address).toBe(undefined);
    });

    test("deleted community is removed from useAccountCommunities and stays removed after reload", async () => {
      const createdCommunityAddress = "created community address";
      const otherCommunityAddress = "moderating community address";
      // every community the account fetches gives it a moderator role
      const role = { role: "moderator" };
      const authorAddress = rendered.result.current.account.signer.address;
      const rolesToGet = Community.prototype.rolesToGet;
      Community.prototype.rolesToGet = () => ({ [authorAddress]: role });
      try {
        await act(async () => {
          await rendered.result.current.createCommunity();
        });
        rendered.rerender(otherCommunityAddress);
        // both roles are stored in account.communities
        await waitFor(
          () =>
            rendered.result.current.account.communities[createdCommunityAddress]?.role &&
            rendered.result.current.account.communities[otherCommunityAddress]?.role &&
            rendered.result.current.accountCommunities[createdCommunityAddress]?.role?.role ===
              "owner",
        );
        expect(rendered.result.current.account.communities[createdCommunityAddress].role).toEqual(
          role,
        );
        expect(
          rendered.result.current.accountCommunities[createdCommunityAddress]?.role?.role,
        ).toBe("owner");

        await act(async () => {
          await rendered.result.current.deleteCommunity(createdCommunityAddress);
        });
        expect(rendered.result.current.account.communities[createdCommunityAddress]).toBe(
          undefined,
        );
        await waitFor(
          () => rendered.result.current.accountCommunities[createdCommunityAddress] === undefined,
        );
        expect(rendered.result.current.accountCommunities[createdCommunityAddress]).toBe(undefined);
        expect(rendered.result.current.account.communities[createdCommunityAddress]).toBe(
          undefined,
        );
        expect(rendered.result.current.accountCommunities[otherCommunityAddress].role).toEqual(
          role,
        );

        // render again with new context and store
        await testUtils.resetStores();
        rendered = renderHook<any, any>(() => {
          const account = useAccount();
          const { accountCommunities } = useAccountCommunities();
          return { account, accountCommunities };
        });
        waitFor = testUtils.createWaitFor(rendered);
        await waitFor(
          () => rendered.result.current.accountCommunities[otherCommunityAddress]?.role,
        );
        expect(rendered.result.current.accountCommunities[otherCommunityAddress].role).toEqual(
          role,
        );
        expect(rendered.result.current.accountCommunities[createdCommunityAddress]).toBe(undefined);
        expect(rendered.result.current.account.communities[createdCommunityAddress]).toBe(
          undefined,
        );
      } finally {
        Community.prototype.rolesToGet = rolesToGet;
      }
    });

    test("create and edit owner community useCommunity persists after reload", async () => {
      const createdCommunityAddress = "created community address";
      const createdCommunityTitle = "created community title";
      let community: any;
      await act(async () => {
        community = await rendered.result.current.createCommunity({
          title: createdCommunityTitle,
        });
      });
      expect(community?.address).toBe(createdCommunityAddress);

      // can useCommunity
      rendered.rerender(createdCommunityAddress);
      await waitFor(() => rendered.result.current.community);
      expect(rendered.result.current.community.address).toBe(createdCommunityAddress);
      expect(rendered.result.current.community.title).toBe(createdCommunityTitle);

      // render again with new context and store
      await testUtils.resetStores();
      rendered = renderHook<any, any>((communityAddress?: string) => {
        const community = useCommunity({ community: toCommunity(communityAddress) });
        return { community, ...accountsActions };
      });
      expect(rendered.result.current.community.address).toBe(undefined);

      // can useCommunity after reload
      rendered.rerender(createdCommunityAddress);
      await waitFor(() => rendered.result.current.community.address);
      expect(rendered.result.current.community.address).toBe(createdCommunityAddress);
      expect(rendered.result.current.community.title).toBe(createdCommunityTitle);

      // publishCommunityEdit
      const editedTitle = "edited title";
      const onChallenge = vi.fn();
      const onChallengeVerification = vi.fn();
      await act(async () => {
        await rendered.result.current.publishCommunityEdit(createdCommunityAddress, {
          title: editedTitle,
          onChallenge,
          onChallengeVerification,
        });
      });

      // useCommunity is edited
      await waitFor(() => rendered.result.current.community.title === editedTitle);
      expect(rendered.result.current.community.address).toBe(createdCommunityAddress);
      expect(rendered.result.current.community.title).toBe(editedTitle);

      // render again with new context and store
      await testUtils.resetStores();
      rendered = renderHook<any, any>((communityAddress?: string) => {
        const community = useCommunity({ community: toCommunity(communityAddress) });
        return { community, ...accountsActions };
      });
      expect(rendered.result.current.community.address).toBe(undefined);

      // can useCommunity after reload
      rendered.rerender(createdCommunityAddress);
      await waitFor(() => rendered.result.current.community.title === editedTitle);
      expect(rendered.result.current.community.address).toBe(createdCommunityAddress);
      expect(rendered.result.current.community.title).toBe(editedTitle);

      // edit address
      const editedAddress = "edited.bso";
      await act(async () => {
        await rendered.result.current.publishCommunityEdit(createdCommunityAddress, {
          address: editedAddress,
          title: editedTitle,
          onChallenge,
          onChallengeVerification,
        });
      });

      // render again with new context and store
      await testUtils.resetStores();
      rendered = renderHook<any, any>((communityAddress?: string) => {
        const community = useCommunity({ community: toCommunity(communityAddress) });
        return { community, ...accountsActions };
      });
      expect(rendered.result.current.community.address).toBe(undefined);

      // useCommunity(previousAddress) address is edited
      rendered.rerender(createdCommunityAddress);
      await waitFor(() => rendered.result.current.community.address === editedAddress);
      expect(rendered.result.current.community.address).toBe(editedAddress);
      expect(rendered.result.current.community.title).toBe(editedTitle);

      // useCommunity(currentAddress) address is edited
      rendered.rerender(`doesnt exist`);
      await waitFor(
        () =>
          rendered.result.current.community.address === undefined ||
          rendered.result.current.community.address === "doesnt exist",
      );
      expect([undefined, "doesnt exist"]).toContain(rendered.result.current.community.address);

      rendered.rerender(editedAddress);
      await waitFor(() => rendered.result.current.community.address === editedAddress);
      expect(rendered.result.current.community.address).toBe(editedAddress);
      expect(rendered.result.current.community.title).toBe(editedTitle);
    });
  });

  describe("useEditedComment", () => {
    let rendered: any, waitFor: any;
    const publishedComments: any = [];

    beforeEach(async () => {
      rendered = renderHook<any, any>((commentCid?: any) => {
        const account = useAccount();
        const { accountComments } = useAccountComments();
        const comment = useComment({ commentCid });
        const editedComment = useEditedComment({ comment });
        const { accountEdits } = useAccountEdits();
        return { comment, editedComment, accountComments, account, accountEdits };
      });
      waitFor = testUtils.createWaitFor(rendered);

      let challengeVerificationCount = 0;
      const getPublishCommentOptions = (number: number) => ({
        title: "title " + String(number),
        content: "content " + String(number),
        parentCid: "parent comment cid " + String(number),
        communityAddress: "community address",
        // @ts-ignore
        onChallenge: (challenge, comment) => {
          publishedComments.push(comment);
          comment.publishChallengeAnswers({ "0": "4" });
        },
        onChallengeVerification: () => challengeVerificationCount++,
      });

      // publish 3 comments in the same sub
      await waitFor(() => rendered.result.current.account);
      await act(async () => {
        let amount = 3,
          number = 0;
        while (number++ < amount) {
          await accountsActions.publishComment(getPublishCommentOptions(number));
        }
      });
      await waitFor(() => challengeVerificationCount === 3);
      expect(challengeVerificationCount).toBe(3);
    });

    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("useComment adds comment to comments store even if the comment is an account comment", async () => {
      const commentCid = rendered.result.current.accountComments[0].cid;
      expect(commentCid).not.toBe(undefined);
      // trigger useComment to add comment to store
      rendered.rerender(commentCid);
      // wait for comment to be added to store
      await waitFor(() => commentsStore.getState().comments[commentCid]);
      expect(commentsStore.getState().comments[commentCid]).not.toBe(undefined);
      expect(commentsStore.getState().comments[commentCid].cid).toBe(commentCid);

      await waitFor(() => rendered.result.current.comment.index === undefined);
      expect(rendered.result.current.comment?.cid).toBe(commentCid);
      expect(typeof rendered.result.current.comment?.timestamp).toBe("number");
      // comment isn't an account comment (doesn't have comment.index)
      expect(rendered.result.current.comment.index).toBe(undefined);
    });

    test("edited comment succeeded", async () => {
      const commentCid = rendered.result.current.accountComments[0].cid;
      expect(commentCid).not.toBe(undefined);
      const communityAddress = rendered.result.current.accountComments[0].communityAddress;
      expect(communityAddress).not.toBe(undefined);

      rendered.rerender(commentCid);

      // wait for useComment to load comment from store
      await waitFor(
        () =>
          rendered.result.current.comment?.cid &&
          rendered.result.current.comment.index === undefined,
      );
      expect(rendered.result.current.comment?.cid).toBe(commentCid);
      // comment isn't an account comment (doesn't have comment.index)
      expect(rendered.result.current.comment.index).toBe(undefined);

      // publish edit options
      let challengeVerificationCount = 0;
      const commentEditTimestamp = Math.ceil(Date.now() / 1000);
      const publishCommentEditOptions = {
        timestamp: commentEditTimestamp,
        commentCid,
        communityAddress,
        spoiler: true,
        onChallenge: (challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => challengeVerificationCount++,
      };

      // publish edit
      expect(rendered.result.current.editedComment.editedComment).toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("unedited");
      await act(async () => {
        await accountsActions.publishCommentEdit(publishCommentEditOptions);
      });

      // edit is pending because the comment from store doesn't yet have spoiler: true
      await waitFor(() => rendered.result.current.editedComment.editedComment);
      expect(rendered.result.current.comment.spoiler).toBe(undefined);
      expect(rendered.result.current.editedComment.editedComment).not.toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("pending");
      expect(rendered.result.current.editedComment.editedComment.spoiler).toBe(true);
      expect(rendered.result.current.editedComment.pendingEdits.spoiler).toBe(true);
      // there are no unecessary keys in editedCommentResult.[state]Edits
      expect(Object.keys(rendered.result.current.editedComment.succeededEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.pendingEdits).length).toBe(1);
      expect(Object.keys(rendered.result.current.editedComment.failedEdits).length).toBe(0);

      // update comment with edited prop in store
      const updatedComment = { ...commentsStore.getState().comments[commentCid] };
      updatedComment.spoiler = true;
      updatedComment.updatedAt = commentEditTimestamp + 1;
      commentsStore.setState(({ comments }) => ({
        comments: { ...comments, [commentCid]: updatedComment },
      }));

      // wait for comment to become updated and to not be account comment (not have comment.index)
      await waitFor(
        () =>
          rendered.result.current.comment.spoiler === true &&
          rendered.result.current.comment.index === undefined,
      );
      expect(rendered.result.current.comment.spoiler).toBe(true);
      expect(rendered.result.current.comment.index).toBe(undefined);

      // wait for edit to become succeeded
      await waitFor(() => rendered.result.current.editedComment.state === "succeeded");
      expect(rendered.result.current.editedComment.editedComment).not.toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("succeeded");
      expect(rendered.result.current.editedComment.editedComment.spoiler).toBe(true);
      expect(rendered.result.current.editedComment.succeededEdits.spoiler).toBe(true);
      // there are no unecessary keys in editedCommentResult.[state]Edits
      expect(Object.keys(rendered.result.current.editedComment.succeededEdits).length).toBe(1);
      expect(Object.keys(rendered.result.current.editedComment.pendingEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.failedEdits).length).toBe(0);
    });

    test("useEditedComment with comment without cid returns initializing", async () => {
      const renderedNoCid = renderHook(() => useEditedComment({ comment: {} }));
      expect(renderedNoCid.result.current.state).toBe("initializing");
    });

    test("useEditedComment pending when propertyNameEdit is too recent to evaluate", async () => {
      const commentCid = rendered.result.current.accountComments[0].cid;
      const communityAddress = rendered.result.current.accountComments[0].communityAddress;
      const now = Math.round(Date.now() / 1000);
      const editTimestamp = now - 60 * 10;

      commentsStore.setState((state: any) => ({
        ...state,
        comments: {
          ...state.comments,
          [commentCid]: {
            cid: commentCid,
            spoiler: undefined,
            updatedAt: now - 60 * 5,
            communityAddress,
          },
        },
      }));

      accountsStore.setState((state: any) => {
        const accountId = state.activeAccountId || Object.keys(state.accounts)[0];
        const existing = state.accountsEdits?.[accountId] || {};
        return {
          ...state,
          accountsEdits: {
            ...state.accountsEdits,
            [accountId]: {
              ...existing,
              [commentCid]: [{ timestamp: editTimestamp, spoiler: true }],
            },
          },
        };
      });

      rendered.rerender(commentCid);
      await waitFor(() => rendered.result.current.editedComment.editedComment);
      expect(rendered.result.current.editedComment.state).toBe("pending");
      expect(rendered.result.current.editedComment.pendingEdits.spoiler).toBe(true);
    });

    test("useEditedComment fails stale moderation edits when the comment never received an update", async () => {
      const commentCid = rendered.result.current.accountComments[0].cid;
      const communityAddress = rendered.result.current.accountComments[0].communityAddress;
      const now = Math.round(Date.now() / 1000);
      const editTimestamp = now - 60 * 30;

      commentsStore.setState((state: any) => ({
        ...state,
        comments: {
          ...state.comments,
          [commentCid]: {
            cid: commentCid,
            pendingApproval: true,
            approved: undefined,
            updatedAt: undefined,
            communityAddress,
          },
        },
      }));

      accountsStore.setState((state: any) => {
        const accountId = state.activeAccountId || Object.keys(state.accounts)[0];
        const existing = state.accountsEdits?.[accountId] || {};
        return {
          ...state,
          accountsEdits: {
            ...state.accountsEdits,
            [accountId]: {
              ...existing,
              [commentCid]: [
                {
                  timestamp: editTimestamp,
                  commentModeration: { approved: true },
                },
              ],
            },
          },
        };
      });

      rendered.rerender(commentCid);
      await waitFor(() => rendered.result.current.editedComment.state === "failed");
      expect(rendered.result.current.editedComment.failedEdits.approved).toBe(true);
      expect(rendered.result.current.editedComment.editedComment.approved).toBe(undefined);
    });

    test("comment moderation succeeded", async () => {
      const commentCid = rendered.result.current.accountComments[0].cid;
      expect(commentCid).not.toBe(undefined);
      const communityAddress = rendered.result.current.accountComments[0].communityAddress;
      expect(communityAddress).not.toBe(undefined);

      rendered.rerender(commentCid);

      // wait for useComment to load comment from store
      await waitFor(
        () =>
          rendered.result.current.comment?.cid &&
          rendered.result.current.comment.index === undefined,
      );
      expect(rendered.result.current.comment?.cid).toBe(commentCid);
      // comment isn't an account comment (doesn't have comment.index)
      expect(rendered.result.current.comment.index).toBe(undefined);

      // publish edit options
      let challengeVerificationCount = 0;
      const commentModerationTimestamp = Math.ceil(Date.now() / 1000);
      const publishCommentModerationOptions = {
        timestamp: commentModerationTimestamp,
        commentCid,
        communityAddress,
        commentModeration: { locked: true },
        onChallenge: (challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => challengeVerificationCount++,
      };

      // publish edit
      expect(rendered.result.current.editedComment.editedComment).toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("unedited");
      await act(async () => {
        await accountsActions.publishCommentModeration(publishCommentModerationOptions);
      });

      // edit is pending because the comment from store doesn't yet have locked: true
      await waitFor(() => rendered.result.current.editedComment.editedComment);
      expect(rendered.result.current.comment.locked).toBe(undefined);
      expect(rendered.result.current.editedComment.editedComment).not.toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("pending");
      expect(rendered.result.current.editedComment.editedComment.locked).toBe(true);
      expect(rendered.result.current.editedComment.pendingEdits.locked).toBe(true);
      // there are no unecessary keys in editedCommentResult.[state]Edits
      expect(Object.keys(rendered.result.current.editedComment.succeededEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.pendingEdits).length).toBe(1);
      expect(Object.keys(rendered.result.current.editedComment.failedEdits).length).toBe(0);

      // update comment with edited prop in store
      const updatedComment = { ...commentsStore.getState().comments[commentCid] };
      updatedComment.locked = true;
      updatedComment.updatedAt = commentModerationTimestamp + 1;
      commentsStore.setState(({ comments }) => ({
        comments: { ...comments, [commentCid]: updatedComment },
      }));

      // wait for comment to become updated and to not be account comment (not have comment.index)
      await waitFor(
        () =>
          rendered.result.current.comment.locked === true &&
          rendered.result.current.comment.index === undefined,
      );
      expect(rendered.result.current.comment.locked).toBe(true);
      expect(rendered.result.current.comment.index).toBe(undefined);

      // wait for edit to become succeeded
      await waitFor(() => rendered.result.current.editedComment.state === "succeeded");
      expect(rendered.result.current.editedComment.editedComment).not.toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("succeeded");
      expect(rendered.result.current.editedComment.editedComment.locked).toBe(true);
      expect(rendered.result.current.editedComment.succeededEdits.locked).toBe(true);
      // there are no unecessary keys in editedCommentResult.[state]Edits
      expect(Object.keys(rendered.result.current.editedComment.succeededEdits).length).toBe(1);
      expect(Object.keys(rendered.result.current.editedComment.pendingEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.failedEdits).length).toBe(0);
    });

    test("comment moderation author ban is reflected by useEditedComment", async () => {
      const commentCid = rendered.result.current.accountComments[0].cid;
      const communityAddress = rendered.result.current.accountComments[0].communityAddress;
      const commentModerationTimestamp = Math.ceil(Date.now() / 1000);
      const banExpiresAt = commentModerationTimestamp + 60 * 60;

      rendered.rerender(commentCid);
      await waitFor(
        () =>
          rendered.result.current.comment?.cid &&
          rendered.result.current.comment.index === undefined,
      );

      await act(async () => {
        await accountsActions.publishCommentModeration({
          timestamp: commentModerationTimestamp,
          commentCid,
          communityAddress,
          commentModeration: { author: { banExpiresAt } },
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      await waitFor(() => rendered.result.current.editedComment.editedComment);
      expect(rendered.result.current.editedComment.state).toBe("pending");
      expect(
        rendered.result.current.editedComment.pendingEdits[COMMENT_MODERATION_AUTHOR_SUMMARY_KEY],
      ).toEqual({ banExpiresAt });
      expect(
        rendered.result.current.editedComment.editedComment.commentModeration?.author?.banExpiresAt,
      ).toBe(banExpiresAt);
      expect(
        rendered.result.current.editedComment.editedComment.author?.community?.banExpiresAt,
      ).toBe(banExpiresAt);
      expect(rendered.result.current.editedComment.editedComment.authorBanExpiresAt).toBe(
        banExpiresAt,
      );

      const updatedComment = { ...commentsStore.getState().comments[commentCid] };
      updatedComment.author = {
        ...updatedComment.author,
        community: { ...updatedComment.author?.community, banExpiresAt },
      };
      updatedComment.updatedAt = commentModerationTimestamp + 1;
      commentsStore.setState(({ comments }) => ({
        comments: { ...comments, [commentCid]: updatedComment },
      }));

      await waitFor(() => rendered.result.current.editedComment.state === "succeeded");
      expect(
        rendered.result.current.editedComment.succeededEdits[COMMENT_MODERATION_AUTHOR_SUMMARY_KEY],
      ).toEqual({ banExpiresAt });
    });

    test("comment moderation author unban stays pending while refreshed data still has stale ban", async () => {
      const commentCid = rendered.result.current.accountComments[0].cid;
      const communityAddress = rendered.result.current.accountComments[0].communityAddress;
      const commentModerationTimestamp = Math.ceil(Date.now() / 1000);
      const banExpiresAt = commentModerationTimestamp + 60 * 60;

      rendered.rerender(commentCid);
      await waitFor(
        () =>
          rendered.result.current.comment?.cid &&
          rendered.result.current.comment.index === undefined,
      );

      const staleBannedComment = { ...commentsStore.getState().comments[commentCid] };
      staleBannedComment.commentModeration = {
        ...staleBannedComment.commentModeration,
        author: { banExpiresAt },
      };
      staleBannedComment.author = {
        ...staleBannedComment.author,
        community: { ...staleBannedComment.author?.community, banExpiresAt },
      };
      staleBannedComment.authorBanExpiresAt = banExpiresAt;
      staleBannedComment.updatedAt = commentModerationTimestamp + 1;
      commentsStore.setState(({ comments }) => ({
        comments: { ...comments, [commentCid]: staleBannedComment },
      }));

      await act(async () => {
        await accountsActions.publishCommentModeration({
          timestamp: commentModerationTimestamp,
          commentCid,
          communityAddress,
          commentModeration: { author: undefined },
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      await waitFor(() => rendered.result.current.editedComment.editedComment);
      expect(rendered.result.current.editedComment.state).toBe("pending");
      expect(
        Object.prototype.hasOwnProperty.call(
          rendered.result.current.editedComment.pendingEdits,
          COMMENT_MODERATION_AUTHOR_SUMMARY_KEY,
        ),
      ).toBe(true);
      expect(
        rendered.result.current.editedComment.pendingEdits[COMMENT_MODERATION_AUTHOR_SUMMARY_KEY],
      ).toBeUndefined();
      expect(
        rendered.result.current.editedComment.editedComment.commentModeration?.author,
      ).toBeUndefined();
      expect(
        rendered.result.current.editedComment.editedComment.author?.community?.banExpiresAt,
      ).toBeUndefined();
      // the post keeps its ban label after an unban, as pkc-js keeps authorBanExpiresAt
      expect(rendered.result.current.editedComment.editedComment.authorBanExpiresAt).toBe(
        banExpiresAt,
      );

      const refreshedUnbannedComment = { ...staleBannedComment };
      refreshedUnbannedComment.commentModeration = {
        ...refreshedUnbannedComment.commentModeration,
        author: undefined,
      };
      refreshedUnbannedComment.updatedAt = commentModerationTimestamp + 2;
      commentsStore.setState(({ comments }) => ({
        comments: { ...comments, [commentCid]: refreshedUnbannedComment },
      }));

      await waitFor(() => rendered.result.current.editedComment.state === "succeeded");
      expect(
        Object.prototype.hasOwnProperty.call(
          rendered.result.current.editedComment.succeededEdits,
          COMMENT_MODERATION_AUTHOR_SUMMARY_KEY,
        ),
      ).toBe(true);
      expect(
        rendered.result.current.editedComment.succeededEdits[COMMENT_MODERATION_AUTHOR_SUMMARY_KEY],
      ).toBeUndefined();
      expect(
        rendered.result.current.editedComment.editedComment.author?.community?.banExpiresAt,
      ).toBeUndefined();
    });

    test("comment moderation author banExpiresAt 0 removes the post's ban mark and keeps the author's ban", async () => {
      const commentCid = rendered.result.current.accountComments[0].cid;
      const communityAddress = rendered.result.current.accountComments[0].communityAddress;
      const commentModerationTimestamp = Math.ceil(Date.now() / 1000);
      const banExpiresAt = commentModerationTimestamp + 60 * 60;

      rendered.rerender(commentCid);
      await waitFor(
        () =>
          rendered.result.current.comment?.cid &&
          rendered.result.current.comment.index === undefined,
      );

      const markedComment = { ...commentsStore.getState().comments[commentCid] };
      markedComment.author = {
        ...markedComment.author,
        community: { ...markedComment.author?.community, banExpiresAt },
      };
      markedComment.authorBanExpiresAt = banExpiresAt;
      markedComment.updatedAt = commentModerationTimestamp - 1;
      commentsStore.setState(({ comments }) => ({
        comments: { ...comments, [commentCid]: markedComment },
      }));

      await act(async () => {
        await accountsActions.publishCommentModeration({
          timestamp: commentModerationTimestamp,
          commentCid,
          communityAddress,
          commentModeration: { author: { banExpiresAt: 0 } },
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      await waitFor(() => rendered.result.current.editedComment.editedComment);
      expect(rendered.result.current.editedComment.state).toBe("pending");
      expect(
        rendered.result.current.editedComment.editedComment.authorBanExpiresAt,
      ).toBeUndefined();
      expect(
        rendered.result.current.editedComment.editedComment.author?.community?.banExpiresAt,
      ).toBe(banExpiresAt);

      const unmarkedComment = { ...markedComment, updatedAt: commentModerationTimestamp + 1 };
      delete unmarkedComment.authorBanExpiresAt;
      commentsStore.setState(({ comments }) => ({
        comments: { ...comments, [commentCid]: unmarkedComment },
      }));

      await waitFor(() => rendered.result.current.editedComment.state === "succeeded");
      expect(
        rendered.result.current.editedComment.succeededEdits[COMMENT_MODERATION_AUTHOR_SUMMARY_KEY],
      ).toEqual({ banExpiresAt: 0 });
      expect(
        rendered.result.current.editedComment.editedComment.author?.community?.banExpiresAt,
      ).toBe(banExpiresAt);
    });

    test("edited comment failed", async () => {
      const commentCid = rendered.result.current.accountComments[0].cid;
      expect(commentCid).not.toBe(undefined);
      const communityAddress = rendered.result.current.accountComments[0].communityAddress;
      expect(communityAddress).not.toBe(undefined);

      rendered.rerender(commentCid);

      // wait for useComment to load comment from store
      await waitFor(
        () =>
          rendered.result.current.comment?.cid &&
          rendered.result.current.comment.index === undefined,
      );
      expect(rendered.result.current.comment?.cid).toBe(commentCid);
      // comment isn't an account comment (doesn't have comment.index)
      expect(rendered.result.current.comment.index).toBe(undefined);

      // publish edit options
      let challengeVerificationCount = 0;
      const commentEditTimestamp = Math.ceil(Date.now() / 1000) - 60 * 60; // 1 hour ago to make the edit not pending
      const publishCommentEditOptions = {
        timestamp: commentEditTimestamp,
        commentCid,
        communityAddress,
        spoiler: true,
        onChallenge: (challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => challengeVerificationCount++,
      };

      // publish edit
      expect(rendered.result.current.editedComment.editedComment).toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("unedited");
      await act(async () => {
        await accountsActions.publishCommentEdit(publishCommentEditOptions);
      });

      // edit failed (not pending) because is already 1 hour old
      await waitFor(() => rendered.result.current.editedComment.editedComment);
      expect(rendered.result.current.comment.spoiler).toBe(undefined);
      // updatedAt is required to evaluate the status of a CommentEdit
      await waitFor(() => rendered.result.current.comment.updatedAt);
      expect(rendered.result.current.comment.updatedAt).toBeGreaterThan(commentEditTimestamp);
      expect(rendered.result.current.editedComment.editedComment).not.toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("failed");
      expect(rendered.result.current.editedComment.editedComment.spoiler).toBe(undefined);
      expect(rendered.result.current.editedComment.failedEdits.spoiler).toBe(true);
      // there are no unecessary keys in editedCommentResult.[state]Edits
      expect(Object.keys(rendered.result.current.editedComment.succeededEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.pendingEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.failedEdits).length).toBe(1);

      // A stale update that arrived just after the edit cannot restart its pending window.
      let updatedComment = { ...commentsStore.getState().comments[commentCid] };
      updatedComment.updatedAt = commentEditTimestamp + 1;
      commentsStore.setState(({ comments }) => ({
        comments: { ...comments, [commentCid]: updatedComment },
      }));

      await waitFor(() => rendered.result.current.comment.updatedAt === updatedComment.updatedAt);
      expect(rendered.result.current.editedComment.state).toBe("failed");
      expect(rendered.result.current.editedComment.failedEdits.spoiler).toBe(true);
      expect(rendered.result.current.editedComment.pendingEdits).toEqual({});

      // add spoiler: true to comment
      updatedComment = { ...commentsStore.getState().comments[commentCid] };
      // make updatedAt 1 hour ago but still newer than edit time
      updatedComment.spoiler = true;
      commentsStore.setState(({ comments }) => ({
        comments: { ...comments, [commentCid]: updatedComment },
      }));

      // edit is succeeded even if updatedAt is old because is newer than the edit
      await waitFor(() => rendered.result.current.editedComment?.state === "succeeded");
      expect(rendered.result.current.editedComment.editedComment).not.toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("succeeded");
      expect(rendered.result.current.editedComment.editedComment.spoiler).toBe(true);
      expect(rendered.result.current.editedComment.succeededEdits.spoiler).toBe(true);
      // there are no unecessary keys in editedCommentResult.[state]Edits
      expect(Object.keys(rendered.result.current.editedComment.succeededEdits).length).toBe(1);
      expect(Object.keys(rendered.result.current.editedComment.pendingEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.failedEdits).length).toBe(0);
    });

    test("comment moderation failed", async () => {
      const commentCid = rendered.result.current.accountComments[0].cid;
      expect(commentCid).not.toBe(undefined);
      const communityAddress = rendered.result.current.accountComments[0].communityAddress;
      expect(communityAddress).not.toBe(undefined);

      rendered.rerender(commentCid);

      // wait for useComment to load comment from store
      await waitFor(
        () =>
          rendered.result.current.comment?.cid &&
          rendered.result.current.comment.index === undefined,
      );
      expect(rendered.result.current.comment?.cid).toBe(commentCid);
      // comment isn't an account comment (doesn't have comment.index)
      expect(rendered.result.current.comment.index).toBe(undefined);

      // publish edit options
      let challengeVerificationCount = 0;
      const commentModerationTimestamp = Math.ceil(Date.now() / 1000) - 60 * 60; // 1 hour ago to make the edit not pending
      const publishCommentModerationOptions = {
        timestamp: commentModerationTimestamp,
        commentCid,
        communityAddress,
        commentModeration: { locked: true },
        onChallenge: (challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => challengeVerificationCount++,
      };

      // publish edit
      expect(rendered.result.current.editedComment.editedComment).toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("unedited");
      await act(async () => {
        await accountsActions.publishCommentModeration(publishCommentModerationOptions);
      });

      // edit failed (not pending) because is already 1 hour old
      await waitFor(() => rendered.result.current.editedComment.editedComment);
      expect(rendered.result.current.comment.locked).toBe(undefined);
      // updatedAt is required to evaluate the status of a CommentModeration
      await waitFor(() => rendered.result.current.comment.updatedAt);
      expect(rendered.result.current.comment.updatedAt).toBeGreaterThan(commentModerationTimestamp);
      expect(rendered.result.current.editedComment.editedComment).not.toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("failed");
      expect(rendered.result.current.editedComment.editedComment.locked).toBe(undefined);
      expect(rendered.result.current.editedComment.failedEdits.locked).toBe(true);
      // there are no unecessary keys in editedCommentResult.[state]Edits
      expect(Object.keys(rendered.result.current.editedComment.succeededEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.pendingEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.failedEdits).length).toBe(1);

      // A stale update that arrived just after the edit cannot restart its pending window.
      let updatedComment = { ...commentsStore.getState().comments[commentCid] };
      updatedComment.updatedAt = commentModerationTimestamp + 1;
      commentsStore.setState(({ comments }) => ({
        comments: { ...comments, [commentCid]: updatedComment },
      }));

      await waitFor(() => rendered.result.current.comment.updatedAt === updatedComment.updatedAt);
      expect(rendered.result.current.editedComment.state).toBe("failed");
      expect(rendered.result.current.editedComment.failedEdits.locked).toBe(true);
      expect(rendered.result.current.editedComment.pendingEdits).toEqual({});

      // add locked: true to comment
      updatedComment = { ...commentsStore.getState().comments[commentCid] };
      // make updatedAt 1 hour ago but still newer than edit time
      updatedComment.locked = true;
      commentsStore.setState(({ comments }) => ({
        comments: { ...comments, [commentCid]: updatedComment },
      }));

      // edit is succeeded even if updatedAt is old because is newer than the edit
      await waitFor(() => rendered.result.current.editedComment?.state === "succeeded");
      expect(rendered.result.current.editedComment.editedComment).not.toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("succeeded");
      expect(rendered.result.current.editedComment.editedComment.locked).toBe(true);
      expect(rendered.result.current.editedComment.succeededEdits.locked).toBe(true);
      // there are no unecessary keys in editedCommentResult.[state]Edits
      expect(Object.keys(rendered.result.current.editedComment.succeededEdits).length).toBe(1);
      expect(Object.keys(rendered.result.current.editedComment.pendingEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.failedEdits).length).toBe(0);
    });

    test("purge comment moderation succeeded", async () => {
      const commentCid = rendered.result.current.accountComments[0].cid;
      expect(commentCid).not.toBe(undefined);
      const communityAddress = rendered.result.current.accountComments[0].communityAddress;
      expect(communityAddress).not.toBe(undefined);

      rendered.rerender(commentCid);

      // wait for useComment to load comment from store
      await waitFor(
        () =>
          rendered.result.current.comment?.cid &&
          rendered.result.current.comment.index === undefined,
      );
      expect(rendered.result.current.comment?.cid).toBe(commentCid);
      expect(rendered.result.current.comment.index).toBe(undefined);

      // publish moderation options
      let challengeVerificationCount = 0;
      const commentModerationTimestamp = Math.ceil(Date.now() / 1000);
      const publishCommentModerationOptions = {
        timestamp: commentModerationTimestamp,
        commentCid,
        communityAddress,
        commentModeration: { purged: true },
        onChallenge: (challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => challengeVerificationCount++,
      };

      // publish moderation
      expect(rendered.result.current.editedComment.editedComment).toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("unedited");
      await act(async () => {
        await accountsActions.publishCommentModeration(publishCommentModerationOptions);
      });

      // edit is pending because the comment from store doesn't yet have purged: true
      await waitFor(() => rendered.result.current.editedComment.editedComment);
      expect(rendered.result.current.comment.purged).toBe(undefined);
      expect(rendered.result.current.editedComment.editedComment).not.toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("pending");
      expect(rendered.result.current.editedComment.editedComment.purged).toBe(true);
      expect(rendered.result.current.editedComment.editedComment.commentModeration?.purged).toBe(
        true,
      );
      expect(rendered.result.current.editedComment.pendingEdits.purged).toBe(true);
      expect(Object.keys(rendered.result.current.editedComment.succeededEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.pendingEdits).length).toBe(1);
      expect(Object.keys(rendered.result.current.editedComment.failedEdits).length).toBe(0);

      // update comment with purged prop in store
      const updatedComment = { ...commentsStore.getState().comments[commentCid] };
      updatedComment.purged = true;
      updatedComment.updatedAt = commentModerationTimestamp + 1;
      commentsStore.setState(({ comments }) => ({
        comments: { ...comments, [commentCid]: updatedComment },
      }));

      // wait for comment to become updated
      await waitFor(
        () =>
          rendered.result.current.comment.purged === true &&
          rendered.result.current.comment.index === undefined,
      );
      expect(rendered.result.current.comment.purged).toBe(true);
      expect(rendered.result.current.comment.commentModeration?.purged).toBe(true);
      expect(rendered.result.current.comment.index).toBe(undefined);

      // wait for edit to become succeeded
      await waitFor(() => rendered.result.current.editedComment.state === "succeeded");
      expect(rendered.result.current.editedComment.editedComment).not.toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("succeeded");
      expect(rendered.result.current.editedComment.editedComment.purged).toBe(true);
      expect(rendered.result.current.editedComment.editedComment.commentModeration?.purged).toBe(
        true,
      );
      expect(rendered.result.current.editedComment.succeededEdits.purged).toBe(true);
      expect(Object.keys(rendered.result.current.editedComment.succeededEdits).length).toBe(1);
      expect(Object.keys(rendered.result.current.editedComment.pendingEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.failedEdits).length).toBe(0);
    });

    test("purge comment moderation failed", async () => {
      const commentCid = rendered.result.current.accountComments[0].cid;
      expect(commentCid).not.toBe(undefined);
      const communityAddress = rendered.result.current.accountComments[0].communityAddress;
      expect(communityAddress).not.toBe(undefined);

      rendered.rerender(commentCid);

      // wait for useComment to load comment from store
      await waitFor(
        () =>
          rendered.result.current.comment?.cid &&
          rendered.result.current.comment.index === undefined,
      );
      expect(rendered.result.current.comment?.cid).toBe(commentCid);
      expect(rendered.result.current.comment.index).toBe(undefined);

      // publish moderation options
      let challengeVerificationCount = 0;
      const commentModerationTimestamp = Math.ceil(Date.now() / 1000) - 60 * 60; // 1 hour ago to make the edit not pending
      const publishCommentModerationOptions = {
        timestamp: commentModerationTimestamp,
        commentCid,
        communityAddress,
        commentModeration: { purged: true },
        onChallenge: (challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => challengeVerificationCount++,
      };

      // publish moderation
      expect(rendered.result.current.editedComment.editedComment).toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("unedited");
      await act(async () => {
        await accountsActions.publishCommentModeration(publishCommentModerationOptions);
      });

      // edit failed (not pending) because is already 1 hour old
      await waitFor(() => rendered.result.current.editedComment.editedComment);
      expect(rendered.result.current.comment.purged).toBe(undefined);
      // updatedAt is required to evaluate the status of a CommentModeration
      await waitFor(() => rendered.result.current.comment.updatedAt);
      expect(rendered.result.current.comment.updatedAt).toBeGreaterThan(commentModerationTimestamp);
      expect(rendered.result.current.editedComment.editedComment).not.toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("failed");
      expect(rendered.result.current.editedComment.editedComment.purged).toBe(undefined);
      expect(rendered.result.current.editedComment.failedEdits.purged).toBe(true);
      expect(Object.keys(rendered.result.current.editedComment.succeededEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.pendingEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.failedEdits).length).toBe(1);

      // A stale update must not reapply a purge after its pending window expired.
      let updatedComment = { ...commentsStore.getState().comments[commentCid] };
      updatedComment.updatedAt = commentModerationTimestamp + 1;
      commentsStore.setState(({ comments }) => ({
        comments: { ...comments, [commentCid]: updatedComment },
      }));

      await waitFor(() => rendered.result.current.comment.updatedAt === updatedComment.updatedAt);
      expect(rendered.result.current.editedComment.state).toBe("failed");
      expect(rendered.result.current.editedComment.editedComment.purged).toBeUndefined();
      expect(
        rendered.result.current.editedComment.editedComment.commentModeration?.purged,
      ).toBeUndefined();
      expect(rendered.result.current.editedComment.failedEdits.purged).toBe(true);
      expect(rendered.result.current.editedComment.pendingEdits).toEqual({});

      // add purged: true to comment
      updatedComment = { ...commentsStore.getState().comments[commentCid] };
      updatedComment.purged = true;
      commentsStore.setState(({ comments }) => ({
        comments: { ...comments, [commentCid]: updatedComment },
      }));

      // edit is succeeded
      await waitFor(() => rendered.result.current.editedComment?.state === "succeeded");
      expect(rendered.result.current.editedComment.editedComment).not.toBe(undefined);
      expect(rendered.result.current.editedComment.state).toBe("succeeded");
      expect(rendered.result.current.editedComment.editedComment.purged).toBe(true);
      expect(rendered.result.current.editedComment.editedComment.commentModeration?.purged).toBe(
        true,
      );
      expect(rendered.result.current.editedComment.succeededEdits.purged).toBe(true);
      expect(Object.keys(rendered.result.current.editedComment.succeededEdits).length).toBe(1);
      expect(Object.keys(rendered.result.current.editedComment.pendingEdits).length).toBe(0);
      expect(Object.keys(rendered.result.current.editedComment.failedEdits).length).toBe(0);
    });
  });

  describe("useIsAccountComment", () => {
    // Historical pkc-js test vector with a valid v1 tag for this key.
    const authorSigner = {
      type: "ed25519",
      privateKey: "ZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1+f4CBgoM",
      publicKey: "C7w0aldmfDgBIL2cf9flHSxf3+o3zS9b9AWyxr9vLXg",
    };
    const taggedCid = "QmYHzA8euDgUpNy3fh7JRwpPwt6jCgF35YTutYkyGGyr8f";
    // an aliased comment on a pseudonymous board: signed by the alias, tagged by the community
    const taggedComment = {
      cid: taggedCid,
      signature: { publicKey: "alias public key" },
      raw: {
        commentUpdate: {
          cid: taggedCid,
          pseudonymityAuthorTag: "nBUe3DGZKQ8fBcP6YGnpRQ",
          signature: { publicKey: "ebVWLo/mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ" },
        },
      },
    };
    const setActiveAccountSigner = (signer: any) =>
      act(() => {
        accountsStore.setState(({ accounts, activeAccountId }: any) => ({
          accounts: {
            ...accounts,
            [activeAccountId]: { ...accounts[activeAccountId], signer },
          },
        }));
      });

    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });
    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("matches the signing key from a current or older backup and ignores a valid legacy tag", async () => {
      const rendered = renderHook<any, any>((comment?: any) => ({
        account: useAccount(),
        isAccountComment: useIsAccountComment({ comment }),
      }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.account?.name);

      const signedComment = { cid: "signed cid", signature: { publicKey: authorSigner.publicKey } };
      setActiveAccountSigner({ type: authorSigner.type, privateKey: authorSigner.privateKey });
      rendered.rerender(signedComment);
      await waitFor(() => rendered.result.current.isAccountComment === true);
      expect(isAccountComment(signedComment)).toBe(true);

      // Check after the fallback has loaded so a lazy legacy tag match cannot pass unnoticed.
      rendered.rerender(taggedComment);
      expect(rendered.result.current.isAccountComment).toBe(false);
      expect(isAccountComment(taggedComment)).toBe(false);
      setActiveAccountSigner(authorSigner);
      expect(rendered.result.current.isAccountComment).toBe(false);
      expect(isAccountComment(taggedComment)).toBe(false);

      rendered.rerender(signedComment);
      expect(rendered.result.current.isAccountComment).toBe(true);
      expect(isAccountComment(signedComment)).toBe(true);
      expect(isAccountComment(undefined)).toBe(false);
    });

    test("recognizes comments in the account's local history and follows accountName", async () => {
      const rendered = renderHook<any, any>((options?: any) => ({
        account: useAccount(),
        isAccountComment: useIsAccountComment(options),
      }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.account?.name);
      const accountId = rendered.result.current.account.id;
      const localComment = { cid: "local comment cid" };

      rendered.rerender({ comment: localComment });
      expect(rendered.result.current.isAccountComment).toBe(false);

      act(() => {
        accountsStore.setState(({ commentCidsToAccountsComments }: any) => ({
          commentCidsToAccountsComments: {
            ...commentCidsToAccountsComments,
            [localComment.cid]: { accountId, accountCommentIndex: 0 },
          },
        }));
      });
      await waitFor(() => rendered.result.current.isAccountComment === true);
      expect(rendered.result.current.isAccountComment).toBe(true);
      expect(isAccountComment(localComment)).toBe(true);

      // an account name that doesn't exist has no comments
      rendered.rerender({ comment: localComment, accountName: "no such account" });
      expect(rendered.result.current.isAccountComment).toBe(false);
      expect(isAccountComment(localComment, { accountName: "no such account" })).toBe(false);
    });

    test("recognizes the account's pending comment before it has a cid", async () => {
      const rendered = renderHook<any, any>((comment?: any) => ({
        account: useAccount(),
        isAccountComment: useIsAccountComment({ comment }),
      }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.account?.name);
      const accountId = rendered.result.current.account.id;
      const pendingComment = { index: 0, accountId, content: "pending" };

      rendered.rerender(pendingComment);
      expect(rendered.result.current.isAccountComment).toBe(false);

      act(() => {
        accountsStore.setState(({ accountsComments }: any) => ({
          accountsComments: { ...accountsComments, [accountId]: [pendingComment] },
        }));
      });
      await waitFor(() => rendered.result.current.isAccountComment === true);
      expect(isAccountComment(pendingComment)).toBe(true);
      // another account's pending comment at the same index isn't this account's
      expect(isAccountComment({ ...pendingComment, accountId: "other account id" })).toBe(false);
    });

    test("tells accounts holding the same cid apart", async () => {
      const rendered = renderHook<any, any>(() => useAccount());
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current?.name);
      const activeAccountId = rendered.result.current.id;
      const otherAccountId = "other account id";
      const sharedComment = { cid: "shared comment cid" };

      // only another account holds the cid
      act(() => {
        accountsStore.setState(({ commentCidsToAccountsComments }: any) => ({
          commentCidsToAccountsComments: {
            ...commentCidsToAccountsComments,
            [sharedComment.cid]: { accountId: otherAccountId, accountCommentIndex: 0 },
          },
        }));
      });
      expect(isAccountComment(sharedComment)).toBe(false);

      // both hold it and the mapping names the other account, e.g. an imported backup
      act(() => {
        accountsStore.setState(({ accountsComments }: any) => ({
          accountsComments: {
            ...accountsComments,
            [activeAccountId]: [{ ...sharedComment, index: 0, accountId: activeAccountId }],
          },
        }));
      });
      expect(isAccountComment(sharedComment)).toBe(true);
    });
  });

  describe("optimistic author edit metadata", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    const target = { communityAddress: "test.bso", commentCid: "edited-cid" };
    const comment = {
      cid: target.commentCid,
      communityAddress: target.communityAddress,
      content: "initial",
    };
    const loadSummaries = async (edits: any[]) => {
      const id = accountsStore.getState().activeAccountId!;
      for (const edit of edits) await accountsDatabase.addAccountEdit(id, { ...target, ...edit });
      await testUtils.resetStores();
      expect(accountsStore.getState().accountsEditsLoaded[id]).toBe(false);
      return id;
    };

    test("the last pending publication supplies edit while all pending fields are shown", async () => {
      const timestamp = Math.floor(Date.now() / 1000);
      const latest = { content: "latest", reason: "typo", timestamp };
      const id = await loadSummaries([
        { content: "first", timestamp },
        { spoiler: true, timestamp },
        latest,
        { commentModeration: { locked: true }, timestamp: timestamp + 1 },
      ]);
      const original = Object.freeze({ content: "signed", title: "title" });
      const previous = Object.freeze({
        timestamp: timestamp - 10,
        content: "initial",
        signature: { signature: "old" },
      });
      const live = Object.freeze({
        ...comment,
        original,
        edit: previous,
        reason: "moderator's reason",
      });
      const rendered = renderHook(() => useEditedComment({ comment: live }));
      const result = rendered.result.current;
      expect(result.state).toBe("pending");
      expect(result.editedComment).toMatchObject({
        content: "latest",
        spoiler: true,
        locked: true,
        reason: "moderator's reason",
      });
      expect(result.editedComment?.edit).toEqual({ ...target, ...latest });
      expect(result.editedComment?.original).toBe(original);
      expect(live.edit).toBe(previous);
      expect(accountsStore.getState().accountsEditsLoaded[id]).toBe(false);
    });

    test("a moderation alone never invents an author edit or original", async () => {
      await loadSummaries([
        { timestamp: Math.floor(Date.now() / 1000), commentModeration: { spoiler: true } },
      ]);
      const rendered = renderHook(() => useEditedComment({ comment }));
      expect(rendered.result.current.editedComment?.spoiler).toBe(true);
      expect(rendered.result.current.editedComment?.edit).toBeUndefined();
      expect(rendered.result.current.editedComment?.original).toBeUndefined();
    });

    test("a first author edit snapshots the unedited comment and defers to signed metadata on success", async () => {
      const timestamp = Math.floor(Date.now() / 1000);
      const edit = { ...target, timestamp, content: "changed", reason: "typo" };
      await loadSummaries([edit]);
      const rendered = renderHook((live: any = comment) => useEditedComment({ comment: live }));
      expect(rendered.result.current.editedComment?.original).toEqual(comment);
      expect(rendered.result.current.editedComment?.edit).toEqual(edit);

      // An older edit may be available without either original or raw.comment.
      rendered.rerender({ ...comment, edit: { timestamp: timestamp - 1, content: "initial" } });
      expect(rendered.result.current.editedComment?.original).toBeUndefined();
      const signedEdit = { ...edit, signature: { signature: "verified" } };
      rendered.rerender({
        ...comment,
        updatedAt: timestamp,
        content: edit.content,
        edit: signedEdit,
      });
      expect(rendered.result.current.state).toBe("succeeded");
      expect(rendered.result.current.editedComment?.edit).toBe(signedEdit);
      expect(rendered.result.current.succeededEdits.reason).toBe(edit.reason);
    });

    test("a terminal rejection restores the previous author edit even with cold history", async () => {
      const previous = {
        ...target,
        timestamp: Math.floor(Date.now() / 1000) - 10,
        content: "previous",
      };
      const id = await loadSummaries([previous]);
      const signed = { content: "signed", timestamp: previous.timestamp - 20 };
      const live = { ...comment, raw: { comment: signed } };
      const rendered = renderHook(() => useEditedComment({ comment: live }));
      const pkc = accountsStore.getState().accounts[id].pkc;
      const publication = await pkc.createCommentEdit(target);
      vi.spyOn(publication, "publish").mockResolvedValue(undefined);
      const create = vi.spyOn(pkc, "createCommentEdit").mockResolvedValueOnce(publication);
      try {
        await act(async () => {
          await accountsActions.publishCommentEdit({
            ...target,
            content: "rejected",
            onChallenge: vi.fn(),
            onChallengeVerification: vi.fn(),
          });
        });
        expect(rendered.result.current.editedComment?.edit.content).toBe("rejected");
        expect(rendered.result.current.editedComment?.original).toBe(signed);
        await act(async () => {
          publication.emit("challengeverification", {
            challengeSuccess: false,
            challengeErrors: { edit: "rejected" },
          });
        });
        await vi.waitFor(() =>
          expect(rendered.result.current.editedComment?.edit).toEqual(previous),
        );
        expect(rendered.result.current.editedComment?.content).toBe("previous");
        expect(accountsStore.getState().accountsEditsLoaded[id]).toBe(false);
      } finally {
        create.mockRestore();
      }
    });
  });

  describe("coverage edge cases", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("useAccountComments without options skips log", async () => {
      const rendered = renderHook(() => useAccountComments());
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.state !== undefined);
      expect(rendered.result.current.accountComments).toBeDefined();
    });

    test("useAccountComments with options and accountComments logs", async () => {
      const filter = (c: AccountComment) => !!c.content;
      const rendered = renderHook(() => useAccountComments({ filter }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.accountComments);
      accountsStore.setState((state: any) => {
        const accountId = state.activeAccountId || Object.keys(state.accounts)[0];
        return {
          ...state,
          accountsComments: {
            ...state.accountsComments,
            [accountId]: [{ content: "x", communityAddress: "s.bso", timestamp: 1, index: 0 }],
          },
        };
      });
      rendered.rerender();
      await waitFor(() => rendered.result.current.accountComments?.length >= 1);
      expect(Array.isArray(rendered.result.current.accountComments)).toBe(true);
    });

    test("useAccountComment with out-of-bounds index returns empty errors", async () => {
      const rendered = renderHook(() => useAccountComment({ commentIndex: 99999 }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.state !== undefined);
      expect(rendered.result.current.errors).toEqual([]);
    });

    test("useAccountComment without lookup options returns empty initializing result", () => {
      const rendered = renderHook(() => useAccountComment());
      expect(rendered.result.current.content).toBeUndefined();
      expect(rendered.result.current.state).toBe("initializing");
      expect(rendered.result.current.errors).toEqual([]);
    });

    test("useAccountComment ignores negative and fractional indexes", async () => {
      const rendered = renderHook<any, any>((props) => useAccountComment(props));
      const waitFor = testUtils.createWaitFor(rendered);

      rendered.rerender({ commentIndex: -1 });
      await waitFor(() => rendered.result.current.state !== undefined);
      expect(rendered.result.current.content).toBeUndefined();
      expect(rendered.result.current.errors).toEqual([]);

      rendered.rerender({ commentIndex: 0.5 });
      await waitFor(() => rendered.result.current.state !== undefined);
      expect(rendered.result.current.content).toBeUndefined();
      expect(rendered.result.current.errors).toEqual([]);
    });

    test("useAccountComment with nonexistent account has undefined accountComments", async () => {
      const rendered = renderHook(() =>
        useAccountComment({ commentIndex: 0, accountName: "NonExistentAccount" }),
      );
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.state !== undefined);
      expect(rendered.result.current.state).toBe("initializing");
    });

    test("useAccountVote with no options returns initializing", async () => {
      const rendered = renderHook(() => useAccountVote());
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.state !== undefined);
      expect(rendered.result.current.state).toBe("initializing");
    });

    test("useAccountVote with nonexistent account and no commentCid returns initializing", async () => {
      const rendered = renderHook(() => useAccountVote({ accountName: "NonExistentAccount" }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.state !== undefined);
      expect(rendered.result.current.state).toBe("initializing");
    });

    test("useEditedComment with no options returns initializing", async () => {
      const rendered = renderHook(() => useEditedComment());
      expect(rendered.result.current.state).toBe("initializing");
    });

    test("useEditedComment with missing accountName falls back to initializing", () => {
      const rendered = renderHook(() =>
        useEditedComment({
          accountName: "missing-account",
          comment: { cid: "missing-cid" } as any,
        }),
      );
      expect(rendered.result.current.state).toBe("initializing");
    });

    test("useEditedComment with comment and accountName returns unedited when both present", async () => {
      const rendered = renderHook(() =>
        useEditedComment({ comment: { cid: "test-cid" }, accountName: "Account dress" }),
      );
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.state === "unedited");
      expect(rendered.result.current.state).toBe("unedited");
    });

    test.each([
      ["no update", undefined],
      ["an update before the edit", -1],
      ["an update just after the edit", 1],
    ] as const)(
      "useEditedComment expires with %s and accepts a later success",
      async (_, offset) => {
        const commentCid = "stalled edit cid";
        const renderedAccount = renderHook(() => useAccount());
        await testUtils.createWaitFor(renderedAccount)(() => renderedAccount.result.current?.id);
        vi.useFakeTimers();
        try {
          // No store changes during the final 30 seconds of the pending window.
          const timestamp = Math.round(Date.now() / 1000) - (20 * 60 - 30);
          const comment = {
            cid: commentCid,
            communityAddress: "test.bso",
            updatedAt: offset === undefined ? undefined : timestamp + offset,
          };
          accountsStore.setState((state: any) => {
            const accountId = state.activeAccountId || Object.keys(state.accounts)[0];
            return {
              ...state,
              accountsEdits: {
                ...state.accountsEdits,
                [accountId]: { [commentCid]: [{ timestamp, commentCid, spoiler: true }] },
              },
            };
          });
          const rendered = renderHook((current = comment) =>
            useEditedComment({ comment: current }),
          );
          expect(rendered.result.current.state).toBe("pending");

          await act(async () => {
            vi.advanceTimersByTime(31 * 1000);
          });

          expect(rendered.result.current.state).toBe("failed");
          expect(rendered.result.current.failedEdits.spoiler).toBe(true);
          expect(rendered.result.current.editedComment?.spoiler).toBeUndefined();
          rendered.rerender({ ...comment, updatedAt: timestamp + 1201, spoiler: true });
          expect(rendered.result.current.state).toBe("succeeded");
          expect(rendered.result.current.succeededEdits.spoiler).toBe(true);
        } finally {
          vi.useRealTimers();
        }
      },
    );

    test("useEditedComment with commentEdit that has commentModeration merges", async () => {
      const rendered = renderHook<any, any>((commentCid?: any) => {
        const account = useAccount();
        const { accountComments } = useAccountComments();
        const comment = useComment({ commentCid });
        const editedComment = useEditedComment({ comment });
        return { comment, editedComment, accountComments, account };
      });
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.account);
      await act(async () => {
        await accountsActions.publishComment({
          title: "t",
          content: "c",
          parentCid: "p",
          communityAddress: "sub.bso",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });
      await waitFor(() => rendered.result.current.accountComments?.[0]?.cid);
      const commentCid = rendered.result.current.accountComments[0].cid;
      const now = Math.floor(Date.now() / 1000);
      accountsStore.setState((state: any) => {
        const accountId = state.activeAccountId || Object.keys(state.accounts)[0];
        return {
          ...state,
          accountsEdits: {
            ...state.accountsEdits,
            [accountId]: {
              ...(state.accountsEdits?.[accountId] || {}),
              [commentCid]: [
                { timestamp: now - 100, spoiler: true },
                { timestamp: now, commentModeration: { removed: true } },
              ],
            },
          },
        };
      });
      rendered.rerender(commentCid);
      await waitFor(() => rendered.result.current.editedComment.editedComment);
      expect(rendered.result.current.editedComment.editedComment.removed).toBe(true);
    });

    test("usePubsubSubscribe with no options returns initializing", () => {
      const rendered = renderHook(() => usePubsubSubscribe());
      expect(rendered.result.current.state).toBe("initializing");
    });
  });

  describe("wallets", () => {
    const createSigner = PKC.prototype.createSigner;
    beforeAll(() => {
      PKC.prototype.createSigner = async () => ({
        type: "ed25519",
        privateKey: "mV8GRU5TGScen7UYZOuNQQ1CKe2G46DCc60moM1yLF4",
        publicKey: "lF41sWk/JHHdfQSH5VAR55uGZp0/Cv9/xXxwS+vOOVI",
        address: "12D3KooWKoXpxTwfnjA5ExuFbeverNKhjKy6a4KesBSh3e6VLaW5",
        shortAddress: "KoXpxTwfnjA5",
      });
    });
    afterAll(() => {
      PKC.prototype.createSigner = createSigner;
    });
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("author has only an eth wallet", async () => {
      // on first render, the account is undefined because it's not yet loaded from database
      const rendered = renderHook(() => useAccount());
      const waitFor = testUtils.createWaitFor(rendered);

      // on second render, you get the default generated account
      await waitFor(() => rendered.result.current.author.address);
      const author = rendered.result.current.author;
      expect(author.address).toBe("12D3KooWKoXpxTwfnjA5ExuFbeverNKhjKy6a4KesBSh3e6VLaW5");
      expect(author.wallets.eth.address).toBe("0x26DC15d43Cd2eFe640b14B92B95D8fc56FA73B41");
      expect(typeof author.wallets.eth.timestamp).toBe("number");
      expect(author.wallets.eth.timestamp).toBeLessThan(Date.now() / 1000 + 1);
      expect(typeof author.wallets.eth.signature.signature).toBe("string");
      expect(author.wallets.eth.signature.type).toBe("eip191");
      expect(author.wallets.sol).toBeUndefined();
      await chain.validateEthWallet(author.wallets.eth, rendered.result.current.signer.address);
    });

    test("changing author address keeps the wallet proof", async () => {
      // on first render, the account is undefined because it's not yet loaded from database
      const rendered = renderHook(() => useAccount());
      const waitFor = testUtils.createWaitFor(rendered);

      // on second render, you get the default generated account
      await waitFor(() => rendered.result.current.author.address);
      expect(rendered.result.current.author.address).toBe(
        "12D3KooWKoXpxTwfnjA5ExuFbeverNKhjKy6a4KesBSh3e6VLaW5",
      );
      const previousWallets = rendered.result.current.author.wallets;
      expect(previousWallets.eth.address).toBe("0x26DC15d43Cd2eFe640b14B92B95D8fc56FA73B41");
      expect(typeof previousWallets.eth.timestamp).toBe("number");
      expect(typeof previousWallets.eth.signature.signature).toBe("string");
      expect(previousWallets.eth.signature.type).toBe("eip191");
      expect(previousWallets.sol).toBeUndefined();
      await chain.validateEthWallet(previousWallets.eth, rendered.result.current.signer.address);

      // change author address to a name: the BSIP-22 proof binds the key address, so the wallet stays
      await act(async () => {
        const author = { ...rendered.result.current.author, address: "authoraddress.bso" };
        const account = { ...rendered.result.current, author };
        await accountsActions.setAccount(account);
      });

      await waitFor(() => rendered.result.current.author.address === "authoraddress.bso");
      expect(rendered.result.current.author.address).toBe("authoraddress.bso");
      const wallets = rendered.result.current.author.wallets;
      expect(wallets.eth).toEqual(previousWallets.eth);
      expect(wallets.sol).toBeUndefined();
      await chain.validateEthWallet(wallets.eth, rendered.result.current.signer.address);

      // change author display name, wallets should not update
      const previousEthSignature = wallets.eth.signature.signature;
      await act(async () => {
        const author = { ...rendered.result.current.author, displayName: "John" };
        const account = { ...rendered.result.current, author };
        await accountsActions.setAccount(account);
      });

      await waitFor(() => rendered.result.current.author.displayName === "John");
      expect(rendered.result.current.author.displayName).toBe("John");
      expect(rendered.result.current.author.wallets.eth.signature.signature).toBe(
        previousEthSignature,
      );
    });

    test("changing author address keeps a valid non-signer eth wallet untouched", async () => {
      const rendered = renderHook(() => useAccount());
      const waitFor = testUtils.createWaitFor(rendered);

      await waitFor(() => rendered.result.current.author.address);
      // a wallet the user signed elsewhere (e.g. 5chan Pass), with a BSIP-22 proof over the key address
      const walletKey = "0x0202020202020202020202020202020202020202020202020202020202020202";
      const walletAddress = new ethers.Wallet(walletKey).address;
      const timestamp = Math.floor(Date.now() / 1000);
      const customWallet = {
        address: walletAddress,
        timestamp,
        signature: {
          signature: await new ethers.Wallet(walletKey).signMessage(
            getWalletMessageToSign(
              rendered.result.current.signer.address,
              walletAddress,
              timestamp,
            ),
          ),
          type: "eip191",
        },
      };

      await act(async () => {
        const author = {
          ...rendered.result.current.author,
          address: "custom-author.bso",
          wallets: {
            ...rendered.result.current.author.wallets,
            eth: customWallet,
          },
        };
        const account = { ...rendered.result.current, author };
        await accountsActions.setAccount(account);
      });

      await waitFor(() => rendered.result.current.author.address === "custom-author.bso");
      expect(rendered.result.current.author.wallets.eth).toEqual(customWallet);
    });

    test("an eth wallet with an invalid proof is replaced by the built-in one when saved", async () => {
      const rendered = renderHook(() => useAccount());
      const waitFor = testUtils.createWaitFor(rendered);

      await waitFor(() => rendered.result.current.author.address);
      const builtInAddress = rendered.result.current.author.wallets.eth.address;
      // e.g. a 5chan Pass login signed in the pre-BSIP-22 format
      const invalidWallet = {
        ...rendered.result.current.author.wallets.eth,
        address: "0x0000000000000000000000000000000000000001",
      };

      await act(async () => {
        const author = {
          ...rendered.result.current.author,
          displayName: "Pass user",
          wallets: { ...rendered.result.current.author.wallets, eth: invalidWallet },
        };
        await accountsActions.setAccount({ ...rendered.result.current, author });
      });

      await waitFor(() => rendered.result.current.author.displayName === "Pass user");
      const wallet = rendered.result.current.author.wallets.eth;
      expect(wallet.address).toBe(builtInAddress);
      await chain.validateEthWallet(wallet, rendered.result.current.signer.address);
    });
  });
});
