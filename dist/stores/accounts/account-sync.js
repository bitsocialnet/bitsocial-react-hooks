var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { getPublicationGeneration, isPublishing, withSyncHistory } from "./publish-with-recovery.js";
import { retryFailedRollbacks } from "./publication-rollbacks.js";
import isEqual from "../../lib/is-equal.js";
import accountsStore from "./accounts-store.js";
import accountsDatabase from "./accounts-database.js";
import { applySyncCommentDeletions, applySyncSettings, mergeImportedAccountHistory, } from "./accounts-actions.js";
import { getSyncMetadata, syncFields, wasDeleted } from "./sync-metadata.js";
const validKey = (key) => typeof key === "string" &&
    !!key &&
    !Object.prototype.hasOwnProperty.call(Object.prototype, key) &&
    key !== "prototype";
const rows = (items, valid) => Array.isArray(items) &&
    items.every((item) => item && typeof item === "object" && !Array.isArray(item) && valid(item));
function parseSnapshot(data) {
    const snapshot = data;
    const meta = snapshot === null || snapshot === void 0 ? void 0 : snapshot.metadata;
    if ((snapshot === null || snapshot === void 0 ? void 0 : snapshot.version) !== 1 ||
        !meta ||
        !syncFields.every((field) => rows(meta[field], (entry) => validKey(entry.value) &&
            typeof entry.removed === "boolean" &&
            Number.isSafeInteger(entry.updatedAt) &&
            entry.updatedAt >= 0)) ||
        !Array.isArray(meta.deletedComments) ||
        !meta.deletedComments.every((key) => typeof key === "string" &&
            (key.startsWith("cid:") || key.startsWith("pending:") || key.startsWith("unconfirmed:"))) ||
        !rows(snapshot.accountComments, (item) => item.cid
            ? validKey(item.cid)
            : Number.isFinite(item.timestamp) && validKey(item.communityAddress)) ||
        !rows(snapshot.accountVotes, (item) => validKey(item.commentCid)) ||
        !rows(snapshot.accountEdits, (item) => validKey(item.commentCid || item.communityAddress))) {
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
const stripLocalFields = (value) => JSON.parse(JSON.stringify(value, (key, item) => (localFields.has(key) ? undefined : item)));
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byTime = (a, b) => {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    return ((_a = a.timestamp) !== null && _a !== void 0 ? _a : 0) - ((_b = b.timestamp) !== null && _b !== void 0 ? _b : 0) ||
        compare((_e = (_d = (_c = a.cid) !== null && _c !== void 0 ? _c : a.commentCid) !== null && _d !== void 0 ? _d : a.communityAddress) !== null && _e !== void 0 ? _e : "", (_h = (_g = (_f = b.cid) !== null && _f !== void 0 ? _f : b.commentCid) !== null && _g !== void 0 ? _g : b.communityAddress) !== null && _h !== void 0 ? _h : "");
};
const snapshotOf = (backup, remote) => {
    var _a;
    const metadata = getSyncMetadata(backup.account);
    for (const field of syncFields)
        metadata[field].sort((a, b) => compare(a.value, b.value));
    metadata.deletedComments.sort();
    const deleted = new Set(metadata.deletedComments);
    // The last appended vote wins locally, including a rollback to an older verified vote.
    const votes = new Map();
    for (const vote of backup.accountVotes)
        votes.set(vote.commentCid, vote);
    // Two devices can cache different local fields for the same effective vote.
    for (const vote of (_a = remote === null || remote === void 0 ? void 0 : remote.accountVotes) !== null && _a !== void 0 ? _a : []) {
        const current = votes.get(vote.commentCid);
        if (current && current.timestamp === vote.timestamp && current.vote === vote.vote)
            votes.set(vote.commentCid, vote);
    }
    // A previously synced CID identifies the same post on every device. Don't rewrite it
    // on every poll because of device-local vote counts or updates to cached data.
    const known = new Map(remote === null || remote === void 0 ? void 0 : remote.accountComments.filter((row) => row.cid).map((row) => [row.cid, row]));
    return parseSnapshot(stripLocalFields({
        version: 1,
        metadata,
        accountComments: backup.accountComments
            .filter((item) => !wasDeleted(deleted, item))
            .map((item) => { var _a; return (_a = known.get(item.cid)) !== null && _a !== void 0 ? _a : item; })
            .sort(byTime),
        accountVotes: [...votes.values()].sort(byTime),
        // Stable sort keeps the last submission for a target last, even within one second.
        accountEdits: backup.accountEdits.sort(byTime),
    }));
};
function checkAccount(account, seed) {
    var _a;
    if (!((_a = account === null || account === void 0 ? void 0 : account.signer) === null || _a === void 0 ? void 0 : _a.privateKey) || (seed && seed !== account.signer.privateKey))
        throw Error("Account unavailable for sync");
    if (!(account.version >= 8) ||
        account.ethWalletDerivation !== "hkdf-v1" ||
        account.signerSeedExposed !== false)
        throw Error("Account sync requires a signer never used as a legacy wallet key");
}
function selectAccount(accountName) {
    const { accounts, activeAccountId, accountNamesToAccountIds } = accountsStore.getState();
    const id = accountName === undefined ? activeAccountId : accountNamesToAccountIds[accountName];
    const account = id ? accounts[id] : undefined;
    checkAccount(account);
    return account;
}
function exchange(account, syncUrl, signal) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a;
        const { exchangeAccountData } = yield import("./account-sync-transport.js");
        const seed = account.signer.privateKey;
        // A publication can start and roll back while the history reads are in flight.
        const generation = getPublicationGeneration(account.id);
        const ensureCurrent = () => {
            signal.throwIfAborted();
            if (isPublishing(account.id) || getPublicationGeneration(account.id) !== generation)
                throw Error("Account sync deferred during publication");
            checkAccount(accountsStore.getState().accounts[account.id], seed);
        };
        const read = () => __awaiter(this, void 0, void 0, function* () {
            ensureCurrent();
            const backup = JSON.parse(yield accountsDatabase.getExportedAccountJson(account.id));
            ensureCurrent();
            checkAccount(backup.account, seed);
            return backup;
        });
        signal.throwIfAborted();
        yield retryFailedRollbacks(account.id);
        ensureCurrent();
        checkAccount((_a = (yield accountsDatabase.accountsDatabase.getItem(account.id))) !== null && _a !== void 0 ? _a : undefined, seed);
        yield exchangeAccountData({
            syncUrl,
            seed,
            signal,
            merge: (data) => withSyncHistory(account.id, () => __awaiter(this, void 0, void 0, function* () {
                var _a;
                ensureCurrent();
                let remote;
                if (data !== undefined) {
                    remote = parseSnapshot(stripLocalFields(data));
                    const backup = yield read();
                    const local = snapshotOf(backup, remote);
                    ensureCurrent();
                    const deletedKeys = new Set(local.metadata.deletedComments);
                    const hasDeletedRows = (_a = accountsStore
                        .getState()
                        .accountsComments[account.id]) === null || _a === void 0 ? void 0 : _a.some((item) => wasDeleted(deletedKeys, item));
                    if (!hasDeletedRows &&
                        local.accountComments.length === backup.accountComments.length &&
                        isEqual(local, remote))
                        return local;
                    const deleted = yield applySyncSettings(account, remote.metadata);
                    ensureCurrent();
                    yield mergeImportedAccountHistory(account, Object.assign(Object.assign({}, remote), { accountComments: remote.accountComments.filter((item) => !wasDeleted(deleted, item)) }), { sync: true });
                }
                else {
                    const backup = yield read();
                    const local = snapshotOf(backup);
                    const deleted = new Set(local.metadata.deletedComments);
                    if (!deleted.size)
                        return local;
                    yield applySyncCommentDeletions(account, deleted);
                }
                const merged = snapshotOf(yield read(), remote);
                ensureCurrent();
                return merged;
            })),
        });
    });
}
// A session is tied to the selected identity even when the user changes active account.
// Never let a pending exchange carry on after that identity is deleted or marked exposed.
function session(options) {
    var _a, _b;
    const account = selectAccount(options.accountName);
    const { syncUrl } = options;
    const controller = new AbortController();
    const stop = () => controller.abort();
    const unsubscribe = accountsStore.subscribe(({ accounts }) => {
        try {
            checkAccount(accounts[account.id], account.signer.privateKey);
        }
        catch (_a) {
            stop();
        }
    });
    const { signal } = controller;
    signal.addEventListener("abort", () => {
        var _a;
        unsubscribe();
        (_a = options.signal) === null || _a === void 0 ? void 0 : _a.removeEventListener("abort", stop);
    }, { once: true });
    if ((_a = options.signal) === null || _a === void 0 ? void 0 : _a.aborted)
        stop();
    else
        (_b = options.signal) === null || _b === void 0 ? void 0 : _b.addEventListener("abort", stop, { once: true });
    return { signal, stop, run: () => exchange(account, syncUrl, signal) };
}
/** One user-initiated exchange with the chosen store. */
export function syncAccount(options) {
    return __awaiter(this, void 0, void 0, function* () {
        const current = session(options);
        try {
            yield current.run();
        }
        finally {
            current.stop();
        }
    });
}
/** Batch local changes into one exchange per minute. Returns a cleanup function. */
export function startAccountSync(options) {
    const { run, signal, stop } = session(options);
    let timer;
    const tick = () => __awaiter(this, void 0, void 0, function* () {
        var _a;
        try {
            yield run();
        }
        catch (error) {
            if (!signal.aborted)
                (_a = options.onError) === null || _a === void 0 ? void 0 : _a.call(options, error instanceof Error ? error : Error("Account sync failed"));
        }
        if (!signal.aborted)
            timer = setTimeout(tick, 60000);
    });
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    if (!signal.aborted)
        void tick();
    return stop;
}
//# sourceMappingURL=account-sync.js.map