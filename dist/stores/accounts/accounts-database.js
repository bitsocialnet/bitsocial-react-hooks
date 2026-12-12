var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { getLogErrorCode } from "../../lib/log-tags.js";
import { getAccountAuthor } from "../../lib/author-identity.js";
import PkcJs from "../../lib/pkc-js/index.js";
import validator from "../../lib/validator.js";
import chain from "../../lib/chain/index.js";
import assert from "../../lib/assert.js";
import localForage from "localforage";
import { applyAccountChanges, updateStoredAccount } from "./account-record.js";
import isEqual from "../../lib/is-equal.js";
import localForageLru from "../../lib/localforage-lru/index.js";
import utils from "../../lib/utils/index.js";
import { getDefaultChainProviders, getDefaultPkcOptions, overwritePkcOptions, } from "./account-generator.js";
import { getAccountsEditsSummary, isSameAccountComment, sanitizeStoredAccountComment, } from "./utils.js";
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
const editStorageVersion = 1;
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
                for (const key of yield previousDatabase.keys()) {
                    promises.push(previousDatabase.getItem(key).then((value) => database.setItem(key, value)));
                }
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
        const builtInWallet = yield chain.getEthWalletFromPkcPrivateKey(privateKey);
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
const getAccountsFromStoredAccounts = (storedAccounts) => __awaiter(void 0, void 0, void 0, function* () {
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
        const protocolOptions = Object.assign(Object.assign({}, (accounts[accountId].pkcOptions || accounts[accountId].pkcOptions)), overwritePkcOptions);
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
const getAccounts = (accountIds) => __awaiter(void 0, void 0, void 0, function* () {
    validator.validateAccountsDatabaseGetAccountsArguments(accountIds);
    const accountsArray = yield Promise.all(accountIds.map((accountId) => accountsDatabase.getItem(accountId)));
    const storedAccounts = {};
    for (const [index, accountId] of accountIds.entries()) {
        assert(accountsArray[index], `accountId '${accountId}' not found in database`);
        storedAccounts[accountId] = accountsArray[index];
    }
    return getAccountsFromStoredAccounts(storedAccounts);
});
const accountVersion = 7;
const migrateAccount = (account) => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c, _d, _e;
    account = normalizeAccountProtocolConfig(account);
    let version = account.version || 1;
    // version 2
    if (version === 1) {
        version++;
        if ((_a = account.pkcOptions) === null || _a === void 0 ? void 0 : _a.ipfsHttpClientsOptions) {
            account.pkcOptions.kuboRpcClientsOptions = account.pkcOptions.ipfsHttpClientsOptions;
            delete account.pkcOptions.ipfsHttpClientsOptions;
        }
        if ((_b = account.pkcOptions) === null || _b === void 0 ? void 0 : _b.pubsubHttpClientsOptions) {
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
        // in version 3, wallets had timestamps in ms, should be seconds
        if (((_e = (_d = (_c = account.author) === null || _c === void 0 ? void 0 : _c.wallets) === null || _d === void 0 ? void 0 : _d.eth) === null || _e === void 0 ? void 0 : _e.timestamp) > 1e12) {
            account.author.wallets.eth = yield chain.getEthWalletFromPkcPrivateKey(account.signer.privateKey, account.address);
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
const getAccount = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    const accounts = yield getAccounts([accountId]);
    return accounts[accountId];
});
const getExportedAccountJson = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    assert(accountId && typeof accountId === "string", `getAccountJson argument accountId '${accountId}' invalid`);
    // do not serialize or instantiate anything (unlike getAccount)
    const account = yield accountsDatabase.getItem(accountId);
    if (!account) {
        throw Error(`getAccountJson no account in database with accountId '${accountId}'`);
    }
    const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
    const accountVotesDatabase = getAccountVotesDatabase(accountId);
    const accountEditsDatabase = getAccountEditsDatabase(accountId);
    yield ensureAccountCommentsDatabaseLayout(accountId);
    const [accountComments, accountVotes, accountEdits] = yield Promise.all([
        getDatabaseAsArray(accountCommentsDatabase),
        getDatabaseAsArray(accountVotesDatabase),
        getDatabaseAsArray(accountEditsDatabase),
    ]);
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
const rebuildEditsTargetIndexes = (edits) => {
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
    return targetToIndices;
};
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
    var _a;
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
    // make sure accountToPutInDatabase protocol options are valid
    let hydratedAccount;
    if (options === null || options === void 0 ? void 0 : options.returnHydratedAccount) {
        hydratedAccount = (yield getAccountsFromStoredAccounts({
            [accountToPutInDatabase.id]: accountToPutInDatabase,
        }))[accountToPutInDatabase.id];
    }
    else if (protocolOptions) {
        const pkc = yield PkcJs.PKC(yield getPkcClientOptions(accountToPutInDatabase, protocolOptions));
        pkc.on("error", () => { });
        void ((_a = pkc.destroy) === null || _a === void 0 ? void 0 : _a.call(pkc)); // gc; errors intentionally unhandled to avoid uncounted callback
    }
    const previousAccount = (options === null || options === void 0 ? void 0 : options.previousAccount) && serializeAccount(options.previousAccount).record;
    const savedAccount = yield updateStoredAccount(accountsDatabase, account.id, (storedAccount) => {
        if (!previousAccount)
            return accountToPutInDatabase;
        assert(storedAccount === null || storedAccount === void 0 ? void 0 : storedAccount.id, `account '${account.id}' was removed while setting the account`);
        return applyAccountChanges(storedAccount, previousAccount, accountToPutInDatabase);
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
});
const addAccount = (account, options) => queueAccountsMetadataMutation(() => addAccountUnqueued(account, options));
// Routine account actions express their change against the durable record, never a tab snapshot.
const updateAccount = (accountId, update) => queueAccountsMetadataMutation(() => updateStoredAccount(accountsDatabase, accountId, (account) => {
    assert(account === null || account === void 0 ? void 0 : account.id, `account '${accountId}' was removed while updating the account`);
    return update(account);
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
    yield accountVotesDatabase.clear();
    const accountCommentsRepliesDatabase = getAccountCommentsRepliesDatabase(account.id);
    yield accountCommentsRepliesDatabase.clear();
    const accountDeletedNotificationsDatabase = getAccountDeletedNotificationsDatabase(account.id);
    yield accountDeletedNotificationsDatabase.clear();
    const accountEditsDatabase = getAccountEditsDatabase(account.id);
    yield accountEditsDatabase.clear();
});
const removeAccount = (account) => queueAccountsMetadataMutation(() => removeAccountUnqueued(account));
// Returns the listed account ids after unlisting the ones without a record and dropping the names
// of unlisted accounts. Earlier versions could leave a listed id without a record (a tab closed
// during removeAccount, or interleaved account writes), and getAccounts throws on it, which kept the
// accounts store from initializing on every load. A tab closed during removeAccount after it
// unlisted the account leaves the name mapped to the still stored record, which addAccount would
// keep rejecting as a duplicate name.
const repairAccountsMetadata = () => queueAccountsMetadataMutation(() => __awaiter(void 0, void 0, void 0, function* () {
    const accountIds = (yield accountsMetadataDatabase.getItem("accountIds")) || [];
    const storedAccounts = yield Promise.all(accountIds.map((accountId) => accountsDatabase.getItem(accountId)));
    const listedAccountIds = accountIds.filter((_accountId, index) => storedAccounts[index]);
    if (listedAccountIds.length !== accountIds.length) {
        log.error("accountsDatabase unlisting account ids without a record", {
            accountIds: accountIds.filter((accountId) => !listedAccountIds.includes(accountId)),
        });
        const activeAccountId = yield accountsMetadataDatabase.getItem("activeAccountId");
        if (!activeAccountId || !listedAccountIds.includes(activeAccountId)) {
            if (listedAccountIds.length) {
                yield accountsMetadataDatabase.setItem("activeAccountId", listedAccountIds[0]);
            }
            else {
                yield accountsMetadataDatabase.removeItem("activeAccountId");
            }
        }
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
const accountCommentsLayoutMigrations = {};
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
    if (!accountCommentsLayoutMigrations[accountId]) {
        accountCommentsLayoutMigrations[accountId] = (() => __awaiter(void 0, void 0, void 0, function* () {
            if ((yield accountCommentsDatabase.getItem(storageVersionKey)) === commentStorageVersion) {
                return;
            }
            const comments = yield getDatabaseAsArray(accountCommentsDatabase);
            const updatedComments = comments
                .map((comment) => (comment ? sanitizeStoredAccountComment(comment) : undefined))
                .filter((comment) => comment !== undefined);
            const rewritePromises = [];
            for (const [index, updatedComment] of updatedComments.entries()) {
                if (!isEqual(updatedComment, comments[index])) {
                    rewritePromises.push(accountCommentsDatabase.setItem(String(index), updatedComment));
                }
            }
            for (let index = updatedComments.length; index < comments.length; index++) {
                rewritePromises.push(accountCommentsDatabase.removeItem(String(index)));
            }
            rewritePromises.push(accountCommentsDatabase.setItem("length", updatedComments.length));
            yield Promise.all(rewritePromises);
            yield accountCommentsDatabase.setItem(storageVersionKey, commentStorageVersion);
        }))().finally(() => {
            delete accountCommentsLayoutMigrations[accountId];
        });
    }
    yield accountCommentsLayoutMigrations[accountId];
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
const queueAccountCommentsMutation = (accountId, mutation) => queueAccountMutation(accountCommentsMutations, accountId, mutation);
// a vote or an edit is appended at the length that was read and the indexes are rebuilt from the
// rows that were read, so an account's vote writes, and its edit writes, also run one at a time
const accountVotesMutations = {};
const queueAccountVotesMutation = (accountId, mutation) => queueAccountMutation(accountVotesMutations, accountId, mutation);
const accountEditsMutations = {};
const queueAccountEditsMutation = (accountId, mutation) => queueAccountMutation(accountEditsMutations, accountId, mutation);
const deleteAccountCommentUnqueued = (accountId, accountCommentIndex) => __awaiter(void 0, void 0, void 0, function* () {
    const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
    yield ensureAccountCommentsDatabaseLayout(accountId);
    const length = (yield accountCommentsDatabase.getItem("length")) || 0;
    assert(accountCommentIndex >= 0 && accountCommentIndex < length, `deleteAccountComment accountCommentIndex '${accountCommentIndex}' out of range [0, ${length})`);
    const items = yield getDatabaseAsArray(accountCommentsDatabase);
    items.splice(accountCommentIndex, 1);
    const newLength = length - 1;
    const promises = [];
    for (let i = 0; i < newLength; i++) {
        promises.push(accountCommentsDatabase.setItem(String(i), items[i]));
    }
    promises.push(accountCommentsDatabase.removeItem(String(length - 1)));
    promises.push(accountCommentsDatabase.setItem("length", newLength));
    yield Promise.all(promises);
});
const deleteAccountComment = (accountId, accountCommentIndex) => queueAccountCommentsMutation(accountId, () => deleteAccountCommentUnqueued(accountId, accountCommentIndex));
const addAccountCommentUnqueued = (accountId, comment, accountCommentIndex) => __awaiter(void 0, void 0, void 0, function* () {
    const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
    yield ensureAccountCommentsDatabaseLayout(accountId);
    const length = (yield accountCommentsDatabase.getItem("length")) || 0;
    comment = sanitizeStoredAccountComment(comment);
    if (typeof accountCommentIndex === "number") {
        assert(accountCommentIndex < length, `addAccountComment cannot edit comment no comment in database at accountCommentIndex '${accountCommentIndex}'`);
        // moderation notifications are only ever added, and a comment update computed before an
        // earlier update's write ended has no copy of what that write stored, so keep the stored ones
        const storedComment = yield accountCommentsDatabase.getItem(String(accountCommentIndex));
        if ((storedComment === null || storedComment === void 0 ? void 0 : storedComment.moderationNotifications) &&
            comment.cid !== undefined &&
            storedComment.cid === comment.cid) {
            comment = Object.assign(Object.assign({}, comment), { moderationNotifications: Object.assign(Object.assign({}, storedComment.moderationNotifications), comment.moderationNotifications) });
        }
        yield Promise.all([
            accountCommentsDatabase.setItem(String(accountCommentIndex), comment),
            accountCommentsDatabase.setItem(storageVersionKey, commentStorageVersion),
        ]);
    }
    else {
        yield Promise.all([
            accountCommentsDatabase.setItem(String(length), comment),
            accountCommentsDatabase.setItem(storageVersionKey, commentStorageVersion),
            accountCommentsDatabase.setItem("length", length + 1),
        ]);
    }
});
const addAccountComment = (accountId, comment, accountCommentIndex) => queueAccountCommentsMutation(accountId, () => addAccountCommentUnqueued(accountId, comment, accountCommentIndex));
// marking a moderation notification read or unread changes only the comment's
// moderationNotifications, so it is applied to the stored row in its queue turn, after the comment
// updates written before it, instead of writing a whole comment that could be older than the row
const updateAccountCommentModerationNotifications = (accountId, accountCommentIndex, commentCid, updateModerationNotifications) => queueAccountCommentsMutation(accountId, () => __awaiter(void 0, void 0, void 0, function* () {
    const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
    yield ensureAccountCommentsDatabaseLayout(accountId);
    const comment = yield accountCommentsDatabase.getItem(String(accountCommentIndex));
    if ((comment === null || comment === void 0 ? void 0 : comment.cid) !== commentCid || !comment.moderationNotifications) {
        return;
    }
    yield accountCommentsDatabase.setItem(String(accountCommentIndex), Object.assign(Object.assign({}, comment), { moderationNotifications: updateModerationNotifications(comment.moderationNotifications) }));
}));
const getAccountComments = (accountId) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    // read after the comment writes already called, like a failed publish saved without awaiting
    yield ((_a = accountCommentsMutations[accountId]) === null || _a === void 0 ? void 0 : _a.catch(() => { }));
    const accountCommentsDatabase = getAccountCommentsDatabase(accountId);
    yield ensureAccountCommentsDatabaseLayout(accountId);
    const length = (yield accountCommentsDatabase.getItem("length")) || 0;
    if (length === 0) {
        return [];
    }
    let promises = [];
    let i = 0;
    while (i < length) {
        promises.push(accountCommentsDatabase.getItem(String(i++)));
    }
    const comments = yield Promise.all(promises);
    // add index and account id to account comments for easier updating
    for (const i in comments) {
        comments[i] = sanitizeStoredAccountComment(comments[i]);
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
const addAccountVoteUnqueued = (accountId, createVoteOptions) => __awaiter(void 0, void 0, void 0, function* () {
    assert((createVoteOptions === null || createVoteOptions === void 0 ? void 0 : createVoteOptions.commentCid) && typeof (createVoteOptions === null || createVoteOptions === void 0 ? void 0 : createVoteOptions.commentCid) === "string", `addAccountVote createVoteOptions.commentCid '${createVoteOptions === null || createVoteOptions === void 0 ? void 0 : createVoteOptions.commentCid}' not a string`);
    const accountVotesDatabase = getAccountVotesDatabase(accountId);
    yield ensureAccountVotesDatabaseLayout(accountId);
    const length = (yield accountVotesDatabase.getItem("length")) || 0;
    const vote = removeFunctionsAndSensitiveFields(createVoteOptions);
    const existingLatestIndexByCommentCid = yield accountVotesDatabase.getItem(votesLatestIndexKey);
    const latestIndexByCommentCid = Object.assign(Object.assign({}, existingLatestIndexByCommentCid), { [vote.commentCid]: length });
    yield Promise.all([
        accountVotesDatabase.setItem(String(length), vote),
        accountVotesDatabase.setItem(votesLatestIndexKey, latestIndexByCommentCid),
        accountVotesDatabase.setItem(storageVersionKey, voteStorageVersion),
        accountVotesDatabase.setItem("length", length + 1),
    ]);
});
const addAccountVote = (accountId, createVoteOptions) => queueAccountVotesMutation(accountId, () => addAccountVoteUnqueued(accountId, createVoteOptions));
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
const addAccountCommentReply = (accountId, reply) => __awaiter(void 0, void 0, void 0, function* () {
    const accountCommentsRepliesDatabase = getAccountCommentsRepliesDatabase(accountId);
    yield accountCommentsRepliesDatabase.setItem(reply.cid, utils.clone(reply));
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
const persistAccountEditsIndexes = (accountId, edits) => __awaiter(void 0, void 0, void 0, function* () {
    const accountEditsDatabase = getAccountEditsDatabase(accountId);
    const targetToIndices = rebuildEditsTargetIndexes(edits);
    const summary = getAccountsEditsSummary(Object.fromEntries(Object.entries(targetToIndices).map(([target, indices]) => [
        target,
        indices.map((index) => edits[index]).filter(Boolean),
    ])));
    yield Promise.all([
        accountEditsDatabase.setItem(editsTargetToIndicesKey, targetToIndices),
        accountEditsDatabase.setItem(editsSummaryKey, summary),
        accountEditsDatabase.setItem(storageVersionKey, editStorageVersion),
    ]);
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
    yield Promise.all(duplicateKeysToDelete.map((key) => accountEditsDatabase.removeItem(key)));
    yield persistAccountEditsIndexes(accountId, edits);
});
const addAccountEditUnqueued = (accountId, createEditOptions) => __awaiter(void 0, void 0, void 0, function* () {
    const editTarget = getAccountEditTarget(createEditOptions);
    assert(typeof editTarget === "string", `addAccountEdit target '${editTarget}' not a string`);
    const accountEditsDatabase = getAccountEditsDatabase(accountId);
    yield ensureAccountEditsDatabaseLayout(accountId);
    const length = (yield accountEditsDatabase.getItem("length")) || 0;
    const edit = removeFunctionsAndSensitiveFields(createEditOptions);
    const existingEdits = yield getDatabaseAsArray(accountEditsDatabase);
    existingEdits[length] = edit;
    yield Promise.all([
        accountEditsDatabase.setItem(String(length), edit),
        accountEditsDatabase.setItem(storageVersionKey, editStorageVersion),
        accountEditsDatabase.setItem("length", length + 1),
    ]);
    yield persistAccountEditsIndexes(accountId, existingEdits);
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
    const length = (yield accountEditsDatabase.getItem("length")) || 0;
    const items = yield getDatabaseAsArray(accountEditsDatabase);
    let deletedEdit = false;
    const nextItems = items.filter((item) => {
        if (!deletedEdit && doesStoredAccountEditMatch(item, editToDelete)) {
            deletedEdit = true;
            return false;
        }
        return true;
    });
    const newLength = nextItems.length;
    const promises = [];
    for (let i = 0; i < newLength; i++) {
        promises.push(accountEditsDatabase.setItem(String(i), nextItems[i]));
    }
    if (length > newLength) {
        promises.push(accountEditsDatabase.removeItem(String(length - 1)));
        promises.push(accountEditsDatabase.setItem("length", newLength));
    }
    yield Promise.all(promises);
    yield persistAccountEditsIndexes(accountId, nextItems);
    return deletedEdit;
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
    storedComments: accountComments.map((comment) => sanitizeStoredAccountComment(comment)),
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
const importAccountHistory = (accountId, accountHistory) => __awaiter(void 0, void 0, void 0, function* () {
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
const mergeAccountVotes = (accountId, importedVotes) => queueAccountVotesMutation(accountId, () => __awaiter(void 0, void 0, void 0, function* () {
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
    const mergedIndexes = importedVotes.map((importedVote) => {
        const index = indexesByMatchKey
            .get(importedVote)
            .find((index) => isEqual(votes[index], importedVote));
        if (index !== undefined) {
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
            (storedIndex === undefined ||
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
const mergeAccountEditsUnqueued = (accountId, importedEdits) => __awaiter(void 0, void 0, void 0, function* () {
    const accountEditsDatabase = getAccountEditsDatabase(accountId);
    yield ensureAccountEditsDatabaseLayout(accountId);
    const edits = yield getDatabaseAsArray(accountEditsDatabase);
    const storedLength = edits.length;
    const indexesByMatchKey = createIndexesByKey(getAccountEditMatchKey);
    edits.forEach(indexesByMatchKey.add);
    const changedTargets = new Set();
    for (const importedEdit of importedEdits) {
        if (indexesByMatchKey
            .get(importedEdit)
            .some((index) => doesStoredAccountEditMatch(edits[index], importedEdit))) {
            continue;
        }
        indexesByMatchKey.add(importedEdit, edits.length);
        edits.push(importedEdit);
        changedTargets.add(getAccountEditTarget(importedEdit));
    }
    if (changedTargets.size === 0) {
        // repair indexes an interrupted write left out of date
        const storedTargetToIndices = yield accountEditsDatabase.getItem(editsTargetToIndicesKey);
        if (isEqual(storedTargetToIndices, rebuildEditsTargetIndexes(edits))) {
            return {};
        }
        return (yield persistAccountEditsIndexes(accountId, edits)).summary;
    }
    yield writeMergedDatabaseRows(accountEditsDatabase, edits, getIndexesFrom(storedLength, edits.length), {});
    const { summary } = yield persistAccountEditsIndexes(accountId, edits);
    return Object.fromEntries([...changedTargets]
        .filter((target) => summary[target])
        .map((target) => [target, summary[target]]));
});
// onEditsSummaryChanged runs in the edits write queue, so the store gets the merged summaries
// before an edit written after the merge updates them
const mergeAccountEdits = (accountId, importedEdits, onEditsSummaryChanged) => queueAccountEditsMutation(accountId, () => __awaiter(void 0, void 0, void 0, function* () {
    const changedAccountEditsSummary = yield mergeAccountEditsUnqueued(accountId, importedEdits);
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
const mergeAccountHistory = (accountId_1, accountHistory_1, ...args_1) => __awaiter(void 0, [accountId_1, accountHistory_1, ...args_1], void 0, function* (accountId, accountHistory, { onEditsSummaryChanged, } = {}) {
    const { storedComments, storedVotes, storedEdits } = getStoredAccountHistory(accountHistory);
    const [comments, votes, edits] = yield Promise.allSettled([
        mergeAccountComments(accountId, storedComments),
        mergeAccountVotes(accountId, storedVotes),
        mergeAccountEdits(accountId, storedEdits, onEditsSummaryChanged),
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
    addAccount,
    rememberAccountSnapshot,
    getAccountSnapshot,
    updateAccount,
    removeAccount,
    repairAccountsMetadata,
    getExportedAccountJson,
    getAccounts,
    getAccount,
    addAccountCommentReply,
    removeAccountCommentReply,
    getAccountCommentsReplies,
    getAccountsCommentsReplies,
    addAccountDeletedNotification,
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
    accountVersion,
    migrate,
    getAccountsDatabaseName,
    getPerAccountDatabaseName,
};
export default database;
//# sourceMappingURL=accounts-database.js.map