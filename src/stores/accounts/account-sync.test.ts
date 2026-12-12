import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { isAccountComment } from "../../hooks/accounts/accounts";
import { restorePkcJs, setPkcJs } from "../../lib/pkc-js";
import PkcJsMock, { PKC } from "../../lib/pkc-js/pkc-js-mock";
import testUtils from "../../lib/test-utils";
import {
  blockAddress,
  blockCid,
  createAccount,
  deleteComment,
  exportAccount,
  importAccount,
  setAccount,
  subscribe,
  unblockAddress,
  unsubscribe,
} from "./accounts-actions";
import accountsStore from "./accounts-store";
import { startAccountSync, syncAccount } from "./account-sync";

const signer = {
  type: "ed25519",
  privateKey: "Q2dsIzBWgHZuof0Aq1KhtMhmW2z5gM8NYY0NL+daBcI",
  address: "12D3KooWNzFJQ7CCcSCZNg7925WWHMzqVS4qe663PfQ3uBNCHZQb",
};

type BlobVersion = { etag: string; body: Buffer };

async function listen() {
  const blobs = new Map<string, BlobVersion>();
  const requests: string[] = [];
  const state = { staleRead: undefined as BlobVersion | undefined, conflicts: 0, writes: 0 };
  const server = createServer((req, res) => {
    const path = req.url!;
    requests.push(path);
    if (req.method === "GET") {
      const record = state.staleRead ?? blobs.get(path);
      state.staleRead = undefined;
      if (!record) res.writeHead(404).end();
      else res.writeHead(200, { ETag: record.etag }).end(record.body);
      return;
    }
    if (req.method !== "PUT") {
      res.writeHead(405).end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const current = blobs.get(path);
      const matches = current
        ? req.headers["if-match"] === current.etag
        : req.headers["if-none-match"] === "*";
      if (!matches) {
        state.conflicts++;
        res.writeHead(412).end();
        return;
      }
      const etag = `"opaque-${++state.writes}"`;
      blobs.set(path, { etag, body: Buffer.concat(chunks) });
      res.writeHead(204, { ETag: etag }).end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject).listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    syncUrl: `http://127.0.0.1:${port}/account-sync`,
    blobs,
    requests,
    state,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

// The mock databases retain per-account history across resets. Use a fresh local ID on each device.
async function device(name: string) {
  await testUtils.resetDatabasesAndStores();
  vi.spyOn(PKC.prototype, "createSigner").mockResolvedValueOnce({ ...signer });
  await createAccount(name);
  const { accounts, accountNamesToAccountIds } = accountsStore.getState();
  const account = accounts[accountNamesToAccountIds[name]];
  const pkcOptions = { ...account.pkcOptions, ipfsGatewayUrls: [`https://${name}.example`] };
  await setAccount({ ...account, pkcOptions });
  return accountsStore.getState().accounts[account.id];
}

describe("encrypted account sync across devices", () => {
  let relay: Awaited<ReturnType<typeof listen>>;
  beforeAll(() => setPkcJs(PkcJsMock));
  beforeEach(async () => {
    relay = await listen();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await relay.close();
  });
  afterAll(() => restorePkcJs());

  test("a conflicting write preserves both devices' changes and privately restores an aliased post", async () => {
    const { syncUrl, blobs, state } = relay;
    const desktop = await device("desktop");
    const communityAddress = "private-board.bso";
    const cid = "QmYHzA8euDgUpNy3fh7JRwpPwt6jCgF35YTutYkyGGyr8f";
    const post = {
      cid,
      communityAddress,
      content: "private history",
      timestamp: 1000,
      challengeAnswers: ["local-only answer"],
      author: { publicKey: "alias", wallets: { eth: { signature: "local login proof" } } },
      signature: { publicKey: "alias" },
    };
    const target = { commentCid: cid, communityAddress };
    const { account } = JSON.parse(await exportAccount(desktop.name));
    await importAccount(
      JSON.stringify({
        account,
        accountComments: [post],
        accountVotes: [{ ...target, vote: 1, timestamp: 1001 }],
        accountEdits: [{ ...target, clientId: "my-edit", content: "edited text", timestamp: 1002 }],
      }),
    );
    await subscribe(communityAddress, desktop.name);
    await blockAddress("blocked-author", desktop.name);
    await syncAccount({ syncUrl, accountName: desktop.name });
    const [[path, first]] = [...blobs];
    expect(path).toMatch(/^\/account-sync\/[0-9a-f]{64}$/);
    expect(first.body.byteLength).toBe(64 * 1024);
    for (const secret of [
      signer.address,
      signer.privateKey,
      cid,
      communityAddress,
      post.content,
      "edited text",
    ]) {
      expect(first.body.includes(secret)).toBe(false);
    }

    // The phone reads the first version just before the desktop's second write wins the race.
    await subscribe("later.bso", desktop.name);
    await syncAccount({ syncUrl, accountName: desktop.name });
    const staleDesktop = await exportAccount(desktop.name);
    const phone = await device("phone");
    expect(phone.id).not.toBe(desktop.id);
    expect(isAccountComment(post, { accountName: phone.name })).toBe(false);
    await subscribe("phone.bso", phone.name);
    await blockCid("phone-block", phone.name);
    state.staleRead = first;
    const onError = vi.fn();
    const stop = startAccountSync({ syncUrl, accountName: phone.name, onError });
    try {
      await vi.waitFor(
        () => {
          expect(onError).not.toHaveBeenCalled();
          expect(state.writes).toBe(3);
        },
        { timeout: 2000 },
      );
    } finally {
      stop();
    }
    expect(state.conflicts).toBe(1);
    expect(new Set(relay.requests)).toEqual(new Set([path]));
    expect(isAccountComment(post, { accountName: phone.name })).toBe(true);
    const synced = accountsStore.getState();
    expect(synced.accounts[phone.id]).toMatchObject({
      name: "phone",
      pkcOptions: { ipfsGatewayUrls: ["https://phone.example"] },
      blockedAddresses: { "blocked-author": true },
    });
    expect(new Set(synced.accounts[phone.id].subscriptions)).toEqual(
      new Set([communityAddress, "later.bso", "phone.bso"]),
    );
    expect(synced.accountsComments[phone.id]).toHaveLength(1);
    expect(synced.accountsComments[phone.id][0]).not.toHaveProperty("challengeAnswers");
    expect(synced.accountsComments[phone.id][0].author).not.toHaveProperty("wallets");
    expect(JSON.parse(staleDesktop).accountComments[0].author.wallets.eth.signature).toBe(
      "local login proof",
    );
    expect(synced.accountsVotes[phone.id][cid].vote).toBe(1);
    expect(synced.accountsEditsSummaries[phone.id][cid].content.value).toBe("edited text");

    await unsubscribe(communityAddress, phone.name);
    await unblockAddress("blocked-author", phone.name);
    await deleteComment(cid, phone.name);
    await syncAccount({ syncUrl, accountName: phone.name });

    // Reopen the desktop with its offline history. The phone's deletions must survive both
    // that stale copy and a reload from disk.
    await testUtils.resetDatabasesAndStores();
    const restored = await importAccount(staleDesktop);
    expect(isAccountComment(post, { accountName: restored.name })).toBe(true);
    await syncAccount({ syncUrl, accountName: restored.name });
    await testUtils.resetStores();
    const reloaded = accountsStore.getState().accounts[restored.id];
    expect(reloaded.name).toBe("desktop");
    expect(reloaded.pkcOptions.ipfsGatewayUrls).toEqual(["https://desktop.example"]);
    expect(new Set(reloaded.subscriptions)).toEqual(new Set(["later.bso", "phone.bso"]));
    expect(reloaded.blockedAddresses["blocked-author"]).toBeUndefined();
    expect(reloaded.blockedCids["phone-block"]).toBe(true);
    expect(isAccountComment(post, { accountName: restored.name })).toBe(false);
    const saved = JSON.parse(await exportAccount(restored.name));
    expect(saved.accountComments).toEqual([]);
    expect(saved.accountVotes).toHaveLength(1);
    expect(saved.accountEdits).toHaveLength(1);
  });

  test("same-second votes and edits converge without changing a device's submission order", async () => {
    const { syncUrl, state } = relay;
    const target = { commentCid: "thread", communityAddress: "forum.bso", timestamp: 100 };
    const up = { ...target, vote: 1 };
    const down = { ...target, vote: -1 };
    const first = { ...target, clientId: "z", content: "first" };
    const second = { ...target, clientId: "a", content: "second" };
    const other = { ...target, clientId: "b", content: "phone" };

    const desktop = await device("desktop");
    await importAccount(
      JSON.stringify({
        account: JSON.parse(await exportAccount(desktop.name)).account,
        accountVotes: [down, up],
        accountEdits: [first, second],
      }),
    );
    await syncAccount({ syncUrl, accountName: desktop.name });
    const oldDesktop = await exportAccount(desktop.name);

    // This device already has the committed vote in its history, but it isn't the latest.
    const phone = await device("phone");
    await importAccount(
      JSON.stringify({
        account: JSON.parse(await exportAccount(phone.name)).account,
        accountVotes: [up, down],
        accountEdits: [other],
      }),
    );
    expect(accountsStore.getState().accountsVotes[phone.id].thread.vote).toBe(-1);
    await syncAccount({ syncUrl, accountName: phone.name });
    expect(state.writes).toBe(2);
    const savedPhone = await exportAccount(phone.name);
    expect(JSON.parse(savedPhone).accountEdits).toEqual([first, second, other]);
    expect(accountsStore.getState().accountsVotes[phone.id].thread.vote).toBe(1);
    expect(accountsStore.getState().accountsEditsSummaries[phone.id].thread.content.value).toBe(
      "phone",
    );

    for (const backup of [oldDesktop, savedPhone]) {
      await testUtils.resetDatabasesAndStores();
      const restored = await importAccount(backup);
      await syncAccount({ syncUrl, accountName: restored.name });
      await testUtils.resetStores();
      const current = accountsStore.getState();
      expect(current.accountsVotes[restored.id].thread.vote).toBe(1);
      expect(current.accountsEditsSummaries[restored.id].thread.content.value).toBe("phone");
      expect(JSON.parse(await exportAccount(restored.name)).accountEdits).toEqual([
        first,
        second,
        other,
      ]);
      expect(state.writes).toBe(2);
    }
  });

  test("a pre-v8 seed is rejected before contacting the server", async () => {
    await testUtils.resetDatabasesAndStores();
    const legacy = await importAccount(
      JSON.stringify({
        account: {
          id: "old",
          name: "legacy",
          signer,
          version: 7,
          author: { address: signer.address },
        },
      }),
    );
    expect(legacy.signerSeedExposed).toBe(true);
    await expect(syncAccount({ syncUrl: relay.syncUrl, accountName: legacy.name })).rejects.toThrow(
      /legacy wallet key/i,
    );
    expect(relay.requests).toEqual([]);
  });
});
