import { syncAccount, importAccount, setPkcJs } from "../../dist";
import testUtils from "../../dist/lib/test-utils";
import PkcJsMock from "../../dist/lib/pkc-js/pkc-js-mock";
import { exchangeAccountData } from "../../dist/stores/accounts/account-sync-transport";

setPkcJs(PkcJsMock);

it("round trips a private subscription through browser Web Crypto without uploading the signer", async () => {
  await testUtils.resetDatabasesAndStores();
  const seed = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  const account = await importAccount(
    JSON.stringify({
      account: {
        name: "sync fixture",
        id: "other-device",
        version: 8,
        signerSeedExposed: false,
        ethWalletDerivation: "hkdf-v1",
        signer: { privateKey: seed, address: "test-address" },
        author: { address: "test-address" },
        subscriptions: ["private.bso"],
      },
    }),
  );
  const syncUrl = "https://sync.example/store";
  const original = window.fetch;
  let stored;
  let writes = 0;
  window.fetch = async (url, options) => {
    if (!String(url).startsWith(syncUrl)) return original(url, options);
    if (options.method === "PUT") {
      writes++;
      stored = options.body;
      return new Response(null, { status: 201 });
    }
    return stored
      ? new Response(stored, { headers: { ETag: '"v1"' } })
      : new Response(null, { status: 404 });
  };
  try {
    await syncAccount({ syncUrl, accountName: account.name });
    expect(stored.byteLength).toBe(65536);
    let snapshot;
    await exchangeAccountData({
      syncUrl,
      seed,
      merge: async (remote) => {
        snapshot = remote;
        return remote;
      },
    });
    expect(snapshot.metadata.subscriptions).toContainEqual({
      value: "private.bso",
      removed: false,
      updatedAt: 0,
    });
    expect(JSON.stringify(snapshot)).not.toContain(seed);
    expect(JSON.stringify(snapshot)).not.toContain(account.name);
    expect(writes).toBe(1);
  } finally {
    window.fetch = original;
    await testUtils.resetDatabasesAndStores();
  }
});
