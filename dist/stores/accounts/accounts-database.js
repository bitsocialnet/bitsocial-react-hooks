var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { v4 as uuid } from "uuid";
import { commentDeletionKeys, getSyncMetadata, mergeSyncMetadata, trackListChanges, wasDeleted, } from "./sync-metadata.js";
import { isClientRetired, retireClient } from "./client-lifecycle.js";
import { getLogErrorCode } from "../../lib/log-tags.js";
import { getAccountAuthor } from "../../lib/author-identity.js";
import PkcJs from "../../lib/pkc-js/index.js";
import validator from "../../lib/validator.js";
import chain from "../../lib/chain/index.js";
import assert from "../../lib/assert.js";
import localForage from "localforage";
import { applyAccountChanges, updateStoredAccount } from "./account-record.js";
import { retryFailedRollbacks, hasFailedRollbacks } from "./publication-rollbacks.js";
import isEqual from "../../lib/is-equal.js";
import localForageLru from "../../lib/localforage-lru/index.js";
import utils from "../../lib/utils/index.js";
import { getDefaultChainProviders, getDefaultPkcOptions, overwritePkcOptions, } from "./account-generator.js";
import { getAccountsEditsSummary, getModerationNotificationKey, moderationNotificationTypes, isSameAccountComment, sanitizeStoredAccountComment, } from "./utils.js";
import { getPkcClientOptions, normalizeAccountProtocolConfig, withProtocolAliases, } from "../../lib/pkc-compat.js";
import Logger from "@pkcprotocol/pkc-logger";
const log = Logger({ namespace: "bitsocial-react-hooks:accounts:stores" });
// Storage keeps the existing namespace so current installs reuse the same IndexedDB data.
const accountsDatabaseNamespace = "bitsocialReactHooks";
const getAccountsDatabaseName = (databaseName) => `${accountsDatabaseNamespace}-${databaseName}`;
const getPerAccountDatabaseName = (databaseName, accountId) => `${getAccountsDatabaseName(databaseName)}-${accountId}`;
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
const migrate = () => __awaiter(void 0, void 0, void 0, function* () {
    const previousAccountsDatabase = localForage.createInstance({ name: "accounts" });
    const previousAccountsMetadataDatabase = localForage.createInstance({ name: "accountsMetadata" });
    // no previous db to migrate
    if (!(yield previousAccountsMetadataDatabase.getItem("activeAccountId"))) {
        return;
    }
    // db already migrated
    if (yield accountsMetadataDatabase.getItem("activeAccountId")) {
        return;
    }
    // migrate
    const promises = [];
    for (const key of yield previousAccountsDatabase.keys()) {
        promises.push(previousAccountsDatabase.getItem(key).then((value) => accountsDatabase.setItem(key, value)));
    }
    for (const key of yield previousAccountsMetadataDatabase.keys()) {
        promises.push(previousAccountsMetadataDatabase
            .getItem(key)
            .then((value) => accountsMetadataDatabase.setItem(key, value)));
    }
    const accountIds = yield previousAccountsMetadataDatabase.getItem("accountIds");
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
                const copy = () => __awaiter(void 0, void 0, void 0, function* () {
                    yield Promise.all((yield previousDatabase.keys()).map((key) => __awaiter(void 0, void 0, void 0, function* () { return database.setItem(key, yield previousDatabase.getItem(key)); })));
                });
                promises.push(databaseName === "accountComments"
                    ? queueAccountCommentsMutation(accountId, copy)
                    : copy());
            }
        }
    }
    yield Promise.all(promises);
});
// BSIP-22 replaced the wallet proof format, and communities on pkc-js 0.0.155+ reject a publication
// carrying an invalid wallet proof. Whenever the account's eth wallet has an invalid proof, replace
// it with the wallet derived from the account's own key, freshly signed. That re-signs the built-in
// wallet, and logs the account out of an external wallet (e.g. 5chan Pass) signed in the old
// format, the same as the app's own logout: the user signs again to get it back. A valid entry, or
// one of a signature type this check doesn't implement, is kept. This runs on every load rather
// than as a one-time migration, so a failed attempt (offline, or the proof code failing to load)
// is retried next time.
const repairEthWallet = (account) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c;
    const ethWallet = (_b = (_a = account.author) === null || _a === void 0 ? void 0 : _a.wallets) === null || _b === void 0 ? void 0 : _b.eth;
    const privateKey = (_c = account.signer) === null || _c === void 0 ? void 0 : _c.privateKey;
    // the pkc-js mock signer has no usable key
    if (ethWallet === undefined || typeof privateKey !== "string" || privateKey === "private key") {
        return false;
    }
    try {
        const { getKeyAddressFromPkcPrivateKey, verifyAuthorWallet } = yield import("../../lib/chain/author-wallet-proof.js");
        const authorPublicKey = getKeyAddressFromPkcPrivateKey(privateKey);
        // without this device's clock: a proof dated ahead of it becomes valid with time, and replacing
        // it would log the account out of an external wallet for good over a clock difference
        const { outcome } = verifyAuthorWallet(ethWallet, authorPublicKey, { nowSeconds: Infinity });
        if (outcome !== "invalid") {
            return false;
        }
        const builtInWallet = yield chain.getAccountEthWallet(account);
        if (!builtInWallet) {
            return false;
        }
        account.author.wallets = Object.assign(Object.assign({}, account.author.wallets), { eth: builtInWallet });
        return true;
    }
    catch (error) {
        // a malformed key or a failed load mustn't stop accounts from loading
        log.error("repairEthWallet failed, retrying on the next load", {
            accountId: account.id,
            errorCode: getLogErrorCode(error),
        });
        return false;
    }
});
// Saves a repaired wallet in the queue addAccount writes accounts in, onto the stored record as it
// is then, and only while that record still holds the invalid wallet and the key the repair signed
// for: a save of the account can land while the repair signs, and writing back the whole record
// read before it would undo that save. Not awaited, because addAccount loads accounts through
// getAccountsFromStoredAccounts while holding the queue. A failed save leaves the account loaded
// with the repaired wallet; the next load repairs it again.
const saveRepairedEthWallet = (accountId, signerPrivateKey, invalidWallet, repairedWallet) => {
    queueAccountsMetadataMutation(() => __awaiter(void 0, void 0, void 0, function* () {
        yield updateStoredAccount(accountsDatabase, accountId, (storedAccount) => {
            var _a, _b, _c;
            if (((_a = storedAccount === null || storedAccount === void 0 ? void 0 : storedAccount.signer) === null || _a === void 0 ? void 0 : _a.privateKey) !== signerPrivateKey ||
                !isEqual((_c = (_b = storedAccount === null || storedAccount === void 0 ? void 0 : storedAccount.author) === null || _b === void 0 ? void 0 : _b.wallets) === null || _c === void 0 ? void 0 : _c.eth, invalidWallet)) {
                return;
            }
            return Object.assign(Object.assign({}, storedAccount), { author: Object.assign(Object.assign({}, storedAccount.author), { wallets: Object.assign(Object.assign({}, storedAccount.author.wallets), { eth: repairedWallet }) }) });
        });
    })).catch((error) => log.error("saving the repaired eth wallet failed, retrying on the next load", {
        accountId,
        errorCode: getLogErrorCode(error),
    }));
};
const sameClientOptions = (previous, next) => isEqual(previous.pkcOptions, next.pkcOptions) &&
    isEqual(previous.chainProviders, next.chainProviders) &&
    isEqual(previous.nameResolversChainProviders, next.nameResolversChainProviders);
const getAccountsFromStoredAccounts = (storedAccounts, reuse) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b;
    const accounts = {};
    for (const [accountId, storedAccount] of Object.entries(storedAccounts)) {
        let sourceAccount = storedAccount;
        let migratedAccount;
        // Signing during a legacy migration yields to other tabs. Save only the record we migrated;
        // if another writer changed it meanwhile, migrate that newer record rather than undo its save.
        while (true) {
            const storedVersion = sourceAccount.version || 1;
            const beforeMigration = storedVersion !== accountVersion ? structuredClone(sourceAccount) : undefined;
            migratedAccount = yield migrateAccount(sourceAccount);
            if (storedVersion === migratedAccount.version)
                break;
            let saved = false;
            const latestAccount = yield updateStoredAccount(accountsDatabase, accountId, (current) => {
                if (!isEqual(current, beforeMigration))
                    return;
                saved = true;
                return migratedAccount;
            });
            // addAccount can hydrate a new import before its record is first saved.
            if (saved || !latestAccount)
                break;
            sourceAccount = latestAccount;
        }
        const ethWallet = (_b = (_a = migratedAccount.author) === null || _a === void 0 ? void 0 : _a.wallets) === null || _b === void 0 ? void 0 : _b.eth;
        if (yield repairEthWallet(migratedAccount)) {
            saveRepairedEthWallet(accountId, migratedAccount.signer.privateKey, ethWallet, migratedAccount.author.wallets.eth);
        }
        accounts[accountId] = normalizeAccountProtocolConfig(migratedAccount, getDefaultChainProviders());
        // protocol options aren't saved to database if they are default
        if (!accounts[accountId].pkcOptions) {
            accounts[accountId].pkcOptions = getDefaultPkcOptions();
        }
        const protocolOptions = Object.assign(Object.assign({}, accounts[accountId].pkcOptions), overwritePkcOptions);
        if ((reuse === null || reuse === void 0 ? void 0 : reuse.id) === accountId &&
            reuse.pkc &&
            !isClientRetired(reuse.pkc) &&
            sameClientOptions(getAccountSnapshot(reuse), serializeAccount(accounts[accountId]).record)) {
            accounts[accountId] = withProtocolAliases(accounts[accountId], reuse.pkc, protocolOptions);
            continue;
        }
        const pkc = yield PkcJs.PKC(yield getPkcClientOptions(accounts[accountId], protocolOptions));
        // handle errors or error events are uncaught
        // no need to log them because pkc-js already logs them
        pkc.on("error", (error) => log.error("uncaught pkc instance error, should never happen", {
            errorCode: getLogErrorCode(error),
        }));
        accounts[accountId] = withProtocolAliases(accounts[accountId], pkc, protocolOptions);
    }
    return accounts;
});
const getAccounts = (accountIds, reuse) => __awaiter(void 0, void 0, void 0, function* () {
    validator.validateAccountsDatabaseGetAccountsArguments(accountIds);
    const accountsArray = yield Promise.all(accountIds.map((accountId) => accountsDatabase.getItem(accountId)));
    const storedAccounts = {};
    for (const [index, accountId] of accountIds.entries()) {
        assert(accountsArray[index], `accountId '${accountId}' not found in database`);
        storedAccounts[accountId] = accountsArray[index];
    }
    return getAccountsFromStoredAccounts(storedAccounts, reuse);
});
const accountVersion = 8;
const migrateAccount = (account) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    account = normalizeAccountProtocolConfig(account);
    let version = account.version || 1;
    // A pre-v8 account could already have exported the seed, even if a later
    // external login replaced its wallet. Only preserve a matching legacy address.
    if (version < 8 || !account.ethWalletDerivation) {
        account.signerSeedExposed = true;
        account.ethWalletDerivation = "hkdf-v1";
        const key = (_a = account.signer) === null || _a === void 0 ? void 0 : _a.privateKey;
        const { eth, evm } = (_c = (_b = account.author) === null || _b === void 0 ? void 0 : _b.wallets) !== null && _c !== void 0 ? _c : {};
        if (((eth === null || eth === void 0 ? void 0 : eth.address) || (evm === null || evm === void 0 ? void 0 : evm.address)) && key && key !== "private key") {
            const { matchesLegacyEthAddress, getKeyAddressFromPkcPrivateKey, verifyAuthorWallet } = yield import("../../lib/chain/author-wallet-proof.js");
            try {
                // Bitbones linked its tipping wallet as evm when eth was in use. A proof left
                // there after an explicit rotation must never undo the new wallet generation.
                if (matchesLegacyEthAddress(key, eth === null || eth === void 0 ? void 0 : eth.address) ||
                    (version < 8 &&
                        matchesLegacyEthAddress(key, evm === null || evm === void 0 ? void 0 : evm.address) &&
                        // Like repairEthWallet, never change the wallet permanently because of clock skew.
                        verifyAuthorWallet(evm, getKeyAddressFromPkcPrivateKey(key), { nowSeconds: Infinity })
                            .outcome === "valid")) {
                    account.ethWalletDerivation = "legacy";
                }
            }
            catch (_j) {
                // Malformed old keys must not prevent other accounts from loading.
            }
        }
    }
    if (account.ethWalletDerivation === "legacy")
        account.signerSeedExposed = true;
    // version 2
    if (version === 1) {
        version++;
        if ((_d = account.pkcOptions) === null || _d === void 0 ? void 0 : _d.ipfsHttpClientsOptions) {
            account.pkcOptions.kuboRpcClientsOptions = account.pkcOptions.ipfsHttpClientsOptions;
            delete account.pkcOptions.ipfsHttpClientsOptions;
        }
        if ((_e = account.pkcOptions) === null || _e === void 0 ? void 0 : _e.pubsubHttpClientsOptions) {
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
            account.author.wallets.eth = yield chain.getEthWalletFromPkcPrivateKey(account.signer.privateKey, account.address);
        }
    }
    if (version === 3) {
        version++;
        // In version 3 wallets had timestamps in ms, should be seconds.
        if (((_h = (_g = (_f = account.author) === null || _f === void 0 ? void 0 : _f.wallets) === null || _g === void 0 ? void 0 : _g.eth) === null || _h === void 0 ? void 0 : _h.timestamp) > 1e12) {
            account.author.wallets.eth = yield chain.getAccountEthWallet(account);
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
});
const getAccount = (accountId, reuse) => __awaiter(void 0, void 0, void 0, function* () {
    const accounts = yield getAccounts([accountId], reuse);
    return accounts[accountId];
});
const getExportedAccountJson = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    assert(accountId && typeof accountId === "string", `getAccountJson argument accountId '${accountId}' invalid`);
    yield retryFailedRollbacks(accountId);
    // do not serialize or instantiate anything (unlike getAccount)
    const account = yield accountsDatabase.getItem(accountId);
    if (!account) {
        throw Error(`getAccountJson no account in database with accountId '${accountId}'`);
    }
    const accountVotesDatabase = getAccountVotesDatabase(accountId);
    const accountEditsDatabase = getAccountEditsDatabase(accountId);
    const [accountComments, accountVotes, accountEdits] = yield Promise.all([
        getStoredAccountComments(accountId),
        getDatabaseAsArray(accountVotesDatabase),
        getOrderedEditRows(accountEditsDatabase),
    ]);
    if (hasFailedRollbacks(accountId))
        throw Error("Account history awaiting rollback");
    for (const row of accountComments)
        delete row.publishAttemptId;
    return JSON.stringify({ account, accountComments, accountVotes, accountEdits });
});
// accountVotes, accountComments and accountEdits are indexeddb
// databases formed like an array (keys are numbers)
const getDatabaseAsArray = (database) => __awaiter(void 0, void 0, void 0, function* () {
    const length = (yield database.getItem("length")) || 0;
    let promises = [];
    let i = 0;
    while (i < length) {
        promises.push(database.getItem(String(i++)));
    }
    const items = yield Promise.all(promises);
    return items;
});
// A sync retry can be a no-op as soon as the exported rows match the remote
// history. Commit those rows and their derived state together, including length.
const writeHistoryBatch = (database_1, entries_1, ...args_1) => __awaiter(void 0, [database_1, entries_1, ...args_1], void 0, function* (database, entries, removals = []) {
    yield database.ready();
    if (database.driver() !== localForage.INDEXEDDB) {
        // The per-account mutation queue serializes writes on fallback drivers.
        // Undo only completed operations, freeing space before restoring removals.
        const undo = [];
        try {
            for (const key of removals) {
                const previous = yield database.getItem(key);
                yield database.removeItem(key);
                undo.push([key, previous]);
            }
            for (const [key, value] of entries) {
                const previous = yield database.getItem(key);
                yield database.setItem(key, value);
                undo.push([key, previous]);
            }
        }
        catch (error) {
            for (const [key, value] of undo.reverse()) {
                if (value === null)
                    yield database.removeItem(key);
                else
                    yield database.setItem(key, value);
            }
            throw error;
        }
        return;
    }
    const { name, storeName } = database.config();
    const db = yield new Promise((resolve, reject) => {
        const opening = indexedDB.open(name);
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => resolve(opening.result);
    });
    try {
        yield new Promise((resolve, reject) => {
            const transaction = db.transaction(storeName, "readwrite");
            transaction.oncomplete = () => resolve();
            transaction.onabort = () => reject(transaction.error || Error("History write aborted"));
            try {
                const store = transaction.objectStore(storeName);
                for (const key of removals)
                    store.delete(key);
                for (const [key, value] of entries)
                    store.put(value, key);
            }
            catch (error) {
                // Synchronous errors such as DataCloneError do not abort earlier requests.
                transaction.abort();
                reject(error);
            }
        });
    }
    finally {
        db.close();
    }
});
const replaceDatabaseArray = (database, items, metadata) => __awaiter(void 0, void 0, void 0, function* () {
    yield database.clear();
    yield Promise.all([
        ...items.map((item, index) => database.setItem(String(index), item)),
        database.setItem("length", items.length),
        ...Object.entries(metadata).map(([key, value]) => database.setItem(key, value)),
    ]);
});
const getDatabaseSnapshot = (database) => __awaiter(void 0, void 0, void 0, function* () {
    const keys = yield database.keys();
    return Promise.all(keys.map((key) => __awaiter(void 0, void 0, void 0, function* () { return [key, yield database.getItem(key)]; })));
});
const restoreDatabaseSnapshot = (database, snapshot) => __awaiter(void 0, void 0, void 0, function* () {
    yield database.clear();
    yield Promise.all(snapshot.map(([key, value]) => database.setItem(key, value)));
});
export const replaceDatabaseArraysWithRollback = (replacements) => __awaiter(void 0, void 0, void 0, function* () {
    const snapshots = yield Promise.all(replacements.map(({ database }) => getDatabaseSnapshot(database)));
    const replacementResults = yield Promise.allSettled(replacements.map(({ database, items, metadata }) => replaceDatabaseArray(database, items, metadata)));
    const replacementFailure = replacementResults.find((result) => result.status === "rejected");
    if (!replacementFailure) {
        return;
    }
    const rollbackResults = yield Promise.allSettled(replacements.map(({ database }, index) => restoreDatabaseSnapshot(database, snapshots[index])));
    const rollbackFailure = rollbackResults.find((result) => result.status === "rejected");
    if (rollbackFailure) {
        const rollbackError = new Error(`importAccountHistory failed and could not restore previous history`);
        rollbackError.cause = replacementFailure.reason;
        rollbackError.rollbackError = rollbackFailure.reason;
        throw rollbackError;
    }
    throw replacementFailure.reason;
});
const removeFunctionsAndSensitiveFields = (publication) => {
    const sanitizedPublication = {};
    for (const key in publication) {
        if (key === "signer" || key === "author" || typeof publication[key] === "function") {
            continue;
        }
        sanitizedPublication[key] = publication[key];
    }
    return sanitizedPublication;
};
const isNumericDatabaseKey = (key) => /^[0-9]+$/.test(key);
const rebuildVotesLatestIndex = (votes) => {
    const latestIndexByCommentCid = {};
    for (const [index, vote] of votes.entries()) {
        if (vote === null || vote === void 0 ? void 0 : vote.commentCid) {
            latestIndexByCommentCid[vote.commentCid] = index;
        }
    }
    return latestIndexByCommentCid;
};
const rebuildEditsTargetIndexes = (edits, previous, remoteOrder) => {
    var _a;
    const targetToIndices = {};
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
            if (indices.length < 2)
                continue;
            const localOrder = new Map((_a = previous === null || previous === void 0 ? void 0 : previous[target]) === null || _a === void 0 ? void 0 : _a.map((index, rank) => [index, rank]));
            const byTime = new Map();
            indices.forEach((index, slot) => {
                const timestamp = edits[index].timestamp;
                if (!byTime.has(timestamp))
                    byTime.set(timestamp, []);
                byTime.get(timestamp).push(slot);
            });
            for (const slots of byTime.values()) {
                if (slots.length < 2)
                    continue;
                const ordered = slots
                    .map((slot) => indices[slot])
                    .sort((a, b) => {
                    var _a, _b, _c, _d;
                    return ((_a = remoteOrder === null || remoteOrder === void 0 ? void 0 : remoteOrder.get(a)) !== null && _a !== void 0 ? _a : Infinity) - ((_b = remoteOrder === null || remoteOrder === void 0 ? void 0 : remoteOrder.get(b)) !== null && _b !== void 0 ? _b : Infinity) ||
                        ((_c = localOrder.get(a)) !== null && _c !== void 0 ? _c : Infinity) - ((_d = localOrder.get(b)) !== null && _d !== void 0 ? _d : Infinity);
                });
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
const getOrderedEditRows = (database) => __awaiter(void 0, void 0, void 0, function* () {
    const edits = yield getDatabaseAsArray(database);
    const previous = yield database.getItem(editsTargetToIndicesKey);
    if (!previous)
        return edits;
    const ordered = [...edits];
    for (const indices of Object.values(rebuildEditsTargetIndexes(edits, previous))) {
        const slots = [...indices].sort((a, b) => a - b);
        indices.forEach((index, i) => {
            ordered[slots[i]] = edits[index];
        });
    }
    return ordered;
});
// addAccount and removeAccount read the accountIds and accountNamesToAccountIds lists, await other
// writes, then write the lists back, so they run one at a time: interleaved, one would write back a
// list read before the other changed it, e.g. listing a removed account whose record is gone.
let accountsMetadataMutation = Promise.resolve();
const queueAccountsMetadataMutation = (mutation) => {
    const queuedMutation = accountsMetadataMutation.catch(() => { }).then(mutation);
    accountsMetadataMutation = queuedMutation;
    return queuedMutation;
};
const serializeAccount = (account) => {
    const accountToPutInDatabase = normalizeAccountProtocolConfig(Object.assign(Object.assign({}, account), { pkc: undefined }));
    // Hooks derive this from local comments, which can change independently of account settings.
    delete accountToPutInDatabase.karmaByCommunity;
    const protocolOptions = accountToPutInDatabase.pkcOptions;
    // don't save default protocol options in database in case they change
    if (JSON.stringify(protocolOptions) === JSON.stringify(getDefaultPkcOptions())) {
        delete accountToPutInDatabase.pkcOptions;
    }
    if (JSON.stringify(accountToPutInDatabase.chainProviders) ===
        JSON.stringify(getDefaultChainProviders())) {
        delete accountToPutInDatabase.chainProviders;
    }
    return { record: accountToPutInDatabase, protocolOptions };
};
// Store objects are public and callers can mutate a shared nested object before setAccount.
// Keep the pre-edit serialized snapshot by object identity, rather than comparing two aliases of
// an already-mutated author/subscriptions object. Weak keys release snapshots with old accounts.
const accountSnapshots = new WeakMap();
const rememberAccountSnapshot = (account) => {
    if (!accountSnapshots.has(account)) {
        const { record: snapshot } = serializeAccount(account);
        delete snapshot.pkc;
        accountSnapshots.set(account, structuredClone(snapshot));
    }
};
const getAccountSnapshot = (account) => accountSnapshots.get(account) || account;
const addAccountUnqueued = (account, options) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c, _d, _e, _f;
    validator.validateAccountsDatabaseAddAccountArguments(account);
    let [accountIds, accountNamesToAccountIds] = yield Promise.all([
        accountsMetadataDatabase.getItem("accountIds"),
        accountsMetadataDatabase.getItem("accountNamesToAccountIds"),
    ]);
    if (!accountNamesToAccountIds) {
        accountNamesToAccountIds = {};
    }
    // handle no duplicate names
    const existingAccountId = accountNamesToAccountIds[account.name];
    if (existingAccountId && existingAccountId !== account.id) {
        const existingAccount = yield accountsDatabase.getItem(existingAccountId);
        if ((existingAccount === null || existingAccount === void 0 ? void 0 : existingAccount.name) === account.name) {
            throw Error(`account name '${account.name}' already exists in database`);
        }
        delete accountNamesToAccountIds[account.name];
    }
    if (accountIds === null || accountIds === void 0 ? void 0 : accountIds.length) {
        const storedAccounts = yield Promise.all(accountIds
            .filter((accountId) => accountId !== account.id)
            .map((accountId) => accountsDatabase.getItem(accountId)));
        if (storedAccounts.some((storedAccount) => (storedAccount === null || storedAccount === void 0 ? void 0 : storedAccount.name) === account.name)) {
            throw Error(`account name '${account.name}' already exists in database`);
        }
    }
    const { record: accountToPutInDatabase, protocolOptions } = serializeAccount(yield migrateAccount(Object.assign(Object.assign({}, account), { pkc: undefined })));
    const previousAccount = (options === null || options === void 0 ? void 0 : options.previousAccount) && serializeAccount(options.previousAccount).record;
    // Resolve the lazy wallet helper before opening a synchronous IndexedDB transaction.
    const ethAddress = (_c = (_b = (_a = accountToPutInDatabase.author) === null || _a === void 0 ? void 0 : _a.wallets) === null || _b === void 0 ? void 0 : _b.eth) === null || _c === void 0 ? void 0 : _c.address;
    const walletProof = previousAccount && ethAddress && ethAddress !== ((_f = (_e = (_d = previousAccount.author) === null || _d === void 0 ? void 0 : _d.wallets) === null || _e === void 0 ? void 0 : _e.eth) === null || _f === void 0 ? void 0 : _f.address)
        ? yield import("../../lib/chain/author-wallet-proof.js")
        : undefined;
    // make sure accountToPutInDatabase protocol options are valid
    let hydratedAccount;
    if (options === null || options === void 0 ? void 0 : options.returnHydratedAccount) {
        hydratedAccount = (yield getAccountsFromStoredAccounts({
            [accountToPutInDatabase.id]: accountToPutInDatabase,
        }))[accountToPutInDatabase.id];
    }
    else if (protocolOptions &&
        (!previousAccount || !sameClientOptions(previousAccount, accountToPutInDatabase))) {
        const pkc = yield PkcJs.PKC(yield getPkcClientOptions(accountToPutInDatabase, protocolOptions));
        pkc.on("error", () => { });
        if (pkc !== account.pkc)
            retireClient(pkc);
    }
    try {
        const savedAccount = yield updateStoredAccount(accountsDatabase, account.id, (storedAccount) => {
            var _a, _b, _c, _d, _e, _f, _g;
            if (!previousAccount)
                return accountToPutInDatabase;
            assert(storedAccount === null || storedAccount === void 0 ? void 0 : storedAccount.id, `account '${account.id}' was removed while setting the account`);
            // Another tab can change the wallet while this tab is signing. Check the
            // author in the same transaction that will replace that entire field.
            const source = options === null || options === void 0 ? void 0 : options.rotationSource;
            if (source &&
                (storedAccount.ethWalletDerivation !== "legacy" ||
                    ((_a = storedAccount.signer) === null || _a === void 0 ? void 0 : _a.privateKey) !== ((_b = source.signer) === null || _b === void 0 ? void 0 : _b.privateKey) ||
                    !isEqual(storedAccount.author, source.author)))
                throw Error("Account changed during wallet rotation");
            const result = applyAccountChanges(storedAccount, previousAccount, accountToPutInDatabase);
            if (storedAccount.ethWalletDerivation === "hkdf-v1") {
                // A profile editor can submit a pre-rotation account, or just its old author.
                // External wallets remain editable from a current account snapshot.
                const changedWallet = !isEqual((_d = (_c = result.author) === null || _c === void 0 ? void 0 : _c.wallets) === null || _d === void 0 ? void 0 : _d.eth, (_f = (_e = storedAccount.author) === null || _e === void 0 ? void 0 : _e.wallets) === null || _f === void 0 ? void 0 : _f.eth);
                const key = (_g = storedAccount.signer) === null || _g === void 0 ? void 0 : _g.privateKey;
                if (result.ethWalletDerivation !== "hkdf-v1" ||
                    (changedWallet &&
                        (previousAccount.ethWalletDerivation === "legacy" ||
                            (key &&
                                key !== "private key" &&
                                (walletProof === null || walletProof === void 0 ? void 0 : walletProof.matchesLegacyEthAddress(key, ethAddress))))))
                    throw Error("Wallet changed since this profile was opened. Reload the account before saving.");
            }
            if (storedAccount.signerSeedExposed)
                result.signerSeedExposed = true;
            return trackListChanges(storedAccount, result);
        });
        // handle updating accountNamesToAccountIds database
        for (const [accountName, accountId] of Object.entries(accountNamesToAccountIds)) {
            if (accountId === account.id && accountName !== savedAccount.name) {
                delete accountNamesToAccountIds[accountName];
            }
        }
        accountNamesToAccountIds[savedAccount.name] = account.id;
        yield accountsMetadataDatabase.setItem("accountNamesToAccountIds", accountNamesToAccountIds);
        // handle updating accountIds database
        if (!accountIds) {
            accountIds = [account.id];
        }
        if (!accountIds.includes(account.id)) {
            accountIds.push(account.id);
        }
        yield accountsMetadataDatabase.setItem("accountIds", accountIds);
        // handle updating activeAccountId database
        if (accountIds.length === 1) {
            yield accountsMetadataDatabase.setItem("activeAccountId", account.id);
        }
        return hydratedAccount;
    }
    catch (error) {
        if ((hydratedAccount === null || hydratedAccount === void 0 ? void 0 : hydratedAccount.pkc) && hydratedAccount.pkc !== account.pkc)
            retireClient(hydratedAccount.pkc);
        throw error;
    }
});
const addAccount = (account, options) => queueAccountsMetadataMutation(() => addAccountUnqueued(account, options));
// Routine account actions express their change against the durable record, never a tab snapshot.
const updateAccount = (accountId, update) => queueAccountsMetadataMutation(() => updateStoredAccount(accountsDatabase, accountId, (account) => {
    assert(account === null || account === void 0 ? void 0 : account.id, `account '${accountId}' was removed while updating the account`);
    const next = update(account);
    return next && trackListChanges(account, next);
}));
// Reconcile against the durable record so an edit made while GET was in flight wins
// according to its original timestamp, including edits from another tab.
const mergeSyncSettings = (accountId, seed, remote) => queueAccountsMetadataMutation(() => updateStoredAccount(accountsDatabase, accountId, (account) => {
    if (!account ||
        account.signer.privateKey !== seed ||
        account.signerSeedExposed !== false ||
        account.ethWalletDerivation !== "hkdf-v1")
        throw Error("Account unavailable for sync");
    return mergeSyncMetadata(account, remote);
}));
// Selection must check membership and write the active id together. A deleting tab may
// already have checked which account was active while another tab still lists its target.
const queueAccountSelectionMutation = (mutation) => queueAccountsMetadataMutation(() => {
    var _a;
    if (typeof navigator !== "undefined" && ((_a = navigator.locks) === null || _a === void 0 ? void 0 : _a.request)) {
        return navigator.locks.request(getAccountsDatabaseName("accountsMetadata"), mutation);
    }
    return mutation();
});
const setActiveAccountId = (accountId) => queueAccountSelectionMutation(() => __awaiter(void 0, void 0, void 0, function* () {
    const accountIds = yield accountsMetadataDatabase.getItem("accountIds");
    assert(accountIds === null || accountIds === void 0 ? void 0 : accountIds.includes(accountId), `cannot activate unlisted account '${accountId}'`);
    yield accountsMetadataDatabase.setItem("activeAccountId", accountId);
}));
const removeAccountUnqueued = (account) => __awaiter(void 0, void 0, void 0, function* () {
    assert((account === null || account === void 0 ? void 0 : account.id) && typeof (account === null || account === void 0 ? void 0 : account.id) === "string", `accountsDatabase.removeAccount invalid account.id '${account.id}'`);
    // unlist the account before deleting its record: if the tab closes in between, a record nothing
    // lists is ignored, while a listed id without a record would fail every later load
    let accountIds = yield accountsMetadataDatabase.getItem("accountIds");
    accountIds = (accountIds || []).filter((accountId) => accountId !== account.id);
    // handle updating activeAccountId database
    const activeAccountId = yield accountsMetadataDatabase.getItem("activeAccountId");
    if (activeAccountId === account.id) {
        if (accountIds.length) {
            yield accountsMetadataDatabase.setItem("activeAccountId", accountIds[0]);
        }
        else {
            yield accountsMetadataDatabase.removeItem("activeAccountId");
        }
    }
    // handle updating accountIds database
    yield accountsMetadataDatabase.setItem("accountIds", accountIds);
    // handle updating accountNamesToAccountIds database
    let accountNamesToAccountIds = yield accountsMetadataDatabase.getItem("accountNamesToAccountIds");
    if (!accountNamesToAccountIds) {
        accountNamesToAccountIds = {};
    }
    delete accountNamesToAccountIds[account.name];
    yield accountsMetadataDatabase.setItem("accountNamesToAccountIds", accountNamesToAccountIds);
    // handle updating accounts database
    yield accountsDatabase.removeItem(account.id);
    const accountCommentsDatabase = getAccountCommentsDatabase(account.id);
    yield accountCommentsDatabase.clear();
    const accountVotesDatabase = getAccountVotesDatabase(account.id);
    yield queueAccountVotesMutation(account.id, () => accountVotesDatabase.clear());
    const accountCommentsRepliesDatabase = getAccountCommentsRepliesDatabase(account.id);
    yield accountCommentsRepliesDatabase.clear();
    const accountDeletedNotificationsDatabase = getAccountDeletedNotificationsDatabase(account.id);
    yield accountDeletedNotificationsDatabase.clear();
    const accountEditsDatabase = getAccountEditsDatabase(account.id);
    // An edit accepted just before deletion can still be writing its summary.
    yield queueAccountEditsMutation(account.id, () => accountEditsDatabase.clear());
});
// Delete-comment operations hold the comment lock while writing their tombstones.
// Acquire locks in the same order before clearing the entire account.
const removeAccount = (account) => queueAccountCommentsMutation(account === null || account === void 0 ? void 0 : account.id, () => queueAccountSelectionMutation(() => removeAccountUnqueued(account)));
// Returns the listed account ids after unlisting the ones without a record and dropping the names
// of unlisted accounts. Earlier versions could leave a listed id without a record (a tab closed
// during removeAccount, or interleaved account writes), and getAccounts throws on it, which kept the
// accounts store from initializing on every load. A tab closed during removeAccount after it
// unlisted the account leaves the name mapped to the still stored record, which addAccount would
// keep rejecting as a duplicate name.
const repairAccountsMetadata = () => queueAccountSelectionMutation(() => __awaiter(void 0, void 0, void 0, function* () {
    const accountIds = (yield accountsMetadataDatabase.getItem("accountIds")) || [];
    const storedAccounts = yield Promise.all(accountIds.map((accountId) => accountsDatabase.getItem(accountId)));
    const listedAccountIds = accountIds.filter((_accountId, index) => storedAccounts[index]);
    // A switch racing removal could leave only the active id stale, with every listed row intact.
    const activeAccountId = yield accountsMetadataDatabase.getItem("activeAccountId");
    if (listedAccountIds.length &&
        (!activeAccountId || !listedAccountIds.includes(activeAccountId))) {
        yield accountsMetadataDatabase.setItem("activeAccountId", listedAccountIds[0]);
    }
    else if (!listedAccountIds.length && activeAccountId) {
        yield accountsMetadataDatabase.removeItem("activeAccountId");
    }
    if (listedAccountIds.length !== accountIds.length) {
        log.error("accountsDatabase unlisting account ids without a record", {
            accountIds: accountIds.filter((accountId) => !listedAccountIds.includes(accountId)),
        });
        yield accountsMetadataDatabase.setItem("accountIds", listedAccountIds);
    }
    const accountNamesToAccountIds = yield accountsMetadataDatabase.getItem("accountNamesToAccountIds");
    const accountNamesOfUnlistedAccounts = Object.keys(accountNamesToAccountIds || {}).filter((accountName) => !listedAccountIds.includes(accountNamesToAccountIds[accountName]));
    if (accountNamesOfUnlistedAccounts.length) {
        log.error("accountsDatabase dropping the names of unlisted accounts", {
            accountNames: accountNamesOfUnlistedAccounts,
        });
        const listedAccountNamesToAccountIds = Object.assign({}, accountNamesToAccountIds);
        for (const accountName of accountNamesOfUnlistedAccounts) {
            delete listedAccountNamesToAccountIds[accountName];
        }
        yield accountsMetadataDatabase.setItem("accountNamesToAccountIds", listedAccountNamesToAccountIds);
    }
    return listedAccountIds;
}));
const accountsCommentsDatabases = {};
const getAccountCommentsDatabase = (accountId) => {
    assert(accountId && typeof accountId === "string", `getAccountCommentsDatabase '${accountId}' not a string`);
    if (!accountsCommentsDatabases[accountId]) {
        accountsCommentsDatabases[accountId] = localForage.createInstance({
            name: getPerAccountDatabaseName("accountComments", accountId),
        });
    }
    return accountsCommentsDatabases[accountId];
};
const ensureAccountCommentsDatabaseLayout = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
    if ((yield accountCommentsDatabase.getItem(storageVersionKey)) === commentStorageVersion) {
        return;
    }
    const comments = yield getDatabaseAsArray(accountCommentsDatabase);
    const updatedComments = comments
        .map((comment) => (comment ? sanitizeStoredAccountComment(comment) : undefined))
        .filter((comment) => comment !== undefined);
    const writes = [];
    for (const [index, updatedComment] of updatedComments.entries()) {
        if (!isEqual(updatedComment, comments[index]))
            writes.push([String(index), updatedComment]);
    }
    const removals = [];
    for (let i = updatedComments.length; i < comments.length; i++)
        removals.push(String(i));
    writes.push(["length", updatedComments.length], [storageVersionKey, commentStorageVersion]);
    yield writeHistoryBatch(accountCommentsDatabase, writes, removals);
});
const queueAccountMutation = (accountMutations, accountId, mutation) => {
    const previousMutation = accountMutations[accountId] || Promise.resolve();
    const queuedMutation = previousMutation.catch(() => { }).then(mutation);
    accountMutations[accountId] = queuedMutation;
    return queuedMutation;
};
// deleteAccountComment reads the rows, awaits, then writes them back moved down by one, and an
// append writes at the length it read, so an account's comment writes run one at a time in call
// order: a row written meanwhile would be overwritten or end up beyond the stored length. The
// accounts store applies the deletion and moves its row indexes when deleteComment is called, so
// call order matches the indexes the writes use.
const accountCommentsMutations = {};
const queueAccountCommentsMutation = (accountId, mutation) => queueAccountMutation(accountCommentsMutations, accountId, () => {
    var _a;
    // A transaction around only the writes cannot protect the length and rows
    // used to compute them from an append in another tab.
    if (typeof navigator !== "undefined" && ((_a = navigator.locks) === null || _a === void 0 ? void 0 : _a.request))
        return navigator.locks.request(getPerAccountDatabaseName("accountComments", accountId), mutation);
    return mutation();
});
// A queue within this JS realm cannot exclude another tab using shared storage.
const canClaimAttempt = (database) => {
    var _a;
    return (typeof navigator !== "undefined" && !!((_a = navigator.locks) === null || _a === void 0 ? void 0 : _a.request)) ||
        ![localForage.INDEXEDDB, localForage.LOCALSTORAGE, localForage.WEBSQL].includes(database.driver());
};
const isFailedAttempt = (comment) => !comment.cid && comment.state === "stopped" && comment.publishingState === "failed";
// Reads can migrate legacy rows. Keep that write and the snapshot under the
// same lock, and never take the lock again from a queued mutation.
const getStoredAccountComments = (accountId) => queueAccountCommentsMutation(accountId, () => __awaiter(void 0, void 0, void 0, function* () {
    yield ensureAccountCommentsDatabaseLayout(accountId);
    const database = getAccountCommentsDatabase(accountId);
    const rows = yield getDatabaseAsArray(database);
    // Legacy twins need distinct durable identities before either can be selected.
    // If storage is full, keep the drafts readable without offering an unsafe retry.
    if (canClaimAttempt(database)) {
        const writes = [];
        for (const [index, row] of rows.entries()) {
            if (row && !row.publishAttemptId && isFailedAttempt(row)) {
                writes.push([String(index), Object.assign(Object.assign({}, row), { publishAttemptId: uuid() })]);
            }
        }
        if (writes.length) {
            try {
                yield writeHistoryBatch(database, writes);
                for (const [key, row] of writes)
                    rows[Number(key)] = row;
            }
            catch (error) {
                log.error("Could not assign failed comment identities", {
                    errorCode: getLogErrorCode(error),
                });
            }
        }
    }
    return rows;
}));
// a vote or an edit is appended at the length that was read and the indexes are rebuilt from the
// rows that were read, so an account's vote writes, and its edit writes, also run one at a time
const accountVotesMutations = {};
const queueAccountVotesMutation = (accountId, mutation) => queueAccountMutation(accountVotesMutations, accountId, mutation);
const accountEditsMutations = {};
const queueAccountEditsMutation = (accountId, mutation) => queueAccountMutation(accountEditsMutations, accountId, mutation);
// A previous deletion may have removed the live row but failed to persist it.
// Always match the durable rows, compact shifted slots once, and commit length last.
const applyCommentDeletions = (accountId, deleted) => queueAccountCommentsMutation(accountId, () => __awaiter(void 0, void 0, void 0, function* () {
    yield ensureAccountCommentsDatabaseLayout(accountId);
    const database = getAccountCommentsDatabase(accountId);
    const rows = yield getDatabaseAsArray(database);
    const writes = [];
    let length = 0;
    for (const [index, row] of rows.entries()) {
        if (wasDeleted(deleted, row))
            continue;
        if (index !== length)
            writes.push([String(length), row]);
        length++;
    }
    if (length === rows.length)
        return;
    writes.push(["length", length]);
    const removals = Array.from({ length: rows.length - length }, (_, i) => String(length + i));
    yield writeHistoryBatch(database, writes, removals);
}));
const deleteAccountCommentUnqueued = (accountId, accountCommentIndex, expected, pendingWrite) => __awaiter(void 0, void 0, void 0, function* () {
    const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
    yield ensureAccountCommentsDatabaseLayout(accountId);
    const length = (yield accountCommentsDatabase.getItem("length")) || 0;
    const items = yield getDatabaseAsArray(accountCommentsDatabase);
    // A different tab may already have deleted this row or shifted it to another index.
    const matches = (item) => [expected, pendingWrite].some((target) => (target === null || target === void 0 ? void 0 : target.publishAttemptId)
        ? (item === null || item === void 0 ? void 0 : item.publishAttemptId) === target.publishAttemptId
        : target && isSameAccountComment(item, target));
    if (expected && !matches(items[accountCommentIndex])) {
        accountCommentIndex = items.findIndex(matches);
        if (accountCommentIndex < 0)
            return;
    }
    assert(accountCommentIndex >= 0 && accountCommentIndex < length, `deleteAccountComment accountCommentIndex '${accountCommentIndex}' out of range [0, ${length})`);
    const [removed] = items.splice(accountCommentIndex, 1);
    // Write the tombstone before dropping the row. A later sync can finish an interrupted deletion.
    if (removed) {
        yield queueAccountsMetadataMutation(() => updateStoredAccount(accountsDatabase, accountId, (stored) => {
            if (!stored)
                return;
            const metadata = getSyncMetadata(stored);
            const keys = commentDeletionKeys(removed);
            if (keys.every((key) => metadata.deletedComments.includes(key)))
                return;
            metadata.deletedComments = [...new Set([...metadata.deletedComments, ...keys])];
            return Object.assign(Object.assign({}, stored), { syncMetadata: metadata });
        }));
    }
    const newLength = length - 1;
    const promises = [];
    for (let i = 0; i < newLength; i++) {
        promises.push(accountCommentsDatabase.setItem(String(i), items[i]));
    }
    promises.push(accountCommentsDatabase.removeItem(String(length - 1)));
    promises.push(accountCommentsDatabase.setItem("length", newLength));
    yield Promise.all(promises);
});
const deleteAccountComment = (accountId, accountCommentIndex, expected, pendingWrite) => queueAccountCommentsMutation(accountId, () => deleteAccountCommentUnqueued(accountId, accountCommentIndex, expected, pendingWrite));
// Under the comments lock, verify the identity even if the row still exists. One
// deletion in another tab shifts later rows back one slot. Scan only on a miss.
const findStoredAccountComment = (database, index, identity, storedLength) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    const matches = (comment) => typeof identity === "string"
        ? (comment === null || comment === void 0 ? void 0 : comment.cid) === identity
        : (comment === null || comment === void 0 ? void 0 : comment.publishAttemptId) === identity.publishAttemptId && !(comment === null || comment === void 0 ? void 0 : comment.cid);
    const length = (_a = storedLength !== null && storedLength !== void 0 ? storedLength : (yield database.getItem("length"))) !== null && _a !== void 0 ? _a : 0;
    for (const candidate of [index, index - 1]) {
        if (candidate < 0 || candidate >= length)
            continue;
        const comment = yield database.getItem(String(candidate));
        if (comment && matches(comment))
            return { index: candidate, comment };
    }
    return database.iterate((comment, key) => {
        if (!matches(comment))
            return;
        const candidate = Number(key);
        if (Number.isInteger(candidate) && candidate >= 0 && candidate < length) {
            return { index: candidate, comment };
        }
    });
});
const addAccountCommentUnqueued = (accountId, comment, accountCommentIndex, identity, deriveModeration) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b;
    const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
    yield ensureAccountCommentsDatabaseLayout(accountId);
    const length = (yield accountCommentsDatabase.getItem("length")) || 0;
    comment = sanitizeStoredAccountComment(comment);
    if (typeof accountCommentIndex === "number") {
        const watchedCid = typeof identity === "string" ? identity : undefined;
        const stored = identity
            ? yield findStoredAccountComment(accountCommentsDatabase, accountCommentIndex, identity, length)
            : {
                index: accountCommentIndex,
                comment: yield accountCommentsDatabase.getItem(String(accountCommentIndex)),
            };
        if (typeof identity === "object" && (identity.claimFailed || identity.cancelRetry)) {
            if (!canClaimAttempt(accountCommentsDatabase))
                throw Error("Retry requires Web Locks on shared storage");
            if (identity.claimFailed && (!stored || !isFailedAttempt(stored.comment)))
                throw Error("Failed comment is no longer available");
            if (identity.cancelRetry && stored) {
                // A pending claim has no persisted publishing state. Never replace a
                // verdict or lose fields another writer added while the prompt was open.
                if (stored.comment.publishingState)
                    return stored.comment;
                comment = Object.assign(Object.assign({}, stored.comment), { state: "stopped", publishingState: comment.publishingState });
            }
        }
        if (!stored)
            return;
        accountCommentIndex = stored.index;
        const storedComment = stored.comment;
        assert(accountCommentIndex < length, `addAccountComment cannot edit comment no comment in database at accountCommentIndex '${accountCommentIndex}'`);
        // A delayed vote can predate a restore even when it is newer than the last
        // removal. Keep the newer parent as the basis for the next transition.
        if (watchedCid &&
            Number.isFinite(storedComment.updatedAt) &&
            Number.isFinite(comment.updatedAt) &&
            storedComment.updatedAt > comment.updatedAt) {
            return storedComment;
        }
        // A second tab may have already seen, read or dismissed the same event. Only a
        // later event for this type and CID supersedes that decision.
        if (deriveModeration && storedComment) {
            const events = deriveModeration(storedComment);
            if (events)
                comment = Object.assign(Object.assign({}, comment), { moderationNotifications: events });
        }
        else if ((storedComment === null || storedComment === void 0 ? void 0 : storedComment.moderationNotifications) &&
            comment.cid !== undefined &&
            storedComment.cid === comment.cid) {
            comment = Object.assign(Object.assign({}, comment), { moderationNotifications: Object.assign(Object.assign({}, storedComment.moderationNotifications), comment.moderationNotifications) });
        }
        const replaced = [];
        if (watchedCid && storedComment.moderationNotifications) {
            for (const type of moderationNotificationTypes) {
                const prior = storedComment.moderationNotifications[type];
                if (prior && ((_b = (_a = comment.moderationNotifications) === null || _a === void 0 ? void 0 : _a[type]) === null || _b === void 0 ? void 0 : _b.timestamp) > prior.timestamp) {
                    replaced.push(getModerationNotificationKey(type, watchedCid));
                }
            }
        }
        // A delete already queued for the pending row must still find it when
        // confirmation commits first. Keep that link private to local storage.
        if (typeof identity === "object" && comment.cid)
            comment = Object.assign(Object.assign({}, comment), { publishAttemptId: identity.publishAttemptId });
        yield accountCommentsDatabase.setItem(String(accountCommentIndex), comment);
        if (replaced.length) {
            try {
                yield removeAccountDeletedNotifications(accountId, replaced);
            }
            catch (error) {
                // Leave the previous transition retryable if its marker couldn't be cleared.
                yield accountCommentsDatabase.setItem(String(accountCommentIndex), storedComment);
                throw error;
            }
        }
        if (identity)
            return comment;
    }
    else {
        yield writeHistoryBatch(accountCommentsDatabase, [
            [String(length), comment],
            ["length", length + 1],
        ]);
    }
});
const addAccountComment = (accountId, comment, accountCommentIndex, identity, deriveModeration) => queueAccountCommentsMutation(accountId, () => addAccountCommentUnqueued(accountId, comment, accountCommentIndex, identity, deriveModeration));
// marking a moderation notification read or unread changes only the comment's
// moderationNotifications, so it is applied to the stored row in its queue turn, after the comment
// updates written before it, instead of writing a whole comment that could be older than the row
const updateAccountCommentModerationNotifications = (accountId, accountCommentIndex, commentCid, updateModerationNotifications) => queueAccountCommentsMutation(accountId, () => __awaiter(void 0, void 0, void 0, function* () {
    const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
    yield ensureAccountCommentsDatabaseLayout(accountId);
    const stored = yield findStoredAccountComment(accountCommentsDatabase, accountCommentIndex, commentCid);
    if (!(stored === null || stored === void 0 ? void 0 : stored.comment.moderationNotifications))
        return;
    yield accountCommentsDatabase.setItem(String(stored.index), Object.assign(Object.assign({}, stored.comment), { moderationNotifications: updateModerationNotifications(stored.comment.moderationNotifications) }));
}));
const getAccountComments = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    const comments = yield getStoredAccountComments(accountId);
    // add index and account id to account comments for easier updating
    for (const i in comments) {
        comments[i] = sanitizeStoredAccountComment(comments[i]);
        if (comments[i].cid)
            delete comments[i].publishAttemptId;
        comments[i].index = Number(i);
        comments[i].accountId = accountId;
    }
    return comments;
});
const getAccountsComments = (accountIds) => __awaiter(void 0, void 0, void 0, function* () {
    assert(Array.isArray(accountIds), `getAccountsComments invalid accountIds '${accountIds}' not an array`);
    const promises = [];
    for (const accountId of accountIds) {
        promises.push(getAccountComments(accountId));
    }
    const accountsCommentsArray = yield Promise.all(promises);
    const accountsComments = {};
    for (const [i, accountId] of accountIds.entries()) {
        accountsComments[accountId] = accountsCommentsArray[i];
    }
    return accountsComments;
});
const accountsVotesDatabases = {};
const getAccountVotesDatabase = (accountId) => {
    assert(accountId && typeof accountId === "string", `getAccountVotesDatabase '${accountId}' not a string`);
    if (!accountsVotesDatabases[accountId]) {
        accountsVotesDatabases[accountId] = localForage.createInstance({
            name: getPerAccountDatabaseName("accountVotes", accountId),
        });
    }
    return accountsVotesDatabases[accountId];
};
const ensureAccountVotesDatabaseLayout = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    const accountVotesDatabase = getAccountVotesDatabase(accountId);
    if ((yield accountVotesDatabase.getItem(storageVersionKey)) === voteStorageVersion) {
        return;
    }
    const votes = yield getDatabaseAsArray(accountVotesDatabase);
    const latestIndexByCommentCid = rebuildVotesLatestIndex(votes);
    const keys = yield accountVotesDatabase.keys();
    const duplicateKeysToDelete = keys.filter((key) => !isNumericDatabaseKey(key) &&
        key !== "length" &&
        key !== storageVersionKey &&
        key !== votesLatestIndexKey &&
        latestIndexByCommentCid[key] !== undefined);
    yield Promise.all([
        ...duplicateKeysToDelete.map((key) => accountVotesDatabase.removeItem(key)),
        accountVotesDatabase.setItem(votesLatestIndexKey, latestIndexByCommentCid),
        accountVotesDatabase.setItem(storageVersionKey, voteStorageVersion),
    ]);
});
const addAccountVoteUnqueued = (accountId, createVoteOptions, expectedIndex) => __awaiter(void 0, void 0, void 0, function* () {
    assert((createVoteOptions === null || createVoteOptions === void 0 ? void 0 : createVoteOptions.commentCid) && typeof (createVoteOptions === null || createVoteOptions === void 0 ? void 0 : createVoteOptions.commentCid) === "string", `addAccountVote createVoteOptions.commentCid '${createVoteOptions === null || createVoteOptions === void 0 ? void 0 : createVoteOptions.commentCid}' not a string`);
    const accountVotesDatabase = getAccountVotesDatabase(accountId);
    yield ensureAccountVotesDatabaseLayout(accountId);
    const length = (yield accountVotesDatabase.getItem("length")) || 0;
    const vote = removeFunctionsAndSensitiveFields(createVoteOptions);
    const existingLatestIndexByCommentCid = yield accountVotesDatabase.getItem(votesLatestIndexKey);
    // A delayed rollback may no longer own this vote, even if a newer vote
    // has the same timestamp and value. Check its append position inside the queue.
    if (expectedIndex !== undefined &&
        (existingLatestIndexByCommentCid === null || existingLatestIndexByCommentCid === void 0 ? void 0 : existingLatestIndexByCommentCid[vote.commentCid]) !== expectedIndex)
        return;
    const latestIndexByCommentCid = Object.assign(Object.assign({}, existingLatestIndexByCommentCid), { [vote.commentCid]: length });
    yield writeHistoryBatch(accountVotesDatabase, [
        [String(length), vote],
        [votesLatestIndexKey, latestIndexByCommentCid],
        [storageVersionKey, voteStorageVersion],
        ["length", length + 1],
    ]);
    return length;
});
const addAccountVote = (accountId, createVoteOptions, expectedIndex) => queueAccountVotesMutation(accountId, () => addAccountVoteUnqueued(accountId, createVoteOptions, expectedIndex));
const getAccountVotes = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    const accountVotesDatabase = getAccountVotesDatabase(accountId);
    yield ensureAccountVotesDatabaseLayout(accountId);
    const latestIndexByCommentCid = (yield accountVotesDatabase.getItem(votesLatestIndexKey)) || {};
    const votes = {};
    const latestIndexes = Object.values(latestIndexByCommentCid);
    if (latestIndexes.length === 0) {
        return votes;
    }
    const promises = latestIndexes.map((index) => accountVotesDatabase.getItem(String(index)));
    const votesArray = yield Promise.all(promises);
    for (const vote of votesArray) {
        votes[vote === null || vote === void 0 ? void 0 : vote.commentCid] = vote;
    }
    return votes;
});
const getAccountsVotes = (accountIds) => __awaiter(void 0, void 0, void 0, function* () {
    assert(Array.isArray(accountIds), `getAccountsVotes invalid accountIds '${accountIds}' not an array`);
    const promises = [];
    for (const accountId of accountIds) {
        promises.push(getAccountVotes(accountId));
    }
    const accountsVotesArray = yield Promise.all(promises);
    const accountsVotes = {};
    for (const [i, accountId] of accountIds.entries()) {
        accountsVotes[accountId] = accountsVotesArray[i];
    }
    return accountsVotes;
});
const accountsCommentsRepliesDatabases = {};
const getAccountCommentsRepliesDatabase = (accountId) => {
    assert(accountId && typeof accountId === "string", `getAccountCommentsRepliesDatabase '${accountId}' not a string`);
    if (!accountsCommentsRepliesDatabases[accountId]) {
        accountsCommentsRepliesDatabases[accountId] = localForageLru.createInstance({
            name: getPerAccountDatabaseName("accountCommentsReplies", accountId),
            size: 1000,
        });
    }
    return accountsCommentsRepliesDatabases[accountId];
};
const addAccountCommentReply = (accountId_1, reply_1, ...args_1) => __awaiter(void 0, [accountId_1, reply_1, ...args_1], void 0, function* (accountId, reply, change = "replace") {
    const database = getAccountCommentsRepliesDatabase(accountId);
    // A watcher owns the reply payload, a user action owns the read flag. Neither tab's
    // snapshot is authoritative for the other field. Use the live row on cache misses.
    return database.updateItem(reply.cid, (current) => {
        if (!current || change === "replace")
            return utils.clone(reply);
        if (change === "read")
            return Object.assign(Object.assign({}, current), { markedAsRead: reply.markedAsRead });
        return Object.assign(Object.assign({}, utils.clone(reply)), { markedAsRead: current.markedAsRead === true });
    });
});
const removeAccountCommentReply = (accountId, replyCid) => __awaiter(void 0, void 0, void 0, function* () {
    const accountCommentsRepliesDatabase = getAccountCommentsRepliesDatabase(accountId);
    yield accountCommentsRepliesDatabase.removeItem(replyCid);
});
const getAccountCommentsReplies = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    const accountCommentsRepliesDatabase = getAccountCommentsRepliesDatabase(accountId);
    const accountCommentsRepliesEntries = yield accountCommentsRepliesDatabase.entries();
    const replies = {};
    for (const [, reply] of accountCommentsRepliesEntries) {
        if (reply === null || reply === void 0 ? void 0 : reply.cid) {
            // @ts-ignore
            replies[reply.cid] = reply;
        }
    }
    return replies;
});
const getAccountsCommentsReplies = (accountIds) => __awaiter(void 0, void 0, void 0, function* () {
    assert(Array.isArray(accountIds), `getAccountsCommentsReplies invalid accountIds '${accountIds}' not an array`);
    const promises = [];
    for (const accountId of accountIds) {
        promises.push(getAccountCommentsReplies(accountId));
    }
    const accountsCommentsRepliesArray = yield Promise.all(promises);
    const accountsCommentsReplies = {};
    for (const [i, accountId] of accountIds.entries()) {
        accountsCommentsReplies[accountId] = accountsCommentsRepliesArray[i];
    }
    return accountsCommentsReplies;
});
// Durable per-account store for locally deleted notification CIDs, separate from the bounded
// accountCommentsReplies LRU so deleted notifications are never evicted by cache rotation or
// overwritten by a live reply write from another tab.
const accountsDeletedNotificationsDatabases = {};
const getAccountDeletedNotificationsDatabase = (accountId) => {
    assert(accountId && typeof accountId === "string", `getAccountDeletedNotificationsDatabase '${accountId}' not a string`);
    if (!accountsDeletedNotificationsDatabases[accountId]) {
        accountsDeletedNotificationsDatabases[accountId] = localForage.createInstance({
            name: getPerAccountDatabaseName("accountDeletedNotifications", accountId),
        });
    }
    return accountsDeletedNotificationsDatabases[accountId];
};
const addAccountDeletedNotification = (accountId, replyCid) => __awaiter(void 0, void 0, void 0, function* () {
    assert(typeof replyCid === "string" && replyCid.length > 0, `addAccountDeletedNotification invalid replyCid '${replyCid}'`);
    const accountDeletedNotificationsDatabase = getAccountDeletedNotificationsDatabase(accountId);
    yield accountDeletedNotificationsDatabase.setItem(replyCid, true);
});
// Serialize a dismissal with watcher writes across tabs. A stale tab must not
// dismiss the next event just because its type and comment CID are the same.
const deleteModerationNotification = (accountId, index, cid, type, timestamp) => queueAccountCommentsMutation(accountId, () => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b;
    yield ensureAccountCommentsDatabaseLayout(accountId);
    const stored = yield findStoredAccountComment(getAccountCommentsDatabase(accountId), index, cid);
    if (!stored || ((_b = (_a = stored.comment.moderationNotifications) === null || _a === void 0 ? void 0 : _a[type]) === null || _b === void 0 ? void 0 : _b.timestamp) !== timestamp)
        return;
    const key = getModerationNotificationKey(type, cid);
    yield addAccountDeletedNotification(accountId, key);
    return key;
}));
const removeAccountDeletedNotifications = (accountId, notificationKeys) => __awaiter(void 0, void 0, void 0, function* () {
    const accountDeletedNotificationsDatabase = getAccountDeletedNotificationsDatabase(accountId);
    yield Promise.all(notificationKeys.map((notificationKey) => accountDeletedNotificationsDatabase.removeItem(notificationKey)));
});
const isAccountNotificationDeleted = (accountId, replyCid) => __awaiter(void 0, void 0, void 0, function* () {
    const accountDeletedNotificationsDatabase = getAccountDeletedNotificationsDatabase(accountId);
    return (yield accountDeletedNotificationsDatabase.getItem(replyCid)) === true;
});
const getAccountDeletedNotifications = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    const accountDeletedNotificationsDatabase = getAccountDeletedNotificationsDatabase(accountId);
    const replyCids = yield accountDeletedNotificationsDatabase.keys();
    const deletedNotifications = {};
    for (const replyCid of replyCids) {
        if (replyCid) {
            deletedNotifications[replyCid] = true;
        }
    }
    return deletedNotifications;
});
const getAccountsDeletedNotifications = (accountIds) => __awaiter(void 0, void 0, void 0, function* () {
    assert(Array.isArray(accountIds), `getAccountsDeletedNotifications invalid accountIds '${accountIds}' not an array`);
    const deletedNotificationsArray = yield Promise.all(accountIds.map((accountId) => getAccountDeletedNotifications(accountId)));
    const accountsDeletedNotifications = {};
    for (const [i, accountId] of accountIds.entries()) {
        accountsDeletedNotifications[accountId] = deletedNotificationsArray[i];
    }
    return accountsDeletedNotifications;
});
const accountsEditsDatabases = {};
const getAccountEditsDatabase = (accountId) => {
    assert(accountId && typeof accountId === "string", `getAccountEditsDatabase '${accountId}' not a string`);
    if (!accountsEditsDatabases[accountId]) {
        accountsEditsDatabases[accountId] = localForage.createInstance({
            name: getPerAccountDatabaseName("accountEdits", accountId),
        });
    }
    return accountsEditsDatabases[accountId];
};
const getAccountEditTarget = (edit) => (edit === null || edit === void 0 ? void 0 : edit.commentCid) || (edit === null || edit === void 0 ? void 0 : edit.communityAddress) || (edit === null || edit === void 0 ? void 0 : edit.communityAddress);
const persistAccountEdits = (accountId_1, edits_1, ...args_1) => __awaiter(void 0, [accountId_1, edits_1, ...args_1], void 0, function* (accountId, edits, { targetToIndices = rebuildEditsTargetIndexes(edits), writeFrom, removals, } = {}) {
    const accountEditsDatabase = getAccountEditsDatabase(accountId);
    const summary = getAccountsEditsSummary(Object.fromEntries(Object.entries(targetToIndices).map(([target, indices]) => [
        target,
        indices.map((index) => edits[index]).filter(Boolean),
    ])));
    const entries = [];
    if (writeFrom !== undefined) {
        for (let i = writeFrom; i < edits.length; i++)
            entries.push([String(i), edits[i]]);
    }
    entries.push([editsSummaryKey, summary], [editsTargetToIndicesKey, targetToIndices]);
    if (writeFrom !== undefined)
        entries.push(["length", edits.length]);
    entries.push([storageVersionKey, editStorageVersion]);
    yield writeHistoryBatch(accountEditsDatabase, entries, removals);
    return { targetToIndices, summary };
});
const ensureAccountEditsDatabaseLayout = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    const accountEditsDatabase = getAccountEditsDatabase(accountId);
    if ((yield accountEditsDatabase.getItem(storageVersionKey)) === editStorageVersion) {
        return;
    }
    const edits = yield getDatabaseAsArray(accountEditsDatabase);
    const keys = yield accountEditsDatabase.keys();
    const duplicateKeysToDelete = keys.filter((key) => !isNumericDatabaseKey(key) &&
        key !== "length" &&
        key !== storageVersionKey &&
        key !== editsTargetToIndicesKey &&
        key !== editsSummaryKey &&
        edits.some((edit) => getAccountEditTarget(edit) === key));
    yield persistAccountEdits(accountId, edits, { removals: duplicateKeysToDelete });
});
const addAccountEditUnqueued = (accountId, createEditOptions) => __awaiter(void 0, void 0, void 0, function* () {
    const editTarget = getAccountEditTarget(createEditOptions);
    assert(typeof editTarget === "string", `addAccountEdit target '${editTarget}' not a string`);
    const accountEditsDatabase = getAccountEditsDatabase(accountId);
    yield ensureAccountEditsDatabaseLayout(accountId);
    const edit = removeFunctionsAndSensitiveFields(createEditOptions);
    const existingEdits = yield getDatabaseAsArray(accountEditsDatabase);
    existingEdits.push(edit);
    const { targetToIndices } = yield persistAccountEdits(accountId, existingEdits, {
        writeFrom: existingEdits.length - 1,
        targetToIndices: rebuildEditsTargetIndexes(existingEdits, yield accountEditsDatabase.getItem(editsTargetToIndicesKey)),
    });
    // An edit can fail before lazy history loads. Retain just this target's rows so
    // rollback can recover the previous edit without fetching the entire account.
    return targetToIndices[editTarget].map((index) => existingEdits[index]);
});
const addAccountEdit = (accountId, createEditOptions) => queueAccountEditsMutation(accountId, () => addAccountEditUnqueued(accountId, createEditOptions));
const doesStoredAccountEditMatch = (storedAccountEdit, targetStoredAccountEdit) => (storedAccountEdit === null || storedAccountEdit === void 0 ? void 0 : storedAccountEdit.clientId) && (targetStoredAccountEdit === null || targetStoredAccountEdit === void 0 ? void 0 : targetStoredAccountEdit.clientId)
    ? storedAccountEdit.clientId === targetStoredAccountEdit.clientId
    : isEqual(storedAccountEdit, targetStoredAccountEdit);
const deleteAccountEditUnqueued = (accountId, editToDelete) => __awaiter(void 0, void 0, void 0, function* () {
    const editTarget = getAccountEditTarget(editToDelete);
    assert(typeof editTarget === "string", `deleteAccountEdit target '${editTarget}' not a string`);
    const accountEditsDatabase = getAccountEditsDatabase(accountId);
    yield ensureAccountEditsDatabaseLayout(accountId);
    const items = yield getOrderedEditRows(accountEditsDatabase);
    let deletedEdit = false;
    const nextItems = items.filter((item) => {
        if (!deletedEdit && doesStoredAccountEditMatch(item, editToDelete)) {
            deletedEdit = true;
            return false;
        }
        return true;
    });
    if (!deletedEdit)
        return false;
    yield persistAccountEdits(accountId, nextItems, {
        writeFrom: 0,
        removals: [String(nextItems.length)],
    });
    return true;
});
const deleteAccountEdit = (accountId, editToDelete) => queueAccountEditsMutation(accountId, () => deleteAccountEditUnqueued(accountId, editToDelete));
const getAccountEdits = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    const accountEditsDatabase = getAccountEditsDatabase(accountId);
    yield ensureAccountEditsDatabaseLayout(accountId);
    const targetToIndices = (yield accountEditsDatabase.getItem(editsTargetToIndicesKey)) || {};
    const edits = {};
    const targets = Object.keys(targetToIndices);
    if (targets.length === 0) {
        return edits;
    }
    for (const target of targets) {
        const targetIndices = targetToIndices[target];
        const targetEdits = yield Promise.all(targetIndices.map((index) => accountEditsDatabase.getItem(String(index))));
        edits[target] = targetEdits.filter(Boolean);
    }
    return edits;
});
const getAccountEditsSummary = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    const accountEditsDatabase = getAccountEditsDatabase(accountId);
    yield ensureAccountEditsDatabaseLayout(accountId);
    return (yield accountEditsDatabase.getItem(editsSummaryKey)) || {};
});
const getAccountsEdits = (accountIds) => __awaiter(void 0, void 0, void 0, function* () {
    assert(Array.isArray(accountIds), `getAccountsEdits invalid accountIds '${accountIds}' not an array`);
    const promises = [];
    for (const accountId of accountIds) {
        promises.push(getAccountEdits(accountId));
    }
    const accountsEditsArray = yield Promise.all(promises);
    const accountsEdits = {};
    for (const [i, accountId] of accountIds.entries()) {
        accountsEdits[accountId] = accountsEditsArray[i];
    }
    return accountsEdits;
});
const getAccountsEditsSummaries = (accountIds) => __awaiter(void 0, void 0, void 0, function* () {
    assert(Array.isArray(accountIds), `getAccountsEditsSummaries invalid accountIds '${accountIds}' not an array`);
    const accountsEditsSummaries = yield Promise.all(accountIds.map((accountId) => getAccountEditsSummary(accountId)));
    return Object.fromEntries(accountIds.map((accountId, index) => [accountId, accountsEditsSummaries[index]]));
});
// Sanitize history records from a backup the same way the single-record write paths do.
const getStoredAccountHistory = ({ accountComments = [], accountVotes = [], accountEdits = [], }) => ({
    storedComments: accountComments.map((comment) => {
        const stored = sanitizeStoredAccountComment(comment);
        delete stored.publishAttemptId;
        return stored;
    }),
    storedVotes: accountVotes.map((vote) => {
        assert((vote === null || vote === void 0 ? void 0 : vote.commentCid) && typeof vote.commentCid === "string", `addAccountVote createVoteOptions.commentCid '${vote === null || vote === void 0 ? void 0 : vote.commentCid}' not a string`);
        return removeFunctionsAndSensitiveFields(vote);
    }),
    storedEdits: accountEdits.map((edit) => {
        const editTarget = getAccountEditTarget(edit);
        assert(typeof editTarget === "string", `addAccountEdit target '${editTarget}' not a string`);
        return removeFunctionsAndSensitiveFields(edit);
    }),
});
/**
 * Replaces all comments, votes, and edits for an account. If any store replacement fails,
 * every history store is restored to its exact pre-call state before the error is rethrown.
 */
const importAccountHistory = (accountId, accountHistory) => queueAccountCommentsMutation(accountId, () => importAccountHistoryUnqueued(accountId, accountHistory));
const importAccountHistoryUnqueued = (accountId, accountHistory) => __awaiter(void 0, void 0, void 0, function* () {
    const { storedComments, storedVotes, storedEdits } = getStoredAccountHistory(accountHistory);
    const latestVoteIndexByCommentCid = rebuildVotesLatestIndex(storedVotes);
    const editTargetToIndices = rebuildEditsTargetIndexes(storedEdits);
    const accountEditsSummary = getAccountsEditsSummary(Object.fromEntries(Object.entries(editTargetToIndices).map(([target, indices]) => [
        target,
        indices.map((index) => storedEdits[index]).filter(Boolean),
    ])));
    const historyDatabases = [
        getAccountCommentsDatabase(accountId),
        getAccountVotesDatabase(accountId),
        getAccountEditsDatabase(accountId),
    ];
    yield replaceDatabaseArraysWithRollback([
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
    const accountCommentsWithIndexes = storedComments.map((comment, index) => (Object.assign(Object.assign({}, comment), { index,
        accountId })));
    const accountVotesByCommentCid = Object.fromEntries(Object.entries(latestVoteIndexByCommentCid).map(([commentCid, index]) => [
        commentCid,
        storedVotes[index],
    ]));
    return {
        accountComments: accountCommentsWithIndexes,
        accountVotes: accountVotesByCommentCid,
        accountEditsSummary,
    };
});
// Groups the indexes of records by a key, to compare a backup's record only with the stored
// records that can match it instead of with every stored record.
const createIndexesByKey = (getKey) => {
    const indexesByKey = new Map();
    return {
        add: (item, index) => {
            const key = getKey(item);
            const indexes = indexesByKey.get(key);
            if (indexes)
                indexes.push(index);
            else
                indexesByKey.set(key, [index]);
        },
        get: (item) => indexesByKey.get(getKey(item)) || [],
    };
};
// Writes the rows a merge appended or replaced, then the length, then the indexes, so an interrupted
// write leaves the stored rows whole and no index pointing beyond the stored length. The next merge
// repairs indexes left out of date.
const writeMergedDatabaseRows = (database, rows, changedIndexes, metadata) => __awaiter(void 0, void 0, void 0, function* () {
    yield Promise.all(changedIndexes.map((index) => database.setItem(String(index), rows[index])));
    yield database.setItem("length", rows.length);
    yield Promise.all(Object.entries(metadata).map(([key, value]) => database.setItem(key, value)));
});
const getIndexesFrom = (start, end) => Array.from({ length: Math.max(end - start, 0) }, (_, i) => start + i);
// comments published at the same time and place, the ones isSameAccountComment compares
const getAccountCommentMatchKey = (comment) => `${comment === null || comment === void 0 ? void 0 : comment.timestamp}|${comment === null || comment === void 0 ? void 0 : comment.communityAddress}|${comment === null || comment === void 0 ? void 0 : comment.parentCid}`;
// Stored comments keep their indexes, so pending publications and pending-comment routes that refer
// to an index stay valid; new comments are appended, and a stored comment without a cid takes the
// backup's copy that has one.
const mergeAccountComments = (accountId, importedComments) => queueAccountCommentsMutation(accountId, () => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
    yield ensureAccountCommentsDatabaseLayout(accountId);
    const comments = yield getDatabaseAsArray(accountCommentsDatabase);
    const storedLength = comments.length;
    const indexesByMatchKey = createIndexesByKey(getAccountCommentMatchKey);
    comments.forEach(indexesByMatchKey.add);
    const cids = new Set(comments.map((comment) => comment === null || comment === void 0 ? void 0 : comment.cid).filter(Boolean));
    const replacedIndexes = [];
    for (const importedComment of importedComments) {
        if ((importedComment === null || importedComment === void 0 ? void 0 : importedComment.cid) && cids.has(importedComment.cid)) {
            continue;
        }
        const index = indexesByMatchKey
            .get(importedComment)
            .find((index) => isSameAccountComment(comments[index], importedComment));
        if (index === undefined) {
            indexesByMatchKey.add(importedComment, comments.length);
            comments.push(importedComment);
        }
        else if (!((_a = comments[index]) === null || _a === void 0 ? void 0 : _a.cid) && (importedComment === null || importedComment === void 0 ? void 0 : importedComment.cid)) {
            comments[index] = importedComment;
            if (index < storedLength)
                replacedIndexes.push(index);
        }
        if (importedComment === null || importedComment === void 0 ? void 0 : importedComment.cid)
            cids.add(importedComment.cid);
    }
    const appendedIndexes = getIndexesFrom(storedLength, comments.length);
    if (replacedIndexes.length > 0 || appendedIndexes.length > 0) {
        yield writeMergedDatabaseRows(accountCommentsDatabase, comments, [...replacedIndexes, ...appendedIndexes], {});
    }
    const getAccountComment = (index) => (Object.assign(Object.assign({}, comments[index]), { index, accountId }));
    return {
        replacedAccountComments: replacedIndexes.map(getAccountComment),
        appendedAccountComments: appendedIndexes.map(getAccountComment),
    };
}));
const getAccountVoteMatchKey = (vote) => `${vote === null || vote === void 0 ? void 0 : vote.commentCid}|${vote === null || vote === void 0 ? void 0 : vote.timestamp}|${vote === null || vote === void 0 ? void 0 : vote.vote}`;
// The latest vote on a comment is the last one appended: when a vote's publication fails, the
// earlier vote is appended again with its older timestamp. So a backup's latest vote replaces the
// stored one only if this device does not have it yet and it is newer, and a comment's latest vote
// is appended again when a vote from the backup lands after it. Returns the votes that are now the
// latest on their comment, with the ones they replace.
const mergeAccountVotes = (accountId, importedVotes, sync) => queueAccountVotesMutation(accountId, () => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c;
    const accountVotesDatabase = getAccountVotesDatabase(accountId);
    yield ensureAccountVotesDatabaseLayout(accountId);
    const votes = yield getDatabaseAsArray(accountVotesDatabase);
    const storedLength = votes.length;
    // the latest vote on each comment is the last one appended, so the rows are the source of truth;
    // a stored index that disagrees was left by an interrupted write and is rewritten
    const storedLatestIndexByCommentCid = rebuildVotesLatestIndex(votes);
    const storedIndexIsCurrent = isEqual(yield accountVotesDatabase.getItem(votesLatestIndexKey), storedLatestIndexByCommentCid);
    const indexesByMatchKey = createIndexesByKey(getAccountVoteMatchKey);
    votes.forEach(indexesByMatchKey.add);
    // A sync snapshot holds one effective vote per comment after local rollbacks.
    // The first committed snapshot breaks equal-second ties across devices, even
    // if its winning vote already appears earlier in this device's history.
    if (sync) {
        importedVotes = importedVotes.filter((vote) => {
            const current = votes[storedLatestIndexByCommentCid[vote.commentCid]];
            return (!current ||
                vote.timestamp > current.timestamp ||
                (vote.timestamp === current.timestamp && vote.vote !== current.vote));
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
            yield accountVotesDatabase.setItem(votesLatestIndexKey, storedLatestIndexByCommentCid);
        }
        return {};
    }
    const latestIndexByCommentCid = Object.assign({}, storedLatestIndexByCommentCid);
    for (const [commentCid, importedIndex] of Object.entries(rebuildVotesLatestIndex(importedVotes))) {
        const index = mergedIndexes[importedIndex];
        const storedIndex = latestIndexByCommentCid[commentCid];
        if (index >= storedLength &&
            (sync ||
                storedIndex === undefined ||
                (((_a = votes[index]) === null || _a === void 0 ? void 0 : _a.timestamp) || 0) > (((_b = votes[storedIndex]) === null || _b === void 0 ? void 0 : _b.timestamp) || 0))) {
            latestIndexByCommentCid[commentCid] = index;
        }
    }
    const lastIndexByCommentCid = rebuildVotesLatestIndex(votes);
    const changedAccountVotes = {};
    for (const commentCid of new Set(votes.slice(storedLength).map((vote) => vote.commentCid))) {
        const latestIndex = (_c = latestIndexByCommentCid[commentCid]) !== null && _c !== void 0 ? _c : lastIndexByCommentCid[commentCid];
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
    yield writeMergedDatabaseRows(accountVotesDatabase, votes, getIndexesFrom(storedLength, votes.length), { [votesLatestIndexKey]: latestIndexByCommentCid, [storageVersionKey]: voteStorageVersion });
    return changedAccountVotes;
}));
const getAccountEditMatchKey = (edit) => (edit === null || edit === void 0 ? void 0 : edit.clientId) ? `clientId|${edit.clientId}` : `${getAccountEditTarget(edit)}|${edit === null || edit === void 0 ? void 0 : edit.timestamp}`;
// Appends the backup's edits this device does not have. Returns the edits summary of the targets
// that got new edits.
const mergeAccountEditsUnqueued = (accountId, importedEdits, sync) => __awaiter(void 0, void 0, void 0, function* () {
    const accountEditsDatabase = getAccountEditsDatabase(accountId);
    yield ensureAccountEditsDatabaseLayout(accountId);
    const edits = yield getDatabaseAsArray(accountEditsDatabase);
    const storedLength = edits.length;
    const indexesByMatchKey = createIndexesByKey(getAccountEditMatchKey);
    edits.forEach(indexesByMatchKey.add);
    const changedTargets = new Set();
    const remoteOrder = sync ? new Map() : undefined;
    for (const importedEdit of importedEdits) {
        let index = indexesByMatchKey
            .get(importedEdit)
            .find((index) => doesStoredAccountEditMatch(edits[index], importedEdit));
        if (index === undefined) {
            index = edits.length;
            indexesByMatchKey.add(importedEdit, index);
            edits.push(importedEdit);
            changedTargets.add(getAccountEditTarget(importedEdit));
        }
        remoteOrder === null || remoteOrder === void 0 ? void 0 : remoteOrder.set(index, remoteOrder.size);
    }
    const previous = yield accountEditsDatabase.getItem(editsTargetToIndicesKey);
    const indices = rebuildEditsTargetIndexes(edits, previous, remoteOrder);
    if (isEqual(previous, indices) && edits.length === storedLength)
        return {};
    for (const [target, order] of Object.entries(indices)) {
        if (!isEqual(previous === null || previous === void 0 ? void 0 : previous[target], order))
            changedTargets.add(target);
    }
    const { summary } = yield persistAccountEdits(accountId, edits, {
        writeFrom: storedLength,
        targetToIndices: indices,
    });
    return Object.fromEntries([...changedTargets]
        .filter((target) => summary[target])
        .map((target) => [target, summary[target]]));
});
// onEditsSummaryChanged runs in the edits write queue, so the store gets the merged summaries
// before an edit written after the merge updates them
const mergeAccountEdits = (accountId, importedEdits, sync, onEditsSummaryChanged) => queueAccountEditsMutation(accountId, () => __awaiter(void 0, void 0, void 0, function* () {
    const changedAccountEditsSummary = yield mergeAccountEditsUnqueued(accountId, importedEdits, sync);
    if (Object.keys(changedAccountEditsSummary).length > 0) {
        onEditsSummaryChanged === null || onEditsSummaryChanged === void 0 ? void 0 : onEditsSummaryChanged(changedAccountEditsSummary);
    }
    return changedAccountEditsSummary;
}));
/**
 * Adds the comments, votes, and edits of a backup of the same account to its history, skipping
 * records it already has and writing only what changes. Each history store is merged in its
 * account's write queue, so writes made meanwhile are not lost. The stores are merged separately:
 * when one fails, the others are still merged and returned with the error, for the caller to apply
 * before reporting it.
 */
const mergeAccountHistory = (accountId_1, accountHistory_1, ...args_1) => __awaiter(void 0, [accountId_1, accountHistory_1, ...args_1], void 0, function* (accountId, accountHistory, { sync = false, onEditsSummaryChanged, } = {}) {
    const { storedComments, storedVotes, storedEdits } = getStoredAccountHistory(accountHistory);
    const [comments, votes, edits] = yield Promise.allSettled([
        mergeAccountComments(accountId, storedComments),
        mergeAccountVotes(accountId, storedVotes, sync),
        mergeAccountEdits(accountId, storedEdits, sync, onEditsSummaryChanged),
    ]);
    const failure = [comments, votes, edits].find((result) => result.status === "rejected");
    return {
        replacedAccountComments: comments.status === "fulfilled" ? comments.value.replacedAccountComments : [],
        appendedAccountComments: comments.status === "fulfilled" ? comments.value.appendedAccountComments : [],
        changedAccountVotes: votes.status === "fulfilled" ? votes.value : {},
        changedAccountEditsSummary: edits.status === "fulfilled" ? edits.value : {},
        error: failure === null || failure === void 0 ? void 0 : failure.reason,
    };
});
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
//# sourceMappingURL=accounts-database.js.map