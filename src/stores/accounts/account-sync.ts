import { getPublicationGeneration, isPublishing, withSyncHistory } from "./publish-with-recovery";
import { retryFailedRollbacks } from "./publication-rollbacks";
import isEqual from "../../lib/is-equal";
import type { Account, AccountSyncOptions } from "../../types";
import accountsStore from "./accounts-store";
import accountsDatabase from "./accounts-database";
import {
  applySyncCommentDeletions,
  applySyncSettings,
  mergeImportedAccountHistory,
} from "./accounts-actions";
import { getSyncMetadata, syncFields, wasDeleted, type SyncMetadata } from "./sync-metadata";

type HistoryRow = Record<string, any>;
type Snapshot = {
  version: 1;
  metadata: SyncMetadata;
  accountComments: HistoryRow[];
  accountVotes: HistoryRow[];
  accountEdits: HistoryRow[];
};

const validKey = (key: unknown): key is string =>
  typeof key === "string" &&
  !!key &&
  !Object.prototype.hasOwnProperty.call(Object.prototype, key) &&
  key !== "prototype";

const rows = (items: unknown, valid: (item: HistoryRow) => boolean) =>
  Array.isArray(items) &&
  items.every((item) => item && typeof item === "object" && !Array.isArray(item) && valid(item));

function parseSnapshot(data: unknown): Snapshot {
  const snapshot = data as Snapshot;
  const meta = snapshot?.metadata;
  if (
    snapshot?.version !== 1 ||
    !meta ||
    !syncFields.every((field) =>
      rows(
        meta[field],
        (entry) =>
          validKey(entry.value) &&
          typeof entry.removed === "boolean" &&
          Number.isSafeInteger(entry.updatedAt) &&
          entry.updatedAt >= 0,
      ),
    ) ||
    !Array.isArray(meta.deletedComments) ||
    !meta.deletedComments.every(
      (key) =>
        typeof key === "string" &&
        (key.startsWith("cid:") || key.startsWith("pending:") || key.startsWith("unconfirmed:")),
    ) ||
    !rows(snapshot.accountComments, (item) =>
      item.cid
        ? validKey(item.cid)
        : Number.isFinite(item.timestamp) && validKey(item.communityAddress),
    ) ||
    !rows(snapshot.accountVotes, (item) => validKey(item.commentCid)) ||
    !rows(snapshot.accountEdits, (item) => validKey(item.commentCid || item.communityAddress))
  ) {
    throw Error("Invalid account sync snapshot");
  }
  return snapshot;
}

// Settings, credentials, cached replies, and publication challenge answers never leave
// the device. Use only history arrays, never the account backup as a sync plaintext.
const localFields = new Set([
  "signer",
  "privateKey",
  "wallets",
  "clients",
  "accountId",
  "index",
  "moderationNotifications",
  "raw",
  "pkc",
  "pkcOptions",
  "challengeRequest",
  "challengeAnswers",
  "replies",
  "syncUrl",
  "__proto__",
  "constructor",
  "prototype",
]);
const stripLocalFields = (value: unknown) =>
  JSON.parse(JSON.stringify(value, (key, item) => (localFields.has(key) ? undefined : item)));

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byTime = (a: HistoryRow, b: HistoryRow) =>
  (a.timestamp ?? 0) - (b.timestamp ?? 0) ||
  compare(
    a.cid ?? a.commentCid ?? a.communityAddress ?? "",
    b.cid ?? b.commentCid ?? b.communityAddress ?? "",
  );

const snapshotOf = (backup: any, remote?: Snapshot) => {
  const metadata = getSyncMetadata(backup.account);
  for (const field of syncFields) metadata[field].sort((a, b) => compare(a.value, b.value));
  metadata.deletedComments.sort();
  const deleted = new Set(metadata.deletedComments);
  // The last appended vote wins locally, including a rollback to an older verified vote.
  const votes = new Map<string, HistoryRow>();
  for (const vote of backup.accountVotes) votes.set(vote.commentCid, vote);
  // Two devices can cache different local fields for the same effective vote.
  for (const vote of remote?.accountVotes ?? []) {
    const current = votes.get(vote.commentCid);
    if (current && current.timestamp === vote.timestamp && current.vote === vote.vote)
      votes.set(vote.commentCid, vote);
  }
  // A previously synced CID identifies the same post on every device. Don't rewrite it
  // on every poll because of device-local vote counts or updates to cached data.
  const known = new Map(
    remote?.accountComments.filter((row) => row.cid).map((row) => [row.cid, row]),
  );
  return parseSnapshot(
    stripLocalFields({
      version: 1,
      metadata,
      accountComments: backup.accountComments
        .filter((item: HistoryRow) => !wasDeleted(deleted, item))
        .map((item: HistoryRow) => known.get(item.cid) ?? item)
        .sort(byTime),
      accountVotes: [...votes.values()].sort(byTime),
      // Stable sort keeps the last submission for a target last, even within one second.
      accountEdits: backup.accountEdits.sort(byTime),
    }),
  );
};

function checkAccount(account: Account | undefined, seed?: string): asserts account is Account {
  if (!account?.signer?.privateKey || (seed && seed !== account.signer.privateKey))
    throw Error("Account unavailable for sync");
  if (
    !(account.version >= 8) ||
    account.ethWalletDerivation !== "hkdf-v1" ||
    account.signerSeedExposed !== false
  )
    throw Error("Account sync requires a signer never used as a legacy wallet key");
}

function selectAccount(accountName?: string) {
  const { accounts, activeAccountId, accountNamesToAccountIds } = accountsStore.getState();
  const id = accountName === undefined ? activeAccountId : accountNamesToAccountIds[accountName];
  const account = id ? accounts[id] : undefined;
  checkAccount(account);
  return account;
}

async function exchange(account: Account, syncUrl: string, signal: AbortSignal) {
  const { exchangeAccountData } = await import("./account-sync-transport");
  const seed = account.signer.privateKey;
  // A publication can start and roll back while the history reads are in flight.
  const generation = getPublicationGeneration(account.id);
  const ensureCurrent = () => {
    signal.throwIfAborted();
    if (isPublishing(account.id) || getPublicationGeneration(account.id) !== generation)
      throw Error("Account sync deferred during publication");
    checkAccount(accountsStore.getState().accounts[account.id], seed);
  };
  const read = async () => {
    ensureCurrent();
    const backup = JSON.parse(await accountsDatabase.getExportedAccountJson(account.id));
    ensureCurrent();
    checkAccount(backup.account, seed);
    return backup;
  };
  signal.throwIfAborted();
  await retryFailedRollbacks(account.id);
  ensureCurrent();
  checkAccount(
    (await accountsDatabase.accountsDatabase.getItem<Account>(account.id)) ?? undefined,
    seed,
  );
  await exchangeAccountData({
    syncUrl,
    seed,
    signal,
    merge: (data) =>
      withSyncHistory(account.id, async () => {
        ensureCurrent();
        let remote: Snapshot | undefined;
        if (data !== undefined) {
          remote = parseSnapshot(stripLocalFields(data));
          const backup = await read();
          const local = snapshotOf(backup, remote);
          ensureCurrent();
          const deletedKeys = new Set(local.metadata.deletedComments);
          const hasDeletedRows = accountsStore
            .getState()
            .accountsComments[account.id]?.some((item) => wasDeleted(deletedKeys, item));
          if (
            !hasDeletedRows &&
            local.accountComments.length === backup.accountComments.length &&
            isEqual(local, remote)
          )
            return local;
          const deleted = await applySyncSettings(account, remote.metadata);
          ensureCurrent();
          await mergeImportedAccountHistory(
            account,
            {
              ...remote,
              accountComments: remote.accountComments.filter((item) => !wasDeleted(deleted, item)),
            },
            { sync: true },
          );
        } else {
          const backup = await read();
          const local = snapshotOf(backup);
          const deleted = new Set(local.metadata.deletedComments);
          if (!deleted.size) return local;
          await applySyncCommentDeletions(account, deleted);
        }
        const merged = snapshotOf(await read(), remote);
        ensureCurrent();
        return merged;
      }),
  });
}

// A session is tied to the selected identity even when the user changes active account.
// Never let a pending exchange carry on after that identity is deleted or marked exposed.
function session(options: AccountSyncOptions) {
  const account = selectAccount(options.accountName);
  const { syncUrl } = options;
  const controller = new AbortController();
  const stop = () => controller.abort();
  const unsubscribe = accountsStore.subscribe(({ accounts }) => {
    try {
      checkAccount(accounts[account.id], account.signer.privateKey);
    } catch {
      stop();
    }
  });
  const { signal } = controller;
  signal.addEventListener(
    "abort",
    () => {
      unsubscribe();
      options.signal?.removeEventListener("abort", stop);
    },
    { once: true },
  );
  if (options.signal?.aborted) stop();
  else options.signal?.addEventListener("abort", stop, { once: true });
  return { signal, stop, run: () => exchange(account, syncUrl, signal) };
}

/** One user-initiated exchange with the chosen store. */
export async function syncAccount(options: AccountSyncOptions) {
  const current = session(options);
  try {
    await current.run();
  } finally {
    current.stop();
  }
}

/** Batch local changes into one exchange per minute. Returns a cleanup function. */
export function startAccountSync(
  options: AccountSyncOptions & { onError?: (error: Error) => void },
) {
  const { run, signal, stop } = session(options);
  let timer: ReturnType<typeof setTimeout>;
  const tick = async () => {
    try {
      await run();
    } catch (error) {
      if (!signal.aborted)
        options.onError?.(error instanceof Error ? error : Error("Account sync failed"));
    }
    if (!signal.aborted) timer = setTimeout(tick, 60_000);
  };
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  if (!signal.aborted) void tick();
  return stop;
}
