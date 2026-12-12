import localForage from "localforage";
import { updateStoredAccount } from "../../dist/stores/accounts/account-record";

it("keeps both changes when independent IndexedDB writers update the same account", async () => {
  const name = `account-record-test-${crypto.randomUUID()}`;
  const openStore = () => localForage.createInstance({ name, driver: localForage.INDEXEDDB });
  const creator = openStore();
  const viewer = openStore();
  try {
    await creator.setItem("account", { id: "account", subscriptions: [] });
    await viewer.ready();

    await Promise.all([
      updateStoredAccount(creator, "account", (account) => ({
        ...account,
        channelSettings: { ownershipKey: "saved-key" },
      })),
      updateStoredAccount(viewer, "account", (account) => ({
        ...account,
        subscriptions: [...account.subscriptions, "videos.bso"],
      })),
    ]);

    expect(await viewer.getItem("account")).toEqual({
      id: "account",
      channelSettings: { ownershipKey: "saved-key" },
      subscriptions: ["videos.bso"],
    });
  } finally {
    await creator.dropInstance({ name });
  }
});
