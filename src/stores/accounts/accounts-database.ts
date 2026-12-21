import { v4 as uuid } from "uuid";
import {
  commentDeletionKeys,
  getSyncMetadata,
  mergeSyncMetadata,
  trackListChanges,
  wasDeleted,
  type SyncMetadata,
} from "./sync-metadata";
import { isClientRetired, retireClient } from "./client-lifecycle";
import { getLogErrorCode } from "../../lib/log-tags";
import { getAccountAuthor } from "../../lib/author-identity";
import PkcJs from "../../lib/pkc-js";
import validator from "../../lib/validator";
import chain from "../../lib/chain";
import assert from "../../lib/assert";
import localForage from "localforage";
import { applyAccountChanges, updateStoredAccount } from "./account-record";
import { retryFailedRollbacks, hasFailedRollbacks } from "./publication-rollbacks";
import isEqual from "../../lib/is-equal";
import localForageLru from "../../lib/localforage-lru";
import {
  Accounts,
  AccountNamesToAccountIds,
  CreateCommentOptions,
  Account,
  Comment,
  AccountsComments,
  AccountCommentModerationNotifications,
  ModerationNotificationType,
  AccountCommentReply,
  AccountsCommentsReplies,
  AccountDeletedNotifications,
  AccountsDeletedNotifications,
  AccountEdit,
  AccountEditsSummary,
} from "../../types";
import utils from "../../lib/utils";
import {
  getDefaultChainProviders,
  getDefaultPkcOptions,
  overwritePkcOptions,
} from "./account-generator";
import {
  getAccountsEditsSummary,
  getModerationNotificationKey,
  moderationNotificationTypes,
  isSameAccountComment,
  sanitizeStoredAccountComment,
} from "./utils";
import {
  getPkcClientOptions,
  normalizeAccountProtocolConfig,
  withProtocolAliases,
} from "../../lib/pkc-compat";
import Logger from "@pkcprotocol/pkc-logger";
const log = Logger({ namespace: "bitsocial-react-hooks:accounts:stores" });
// Storage keeps the existing namespace so current installs reuse the same IndexedDB data.
const accountsDatabaseNamespace = "bitsocialReactHooks";
const getAccountsDatabaseName = (databaseName: string) =>
  `${accountsDatabaseNamespace}-${databaseName}`;
const getPerAccountDatabaseName = (databaseName: string, accountId: string) =>
  `${getAccountsDatabaseName(databaseName)}-${accountId}`;
const accountsDatabase = localForage.createInstance({ name: getAccountsDatabaseName("accounts") });
const accountsMetadataDatabase = localForage.createInstance({
  name: getAccountsDatabaseName("accountsMetadata"),
});
const storageVersionKey = "__storageVersion";
const votesLatestIndexKey = "__commentCidToLatestIndex";
const editsTargetToIndicesKey = "__targetToIndices";
const editsSummaryKey = "__summary";
const commentStorageVersion = 2;
const voteStorageVersion = 1;
// Version 2 keeps each winning property's author edit for lazy optimistic rendering.
const editStorageVersion = 2;

// TODO: remove this eventually after everyone has migrated
// migrate to name with safe prefix
const migrate = async () => {
  const previousAccountsDatabase = localForage.createInstance({ name: "accounts" });
  const previousAccountsMetadataDatabase = localForage.createInstance({ name: "accountsMetadata" });
  // no previous db to migrate
  if (!(await previousAccountsMetadataDatabase.getItem("activeAccountId"))) {
    return;
  }
  // db already migrated
  if (await accountsMetadataDatabase.getItem("activeAccountId")) {
    return;
  }
  // migrate
  const promises = [];
  for (const key of await previousAccountsDatabase.keys()) {
    promises.push(
      previousAccountsDatabase.getItem(key).then((value) => accountsDatabase.setItem(key, value)),
    );
  }
  for (const key of await previousAccountsMetadataDatabase.keys()) {
    promises.push(
      previousAccountsMetadataDatabase
        .getItem(key)
        .then((value) => accountsMetadataDatabase.setItem(key, value)),
    );
  }
  const accountIds = await previousAccountsMetadataDatabase.getItem("accountIds");
  if (Array.isArray(accountIds)) {
    const databaseNames = [
      "accountComments",
      "accountVotes",
      "accountCommentsReplies",
      "accountEdits",
    ];
    for (const databaseName of databaseNames) {
      for (const accountId of accountIds) {
        const previousDatabase = localForage.createInstance({
          name: `${databaseName}-${accountId}`,
        });
        const database = localForage.createInstance({
          name: getPerAccountDatabaseName(databaseName, accountId),
        });
        const copy = async () => {
          await Promise.all(
            (await previousDatabase.keys()).map(async (key) =>
              database.setItem(key, await previousDatabase.getItem(key)),
            ),
          );
        };
        promises.push(
          databaseName === "accountComments"
            ? queueAccountCommentsMutation(accountId, copy)
            : copy(),
        );
      }
    }
  }
  await Promise.all(promises);
};

// BSIP-22 replaced the wallet proof format, and communities on pkc-js 0.0.155+ reject a publication
// carrying an invalid wallet proof. Whenever the account's eth wallet has an invalid proof, replace
// it with the wallet derived from the account's own key, freshly signed. That re-signs the built-in
// wallet, and logs the account out of an external wallet (e.g. 5chan Pass) signed in the old
// format, the same as the app's own logout: the user signs again to get it back. A valid entry, or
// one of a signature type this check doesn't implement, is kept. This runs on every load rather
// than as a one-time migration, so a failed attempt (offline, or the proof code failing to load)
// is retried next time.
const repairEthWallet = async (account: any): Promise<boolean> => {
  const ethWallet = account.author?.wallets?.eth;
  const privateKey = account.signer?.privateKey;
  // the pkc-js mock signer has no usable key
  if (ethWallet === undefined || typeof privateKey !== "string" || privateKey === "private key") {
    return false;
  }
  try {
    const { getKeyAddressFromPkcPrivateKey, verifyAuthorWallet } =
      await import("../../lib/chain/author-wallet-proof");
    const authorPublicKey = getKeyAddressFromPkcPrivateKey(privateKey);
    // without this device's clock: a proof dated ahead of it becomes valid with time, and replacing
    // it would log the account out of an external wallet for good over a clock difference
    const { outcome } = verifyAuthorWallet(ethWallet, authorPublicKey, { nowSeconds: Infinity });
    if (outcome !== "invalid") {
      return false;
    }
    const builtInWallet = await chain.getAccountEthWallet(account);
    if (!builtInWallet) {
      return false;
    }
    account.author.wallets = { ...account.author.wallets, eth: builtInWallet };
    return true;
  } catch (error) {
    // a malformed key or a failed load mustn't stop accounts from loading
    log.error("repairEthWallet failed, retrying on the next load", {
      accountId: account.id,
      errorCode: getLogErrorCode(error),
    });
    return false;
  }
};

// Saves a repaired wallet in the queue addAccount writes accounts in, onto the stored record as it
// is then, and only while that record still holds the invalid wallet and the key the repair signed
// for: a save of the account can land while the repair signs, and writing back the whole record
// read before it would undo that save. Not awaited, because addAccount loads accounts through
// getAccountsFromStoredAccounts while holding the queue. A failed save leaves the account loaded
// with the repaired wallet; the next load repairs it again.
const saveRepairedEthWallet = (
  accountId: string,
  signerPrivateKey: string,
  invalidWallet: unknown,
  repairedWallet: unknown,
) => {
  queueAccountsMetadataMutation(async () => {
    await updateStoredAccount(accountsDatabase, accountId, (storedAccount) => {
      if (
        storedAccount?.signer?.privateKey !== signerPrivateKey ||
        !isEqual(storedAccount?.author?.wallets?.eth, invalidWallet)
      ) {
        return;
      }
      return {
        ...storedAccount,
        author: {
          ...storedAccount.author,
          wallets: { ...storedAccount.author.wallets, eth: repairedWallet },
        },
      };
    });
  }).catch((error) =>
    log.error("saving the repaired eth wallet failed, retrying on the next load", {
      accountId,
      errorCode: getLogErrorCode(error),
    }),
  );
};

const sameClientOptions = (previous: Account, next: Account) =>
  isEqual(previous.pkcOptions, next.pkcOptions) &&
  isEqual(previous.chainProviders, next.chainProviders) &&
  isEqual(previous.nameResolversChainProviders, next.nameResolversChainProviders);

const getAccountsFromStoredAccounts = async (storedAccounts: Accounts, reuse?: Account) => {
  const accounts: Accounts = {};
  for (const [accountId, storedAccount] of Object.entries(storedAccounts)) {
    let sourceAccount = storedAccount;
    let migratedAccount: Account;
    // Signing during a legacy migration yields to other tabs. Save only the record we migrated;
    // if another writer changed it meanwhile, migrate that newer record rather than undo its save.
    while (true) {
      const storedVersion = sourceAccount.version || 1;
      const beforeMigration =
        storedVersion !== accountVersion ? structuredClone(sourceAccount) : undefined;
      migratedAccount = await migrateAccount(sourceAccount);
      if (storedVersion === migratedAccount.version) break;
      let saved = false;
      const latestAccount = await updateStoredAccount(accountsDatabase, accountId, (current) => {
        if (!isEqual(current, beforeMigration)) return;
        saved = true;
        return migratedAccount;
      });
      // addAccount can hydrate a new import before its record is first saved.
      if (saved || !latestAccount) break;
      sourceAccount = latestAccount;
    }
    const ethWallet = migratedAccount.author?.wallets?.eth;
    if (await repairEthWallet(migratedAccount)) {
      saveRepairedEthWallet(
        accountId,
        migratedAccount.signer.privateKey,
        ethWallet,
        migratedAccount.author.wallets.eth,
      );
    }
    accounts[accountId] = normalizeAccountProtocolConfig(
      migratedAccount,
      getDefaultChainProviders(),
    );
    // protocol options aren't saved to database if they are default
    if (!accounts[accountId].pkcOptions) {
      accounts[accountId].pkcOptions = getDefaultPkcOptions();
    }
    const protocolOptions = {
      ...accounts[accountId].pkcOptions,
      ...overwritePkcOptions,
    };
    if (
      reuse?.id === accountId &&
      reuse.pkc &&
      !isClientRetired(reuse.pkc) &&
      sameClientOptions(getAccountSnapshot(reuse), serializeAccount(accounts[accountId]).record)
    ) {
      accounts[accountId] = withProtocolAliases(accounts[accountId], reuse.pkc, protocolOptions);
      continue;
    }
    const pkc = await PkcJs.PKC(await getPkcClientOptions(accounts[accountId], protocolOptions));
    // handle errors or error events are uncaught
    // no need to log them because pkc-js already logs them
    pkc.on("error", (error: any) =>
      log.error("uncaught pkc instance error, should never happen", {
        errorCode: getLogErrorCode(error),
      }),
    );
    accounts[accountId] = withProtocolAliases(accounts[accountId], pkc, protocolOptions);
  }
  return accounts;
};

const getAccounts = async (accountIds: string[], reuse?: Account) => {
  validator.validateAccountsDatabaseGetAccountsArguments(accountIds);
  const accountsArray: any = await Promise.all(
    accountIds.map((accountId) => accountsDatabase.getItem(accountId)),
  );
  const storedAccounts: Accounts = {};
  for (const [index, accountId] of accountIds.entries()) {
    assert(accountsArray[index], `accountId '${accountId}' not found in database`);
    storedAccounts[accountId] = accountsArray[index];
  }
  return getAccountsFromStoredAccounts(storedAccounts, reuse);
};

const accountVersion = 8;
const migrateAccount = async (account: any) => {
  account = normalizeAccountProtocolConfig(account);

  let version = account.version || 1;

  // A pre-v8 account could already have exported the seed, even if a later
  // external login replaced its wallet. Only preserve a matching legacy address.
  if (version < 8 || !account.ethWalletDerivation) {
    account.signerSeedExposed = true;
    account.ethWalletDerivation = "hkdf-v1";
    const key = account.signer?.privateKey;
    const { eth, evm } = account.author?.wallets ?? {};
    if ((eth?.address || evm?.address) && key && key !== "private key") {
      const { matchesLegacyEthAddress, getKeyAddressFromPkcPrivateKey, verifyAuthorWallet } =
        await import("../../lib/chain/author-wallet-proof");
      try {
        // Bitbones linked its tipping wallet as evm when eth was in use. A proof left
        // there after an explicit rotation must never undo the new wallet generation.
        if (
          matchesLegacyEthAddress(key, eth?.address) ||
          (version < 8 &&
            matchesLegacyEthAddress(key, evm?.address) &&
            // Like repairEthWallet, never change the wallet permanently because of clock skew.
            verifyAuthorWallet(evm, getKeyAddressFromPkcPrivateKey(key), { nowSeconds: Infinity })
              .outcome === "valid")
        ) {
          account.ethWalletDerivation = "legacy";
        }
      } catch {
        // Malformed old keys must not prevent other accounts from loading.
      }
    }
  }
  if (account.ethWalletDerivation === "legacy") account.signerSeedExposed = true;

  // version 2
  if (version === 1) {
    version++;
    if (account.pkcOptions?.ipfsHttpClientsOptions) {
      account.pkcOptions.kuboRpcClientsOptions = account.pkcOptions.ipfsHttpClientsOptions;
      delete account.pkcOptions.ipfsHttpClientsOptions;
    }
    if (account.pkcOptions?.pubsubHttpClientsOptions) {
      account.pkcOptions.pubsubKuboRpcClientsOptions = account.pkcOptions.pubsubHttpClientsOptions;
      delete account.pkcOptions.pubsubHttpClientsOptions;
    }
  }

  // version 3
  if (version === 2) {
    version++;
    if (!account.author.wallets) {
      account.author.wallets = {};
    }
    if (!account.author.wallets.eth) {
      account.author.wallets.eth = await chain.getEthWalletFromPkcPrivateKey(
        account.signer.privateKey,
        account.address,
      );
    }
  }

  if (version === 3) {
    version++;
    // In version 3 wallets had timestamps in ms, should be seconds.
    if (account.author?.wallets?.eth?.timestamp > 1e12) {
      account.author.wallets.eth = await chain.getAccountEthWallet(account);
    }
  }

  if (version === 4) {
    version++;
    account = normalizeAccountProtocolConfig(account);
  }

  if (version === 5) {
    version++;
    if (!Array.isArray(account.savedComments)) {
      account.savedComments = [];
    }
  }

  account.author = getAccountAuthor(account);
  account.version = accountVersion;
  return account;
};

const getAccount = async (accountId: string, reuse?: Account) => {
  const accounts = await getAccounts([accountId], reuse);
  return accounts[accountId];
};

const getExportedAccountJson = async (accountId: string) => {
  assert(
    accountId && typeof accountId === "string",
    `getAccountJson argument accountId '${accountId}' invalid`,
  );
  await retryFailedRollbacks(accountId);
  // do not serialize or instantiate anything (unlike getAccount)
  const account = await accountsDatabase.getItem(accountId);
  if (!account) {
    throw Error(`getAccountJson no account in database with accountId '${accountId}'`);
  }
  const accountVotesDatabase = getAccountVotesDatabase(accountId);
  const accountEditsDatabase = getAccountEditsDatabase(accountId);
  const [accountComments, accountVotes, accountEdits] = await Promise.all([
    getStoredAccountComments(accountId),
    getDatabaseAsArray(accountVotesDatabase),
    getOrderedEditRows(accountEditsDatabase),
  ]);
  if (hasFailedRollbacks(accountId)) throw Error("Account history awaiting rollback");
  for (const row of accountComments) delete row.publishAttemptId;
  return JSON.stringify({ account, accountComments, accountVotes, accountEdits });
};

// accountVotes, accountComments and accountEdits are indexeddb
// databases formed like an array (keys are numbers)
const getDatabaseAsArray = async (database: any) => {
  const length = (await database.getItem("length")) || 0;
  let promises = [];
  let i = 0;
  while (i < length) {
    promises.push(database.getItem(String(i++)));
  }
  const items = await Promise.all(promises);
  return items;
};

// A sync retry can be a no-op as soon as the exported rows match the remote
// history. Commit those rows and their derived state together, including length.
const writeHistoryBatch = async (
  database: LocalForage,
  entries: [string, unknown][],
  removals: string[] = [],
) => {
  await database.ready();
  if (database.driver() !== localForage.INDEXEDDB) {
    // The per-account mutation queue serializes writes on fallback drivers.
    // Undo only completed operations, freeing space before restoring removals.
    const undo: [string, unknown][] = [];
    try {
      for (const key of removals) {
        const previous = await database.getItem(key);
        await database.removeItem(key);
        undo.push([key, previous]);
      }
      for (const [key, value] of entries) {
        const previous = await database.getItem(key);
        await database.setItem(key, value);
        undo.push([key, previous]);
      }
    } catch (error) {
      for (const [key, value] of undo.reverse()) {
        if (value === null) await database.removeItem(key);
        else await database.setItem(key, value);
      }
      throw error;
    }
    return;
  }

  const { name, storeName } = database.config();
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open(name!);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => resolve(opening.result);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName!, "readwrite");
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error || Error("History write aborted"));
      try {
        const store = transaction.objectStore(storeName!);
        for (const key of removals) store.delete(key);
        for (const [key, value] of entries) store.put(value, key);
      } catch (error) {
        // Synchronous errors such as DataCloneError do not abort earlier requests.
        transaction.abort();
        reject(error);
      }
    });
  } finally {
    db.close();
  }
};

const replaceDatabaseArray = async (database: any, items: any[], metadata: Record<string, any>) => {
  await database.clear();
  await Promise.all([
    ...items.map((item, index) => database.setItem(String(index), item)),
    database.setItem("length", items.length),
    ...Object.entries(metadata).map(([key, value]) => database.setItem(key, value)),
  ]);
};

const getDatabaseSnapshot = async (database: any) => {
  const keys: string[] = await database.keys();
  return Promise.all(keys.map(async (key) => [key, await database.getItem(key)] as [string, any]));
};

const restoreDatabaseSnapshot = async (database: any, snapshot: [string, any][]) => {
  await database.clear();
  await Promise.all(snapshot.map(([key, value]) => database.setItem(key, value)));
};

export const replaceDatabaseArraysWithRollback = async (
  replacements: {
    database: any;
    items: any[];
    metadata: Record<string, any>;
  }[],
) => {
  const snapshots = await Promise.all(
    replacements.map(({ database }) => getDatabaseSnapshot(database)),
  );
  const replacementResults = await Promise.allSettled(
    replacements.map(({ database, items, metadata }) =>
      replaceDatabaseArray(database, items, metadata),
    ),
  );
  const replacementFailure = replacementResults.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (!replacementFailure) {
    return;
  }

  const rollbackResults = await Promise.allSettled(
    replacements.map(({ database }, index) => restoreDatabaseSnapshot(database, snapshots[index])),
  );
  const rollbackFailure = rollbackResults.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (rollbackFailure) {
    const rollbackError = new Error(
      `importAccountHistory failed and could not restore previous history`,
    );
    (rollbackError as any).cause = replacementFailure.reason;
    (rollbackError as any).rollbackError = rollbackFailure.reason;
    throw rollbackError;
  }
  throw replacementFailure.reason;
};

const removeFunctionsAndSensitiveFields = (publication: CreateCommentOptions) => {
  const sanitizedPublication: Record<string, any> = {};
  for (const key in publication) {
    if (key === "signer" || key === "author" || typeof publication[key] === "function") {
      continue;
    }
    sanitizedPublication[key] = publication[key];
  }
  return sanitizedPublication;
};

const isNumericDatabaseKey = (key: string) => /^[0-9]+$/.test(key);

const rebuildVotesLatestIndex = (votes: any[]) => {
  const latestIndexByCommentCid: Record<string, number> = {};
  for (const [index, vote] of votes.entries()) {
    if (vote?.commentCid) {
      latestIndexByCommentCid[vote.commentCid] = index;
    }
  }
  return latestIndexByCommentCid;
};

type EditIndexes = Record<string, number[]>;
const rebuildEditsTargetIndexes = (
  edits: any[],
  previous?: EditIndexes,
  remoteOrder?: Map<number, number>,
) => {
  const targetToIndices: Record<string, number[]> = {};
  for (const [index, edit] of edits.entries()) {
    const editTarget = getAccountEditTarget(edit);
    if (!editTarget) {
      continue;
    }
    if (!targetToIndices[editTarget]) {
      targetToIndices[editTarget] = [];
    }
    targetToIndices[editTarget].push(index);
  }
  // Preserve submission order for same-second edits. The store serializes competing
  // uploads with ETags, so its established sequence precedes unseen local edits.
  // Only reorder the target index, never swap durable rows across separate writes.
  if (previous || remoteOrder) {
    for (const [target, indices] of Object.entries(targetToIndices)) {
      if (indices.length < 2) continue;
      const localOrder = new Map(previous?.[target]?.map((index, rank) => [index, rank]));
      const byTime = new Map<number, number[]>();
      indices.forEach((index, slot) => {
        const timestamp = edits[index].timestamp;
        if (!byTime.has(timestamp)) byTime.set(timestamp, []);
        byTime.get(timestamp)!.push(slot);
      });
      for (const slots of byTime.values()) {
        if (slots.length < 2) continue;
        const ordered = slots
          .map((slot) => indices[slot])
          .sort(
            (a, b) =>
              (remoteOrder?.get(a) ?? Infinity) - (remoteOrder?.get(b) ?? Infinity) ||
              (localOrder.get(a) ?? Infinity) - (localOrder.get(b) ?? Infinity),
          );
        slots.forEach((slot, rank) => {
          indices[slot] = ordered[rank];
        });
      }
    }
  }
  return targetToIndices;
};

// Export and rollback consume the same tie order as the live summary, retaining
// each target's original positions relative to unrelated history.
const getOrderedEditRows = async (database: LocalForage) => {
  const edits = await getDatabaseAsArray(database);
  const previous = await database.getItem<EditIndexes>(editsTargetToIndicesKey);
  if (!previous) return edits;
  const ordered = [...edits];
  for (const indices of Object.values(rebuildEditsTargetIndexes(edits, previous))) {
    const slots = [...indices].sort((a, b) => a - b);
    indices.forEach((index, i) => {
      ordered[slots[i]] = edits[index];
    });
  }
  return ordered;
};

// addAccount and removeAccount read the accountIds and accountNamesToAccountIds lists, await other
// writes, then write the lists back, so they run one at a time: interleaved, one would write back a
// list read before the other changed it, e.g. listing a removed account whose record is gone.
let accountsMetadataMutation: Promise<unknown> = Promise.resolve();
const queueAccountsMetadataMutation = <T>(mutation: () => Promise<T>): Promise<T> => {
  const queuedMutation = accountsMetadataMutation.catch(() => {}).then(mutation);
  accountsMetadataMutation = queuedMutation;
  return queuedMutation;
};

const serializeAccount = (account: Account) => {
  const accountToPutInDatabase: any = normalizeAccountProtocolConfig({
    ...account,
    pkc: undefined,
  });
  // Hooks derive this from local comments, which can change independently of account settings.
  delete accountToPutInDatabase.karmaByCommunity;
  const protocolOptions = accountToPutInDatabase.pkcOptions;
  // don't save default protocol options in database in case they change
  if (JSON.stringify(protocolOptions) === JSON.stringify(getDefaultPkcOptions())) {
    delete accountToPutInDatabase.pkcOptions;
  }
  if (
    JSON.stringify(accountToPutInDatabase.chainProviders) ===
    JSON.stringify(getDefaultChainProviders())
  ) {
    delete accountToPutInDatabase.chainProviders;
  }
  return { record: accountToPutInDatabase, protocolOptions };
};

// Store objects are public and callers can mutate a shared nested object before setAccount.
// Keep the pre-edit serialized snapshot by object identity, rather than comparing two aliases of
// an already-mutated author/subscriptions object. Weak keys release snapshots with old accounts.
const accountSnapshots = new WeakMap<Account, Account>();
const rememberAccountSnapshot = (account: Account) => {
  if (!accountSnapshots.has(account)) {
    const { record: snapshot } = serializeAccount(account);
    delete snapshot.pkc;
    accountSnapshots.set(account, structuredClone(snapshot));
  }
};
const getAccountSnapshot = (account: Account) => accountSnapshots.get(account) || account;

type AddAccountOptions = {
  returnHydratedAccount?: boolean;
  previousAccount?: Account;
  rotationSource?: Account;
};

const addAccountUnqueued = async (account: Account, options?: AddAccountOptions) => {
  validator.validateAccountsDatabaseAddAccountArguments(account);
  let [accountIds, accountNamesToAccountIds] = await Promise.all([
    accountsMetadataDatabase.getItem<string[]>("accountIds"),
    accountsMetadataDatabase.getItem<AccountNamesToAccountIds>("accountNamesToAccountIds"),
  ]);
  if (!accountNamesToAccountIds) {
    accountNamesToAccountIds = {};
  }
  // handle no duplicate names
  const existingAccountId = accountNamesToAccountIds[account.name];
  if (existingAccountId && existingAccountId !== account.id) {
    const existingAccount = await accountsDatabase.getItem<Account>(existingAccountId);
    if (existingAccount?.name === account.name) {
      throw Error(`account name '${account.name}' already exists in database`);
    }
    delete accountNamesToAccountIds[account.name];
  }
  if (accountIds?.length) {
    const storedAccounts = await Promise.all(
      accountIds
        .filter((accountId) => accountId !== account.id)
        .map((accountId) => accountsDatabase.getItem<Account>(accountId)),
    );
    if (storedAccounts.some((storedAccount) => storedAccount?.name === account.name)) {
      throw Error(`account name '${account.name}' already exists in database`);
    }
  }

  const { record: accountToPutInDatabase, protocolOptions } = serializeAccount(
    await migrateAccount({ ...account, pkc: undefined }),
  );
  const previousAccount =
    options?.previousAccount && serializeAccount(options.previousAccount).record;
  // Resolve the lazy wallet helper before opening a synchronous IndexedDB transaction.
  const ethAddress = accountToPutInDatabase.author?.wallets?.eth?.address;
  const walletProof =
    previousAccount && ethAddress && ethAddress !== previousAccount.author?.wallets?.eth?.address
      ? await import("../../lib/chain/author-wallet-proof")
      : undefined;
  // make sure accountToPutInDatabase protocol options are valid
  let hydratedAccount: Account | undefined;
  if (options?.returnHydratedAccount) {
    hydratedAccount = (
      await getAccountsFromStoredAccounts({
        [accountToPutInDatabase.id]: accountToPutInDatabase,
      })
    )[accountToPutInDatabase.id];
  } else if (
    protocolOptions &&
    (!previousAccount || !sameClientOptions(previousAccount, accountToPutInDatabase))
  ) {
    const pkc = await PkcJs.PKC(await getPkcClientOptions(accountToPutInDatabase, protocolOptions));
    pkc.on("error", () => {});
    if (pkc !== account.pkc) retireClient(pkc);
  }
  try {
    const savedAccount = await updateStoredAccount(
      accountsDatabase,
      account.id,
      (storedAccount) => {
        if (!previousAccount) return accountToPutInDatabase;
        assert(storedAccount?.id, `account '${account.id}' was removed while setting the account`);
        // Another tab can change the wallet while this tab is signing. Check the
        // author in the same transaction that will replace that entire field.
        const source = options?.rotationSource;
        if (
          source &&
          (storedAccount!.ethWalletDerivation !== "legacy" ||
            storedAccount!.signer?.privateKey !== source.signer?.privateKey ||
            !isEqual(storedAccount!.author, source.author))
        )
          throw Error("Account changed during wallet rotation");
        const result = applyAccountChanges(storedAccount!, previousAccount, accountToPutInDatabase);
        if (storedAccount!.ethWalletDerivation === "hkdf-v1") {
          // A profile editor can submit a pre-rotation account, or just its old author.
          // External wallets remain editable from a current account snapshot.
          const changedWallet = !isEqual(
            result.author?.wallets?.eth,
            storedAccount!.author?.wallets?.eth,
          );
          const key = storedAccount!.signer?.privateKey;
          if (
            result.ethWalletDerivation !== "hkdf-v1" ||
            (changedWallet &&
              (previousAccount.ethWalletDerivation === "legacy" ||
                (key &&
                  key !== "private key" &&
                  walletProof?.matchesLegacyEthAddress(key, ethAddress))))
          )
            throw Error(
              "Wallet changed since this profile was opened. Reload the account before saving.",
            );
        }
        if (storedAccount!.signerSeedExposed) result.signerSeedExposed = true;
        return trackListChanges(storedAccount!, result);
      },
    );

    // handle updating accountNamesToAccountIds database
    for (const [accountName, accountId] of Object.entries(accountNamesToAccountIds)) {
      if (accountId === account.id && accountName !== savedAccount!.name) {
        delete accountNamesToAccountIds[accountName];
      }
    }
    accountNamesToAccountIds[savedAccount!.name] = account.id;
    await accountsMetadataDatabase.setItem("accountNamesToAccountIds", accountNamesToAccountIds);

    // handle updating accountIds database
    if (!accountIds) {
      accountIds = [account.id];
    }
    if (!accountIds.includes(account.id)) {
      accountIds.push(account.id);
    }
    await accountsMetadataDatabase.setItem("accountIds", accountIds);

    // handle updating activeAccountId database
    if (accountIds.length === 1) {
      await accountsMetadataDatabase.setItem("activeAccountId", account.id);
    }
    return hydratedAccount;
  } catch (error) {
    if (hydratedAccount?.pkc && hydratedAccount.pkc !== account.pkc)
      retireClient(hydratedAccount.pkc);
    throw error;
  }
};

const addAccount = (account: Account, options?: AddAccountOptions) =>
  queueAccountsMetadataMutation(() => addAccountUnqueued(account, options));

// Routine account actions express their change against the durable record, never a tab snapshot.
const updateAccount = (accountId: string, update: (account: Account) => Account | undefined) =>
  queueAccountsMetadataMutation(() =>
    updateStoredAccount(accountsDatabase, accountId, (account) => {
      assert(account?.id, `account '${accountId}' was removed while updating the account`);
      const next = update(account!);
      return next && trackListChanges(account!, next);
    }),
  );

// Reconcile against the durable record so an edit made while GET was in flight wins
// according to its original timestamp, including edits from another tab.
const mergeSyncSettings = (accountId: string, seed: string, remote: SyncMetadata) =>
  queueAccountsMetadataMutation(() =>
    updateStoredAccount(accountsDatabase, accountId, (account) => {
      if (
        !account ||
        account.signer.privateKey !== seed ||
        account.signerSeedExposed !== false ||
        account.ethWalletDerivation !== "hkdf-v1"
      )
        throw Error("Account unavailable for sync");
      return mergeSyncMetadata(account, remote);
    }),
  );

// Selection must check membership and write the active id together. A deleting tab may
// already have checked which account was active while another tab still lists its target.
const queueAccountSelectionMutation = <T>(mutation: () => Promise<T>) =>
  queueAccountsMetadataMutation(() => {
    if (typeof navigator !== "undefined" && navigator.locks?.request) {
      return navigator.locks.request(getAccountsDatabaseName("accountsMetadata"), mutation);
    }
    return mutation();
  });

const setActiveAccountId = (accountId: string) =>
  queueAccountSelectionMutation(async () => {
    const accountIds = await accountsMetadataDatabase.getItem<string[]>("accountIds");
    assert(accountIds?.includes(accountId), `cannot activate unlisted account '${accountId}'`);
    await accountsMetadataDatabase.setItem("activeAccountId", accountId);
  });

const removeAccountUnqueued = async (account: Account) => {
  assert(
    account?.id && typeof account?.id === "string",
    `accountsDatabase.removeAccount invalid account.id '${account.id}'`,
  );

  // unlist the account before deleting its record: if the tab closes in between, a record nothing
  // lists is ignored, while a listed id without a record would fail every later load
  let accountIds: string[] | null = await accountsMetadataDatabase.getItem("accountIds");
  accountIds = (accountIds || []).filter((accountId) => accountId !== account.id);

  // handle updating activeAccountId database
  const activeAccountId = await accountsMetadataDatabase.getItem("activeAccountId");
  if (activeAccountId === account.id) {
    if (accountIds.length) {
      await accountsMetadataDatabase.setItem("activeAccountId", accountIds[0]);
    } else {
      await accountsMetadataDatabase.removeItem("activeAccountId");
    }
  }

  // handle updating accountIds database
  await accountsMetadataDatabase.setItem("accountIds", accountIds);

  // handle updating accountNamesToAccountIds database
  let accountNamesToAccountIds: AccountNamesToAccountIds | null =
    await accountsMetadataDatabase.getItem("accountNamesToAccountIds");
  if (!accountNamesToAccountIds) {
    accountNamesToAccountIds = {};
  }
  delete accountNamesToAccountIds[account.name];
  await accountsMetadataDatabase.setItem("accountNamesToAccountIds", accountNamesToAccountIds);

  // handle updating accounts database
  await accountsDatabase.removeItem(account.id);

  const accountCommentsDatabase = getAccountCommentsDatabase(account.id);
  await accountCommentsDatabase.clear();

  const accountVotesDatabase = getAccountVotesDatabase(account.id);
  await queueAccountVotesMutation(account.id, () => accountVotesDatabase.clear());

  const accountCommentsRepliesDatabase = getAccountCommentsRepliesDatabase(account.id);
  await accountCommentsRepliesDatabase.clear();

  const accountDeletedNotificationsDatabase = getAccountDeletedNotificationsDatabase(account.id);
  await accountDeletedNotificationsDatabase.clear();

  const accountEditsDatabase = getAccountEditsDatabase(account.id);
  // An edit accepted just before deletion can still be writing its summary.
  await queueAccountEditsMutation(account.id, () => accountEditsDatabase.clear());
};

// Delete-comment operations hold the comment lock while writing their tombstones.
// Acquire locks in the same order before clearing the entire account.
const removeAccount = (account: Account) =>
  queueAccountCommentsMutation(account?.id, () =>
    queueAccountSelectionMutation(() => removeAccountUnqueued(account)),
  );

// Returns the listed account ids after unlisting the ones without a record and dropping the names
// of unlisted accounts. Earlier versions could leave a listed id without a record (a tab closed
// during removeAccount, or interleaved account writes), and getAccounts throws on it, which kept the
// accounts store from initializing on every load. A tab closed during removeAccount after it
// unlisted the account leaves the name mapped to the still stored record, which addAccount would
// keep rejecting as a duplicate name.
const repairAccountsMetadata = () =>
  queueAccountSelectionMutation(async () => {
    const accountIds = (await accountsMetadataDatabase.getItem<string[]>("accountIds")) || [];
    const storedAccounts = await Promise.all(
      accountIds.map((accountId) => accountsDatabase.getItem(accountId)),
    );
    const listedAccountIds = accountIds.filter((_accountId, index) => storedAccounts[index]);
    // A switch racing removal could leave only the active id stale, with every listed row intact.
    const activeAccountId = await accountsMetadataDatabase.getItem<string>("activeAccountId");
    if (
      listedAccountIds.length &&
      (!activeAccountId || !listedAccountIds.includes(activeAccountId))
    ) {
      await accountsMetadataDatabase.setItem("activeAccountId", listedAccountIds[0]);
    } else if (!listedAccountIds.length && activeAccountId) {
      await accountsMetadataDatabase.removeItem("activeAccountId");
    }
    if (listedAccountIds.length !== accountIds.length) {
      log.error("accountsDatabase unlisting account ids without a record", {
        accountIds: accountIds.filter((accountId) => !listedAccountIds.includes(accountId)),
      });
      await accountsMetadataDatabase.setItem("accountIds", listedAccountIds);
    }

    const accountNamesToAccountIds =
      await accountsMetadataDatabase.getItem<AccountNamesToAccountIds>("accountNamesToAccountIds");
    const accountNamesOfUnlistedAccounts = Object.keys(accountNamesToAccountIds || {}).filter(
      (accountName) => !listedAccountIds.includes(accountNamesToAccountIds![accountName]),
    );
    if (accountNamesOfUnlistedAccounts.length) {
      log.error("accountsDatabase dropping the names of unlisted accounts", {
        accountNames: accountNamesOfUnlistedAccounts,
      });
      const listedAccountNamesToAccountIds = { ...accountNamesToAccountIds };
      for (const accountName of accountNamesOfUnlistedAccounts) {
        delete listedAccountNamesToAccountIds[accountName];
      }
      await accountsMetadataDatabase.setItem(
        "accountNamesToAccountIds",
        listedAccountNamesToAccountIds,
      );
    }
    return listedAccountIds;
  });

const accountsCommentsDatabases: any = {};
const getAccountCommentsDatabase = (accountId: string) => {
  assert(
    accountId && typeof accountId === "string",
    `getAccountCommentsDatabase '${accountId}' not a string`,
  );
  if (!accountsCommentsDatabases[accountId]) {
    accountsCommentsDatabases[accountId] = localForage.createInstance({
      name: getPerAccountDatabaseName("accountComments", accountId),
    });
  }
  return accountsCommentsDatabases[accountId];
};

const ensureAccountCommentsDatabaseLayout = async (accountId: string) => {
  const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
  if ((await accountCommentsDatabase.getItem(storageVersionKey)) === commentStorageVersion) {
    return;
  }
  const comments = await getDatabaseAsArray(accountCommentsDatabase);
  const updatedComments = comments
    .map((comment) => (comment ? sanitizeStoredAccountComment(comment) : undefined))
    .filter((comment) => comment !== undefined);
  const writes: [string, unknown][] = [];
  for (const [index, updatedComment] of updatedComments.entries()) {
    if (!isEqual(updatedComment, comments[index])) writes.push([String(index), updatedComment]);
  }
  const removals = [];
  for (let i = updatedComments.length; i < comments.length; i++) removals.push(String(i));
  writes.push(["length", updatedComments.length], [storageVersionKey, commentStorageVersion]);
  await writeHistoryBatch(accountCommentsDatabase, writes, removals);
};

const queueAccountMutation = <T>(
  accountMutations: Record<string, Promise<unknown> | undefined>,
  accountId: string,
  mutation: () => Promise<T>,
): Promise<T> => {
  const previousMutation = accountMutations[accountId] || Promise.resolve();
  const queuedMutation = previousMutation.catch(() => {}).then(mutation);
  accountMutations[accountId] = queuedMutation;
  return queuedMutation;
};

// deleteAccountComment reads the rows, awaits, then writes them back moved down by one, and an
// append writes at the length it read, so an account's comment writes run one at a time in call
// order: a row written meanwhile would be overwritten or end up beyond the stored length. The
// accounts store applies the deletion and moves its row indexes when deleteComment is called, so
// call order matches the indexes the writes use.
const accountCommentsMutations: Record<string, Promise<unknown> | undefined> = {};
const queueAccountCommentsMutation = <T>(accountId: string, mutation: () => Promise<T>) =>
  queueAccountMutation(accountCommentsMutations, accountId, () => {
    // A transaction around only the writes cannot protect the length and rows
    // used to compute them from an append in another tab.
    if (typeof navigator !== "undefined" && navigator.locks?.request)
      return navigator.locks.request(
        getPerAccountDatabaseName("accountComments", accountId),
        mutation,
      );
    return mutation();
  });

// A queue within this JS realm cannot exclude another tab using shared storage.
const canClaimAttempt = (database: LocalForage) =>
  (typeof navigator !== "undefined" && !!navigator.locks?.request) ||
  ![localForage.INDEXEDDB, localForage.LOCALSTORAGE, localForage.WEBSQL].includes(
    database.driver(),
  );

const isFailedAttempt = (comment: Comment) =>
  !comment.cid && comment.state === "stopped" && comment.publishingState === "failed";

// Reads can migrate legacy rows. Keep that write and the snapshot under the
// same lock, and never take the lock again from a queued mutation.
const getStoredAccountComments = (accountId: string) =>
  queueAccountCommentsMutation(accountId, async () => {
    await ensureAccountCommentsDatabaseLayout(accountId);
    const database = getAccountCommentsDatabase(accountId);
    const rows = await getDatabaseAsArray(database);
    // Legacy twins need distinct durable identities before either can be selected.
    // If storage is full, keep the drafts readable without offering an unsafe retry.
    if (canClaimAttempt(database)) {
      const writes: [string, Comment][] = [];
      for (const [index, row] of rows.entries()) {
        if (row && !row.publishAttemptId && isFailedAttempt(row)) {
          writes.push([String(index), { ...row, publishAttemptId: uuid() }]);
        }
      }
      if (writes.length) {
        try {
          await writeHistoryBatch(database, writes);
          for (const [key, row] of writes) rows[Number(key)] = row;
        } catch (error) {
          log.error("Could not assign failed comment identities", {
            errorCode: getLogErrorCode(error),
          });
        }
      }
    }
    return rows;
  });

// a vote or an edit is appended at the length that was read and the indexes are rebuilt from the
// rows that were read, so an account's vote writes, and its edit writes, also run one at a time
const accountVotesMutations: Record<string, Promise<unknown> | undefined> = {};
const queueAccountVotesMutation = <T>(accountId: string, mutation: () => Promise<T>) =>
  queueAccountMutation(accountVotesMutations, accountId, mutation);
const accountEditsMutations: Record<string, Promise<unknown> | undefined> = {};
const queueAccountEditsMutation = <T>(accountId: string, mutation: () => Promise<T>) =>
  queueAccountMutation(accountEditsMutations, accountId, mutation);

// A previous deletion may have removed the live row but failed to persist it.
// Always match the durable rows, compact shifted slots once, and commit length last.
const applyCommentDeletions = (accountId: string, deleted: Set<string>) =>
  queueAccountCommentsMutation(accountId, async () => {
    await ensureAccountCommentsDatabaseLayout(accountId);
    const database = getAccountCommentsDatabase(accountId);
    const rows = await getDatabaseAsArray(database);
    const writes: [string, unknown][] = [];
    let length = 0;
    for (const [index, row] of rows.entries()) {
      if (wasDeleted(deleted, row)) continue;
      if (index !== length) writes.push([String(length), row]);
      length++;
    }
    if (length === rows.length) return;
    writes.push(["length", length]);
    const removals = Array.from({ length: rows.length - length }, (_, i) => String(length + i));
    await writeHistoryBatch(database, writes, removals);
  });

const deleteAccountCommentUnqueued = async (
  accountId: string,
  accountCommentIndex: number,
  expected?: Comment,
  pendingWrite?: Comment,
) => {
  const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
  await ensureAccountCommentsDatabaseLayout(accountId);
  const length = (await accountCommentsDatabase.getItem("length")) || 0;
  const items = await getDatabaseAsArray(accountCommentsDatabase);
  // A different tab may already have deleted this row or shifted it to another index.
  const matches = (item: Comment) =>
    [expected, pendingWrite].some((target) =>
      target?.publishAttemptId
        ? item?.publishAttemptId === target.publishAttemptId
        : target && isSameAccountComment(item, target),
    );
  if (expected && !matches(items[accountCommentIndex])) {
    accountCommentIndex = items.findIndex(matches);
    if (accountCommentIndex < 0) return;
  }
  assert(
    accountCommentIndex >= 0 && accountCommentIndex < length,
    `deleteAccountComment accountCommentIndex '${accountCommentIndex}' out of range [0, ${length})`,
  );
  const [removed] = items.splice(accountCommentIndex, 1);
  // Write the tombstone before dropping the row. A later sync can finish an interrupted deletion.
  if (removed) {
    await queueAccountsMetadataMutation(() =>
      updateStoredAccount(accountsDatabase, accountId, (stored) => {
        if (!stored) return;
        const metadata = getSyncMetadata(stored);
        const keys = commentDeletionKeys(removed);
        if (keys.every((key) => metadata.deletedComments.includes(key))) return;
        metadata.deletedComments = [...new Set([...metadata.deletedComments, ...keys])];
        return { ...stored, syncMetadata: metadata };
      }),
    );
  }
  const newLength = length - 1;
  const promises: Promise<void>[] = [];
  for (let i = 0; i < newLength; i++) {
    promises.push(accountCommentsDatabase.setItem(String(i), items[i]));
  }
  promises.push(accountCommentsDatabase.removeItem(String(length - 1)));
  promises.push(accountCommentsDatabase.setItem("length", newLength));
  await Promise.all(promises);
};

const deleteAccountComment = (
  accountId: string,
  accountCommentIndex: number,
  expected?: Comment,
  pendingWrite?: Comment,
) =>
  queueAccountCommentsMutation(accountId, () =>
    deleteAccountCommentUnqueued(accountId, accountCommentIndex, expected, pendingWrite),
  );

type CommentIdentity =
  | string
  | { publishAttemptId: string; claimFailed?: boolean; cancelRetry?: boolean };

// Under the comments lock, verify the identity even if the row still exists. One
// deletion in another tab shifts later rows back one slot. Scan only on a miss.
const findStoredAccountComment = async (
  database: LocalForage,
  index: number,
  identity: CommentIdentity,
  storedLength?: number,
) => {
  const matches = (comment: Comment | null) =>
    typeof identity === "string"
      ? comment?.cid === identity
      : comment?.publishAttemptId === identity.publishAttemptId && !comment?.cid;
  const length = storedLength ?? (await database.getItem<number>("length")) ?? 0;
  for (const candidate of [index, index - 1]) {
    if (candidate < 0 || candidate >= length) continue;
    const comment = await database.getItem<Comment>(String(candidate));
    if (comment && matches(comment)) return { index: candidate, comment };
  }
  return database.iterate<Comment, { index: number; comment: Comment } | undefined>(
    (comment, key) => {
      if (!matches(comment)) return;
      const candidate = Number(key);
      if (Number.isInteger(candidate) && candidate >= 0 && candidate < length) {
        return { index: candidate, comment };
      }
    },
  );
};

const addAccountCommentUnqueued = async (
  accountId: string,
  comment: CreateCommentOptions | Comment,
  accountCommentIndex?: number,
  identity?: CommentIdentity,
  deriveModeration?: (stored: Comment) => AccountCommentModerationNotifications | undefined,
): Promise<Comment | undefined> => {
  const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
  await ensureAccountCommentsDatabaseLayout(accountId);
  const length = (await accountCommentsDatabase.getItem("length")) || 0;
  comment = sanitizeStoredAccountComment(comment);
  if (typeof accountCommentIndex === "number") {
    const watchedCid = typeof identity === "string" ? identity : undefined;
    const stored = identity
      ? await findStoredAccountComment(
          accountCommentsDatabase,
          accountCommentIndex,
          identity,
          length,
        )
      : {
          index: accountCommentIndex,
          comment: await accountCommentsDatabase.getItem(String(accountCommentIndex)),
        };
    if (typeof identity === "object" && (identity.claimFailed || identity.cancelRetry)) {
      if (!canClaimAttempt(accountCommentsDatabase))
        throw Error("Retry requires Web Locks on shared storage");
      if (identity.claimFailed && (!stored || !isFailedAttempt(stored.comment)))
        throw Error("Failed comment is no longer available");
      if (identity.cancelRetry && stored) {
        // A pending claim has no persisted publishing state. Never replace a
        // verdict or lose fields another writer added while the prompt was open.
        if (stored.comment.publishingState) {
          if (
            stored.comment.publishingState === comment.publishingState &&
            stored.comment.state === "stopped"
          )
            return stored.comment;
          return;
        }
        comment = { ...stored.comment, state: "stopped", publishingState: comment.publishingState };
      }
    }
    if (!stored) return;
    accountCommentIndex = stored.index;
    const storedComment = stored.comment;
    assert(
      accountCommentIndex < length,
      `addAccountComment cannot edit comment no comment in database at accountCommentIndex '${accountCommentIndex}'`,
    );
    // A delayed vote can predate a restore even when it is newer than the last
    // removal. Keep the newer parent as the basis for the next transition.
    if (
      watchedCid &&
      Number.isFinite(storedComment.updatedAt) &&
      Number.isFinite(comment.updatedAt) &&
      storedComment.updatedAt > comment.updatedAt
    ) {
      return storedComment as Comment;
    }
    // A second tab may have already seen, read or dismissed the same event. Only a
    // later event for this type and CID supersedes that decision.
    if (deriveModeration && storedComment) {
      const events = deriveModeration(storedComment);
      if (events) comment = { ...comment, moderationNotifications: events };
    } else if (
      storedComment?.moderationNotifications &&
      comment.cid !== undefined &&
      storedComment.cid === comment.cid
    ) {
      comment = {
        ...comment,
        moderationNotifications: {
          ...storedComment.moderationNotifications,
          ...comment.moderationNotifications,
        },
      };
    }
    const replaced: string[] = [];
    if (watchedCid && storedComment.moderationNotifications) {
      for (const type of moderationNotificationTypes) {
        const prior = storedComment.moderationNotifications[type];
        if (prior && comment.moderationNotifications?.[type]?.timestamp > prior.timestamp) {
          replaced.push(getModerationNotificationKey(type, watchedCid));
        }
      }
    }
    // A delete already queued for the pending row must still find it when
    // confirmation commits first. Keep that link private to local storage.
    if (typeof identity === "object" && comment.cid)
      comment = { ...comment, publishAttemptId: identity.publishAttemptId };
    await accountCommentsDatabase.setItem(String(accountCommentIndex), comment);
    if (replaced.length) {
      try {
        await removeAccountDeletedNotifications(accountId, replaced);
      } catch (error) {
        // Leave the previous transition retryable if its marker couldn't be cleared.
        await accountCommentsDatabase.setItem(String(accountCommentIndex), storedComment);
        throw error;
      }
    }
    if (identity) return comment as Comment;
  } else {
    await writeHistoryBatch(accountCommentsDatabase, [
      [String(length), comment],
      ["length", length + 1],
    ]);
  }
};

const addAccountComment = (
  accountId: string,
  comment: CreateCommentOptions | Comment,
  accountCommentIndex?: number,
  identity?: CommentIdentity,
  deriveModeration?: (stored: Comment) => AccountCommentModerationNotifications | undefined,
) =>
  queueAccountCommentsMutation(accountId, () =>
    addAccountCommentUnqueued(accountId, comment, accountCommentIndex, identity, deriveModeration),
  );

// marking a moderation notification read or unread changes only the comment's
// moderationNotifications, so it is applied to the stored row in its queue turn, after the comment
// updates written before it, instead of writing a whole comment that could be older than the row
const updateAccountCommentModerationNotifications = (
  accountId: string,
  accountCommentIndex: number,
  commentCid: string,
  updateModerationNotifications: (
    moderationNotifications: AccountCommentModerationNotifications,
  ) => AccountCommentModerationNotifications,
) =>
  queueAccountCommentsMutation(accountId, async () => {
    const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
    await ensureAccountCommentsDatabaseLayout(accountId);
    const stored = await findStoredAccountComment(
      accountCommentsDatabase,
      accountCommentIndex,
      commentCid,
    );
    if (!stored?.comment.moderationNotifications) return;
    await accountCommentsDatabase.setItem(String(stored.index), {
      ...stored.comment,
      moderationNotifications: updateModerationNotifications(
        stored.comment.moderationNotifications,
      ),
    });
  });

const getAccountComments = async (accountId: string) => {
  const comments = await getStoredAccountComments(accountId);
  // add index and account id to account comments for easier updating
  for (const i in comments) {
    comments[i] = sanitizeStoredAccountComment(comments[i]);
    if (comments[i].cid) delete comments[i].publishAttemptId;
    comments[i].index = Number(i);
    comments[i].accountId = accountId;
  }
  return comments;
};

const getAccountsComments = async (accountIds: string[]) => {
  assert(
    Array.isArray(accountIds),
    `getAccountsComments invalid accountIds '${accountIds}' not an array`,
  );
  const promises = [];
  for (const accountId of accountIds) {
    promises.push(getAccountComments(accountId));
  }
  const accountsCommentsArray = await Promise.all(promises);
  const accountsComments: AccountsComments = {};
  for (const [i, accountId] of accountIds.entries()) {
    accountsComments[accountId] = accountsCommentsArray[i];
  }
  return accountsComments;
};

const accountsVotesDatabases: any = {};
const getAccountVotesDatabase = (accountId: string) => {
  assert(
    accountId && typeof accountId === "string",
    `getAccountVotesDatabase '${accountId}' not a string`,
  );
  if (!accountsVotesDatabases[accountId]) {
    accountsVotesDatabases[accountId] = localForage.createInstance({
      name: getPerAccountDatabaseName("accountVotes", accountId),
    });
  }
  return accountsVotesDatabases[accountId];
};

const ensureAccountVotesDatabaseLayout = async (accountId: string) => {
  const accountVotesDatabase = getAccountVotesDatabase(accountId);
  if ((await accountVotesDatabase.getItem(storageVersionKey)) === voteStorageVersion) {
    return;
  }

  const votes = await getDatabaseAsArray(accountVotesDatabase);
  const latestIndexByCommentCid = rebuildVotesLatestIndex(votes);
  const keys = await accountVotesDatabase.keys();
  const duplicateKeysToDelete = keys.filter(
    (key: string) =>
      !isNumericDatabaseKey(key) &&
      key !== "length" &&
      key !== storageVersionKey &&
      key !== votesLatestIndexKey &&
      latestIndexByCommentCid[key] !== undefined,
  );
  await Promise.all([
    ...duplicateKeysToDelete.map((key: string) => accountVotesDatabase.removeItem(key)),
    accountVotesDatabase.setItem(votesLatestIndexKey, latestIndexByCommentCid),
    accountVotesDatabase.setItem(storageVersionKey, voteStorageVersion),
  ]);
};

const addAccountVoteUnqueued = async (
  accountId: string,
  createVoteOptions: CreateCommentOptions,
  expectedIndex?: number,
) => {
  assert(
    createVoteOptions?.commentCid && typeof createVoteOptions?.commentCid === "string",
    `addAccountVote createVoteOptions.commentCid '${createVoteOptions?.commentCid}' not a string`,
  );
  const accountVotesDatabase = getAccountVotesDatabase(accountId);
  await ensureAccountVotesDatabaseLayout(accountId);
  const length = (await accountVotesDatabase.getItem("length")) || 0;
  const vote = removeFunctionsAndSensitiveFields(createVoteOptions);
  const existingLatestIndexByCommentCid = await accountVotesDatabase.getItem(votesLatestIndexKey);
  // A delayed rollback may no longer own this vote, even if a newer vote
  // has the same timestamp and value. Check its append position inside the queue.
  if (
    expectedIndex !== undefined &&
    existingLatestIndexByCommentCid?.[vote.commentCid] !== expectedIndex
  )
    return;
  const latestIndexByCommentCid = {
    ...existingLatestIndexByCommentCid,
    [vote.commentCid]: length,
  };
  await writeHistoryBatch(accountVotesDatabase, [
    [String(length), vote],
    [votesLatestIndexKey, latestIndexByCommentCid],
    [storageVersionKey, voteStorageVersion],
    ["length", length + 1],
  ]);
  return length;
};

const addAccountVote = (
  accountId: string,
  createVoteOptions: CreateCommentOptions,
  expectedIndex?: number,
) =>
  queueAccountVotesMutation(accountId, () =>
    addAccountVoteUnqueued(accountId, createVoteOptions, expectedIndex),
  );

const getAccountVotes = async (accountId: string) => {
  const accountVotesDatabase = getAccountVotesDatabase(accountId);
  await ensureAccountVotesDatabaseLayout(accountId);
  const latestIndexByCommentCid = (await accountVotesDatabase.getItem(votesLatestIndexKey)) || {};
  const votes: any = {};
  const latestIndexes = Object.values<number>(latestIndexByCommentCid);
  if (latestIndexes.length === 0) {
    return votes;
  }
  const promises = latestIndexes.map((index) => accountVotesDatabase.getItem(String(index)));
  const votesArray = await Promise.all(promises);
  for (const vote of votesArray) {
    votes[vote?.commentCid] = vote;
  }
  return votes;
};

const getAccountsVotes = async (accountIds: string[]) => {
  assert(
    Array.isArray(accountIds),
    `getAccountsVotes invalid accountIds '${accountIds}' not an array`,
  );
  const promises = [];
  for (const accountId of accountIds) {
    promises.push(getAccountVotes(accountId));
  }
  const accountsVotesArray = await Promise.all(promises);
  const accountsVotes: any = {};
  for (const [i, accountId] of accountIds.entries()) {
    accountsVotes[accountId] = accountsVotesArray[i];
  }
  return accountsVotes;
};

const accountsCommentsRepliesDatabases: any = {};
const getAccountCommentsRepliesDatabase = (accountId: string) => {
  assert(
    accountId && typeof accountId === "string",
    `getAccountCommentsRepliesDatabase '${accountId}' not a string`,
  );
  if (!accountsCommentsRepliesDatabases[accountId]) {
    accountsCommentsRepliesDatabases[accountId] = localForageLru.createInstance({
      name: getPerAccountDatabaseName("accountCommentsReplies", accountId),
      size: 1000,
    });
  }
  return accountsCommentsRepliesDatabases[accountId];
};

const addAccountCommentReply = async (
  accountId: string,
  reply: AccountCommentReply,
  change: "refresh" | "read" | "replace" = "replace",
): Promise<AccountCommentReply> => {
  const database = getAccountCommentsRepliesDatabase(accountId);
  // A watcher owns the reply payload, a user action owns the read flag. Neither tab's
  // snapshot is authoritative for the other field. Use the live row on cache misses.
  return database.updateItem(reply.cid, (current: AccountCommentReply | null) => {
    if (!current || change === "replace") return utils.clone(reply);
    if (change === "read") return { ...current, markedAsRead: reply.markedAsRead };
    return { ...utils.clone(reply), markedAsRead: current.markedAsRead === true };
  });
};

const removeAccountCommentReply = async (accountId: string, replyCid: string) => {
  const accountCommentsRepliesDatabase = getAccountCommentsRepliesDatabase(accountId);
  await accountCommentsRepliesDatabase.removeItem(replyCid);
};

const getAccountCommentsReplies = async (accountId: string) => {
  const accountCommentsRepliesDatabase = getAccountCommentsRepliesDatabase(accountId);
  const accountCommentsRepliesEntries = await accountCommentsRepliesDatabase.entries();
  const replies = {};
  for (const [, reply] of accountCommentsRepliesEntries) {
    if (reply?.cid) {
      // @ts-ignore
      replies[reply.cid] = reply;
    }
  }
  return replies;
};

const getAccountsCommentsReplies = async (accountIds: string[]) => {
  assert(
    Array.isArray(accountIds),
    `getAccountsCommentsReplies invalid accountIds '${accountIds}' not an array`,
  );
  const promises = [];
  for (const accountId of accountIds) {
    promises.push(getAccountCommentsReplies(accountId));
  }
  const accountsCommentsRepliesArray = await Promise.all(promises);
  const accountsCommentsReplies: AccountsCommentsReplies = {};
  for (const [i, accountId] of accountIds.entries()) {
    accountsCommentsReplies[accountId] = accountsCommentsRepliesArray[i];
  }
  return accountsCommentsReplies;
};

// Durable per-account store for locally deleted notification CIDs, separate from the bounded
// accountCommentsReplies LRU so deleted notifications are never evicted by cache rotation or
// overwritten by a live reply write from another tab.
const accountsDeletedNotificationsDatabases: any = {};
const getAccountDeletedNotificationsDatabase = (accountId: string) => {
  assert(
    accountId && typeof accountId === "string",
    `getAccountDeletedNotificationsDatabase '${accountId}' not a string`,
  );
  if (!accountsDeletedNotificationsDatabases[accountId]) {
    accountsDeletedNotificationsDatabases[accountId] = localForage.createInstance({
      name: getPerAccountDatabaseName("accountDeletedNotifications", accountId),
    });
  }
  return accountsDeletedNotificationsDatabases[accountId];
};

const addAccountDeletedNotification = async (accountId: string, replyCid: string) => {
  assert(
    typeof replyCid === "string" && replyCid.length > 0,
    `addAccountDeletedNotification invalid replyCid '${replyCid}'`,
  );
  const accountDeletedNotificationsDatabase = getAccountDeletedNotificationsDatabase(accountId);
  await accountDeletedNotificationsDatabase.setItem(replyCid, true);
};

// Serialize a dismissal with watcher writes across tabs. A stale tab must not
// dismiss the next event just because its type and comment CID are the same.
const deleteModerationNotification = (
  accountId: string,
  index: number,
  cid: string,
  type: ModerationNotificationType,
  timestamp: number,
) =>
  queueAccountCommentsMutation(accountId, async () => {
    await ensureAccountCommentsDatabaseLayout(accountId);
    const stored = await findStoredAccountComment(
      getAccountCommentsDatabase(accountId),
      index,
      cid,
    );
    if (!stored || stored.comment.moderationNotifications?.[type]?.timestamp !== timestamp) return;
    const key = getModerationNotificationKey(type, cid);
    await addAccountDeletedNotification(accountId, key);
    return key;
  });

const removeAccountDeletedNotifications = async (accountId: string, notificationKeys: string[]) => {
  const accountDeletedNotificationsDatabase = getAccountDeletedNotificationsDatabase(accountId);
  await Promise.all(
    notificationKeys.map((notificationKey) =>
      accountDeletedNotificationsDatabase.removeItem(notificationKey),
    ),
  );
};

const isAccountNotificationDeleted = async (accountId: string, replyCid: string) => {
  const accountDeletedNotificationsDatabase = getAccountDeletedNotificationsDatabase(accountId);
  return (await accountDeletedNotificationsDatabase.getItem(replyCid)) === true;
};

const getAccountDeletedNotifications = async (
  accountId: string,
): Promise<AccountDeletedNotifications> => {
  const accountDeletedNotificationsDatabase = getAccountDeletedNotificationsDatabase(accountId);
  const replyCids: string[] = await accountDeletedNotificationsDatabase.keys();
  const deletedNotifications: AccountDeletedNotifications = {};
  for (const replyCid of replyCids) {
    if (replyCid) {
      deletedNotifications[replyCid] = true;
    }
  }
  return deletedNotifications;
};

const getAccountsDeletedNotifications = async (
  accountIds: string[],
): Promise<AccountsDeletedNotifications> => {
  assert(
    Array.isArray(accountIds),
    `getAccountsDeletedNotifications invalid accountIds '${accountIds}' not an array`,
  );
  const deletedNotificationsArray = await Promise.all(
    accountIds.map((accountId) => getAccountDeletedNotifications(accountId)),
  );
  const accountsDeletedNotifications: AccountsDeletedNotifications = {};
  for (const [i, accountId] of accountIds.entries()) {
    accountsDeletedNotifications[accountId] = deletedNotificationsArray[i];
  }
  return accountsDeletedNotifications;
};

const accountsEditsDatabases: any = {};
const getAccountEditsDatabase = (accountId: string) => {
  assert(
    accountId && typeof accountId === "string",
    `getAccountEditsDatabase '${accountId}' not a string`,
  );
  if (!accountsEditsDatabases[accountId]) {
    accountsEditsDatabases[accountId] = localForage.createInstance({
      name: getPerAccountDatabaseName("accountEdits", accountId),
    });
  }
  return accountsEditsDatabases[accountId];
};

const getAccountEditTarget = (edit: AccountEdit) =>
  edit?.commentCid || edit?.communityAddress || edit?.communityAddress;

const persistAccountEdits = async (
  accountId: string,
  edits: AccountEdit[],
  {
    targetToIndices = rebuildEditsTargetIndexes(edits),
    writeFrom,
    removals,
  }: { targetToIndices?: EditIndexes; writeFrom?: number; removals?: string[] } = {},
) => {
  const accountEditsDatabase = getAccountEditsDatabase(accountId);
  const summary = getAccountsEditsSummary(
    Object.fromEntries(
      Object.entries(targetToIndices).map(([target, indices]) => [
        target,
        indices.map((index) => edits[index]).filter(Boolean),
      ]),
    ),
  );
  const entries: [string, unknown][] = [];
  if (writeFrom !== undefined) {
    for (let i = writeFrom; i < edits.length; i++) entries.push([String(i), edits[i]]);
  }
  entries.push([editsSummaryKey, summary], [editsTargetToIndicesKey, targetToIndices]);
  if (writeFrom !== undefined) entries.push(["length", edits.length]);
  entries.push([storageVersionKey, editStorageVersion]);
  await writeHistoryBatch(accountEditsDatabase, entries, removals);
  return { targetToIndices, summary };
};

const ensureAccountEditsDatabaseLayout = async (accountId: string) => {
  const accountEditsDatabase = getAccountEditsDatabase(accountId);
  if ((await accountEditsDatabase.getItem(storageVersionKey)) === editStorageVersion) {
    return;
  }

  const edits = await getDatabaseAsArray(accountEditsDatabase);
  const keys = await accountEditsDatabase.keys();
  const duplicateKeysToDelete = keys.filter(
    (key: string) =>
      !isNumericDatabaseKey(key) &&
      key !== "length" &&
      key !== storageVersionKey &&
      key !== editsTargetToIndicesKey &&
      key !== editsSummaryKey &&
      edits.some((edit) => getAccountEditTarget(edit as AccountEdit) === key),
  );
  await persistAccountEdits(accountId, edits as AccountEdit[], { removals: duplicateKeysToDelete });
};

const addAccountEditUnqueued = async (
  accountId: string,
  createEditOptions: CreateCommentOptions,
) => {
  const editTarget = getAccountEditTarget(createEditOptions as AccountEdit);
  assert(typeof editTarget === "string", `addAccountEdit target '${editTarget}' not a string`);
  const accountEditsDatabase = getAccountEditsDatabase(accountId);
  await ensureAccountEditsDatabaseLayout(accountId);
  const edit = removeFunctionsAndSensitiveFields(createEditOptions);
  const existingEdits = await getDatabaseAsArray(accountEditsDatabase);
  existingEdits.push(edit);
  const { targetToIndices } = await persistAccountEdits(accountId, existingEdits as AccountEdit[], {
    writeFrom: existingEdits.length - 1,
    targetToIndices: rebuildEditsTargetIndexes(
      existingEdits,
      await accountEditsDatabase.getItem(editsTargetToIndicesKey),
    ),
  });
  // An edit can fail before lazy history loads. Retain just this target's rows so
  // rollback can recover the previous edit without fetching the entire account.
  return targetToIndices[editTarget].map((index) => existingEdits[index]);
};

const addAccountEdit = (accountId: string, createEditOptions: CreateCommentOptions) =>
  queueAccountEditsMutation(accountId, () => addAccountEditUnqueued(accountId, createEditOptions));

const doesStoredAccountEditMatch = (storedAccountEdit: any, targetStoredAccountEdit: any) =>
  storedAccountEdit?.clientId && targetStoredAccountEdit?.clientId
    ? storedAccountEdit.clientId === targetStoredAccountEdit.clientId
    : isEqual(storedAccountEdit, targetStoredAccountEdit);

const deleteAccountEditUnqueued = async (accountId: string, editToDelete: CreateCommentOptions) => {
  const editTarget = getAccountEditTarget(editToDelete as AccountEdit);
  assert(typeof editTarget === "string", `deleteAccountEdit target '${editTarget}' not a string`);
  const accountEditsDatabase = getAccountEditsDatabase(accountId);
  await ensureAccountEditsDatabaseLayout(accountId);
  const items = await getOrderedEditRows(accountEditsDatabase);

  let deletedEdit = false;
  const nextItems = items.filter((item) => {
    if (!deletedEdit && doesStoredAccountEditMatch(item, editToDelete)) {
      deletedEdit = true;
      return false;
    }
    return true;
  });

  if (!deletedEdit) return false;
  await persistAccountEdits(accountId, nextItems as AccountEdit[], {
    writeFrom: 0,
    removals: [String(nextItems.length)],
  });
  return true;
};

const deleteAccountEdit = (accountId: string, editToDelete: CreateCommentOptions) =>
  queueAccountEditsMutation(accountId, () => deleteAccountEditUnqueued(accountId, editToDelete));

const getAccountEdits = async (accountId: string) => {
  const accountEditsDatabase = getAccountEditsDatabase(accountId);
  await ensureAccountEditsDatabaseLayout(accountId);
  const targetToIndices = (await accountEditsDatabase.getItem(editsTargetToIndicesKey)) || {};
  const edits: any = {};
  const targets = Object.keys(targetToIndices);
  if (targets.length === 0) {
    return edits;
  }
  for (const target of targets) {
    const targetIndices: number[] = targetToIndices[target];
    const targetEdits = await Promise.all(
      targetIndices.map((index) => accountEditsDatabase.getItem(String(index))),
    );
    edits[target] = targetEdits.filter(Boolean);
  }
  return edits;
};

const getAccountEditsSummary = async (accountId: string): Promise<AccountEditsSummary> => {
  const accountEditsDatabase = getAccountEditsDatabase(accountId);
  await ensureAccountEditsDatabaseLayout(accountId);
  return (await accountEditsDatabase.getItem(editsSummaryKey)) || {};
};

const getAccountsEdits = async (accountIds: string[]) => {
  assert(
    Array.isArray(accountIds),
    `getAccountsEdits invalid accountIds '${accountIds}' not an array`,
  );
  const promises = [];
  for (const accountId of accountIds) {
    promises.push(getAccountEdits(accountId));
  }
  const accountsEditsArray = await Promise.all(promises);
  const accountsEdits: any = {};
  for (const [i, accountId] of accountIds.entries()) {
    accountsEdits[accountId] = accountsEditsArray[i];
  }
  return accountsEdits;
};

const getAccountsEditsSummaries = async (accountIds: string[]) => {
  assert(
    Array.isArray(accountIds),
    `getAccountsEditsSummaries invalid accountIds '${accountIds}' not an array`,
  );
  const accountsEditsSummaries = await Promise.all(
    accountIds.map((accountId) => getAccountEditsSummary(accountId)),
  );
  return Object.fromEntries(
    accountIds.map((accountId, index) => [accountId, accountsEditsSummaries[index]]),
  );
};

type ImportedAccountHistory = {
  accountComments?: Comment[];
  accountVotes?: CreateCommentOptions[];
  accountEdits?: CreateCommentOptions[];
};

// Sanitize history records from a backup the same way the single-record write paths do.
const getStoredAccountHistory = ({
  accountComments = [],
  accountVotes = [],
  accountEdits = [],
}: ImportedAccountHistory) => ({
  storedComments: accountComments.map((comment) => {
    const stored = sanitizeStoredAccountComment(comment);
    delete stored.publishAttemptId;
    return stored;
  }),
  storedVotes: accountVotes.map((vote) => {
    assert(
      vote?.commentCid && typeof vote.commentCid === "string",
      `addAccountVote createVoteOptions.commentCid '${vote?.commentCid}' not a string`,
    );
    return removeFunctionsAndSensitiveFields(vote);
  }),
  storedEdits: accountEdits.map((edit) => {
    const editTarget = getAccountEditTarget(edit as AccountEdit);
    assert(typeof editTarget === "string", `addAccountEdit target '${editTarget}' not a string`);
    return removeFunctionsAndSensitiveFields(edit);
  }),
});

/**
 * Replaces all comments, votes, and edits for an account. If any store replacement fails,
 * every history store is restored to its exact pre-call state before the error is rethrown.
 */
const importAccountHistory = (accountId: string, accountHistory: ImportedAccountHistory) =>
  queueAccountCommentsMutation(accountId, () =>
    importAccountHistoryUnqueued(accountId, accountHistory),
  );

const importAccountHistoryUnqueued = async (
  accountId: string,
  accountHistory: ImportedAccountHistory,
) => {
  const { storedComments, storedVotes, storedEdits } = getStoredAccountHistory(accountHistory);

  const latestVoteIndexByCommentCid = rebuildVotesLatestIndex(storedVotes);
  const editTargetToIndices = rebuildEditsTargetIndexes(storedEdits);
  const accountEditsSummary = getAccountsEditsSummary(
    Object.fromEntries(
      Object.entries(editTargetToIndices).map(([target, indices]) => [
        target,
        indices.map((index) => storedEdits[index]).filter(Boolean),
      ]),
    ),
  );

  const historyDatabases = [
    getAccountCommentsDatabase(accountId),
    getAccountVotesDatabase(accountId),
    getAccountEditsDatabase(accountId),
  ];
  await replaceDatabaseArraysWithRollback([
    {
      database: historyDatabases[0],
      items: storedComments,
      metadata: { [storageVersionKey]: commentStorageVersion },
    },
    {
      database: historyDatabases[1],
      items: storedVotes,
      metadata: {
        [votesLatestIndexKey]: latestVoteIndexByCommentCid,
        [storageVersionKey]: voteStorageVersion,
      },
    },
    {
      database: historyDatabases[2],
      items: storedEdits,
      metadata: {
        [editsTargetToIndicesKey]: editTargetToIndices,
        [editsSummaryKey]: accountEditsSummary,
        [storageVersionKey]: editStorageVersion,
      },
    },
  ]);

  const accountCommentsWithIndexes = storedComments.map((comment, index) => ({
    ...comment,
    index,
    accountId,
  }));
  const accountVotesByCommentCid = Object.fromEntries(
    Object.entries(latestVoteIndexByCommentCid).map(([commentCid, index]) => [
      commentCid,
      storedVotes[index],
    ]),
  );

  return {
    accountComments: accountCommentsWithIndexes,
    accountVotes: accountVotesByCommentCid,
    accountEditsSummary,
  };
};

// Groups the indexes of records by a key, to compare a backup's record only with the stored
// records that can match it instead of with every stored record.
const createIndexesByKey = <T>(getKey: (item: T) => string) => {
  const indexesByKey = new Map<string, number[]>();
  return {
    add: (item: T, index: number) => {
      const key = getKey(item);
      const indexes = indexesByKey.get(key);
      if (indexes) indexes.push(index);
      else indexesByKey.set(key, [index]);
    },
    get: (item: T) => indexesByKey.get(getKey(item)) || [],
  };
};

// Writes the rows a merge appended or replaced, then the length, then the indexes, so an interrupted
// write leaves the stored rows whole and no index pointing beyond the stored length. The next merge
// repairs indexes left out of date.
const writeMergedDatabaseRows = async (
  database: any,
  rows: any[],
  changedIndexes: number[],
  metadata: Record<string, any>,
) => {
  await Promise.all(changedIndexes.map((index) => database.setItem(String(index), rows[index])));
  await database.setItem("length", rows.length);
  await Promise.all(Object.entries(metadata).map(([key, value]) => database.setItem(key, value)));
};

const getIndexesFrom = (start: number, end: number) =>
  Array.from({ length: Math.max(end - start, 0) }, (_, i) => start + i);

// comments published at the same time and place, the ones isSameAccountComment compares
const getAccountCommentMatchKey = (comment: any) =>
  `${comment?.timestamp}|${comment?.communityAddress}|${comment?.parentCid}`;

// Stored comments keep their indexes, so pending publications and pending-comment routes that refer
// to an index stay valid; new comments are appended, and a stored comment without a cid takes the
// backup's copy that has one.
const mergeAccountComments = (accountId: string, importedComments: any[]) =>
  queueAccountCommentsMutation(accountId, async () => {
    const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
    await ensureAccountCommentsDatabaseLayout(accountId);
    const comments = await getDatabaseAsArray(accountCommentsDatabase);
    const storedLength = comments.length;
    const indexesByMatchKey = createIndexesByKey(getAccountCommentMatchKey);
    comments.forEach(indexesByMatchKey.add);
    const cids = new Set(comments.map((comment) => comment?.cid).filter(Boolean));

    const replacedIndexes: number[] = [];
    for (const importedComment of importedComments) {
      if (importedComment?.cid && cids.has(importedComment.cid)) {
        continue;
      }
      const index = indexesByMatchKey
        .get(importedComment)
        .find((index) => isSameAccountComment(comments[index], importedComment));
      if (index === undefined) {
        indexesByMatchKey.add(importedComment, comments.length);
        comments.push(importedComment);
      } else if (!comments[index]?.cid && importedComment?.cid) {
        comments[index] = importedComment;
        if (index < storedLength) replacedIndexes.push(index);
      }
      if (importedComment?.cid) cids.add(importedComment.cid);
    }

    const appendedIndexes = getIndexesFrom(storedLength, comments.length);
    if (replacedIndexes.length > 0 || appendedIndexes.length > 0) {
      await writeMergedDatabaseRows(
        accountCommentsDatabase,
        comments,
        [...replacedIndexes, ...appendedIndexes],
        {},
      );
    }
    const getAccountComment = (index: number) => ({ ...comments[index], index, accountId });
    return {
      replacedAccountComments: replacedIndexes.map(getAccountComment),
      appendedAccountComments: appendedIndexes.map(getAccountComment),
    };
  });

const getAccountVoteMatchKey = (vote: any) =>
  `${vote?.commentCid}|${vote?.timestamp}|${vote?.vote}`;

// The latest vote on a comment is the last one appended: when a vote's publication fails, the
// earlier vote is appended again with its older timestamp. So a backup's latest vote replaces the
// stored one only if this device does not have it yet and it is newer, and a comment's latest vote
// is appended again when a vote from the backup lands after it. Returns the votes that are now the
// latest on their comment, with the ones they replace.
const mergeAccountVotes = (accountId: string, importedVotes: any[], sync: boolean) =>
  queueAccountVotesMutation(accountId, async () => {
    const accountVotesDatabase = getAccountVotesDatabase(accountId);
    await ensureAccountVotesDatabaseLayout(accountId);
    const votes = await getDatabaseAsArray(accountVotesDatabase);
    const storedLength = votes.length;
    // the latest vote on each comment is the last one appended, so the rows are the source of truth;
    // a stored index that disagrees was left by an interrupted write and is rewritten
    const storedLatestIndexByCommentCid = rebuildVotesLatestIndex(votes);
    const storedIndexIsCurrent = isEqual(
      await accountVotesDatabase.getItem(votesLatestIndexKey),
      storedLatestIndexByCommentCid,
    );
    const indexesByMatchKey = createIndexesByKey(getAccountVoteMatchKey);
    votes.forEach(indexesByMatchKey.add);

    // A sync snapshot holds one effective vote per comment after local rollbacks.
    // The first committed snapshot breaks equal-second ties across devices, even
    // if its winning vote already appears earlier in this device's history.
    if (sync) {
      importedVotes = importedVotes.filter((vote) => {
        const current = votes[storedLatestIndexByCommentCid[vote.commentCid]];
        return (
          !current ||
          vote.timestamp > current.timestamp ||
          (vote.timestamp === current.timestamp && vote.vote !== current.vote)
        );
      });
    }
    const mergedIndexes = importedVotes.map((importedVote) => {
      const index = indexesByMatchKey
        .get(importedVote)
        .find((index) => isEqual(votes[index], importedVote));
      if (!sync && index !== undefined) {
        return index;
      }
      indexesByMatchKey.add(importedVote, votes.length);
      votes.push(importedVote);
      return votes.length - 1;
    });
    if (votes.length === storedLength) {
      if (!storedIndexIsCurrent) {
        await accountVotesDatabase.setItem(votesLatestIndexKey, storedLatestIndexByCommentCid);
      }
      return {};
    }

    const latestIndexByCommentCid = { ...storedLatestIndexByCommentCid };
    for (const [commentCid, importedIndex] of Object.entries(
      rebuildVotesLatestIndex(importedVotes),
    )) {
      const index = mergedIndexes[importedIndex];
      const storedIndex = latestIndexByCommentCid[commentCid];
      if (
        index >= storedLength &&
        (sync ||
          storedIndex === undefined ||
          (votes[index]?.timestamp || 0) > (votes[storedIndex]?.timestamp || 0))
      ) {
        latestIndexByCommentCid[commentCid] = index;
      }
    }
    const lastIndexByCommentCid = rebuildVotesLatestIndex(votes);
    const changedAccountVotes: Record<string, { vote: any; previousVote: any }> = {};
    for (const commentCid of new Set(votes.slice(storedLength).map((vote) => vote.commentCid))) {
      const latestIndex = latestIndexByCommentCid[commentCid] ?? lastIndexByCommentCid[commentCid];
      latestIndexByCommentCid[commentCid] = latestIndex;
      if (latestIndex !== lastIndexByCommentCid[commentCid]) {
        votes.push(votes[latestIndex]);
        latestIndexByCommentCid[commentCid] = votes.length - 1;
      }
      const previousVote = votes[storedLatestIndexByCommentCid[commentCid]];
      if (!isEqual(votes[latestIndex], previousVote)) {
        changedAccountVotes[commentCid] = { vote: votes[latestIndex], previousVote };
      }
    }

    await writeMergedDatabaseRows(
      accountVotesDatabase,
      votes,
      getIndexesFrom(storedLength, votes.length),
      { [votesLatestIndexKey]: latestIndexByCommentCid, [storageVersionKey]: voteStorageVersion },
    );
    return changedAccountVotes;
  });

const getAccountEditMatchKey = (edit: any) =>
  edit?.clientId ? `clientId|${edit.clientId}` : `${getAccountEditTarget(edit)}|${edit?.timestamp}`;

// Appends the backup's edits this device does not have. Returns the edits summary of the targets
// that got new edits.
const mergeAccountEditsUnqueued = async (
  accountId: string,
  importedEdits: any[],
  sync: boolean,
) => {
  const accountEditsDatabase = getAccountEditsDatabase(accountId);
  await ensureAccountEditsDatabaseLayout(accountId);
  const edits = await getDatabaseAsArray(accountEditsDatabase);
  const storedLength = edits.length;
  const indexesByMatchKey = createIndexesByKey(getAccountEditMatchKey);
  edits.forEach(indexesByMatchKey.add);

  const changedTargets = new Set<string>();
  const remoteOrder = sync ? new Map<number, number>() : undefined;
  for (const importedEdit of importedEdits) {
    let index = indexesByMatchKey
      .get(importedEdit)
      .find((index) => doesStoredAccountEditMatch(edits[index], importedEdit));
    if (index === undefined) {
      index = edits.length;
      indexesByMatchKey.add(importedEdit, index);
      edits.push(importedEdit);
      changedTargets.add(getAccountEditTarget(importedEdit as AccountEdit));
    }
    remoteOrder?.set(index, remoteOrder.size);
  }

  const previous = await accountEditsDatabase.getItem(editsTargetToIndicesKey);
  const indices = rebuildEditsTargetIndexes(edits, previous, remoteOrder);
  if (isEqual(previous, indices) && edits.length === storedLength) return {};
  for (const [target, order] of Object.entries(indices)) {
    if (!isEqual(previous?.[target], order)) changedTargets.add(target);
  }
  const { summary } = await persistAccountEdits(accountId, edits as AccountEdit[], {
    writeFrom: storedLength,
    targetToIndices: indices,
  });
  return Object.fromEntries(
    [...changedTargets]
      .filter((target) => summary[target])
      .map((target) => [target, summary[target]]),
  );
};

// onEditsSummaryChanged runs in the edits write queue, so the store gets the merged summaries
// before an edit written after the merge updates them
const mergeAccountEdits = (
  accountId: string,
  importedEdits: any[],
  sync: boolean,
  onEditsSummaryChanged?: (changedAccountEditsSummary: Record<string, any>) => void,
) =>
  queueAccountEditsMutation(accountId, async () => {
    const changedAccountEditsSummary = await mergeAccountEditsUnqueued(
      accountId,
      importedEdits,
      sync,
    );
    if (Object.keys(changedAccountEditsSummary).length > 0) {
      onEditsSummaryChanged?.(changedAccountEditsSummary);
    }
    return changedAccountEditsSummary;
  });

/**
 * Adds the comments, votes, and edits of a backup of the same account to its history, skipping
 * records it already has and writing only what changes. Each history store is merged in its
 * account's write queue, so writes made meanwhile are not lost. The stores are merged separately:
 * when one fails, the others are still merged and returned with the error, for the caller to apply
 * before reporting it.
 */
const mergeAccountHistory = async (
  accountId: string,
  accountHistory: ImportedAccountHistory,
  {
    sync = false,
    onEditsSummaryChanged,
  }: { sync?: boolean; onEditsSummaryChanged?: (summary: Record<string, any>) => void } = {},
) => {
  const { storedComments, storedVotes, storedEdits } = getStoredAccountHistory(accountHistory);
  const [comments, votes, edits] = await Promise.allSettled([
    mergeAccountComments(accountId, storedComments),
    mergeAccountVotes(accountId, storedVotes, sync),
    mergeAccountEdits(accountId, storedEdits, sync, onEditsSummaryChanged),
  ]);
  const failure = [comments, votes, edits].find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  return {
    replacedAccountComments:
      comments.status === "fulfilled" ? comments.value.replacedAccountComments : [],
    appendedAccountComments:
      comments.status === "fulfilled" ? comments.value.appendedAccountComments : [],
    changedAccountVotes: votes.status === "fulfilled" ? votes.value : {},
    changedAccountEditsSummary: edits.status === "fulfilled" ? edits.value : {},
    error: failure?.reason,
  };
};

const database = {
  accountsDatabase,
  accountsMetadataDatabase,
  getAccountsVotes,
  getAccountVotes,
  addAccountVote,
  getAccountsComments,
  getAccountComments,
  addAccountComment,
  updateAccountCommentModerationNotifications,
  deleteAccountComment,
  applyCommentDeletions,
  addAccount,
  rememberAccountSnapshot,
  getAccountSnapshot,
  updateAccount,
  removeAccount,
  setActiveAccountId,
  repairAccountsMetadata,
  getExportedAccountJson,
  getAccounts,
  getAccount,
  addAccountCommentReply,
  removeAccountCommentReply,
  getAccountCommentsReplies,
  getAccountsCommentsReplies,
  addAccountDeletedNotification,
  deleteModerationNotification,
  removeAccountDeletedNotifications,
  isAccountNotificationDeleted,
  getAccountDeletedNotifications,
  getAccountsDeletedNotifications,
  getAccountsEdits,
  getAccountEdits,
  getAccountsEditsSummaries,
  getAccountEditsSummary,
  addAccountEdit,
  deleteAccountEdit,
  importAccountHistory,
  mergeAccountHistory,
  mergeSyncSettings,
  accountVersion,
  migrate,
  getAccountsDatabaseName,
  getPerAccountDatabaseName,
};

export default database;
