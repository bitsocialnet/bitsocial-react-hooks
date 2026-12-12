import testUtils from "../../lib/test-utils";
import { setPkcJs } from "../../lib/pkc-js";
import PkcJsMock from "../../lib/pkc-js/pkc-js-mock";
import * as accountsActions from "./accounts-actions";
import * as accountsActionsInternal from "./accounts-actions-internal";
import accountsDatabase from "./accounts-database";
import accountsStore from "./accounts-store";
import communitiesStore from "../communities";

const currentAccount = () => {
  const { accounts, activeAccountId } = accountsStore.getState();
  return accounts[activeAccountId!];
};
const restoreAccountSnapshot = (account: any) =>
  accountsStore.setState(({ accounts }) => ({ accounts: { ...accounts, [account.id]: account } }));
const storedAccount = () => accountsDatabase.accountsDatabase.getItem<any>(currentAccount().id);
// Older actions resolve before their writes; draining the existing database queue makes their
// regression failures about lost data rather than about when the assertion happens to run.
const finishWrites = () => accountsDatabase.repairAccountsMetadata();

const opaqueSettings = { channels: { channel: { privateKey: "owned-channel-key" } } };

describe("account mutations from stale tabs", () => {
  beforeAll(() => setPkcJs(PkcJsMock));
  beforeEach(async () => {
    await testUtils.resetDatabasesAndStores();
  });
  afterEach(() => vi.restoreAllMocks());

  test.each([
    ["subscribe", "subscriptions", [], "new.bso"],
    ["unsubscribe", "subscriptions", ["new.bso"], "new.bso"],
    ["blockAddress", "blockedAddresses", {}, "address"],
    ["unblockAddress", "blockedAddresses", { address: true }, "address"],
    ["blockCid", "blockedCids", {}, "cid"],
    ["unblockCid", "blockedCids", { cid: true }, "cid"],
    ["saveComment", "savedComments", [], "comment-cid"],
    ["unsaveComment", "savedComments", ["comment-cid"], "comment-cid"],
  ])(
    "%s preserves fields another tab saved after this tab opened",
    async (action, field, initial, value) => {
      await accountsActions.setAccount({ ...currentAccount(), [field as string]: initial });
      const staleAccount = currentAccount();
      // The second tab saves an opaque application field through the public account API.
      await accountsActions.setAccount({ ...staleAccount, applicationSettings: opaqueSettings });
      restoreAccountSnapshot(staleAccount);

      await (accountsActions as any)[action as string](value);
      await finishWrites();

      expect((await storedAccount()).applicationSettings).toEqual(opaqueSettings);
    },
  );

  test("subscriptions apply additions and removals to the latest persisted list", async () => {
    await accountsActions.setAccount({ ...currentAccount(), subscriptions: ["remove.bso"] });
    const staleAccount = currentAccount();
    await accountsActions.subscribe("other-tab.bso");
    await finishWrites();
    restoreAccountSnapshot(staleAccount);

    await Promise.all([
      accountsActions.subscribe("this-tab.bso"),
      accountsActions.unsubscribe("remove.bso"),
    ]);
    await finishWrites();

    expect((await storedAccount()).subscriptions).toEqual(["other-tab.bso", "this-tab.bso"]);
    expect(currentAccount().subscriptions).toEqual(["other-tab.bso", "this-tab.bso"]);
  });

  test("setAccount changes only the fields edited from this tab's snapshot", async () => {
    const staleAccount = currentAccount();
    await accountsActions.setAccount({
      ...staleAccount,
      applicationSettings: opaqueSettings,
      subscriptions: ["other-tab.bso"],
    });
    restoreAccountSnapshot(staleAccount);

    await accountsActions.setAccount({ ...staleAccount, mediaIpfsGatewayUrl: "https://new.test" });

    expect(await storedAccount()).toMatchObject({
      applicationSettings: opaqueSettings,
      subscriptions: ["other-tab.bso"],
      mediaIpfsGatewayUrl: "https://new.test",
    });
  });

  test("setAccount still replaces edited fields and deletes explicitly omitted fields", async () => {
    await accountsActions.setAccount({
      ...currentAccount(),
      applicationSettings: opaqueSettings,
      subscriptions: ["old.bso"],
      blockedAddresses: { old: true },
    });
    const { applicationSettings: _removed, ...replacement } = currentAccount();
    await accountsActions.setAccount({ ...replacement, subscriptions: [], blockedAddresses: {} });

    const stored = await storedAccount();
    expect(stored).not.toHaveProperty("applicationSettings");
    expect(stored.subscriptions).toEqual([]);
    expect(stored.blockedAddresses).toEqual({});
  });

  test("setAccount saves shared mutable fields without replacing a newer tab's opaque data", async () => {
    const staleAccount = currentAccount();
    await accountsActions.setAccount({ ...staleAccount, applicationSettings: opaqueSettings });
    restoreAccountSnapshot(staleAccount);
    // This is an existing supported pattern: the shallow account copy still shares author.
    const edited = { ...staleAccount };
    edited.author.displayName = "Mutable edit";
    edited.subscriptions.push("mutable.bso");
    await accountsActions.setAccount(edited);
    expect(await storedAccount()).toMatchObject({
      author: { displayName: "Mutable edit" },
      subscriptions: ["mutable.bso"],
      applicationSettings: opaqueSettings,
    });
  });

  test("repeated role discovery while saving still persists the role", async () => {
    const account = currentAccount();
    const community = {
      address: "repeat.bso",
      roles: { [account.author.publicKey]: { role: "admin" } },
    } as any;
    const discover = () => accountsActionsInternal.addCommunityRoleToAccountsCommunities(community);
    // Delay the first write until a second community update has seen the optimistic role.
    const updateAccount = accountsDatabase.updateAccount.bind(accountsDatabase);
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const write = vi
      .spyOn(accountsDatabase, "updateAccount")
      .mockImplementationOnce(async (...args) => {
        await gate;
        return updateAccount(...args);
      });
    const first = discover();
    try {
      await vi.waitFor(() => expect(write).toHaveBeenCalled());
      expect(currentAccount().communities[community.address]?.role.role).toBe("admin");
      await discover();
    } finally {
      resume();
      await first;
    }
    expect((await storedAccount()).communities[community.address]?.role.role).toBe("admin");
  });

  test("role discovery verifies the durable name after another tab changes it", async () => {
    await accountsActions.setAccount({
      ...currentAccount(),
      author: { ...currentAccount().author, name: "old-author.bso" },
    });
    const staleAccount = currentAccount();
    await accountsActions.setAccount({
      ...staleAccount,
      author: { ...staleAccount.author, address: "new-author.bso" },
    });
    const resolve = vi
      .spyOn(staleAccount.pkc, "resolveAuthorName")
      .mockResolvedValue({ resolvedAuthorName: staleAccount.author.publicKey });
    restoreAccountSnapshot(staleAccount);
    await accountsActionsInternal.addCommunityRoleToAccountsCommunities({
      address: "roles.bso",
      roles: {
        [staleAccount.author.address]: { role: "owner" },
        "new-author.bso": { role: "moderator" },
      },
    } as any);
    await finishWrites();
    const stored = await storedAccount();
    expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ name: "new-author.bso" }));
    expect(stored.author.name).toBe("new-author.bso");
    expect(stored.communities["roles.bso"].role.role).toBe("moderator");
  });

  test("concurrent setAccount calls leave the last committed value in memory", async () => {
    const account = currentAccount();
    await Promise.all([
      accountsActions.setAccount({ ...account, mediaIpfsGatewayUrl: "https://first.test" }),
      accountsActions.setAccount({ ...account, mediaIpfsGatewayUrl: "https://last.test" }),
    ]);
    expect((await storedAccount()).mediaIpfsGatewayUrl).toBe("https://last.test");
    expect(currentAccount().mediaIpfsGatewayUrl).toBe("https://last.test");
  });

  test("a queued revert wins without discarding fields discovered on the previous save", async () => {
    await accountsActions.setAccount({
      ...currentAccount(),
      author: { ...currentAccount().author, displayName: "Al" },
    });
    const local = currentAccount();
    await accountsActions.setAccount({ ...local, applicationSettings: opaqueSettings });
    restoreAccountSnapshot(local);

    await Promise.all([
      accountsActions.setAccount({ ...local, author: { ...local.author, displayName: "Bob" } }),
      accountsActions.setAccount({ ...local, author: { ...local.author, displayName: "Al" } }),
    ]);

    for (const account of [currentAccount(), await storedAccount()]) {
      expect(account.author.displayName).toBe("Al");
      expect(account.applicationSettings).toEqual(opaqueSettings);
    }
  });

  test("a setAccount completion does not restore an account removed from local state", async () => {
    const account = currentAccount();
    const getAccount = accountsDatabase.getAccount.bind(accountsDatabase);
    vi.spyOn(accountsDatabase, "getAccount").mockImplementationOnce(async (id) => {
      const hydrated = await getAccount(id);
      accountsStore.setState(({ accounts }) => {
        const remaining = { ...accounts };
        delete remaining[id];
        return { accounts: remaining };
      });
      return hydrated;
    });
    await accountsActions.setAccount({ ...account, mediaIpfsGatewayUrl: "https://changed.test" });
    expect(accountsStore.getState().accounts[account.id]).toBeUndefined();
  });

  test("a failed subscription cannot roll back a later explicit replacement", async () => {
    let fail!: (error: Error) => void;
    const write = new Promise<never>((_, reject) => {
      fail = reject;
    });
    const setItem = vi
      .spyOn(accountsDatabase.accountsDatabase, "setItem")
      .mockReturnValueOnce(write);
    const subscription = accountsActions.subscribe("a.bso");
    const result = expect(subscription).rejects.toThrow("disk full");
    const replacement = accountsActions.setAccount({
      ...currentAccount(),
      subscriptions: ["b.bso"],
    });
    await vi.waitFor(() => expect(setItem).toHaveBeenCalled());
    fail(Error("disk full"));
    await Promise.all([result, replacement]);
    expect((await storedAccount()).subscriptions).toEqual(["b.bso"]);
    expect(currentAccount().subscriptions).toEqual(["b.bso"]);
    await accountsActions.unsubscribe("b.bso");
  });

  test("subscription changes tolerate a null list in an imported record", async () => {
    const account = await storedAccount();
    const clear = () =>
      accountsDatabase.accountsDatabase.setItem(account.id, { ...account, subscriptions: null });
    await clear();
    await accountsActions.subscribe("a.bso");
    expect((await storedAccount()).subscriptions).toEqual(["a.bso"]);
    await clear();
    await accountsActions.unsubscribe("a.bso");
    expect((await storedAccount()).subscriptions).toEqual([]);
  });

  test("deletion removes a role known only to the other tab", async () => {
    const local = currentAccount();
    const role = { role: { role: "moderator" } } as const;
    await accountsActions.setAccount({
      ...local,
      communities: { "removed.bso": role, "kept.bso": role },
    });
    restoreAccountSnapshot(local);
    await accountsActions.deleteCommunity("removed.bso");
    expect((await storedAccount()).communities).toEqual({ "kept.bso": role });
  });

  test("deleting a community stops a pending role retry under its public key", async () => {
    const local = currentAccount();
    await accountsActions.setAccount({
      ...local,
      author: { ...local.author, name: "changed.bso" },
    });
    restoreAccountSnapshot(local);
    const community = { address: "music.bso", name: "music.bso", publicKey: "music-key" };
    communitiesStore.setState(({ communities }) => ({
      communities: { ...communities, [community.address]: community as any },
    }));
    let resolve!: (result: any) => void;
    const lookup = vi.spyOn(local.pkc, "resolveAuthorName").mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const discovering = accountsActionsInternal.addCommunityRoleToAccountsCommunities({
      address: community.publicKey,
      roles: {
        [local.author.publicKey]: { role: "moderator" },
        "changed.bso": { role: "owner" },
      },
    } as any);
    try {
      await vi.waitFor(() => expect(lookup).toHaveBeenCalled());
      await accountsActions.deleteCommunity(community.address);
    } finally {
      resolve?.({ resolvedAuthorName: local.author.publicKey });
      await discovering;
    }
    expect(currentAccount().communities[community.publicKey]).toBeUndefined();
    expect((await storedAccount()).communities[community.publicKey]).toBeUndefined();
  });

  test("two failed optimistic subscriptions leave neither subscription behind", async () => {
    const account = currentAccount();
    const writes = vi
      .spyOn(accountsDatabase.accountsDatabase, "setItem")
      .mockRejectedValueOnce(Error("first failed"))
      .mockRejectedValueOnce(Error("second failed"));
    const outcomes = await Promise.allSettled([
      accountsActions.subscribe("first.bso"),
      accountsActions.subscribe("second.bso"),
    ]);
    expect(outcomes.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
    expect(currentAccount().subscriptions).toEqual(account.subscriptions);
    expect((await storedAccount()).subscriptions).toEqual(account.subscriptions);
    writes.mockRestore();
    await accountsActions.subscribe("first.bso");
    expect(currentAccount().subscriptions).toContain("first.bso");
  });

  test.each(["upsert", "remove"])(
    "community role %s preserves another tab's account fields and communities",
    async (operation) => {
      const initial = currentAccount();
      const community = {
        address: "role.bso",
        roles: { [initial.author.address]: { role: "owner" } },
      };
      if (operation === "remove") {
        await accountsActionsInternal.addCommunityRoleToAccountsCommunities(community as any);
        await finishWrites();
      }
      const staleAccount = currentAccount();
      await accountsActions.setAccount({
        ...staleAccount,
        applicationSettings: opaqueSettings,
        communities: { ...staleAccount.communities, "other.bso": { role: { role: "owner" } } },
      });
      restoreAccountSnapshot(staleAccount);
      await accountsActionsInternal.addCommunityRoleToAccountsCommunities({
        ...community,
        roles: operation === "remove" ? {} : community.roles,
      } as any);
      await finishWrites();
      const stored = await storedAccount();
      expect(stored.applicationSettings).toEqual(opaqueSettings);
      expect(stored.communities["other.bso"]).toEqual({ role: { role: "owner" } });
      if (operation === "remove") expect(stored.communities["role.bso"]).toBeUndefined();
      else expect(stored.communities["role.bso"].role.role).toBe("owner");
    },
  );

  test.each([5, 6, 7])(
    "loading version %s preserves IndexedDB-cloneable opaque fields",
    async (version) => {
      const account = await storedAccount();
      const opaque: any = { counter: 1n };
      opaque.self = opaque;
      await accountsDatabase.accountsDatabase.setItem(account.id, { ...account, version, opaque });
      const loaded = await accountsDatabase.getAccount(account.id);
      restoreAccountSnapshot(loaded);
      await accountsActions.setAccount({ ...loaded, mediaIpfsGatewayUrl: "https://cloned.test" });
      const stored = await storedAccount();
      expect(stored.opaque.counter).toBe(1n);
      expect(stored.opaque.self).toBe(stored.opaque);
    },
  );

  test("legacy migration does not overwrite a concurrently saved field", async () => {
    const account = await storedAccount();
    const legacyAccount = { ...account, version: 5, savedComments: undefined };
    await accountsDatabase.accountsDatabase.setItem(account.id, legacyAccount);
    const loading = accountsDatabase.getAccount(account.id);
    await accountsDatabase.accountsDatabase.setItem(account.id, {
      ...legacyAccount,
      applicationSettings: opaqueSettings,
    });
    await loading;
    expect((await storedAccount()).applicationSettings).toEqual(opaqueSettings);
    expect((await storedAccount()).version).toBe(accountsDatabase.accountVersion);
  });

  test("a failed subscription write rejects and restores optimistic local state", async () => {
    const before = currentAccount();
    vi.spyOn(accountsDatabase.accountsDatabase, "setItem").mockRejectedValueOnce(
      Error("disk full"),
    );

    await expect(accountsActions.subscribe("failed.bso")).rejects.toThrow("disk full");
    expect(currentAccount().subscriptions).toEqual(before.subscriptions);
    expect((await storedAccount()).subscriptions).toEqual(before.subscriptions);
  });
});
