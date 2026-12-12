import accountsStore from "./accounts-store";
import accountsDatabase from "./accounts-database";
import { withPublisher } from "./publish-with-recovery";
import { setPkcJs, restorePkcJs } from "../../lib/pkc-js";
import PkcJsMock, { PKC } from "../../lib/pkc-js/pkc-js-mock";
import testUtils from "../../lib/test-utils";
import {
  createAccount,
  deleteAccount,
  deleteComment,
  mergeImportedAccountHistory,
  setActiveAccount,
  subscribe,
  unsubscribe,
} from "./accounts-actions";
import { startAccountSync, syncAccount } from "./account-sync";
import * as transport from "./account-sync-transport";
import {
  commentDeletionKeys,
  getSyncMetadata,
  mergeSyncMetadata,
  trackListChanges,
  wasDeleted,
} from "./sync-metadata";

const syncUrl = "https://sync.example/";
const signer = {
  type: "ed25519",
  privateKey: "Q2dsIzBWgHZuof0Aq1KhtMhmW2z5gM8NYY0NL+daBcI",
  address: "12D3KooWNzFJQ7CCcSCZNg7925WWHMzqVS4qe663PfQ3uBNCHZQb",
};

describe("account sync sessions", () => {
  beforeAll(() => setPkcJs(PkcJsMock));
  beforeEach(async () => {
    await testUtils.resetDatabasesAndStores();
    vi.spyOn(PKC.prototype, "createSigner").mockResolvedValueOnce(signer);
    await createAccount("sync-test");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  afterAll(() => restorePkcJs());

  test("batches updates, remains bound to the named signer, and stops on deletion", async () => {
    const exchange = vi.spyOn(transport, "exchangeAccountData").mockResolvedValue();
    const { accounts, activeAccountId } = accountsStore.getState();
    const other = accounts[activeAccountId!];
    expect(other.signer.privateKey).not.toBe(signer.privateKey);
    await setActiveAccount("sync-test");
    vi.useFakeTimers();
    const stop = startAccountSync({ syncUrl, accountName: "sync-test" });
    try {
      await vi.waitFor(() => expect(exchange).toHaveBeenCalledTimes(1));
      await setActiveAccount(other.name);
      await subscribe("one.bso", "sync-test");
      await subscribe("two.bso", "sync-test");
      await unsubscribe("one.bso", "sync-test");
      await vi.advanceTimersByTimeAsync(59_000);
      expect(exchange).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1000);
      await vi.waitFor(() => expect(exchange).toHaveBeenCalledTimes(2));
      expect(exchange.mock.calls[1][0].seed).toBe(signer.privateKey);
      await deleteAccount("sync-test");
      expect(exchange.mock.calls[1][0].signal?.aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(exchange).toHaveBeenCalledTimes(2);
    } finally {
      stop();
    }
  });

  test("one sync compacts durable tombstones even after an interrupted local deletion", async () => {
    const { accounts, accountNamesToAccountIds } = accountsStore.getState();
    const account = accounts[accountNamesToAccountIds["sync-test"]];
    const rows = Array.from({ length: 6 }, (_, i) => ({
      timestamp: i + 1,
      cid: "c" + i,
      communityAddress: "one.bso",
      content: String(i),
    }));
    await mergeImportedAccountHistory(account, { accountComments: rows });
    const singleDelete = vi
      .spyOn(accountsDatabase, "deleteAccountComment")
      .mockRejectedValueOnce(Error("interrupted"));
    await expect(deleteComment("c2", account.name)).rejects.toThrow("interrupted");
    singleDelete.mockClear();
    const remaining = ["c1", "c3", "c5"];
    const cids = (items: any[]) => items.map((row) => row.cid);
    vi.spyOn(transport, "exchangeAccountData").mockImplementation(async ({ merge }) => {
      const remote: any = await merge(undefined);
      remote.metadata.deletedComments = [rows[0], rows[2], rows[4]]
        .flatMap(commentDeletionKeys)
        .sort();
      remote.accountComments = remote.accountComments.filter((row: any) =>
        remaining.includes(row.cid),
      );
      expect(await merge(remote)).toEqual(remote);
    });
    await syncAccount({ syncUrl, accountName: account.name });
    const stored = JSON.parse(await accountsDatabase.getExportedAccountJson(account.id));
    expect(cids(stored.accountComments)).toEqual(remaining);
    const state = accountsStore.getState();
    expect(cids(state.accountsComments[account.id])).toEqual(remaining);
    expect(state.accountsCommentsIndexes[account.id].byCommunityAddress["one.bso"]).toEqual([
      0, 1, 2,
    ]);
    expect(state.commentCidsToAccountsComments.c3.accountCommentIndex).toBe(1);
    expect(singleDelete).not.toHaveBeenCalled();
  });

  test("moderation and link metadata cannot split a pending post from its confirmed copy", async () => {
    const id = accountsStore.getState().accountNamesToAccountIds["sync-test"];
    const post = { timestamp: 10, communityAddress: "one.bso", link: "https://example.org/image" };
    const confirmed = {
      ...post,
      cid: "posted",
      nsfw: true,
      spoiler: true,
      flairs: [{ text: "marked" }],
    };
    await accountsDatabase.addAccountComment(id, post);
    await accountsDatabase.mergeAccountHistory(id, { accountComments: [confirmed] });
    expect((await accountsDatabase.getAccountComments(id)).map((row) => row.cid)).toEqual([
      "posted",
    ]);
    expect(wasDeleted(new Set(commentDeletionKeys(confirmed)), post)).toBe(true);
    const preview = { ...post, linkWidth: 320, linkHeight: 240, linkHtmlTagName: "img" };
    expect(wasDeleted(new Set(commentDeletionKeys(post)), preview)).toBe(true);
  });

  test("an empty remote still finishes a locally recorded deletion before export", async () => {
    const { accounts, accountNamesToAccountIds } = accountsStore.getState();
    const account = accounts[accountNamesToAccountIds["sync-test"]];
    const row = { cid: "removed", timestamp: 1, communityAddress: "one.bso" };
    await mergeImportedAccountHistory(account, { accountComments: [row] });
    const metadata = getSyncMetadata(account);
    metadata.deletedComments = commentDeletionKeys(row);
    await accountsDatabase.mergeSyncSettings(account.id, account.signer.privateKey, metadata);
    vi.spyOn(transport, "exchangeAccountData").mockImplementation(async ({ merge }) => {
      expect(await merge(undefined)).toMatchObject({ accountComments: [] });
    });
    await syncAccount({ syncUrl, accountName: account.name });
    expect(
      JSON.parse(await accountsDatabase.getExportedAccountJson(account.id)).accountComments,
    ).toEqual([]);
    expect(accountsStore.getState().accountsComments[account.id]).toEqual([]);
  });

  test("the same cross-tab lock guards optimistic publication and the sync snapshot", async () => {
    const { accounts, accountNamesToAccountIds } = accountsStore.getState();
    const account = accounts[accountNamesToAccountIds["sync-test"]];
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "locks");
    let publishingElsewhere = true;
    let held = false;
    let name: string | undefined;
    const request = vi.fn(async (key: string, options: any, run: any) => {
      if (typeof options === "function") return options({ name: key });
      if (options.mode === "shared") {
        name = key;
        held = true;
        try {
          return await run({ name: key });
        } finally {
          held = false;
        }
      }
      expect(key).toBe(name);
      expect(options.ifAvailable).toBe(true);
      return run(publishingElsewhere ? null : { name: key });
    });
    Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
    try {
      await withPublisher(account, async () => expect(held).toBe(true));
      const upload = vi.fn();
      vi.spyOn(transport, "exchangeAccountData").mockImplementation(async ({ merge }) => {
        upload(await merge(undefined));
      });
      await expect(syncAccount({ syncUrl, accountName: account.name })).rejects.toThrow(
        /publication/,
      );
      expect(upload).not.toHaveBeenCalled();
      publishingElsewhere = false;
      await syncAccount({ syncUrl, accountName: account.name });
      expect(upload).toHaveBeenCalledOnce();
      expect(held).toBe(false);
    } finally {
      if (descriptor) Object.defineProperty(navigator, "locks", descriptor);
      else Reflect.deleteProperty(navigator, "locks");
    }
  });

  test("a stale deletion or watcher cannot overwrite the row that shifted into its index", async () => {
    const id = accountsStore.getState().accountNamesToAccountIds["sync-test"];
    const a = { cid: "first", timestamp: 10, communityAddress: "one.bso" };
    const b = { cid: "second", timestamp: 11, communityAddress: "one.bso" };
    await accountsDatabase.addAccountComment(id, a);
    await accountsDatabase.addAccountComment(id, b);
    await accountsDatabase.deleteAccountComment(id, 0, a);
    await accountsDatabase.deleteAccountComment(id, 0, a);
    await accountsDatabase.addAccountComment(id, a, 0, a.cid);
    const stored = JSON.parse(await accountsDatabase.getExportedAccountJson(id));
    expect(stored.accountComments).toEqual([b]);
    expect(stored.account.syncMetadata.deletedComments).not.toContain("cid:second");
  });

  test("an export spanning an entire failed publication cannot upload its optimistic vote", async () => {
    const { accounts, accountNamesToAccountIds } = accountsStore.getState();
    const account = accounts[accountNamesToAccountIds["sync-test"]];
    const previous = { commentCid: "comment", vote: 1, timestamp: 100 };
    await accountsDatabase.addAccountVote(account.id, previous);
    const read = accountsDatabase.getExportedAccountJson;
    vi.spyOn(accountsDatabase, "getExportedAccountJson").mockImplementationOnce((id) =>
      withPublisher(account, async () => {
        await accountsDatabase.addAccountVote(id, { ...previous, vote: -1, timestamp: 200 });
        const snapshot = await read(id);
        await accountsDatabase.addAccountVote(id, previous);
        return snapshot;
      }),
    );
    const upload = vi.fn();
    vi.spyOn(transport, "exchangeAccountData").mockImplementation(async ({ merge }) => {
      upload(await merge(undefined));
    });
    await expect(syncAccount({ syncUrl, accountName: "sync-test" })).rejects.toThrow(/publication/);
    expect(upload).not.toHaveBeenCalled();
    await syncAccount({ syncUrl, accountName: "sync-test" });
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ accountVotes: [previous] }));
  });

  test("a rejected optimistic vote cannot override its rollback in the encrypted snapshot", async () => {
    const { accounts, accountNamesToAccountIds } = accountsStore.getState();
    const account = accounts[accountNamesToAccountIds["sync-test"]];
    const previous = { commentCid: "comment", vote: 1, timestamp: 100 };
    const exchange = vi
      .spyOn(transport, "exchangeAccountData")
      .mockImplementation(async ({ merge }) => {
        const snapshot: any = await merge(undefined);
        expect(snapshot.accountVotes).toEqual([previous]);
      });
    await accountsDatabase.addAccountVote(account.id, previous);
    await withPublisher(account, async () => {
      await accountsDatabase.addAccountVote(account.id, { ...previous, vote: -1, timestamp: 200 });
      await expect(syncAccount({ syncUrl, accountName: "sync-test" })).rejects.toThrow(
        /publication/,
      );
      expect(exchange).not.toHaveBeenCalled();
      await accountsDatabase.addAccountVote(account.id, previous);
    });
    await syncAccount({ syncUrl, accountName: "sync-test" });
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  test("different cached data for the same post does not trigger perpetual rewrites", async () => {
    const id = accountsStore.getState().accountNamesToAccountIds["sync-test"];
    await accountsDatabase.addAccountComment(id, {
      cid: "posted",
      timestamp: 10,
      communityAddress: "one.bso",
      upvoteCount: 8,
    });
    vi.spyOn(transport, "exchangeAccountData").mockImplementation(async ({ merge }) => {
      const remote: any = await merge(undefined);
      remote.accountComments[0].upvoteCount = 1;
      expect(await merge(remote)).toEqual(remote);
    });
    await syncAccount({ syncUrl, accountName: "sync-test" });
    const local = JSON.parse(await accountsDatabase.getExportedAccountJson(id));
    expect(local.accountComments[0].upvoteCount).toBe(8);
  });

  test("stop cancels a running exchange without reporting a failure", async () => {
    const onError = vi.fn();
    const exchange = vi
      .spyOn(transport, "exchangeAccountData")
      .mockImplementation(
        ({ signal }) =>
          new Promise((_, reject) =>
            signal?.addEventListener("abort", () => reject(Error("aborted"))),
          ),
      );
    const stop = startAccountSync({ syncUrl, accountName: "sync-test", onError });
    await vi.waitFor(() => expect(exchange).toHaveBeenCalledTimes(1));
    stop();
    expect(exchange.mock.calls[0][0].signal?.aborted).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onError).not.toHaveBeenCalled();
  });

  test("rejects malformed remote data before applying a removal", async () => {
    await subscribe("one.bso", "sync-test");
    const exchange = vi
      .spyOn(transport, "exchangeAccountData")
      .mockImplementation(async ({ merge }) => {
        const initial: any = await merge(undefined);
        expect(initial.metadata.subscriptions[0].removed).toBe(false);
        const invalid = structuredClone(initial);
        invalid.metadata.subscriptions[0].removed = true;
        invalid.accountVotes.push({ commentCid: "__proto__" });
        await expect(merge(invalid)).rejects.toThrow("Invalid account sync snapshot");
        expect(await merge(undefined)).toEqual(initial);
      });
    await syncAccount({ syncUrl, accountName: "sync-test" });
    expect(exchange).toHaveBeenCalledOnce();
  });
});

test("removals win ties and a deliberate resubscribe advances a frozen clock", () => {
  const current = { subscriptions: ["forum.bso"] };
  const saved = getSyncMetadata(current);
  saved.subscriptions[0].updatedAt = 4_000_000_000_000;
  const removed = structuredClone(saved);
  removed.subscriptions[0].removed = true;
  const merged = mergeSyncMetadata({ ...current, syncMetadata: saved }, removed);
  expect(merged.subscriptions).toEqual([]);
  const next = trackListChanges(merged, { ...merged, ...current });
  expect(mergeSyncMetadata(next, removed).subscriptions).toEqual(["forum.bso"]);
});

test("tombstones distinguish same-second replies and cover both pending and confirmed copies", () => {
  const post = {
    timestamp: 10,
    communityAddress: "community",
    parentCid: "parent",
    content: "distinct private text",
  };
  const deleted = new Set(commentDeletionKeys(post));
  expect([...deleted].join("")).not.toContain(post.content);
  expect(wasDeleted(deleted, { ...post, cid: "later" })).toBe(true);
  expect(wasDeleted(deleted, { ...post, content: "unrelated", cid: "other" })).toBe(false);
  const alice = new Set(commentDeletionKeys({ ...post, author: { publicKey: "alice" } }));
  expect(
    wasDeleted(alice, {
      ...post,
      cid: "same-signer",
      author: { publicKey: "alice", name: "new.bso" },
    }),
  ).toBe(true);
  expect(wasDeleted(alice, { ...post, cid: "other-signer", author: { publicKey: "bob" } })).toBe(
    false,
  );
  const gallery = [{ url: "https://example.com/one.png", htmlTagName: "img" }];
  const removedGallery = new Set(commentDeletionKeys({ ...post, gallery }));
  expect(
    wasDeleted(removedGallery, {
      ...post,
      gallery: [{ htmlTagName: "img", url: gallery[0].url }],
      cid: "later",
    }),
  ).toBe(true);
  expect(
    wasDeleted(removedGallery, {
      ...post,
      gallery: [{ url: "https://example.com/two.png", htmlTagName: "img" }],
      cid: "other",
    }),
  ).toBe(false);
  const confirmed = new Set(commentDeletionKeys({ ...post, cid: "later" }));
  expect(wasDeleted(confirmed, post)).toBe(true);
  expect(wasDeleted(confirmed, { ...post, cid: "other" })).toBe(false);
});
