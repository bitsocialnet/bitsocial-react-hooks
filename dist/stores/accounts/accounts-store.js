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
import assert from "../../lib/assert.js";
import Logger from "@pkcprotocol/pkc-logger";
const log = Logger({ namespace: "bitsocial-react-hooks:accounts:stores" });
import accountsDatabase from "./accounts-database.js";
import accountGenerator from "./account-generator.js";
import { preloadAccountChainLibraries } from "../../lib/chain/index.js";
import createStore from "zustand";
import * as accountsActions from "./accounts-actions.js";
import * as accountsActionsInternal from "./accounts-actions-internal.js";
import localForage from "localforage";
import { getAccountsCommentsIndexes, getCommentCidsToAccountsComments, getInitAccountCommentsToUpdate, } from "./utils.js";
// reset all event listeners in between tests
export const listeners = [];
const accountsStore = createStore((setState, getState) => ({
    accounts: {},
    accountIds: [],
    activeAccountId: undefined,
    accountNamesToAccountIds: {},
    accountsComments: {},
    accountsCommentsIndexes: {},
    commentCidsToAccountsComments: {},
    accountsCommentsUpdating: {},
    accountsCommentsReplies: {},
    accountsDeletedNotifications: {},
    accountsVotes: {},
    accountsEdits: {},
    accountsEditsSummaries: {},
    accountsEditsLoaded: {},
    accountsActions,
    accountsActionsInternal,
}));
// Capture before consumers receive mutable account objects. Resetting the store destroys its
// subscriptions, so the reset helper reinstalls this internal observer before loading accounts.
const observeAccountSnapshots = () => accountsStore.subscribe(({ accounts }, previous) => {
    if (accounts === previous.accounts)
        return;
    for (const [accountId, account] of Object.entries(accounts)) {
        if (account !== previous.accounts[accountId])
            accountsDatabase.rememberAccountSnapshot(account);
    }
});
observeAccountSnapshots();
// load accounts from database once on load
const initializeAccountsStore = () => __awaiter(void 0, void 0, void 0, function* () {
    yield accountsDatabase.migrate();
    let accountIds;
    let activeAccountId;
    let accounts;
    let accountNamesToAccountIds;
    accountIds = (yield accountsDatabase.repairAccountsMetadata()) || undefined;
    // get accounts from database if any
    if (accountIds === null || accountIds === void 0 ? void 0 : accountIds.length) {
        [activeAccountId, accounts, accountNamesToAccountIds] = yield Promise.all([
            accountsDatabase.accountsMetadataDatabase.getItem("activeAccountId"),
            accountsDatabase.getAccounts(accountIds),
            accountsDatabase.accountsMetadataDatabase.getItem("accountNamesToAccountIds"),
        ]);
    }
    // no accounts in database, create a default account
    else {
        const defaultAccount = yield accountGenerator.generateDefaultAccount();
        yield accountsDatabase.addAccount(defaultAccount);
        accounts = { [defaultAccount.id]: defaultAccount };
        [accountIds, activeAccountId, accountNamesToAccountIds] = yield Promise.all([
            accountsDatabase.accountsMetadataDatabase.getItem("accountIds"),
            accountsDatabase.accountsMetadataDatabase.getItem("activeAccountId"),
            accountsDatabase.accountsMetadataDatabase.getItem("accountNamesToAccountIds"),
        ]);
        assert(accountIds && activeAccountId && accountNamesToAccountIds, `accountsStore error creating a default account during initialization accountsMetadataDatabase.accountIds '${accountIds}' accountsMetadataDatabase.activeAccountId '${activeAccountId}' accountsMetadataDatabase.accountNamesToAccountIds '${JSON.stringify(accountNamesToAccountIds)}'`);
    }
    const [accountsComments, accountsVotes, accountsCommentsReplies, accountsDeletedNotifications, accountsEditsSummaries,] = yield Promise.all([
        accountsDatabase.getAccountsComments(accountIds),
        accountsDatabase.getAccountsVotes(accountIds),
        accountsDatabase.getAccountsCommentsReplies(accountIds),
        accountsDatabase.getAccountsDeletedNotifications(accountIds),
        accountsDatabase.getAccountsEditsSummaries(accountIds),
    ]);
    for (const accountId of accountIds) {
        const deletedNotifications = accountsDeletedNotifications[accountId];
        const replies = accountsCommentsReplies[accountId];
        if (!deletedNotifications || !replies) {
            continue;
        }
        for (const deletedCid in deletedNotifications) {
            delete replies[deletedCid];
        }
    }
    const commentCidsToAccountsComments = getCommentCidsToAccountsComments(accountsComments);
    const accountsCommentsIndexes = getAccountsCommentsIndexes(accountsComments);
    accountsStore.setState((state) => ({
        accounts,
        accountIds,
        activeAccountId,
        accountNamesToAccountIds,
        accountsComments,
        accountsCommentsIndexes,
        commentCidsToAccountsComments,
        accountsVotes,
        accountsCommentsReplies,
        accountsDeletedNotifications,
        // Keep accountsEditsSummaries hot while accountsEdits stays cold until accountsEditsLoaded flips true.
        accountsEdits: Object.fromEntries(accountIds.map((accountId) => [accountId, {}])),
        accountsEditsSummaries,
        accountsEditsLoaded: Object.fromEntries(accountIds.map((accountId) => [accountId, false])),
    }));
    // start looking for updates for all accounts comments in database
    for (const { accountComment, accountId } of getInitAccountCommentsToUpdate(accountsComments)) {
        accountsStore
            .getState()
            .accountsActionsInternal.startUpdatingAccountCommentOnCommentUpdateEvents(accountComment, accounts[accountId], accountComment.index)
            .catch((error) => log.error("accountsStore.initializeAccountsStore startUpdatingAccountCommentOnCommentUpdateEvents error", {
            accountId,
            commentCid: accountComment.cid,
            accountCommentIndex: accountComment.index,
            errorCode: getLogErrorCode(error),
        }));
    }
});
// @ts-ignore
const isInitializing = () => !!window.BITSOCIAL_REACT_HOOKS_ACCOUNTS_STORE_INITIALIZING;
const waitForInitialized = () => __awaiter(void 0, void 0, void 0, function* () {
    while (isInitializing()) {
        // uncomment to debug accounts init
        // console.warn(`can't reset accounts store while initializing, waiting 100ms`)
        yield new Promise((r) => setTimeout(r, 100));
    }
});
(() => __awaiter(void 0, void 0, void 0, function* () {
    // don't initialize on load multiple times when loading the file multiple times during karma tests
    // @ts-ignore
    if (window.BITSOCIAL_REACT_HOOKS_ACCOUNTS_STORE_INITIALIZED_ONCE) {
        return;
    }
    // @ts-ignore
    window.BITSOCIAL_REACT_HOOKS_ACCOUNTS_STORE_INITIALIZED_ONCE = true;
    // @ts-ignore
    window.BITSOCIAL_REACT_HOOKS_ACCOUNTS_STORE_INITIALIZING = true;
    preloadAccountChainLibraries();
    log("accounts store initializing started");
    try {
        yield initializeAccountsStore();
    }
    catch (error) {
        // initializing can fail in tests when store is being reset at the same time as databases are being deleted
        log.error("accountsStore.initializeAccountsStore error", { errorCode: getLogErrorCode(error) });
    }
    finally {
        // @ts-ignore
        delete window.BITSOCIAL_REACT_HOOKS_ACCOUNTS_STORE_INITIALIZING;
    }
    log("accounts store initializing finished");
}))();
// reset store in between tests
const originalState = accountsStore.getState();
// async function because some stores have async init
export const resetAccountsStore = () => __awaiter(void 0, void 0, void 0, function* () {
    var _a, _b, _c, _d;
    // don't reset while initializing, it could happen during quick successive tests
    yield waitForInitialized();
    log("accounts store reset started");
    // block new notification mutations and drain queued ones before wiping and reloading the store
    const { accountsActionsInternal } = accountsStore.getState();
    (_a = accountsActionsInternal.beginResettingAccountNotifications) === null || _a === void 0 ? void 0 : _a.call(accountsActionsInternal);
    try {
        // remove all event listeners
        listeners.forEach((listener) => listener.removeAllListeners());
        yield ((_b = accountsActionsInternal.waitForAccountNotificationsMutations) === null || _b === void 0 ? void 0 : _b.call(accountsActionsInternal));
        (_c = accountsActionsInternal.resetLazyAccountHistoryLoaders) === null || _c === void 0 ? void 0 : _c.call(accountsActionsInternal);
        // destroy all component subscriptions to the store
        accountsStore.destroy();
        observeAccountSnapshots();
        // restore original state
        accountsStore.setState(originalState);
        // init the store
        yield initializeAccountsStore();
    }
    finally {
        (_d = accountsActionsInternal.endResettingAccountNotifications) === null || _d === void 0 ? void 0 : _d.call(accountsActionsInternal);
    }
    log("accounts store reset finished");
});
// reset database and store in between tests
export const resetAccountsDatabaseAndStore = () => __awaiter(void 0, void 0, void 0, function* () {
    // don't reset while initializing, it could happen during quick successive tests
    yield waitForInitialized();
    yield Promise.all([
        localForage.createInstance({ name: "bitsocialReactHooks-accountsMetadata" }).clear(),
        localForage.createInstance({ name: "bitsocialReactHooks-accounts" }).clear(),
    ]);
    yield resetAccountsStore();
});
export default accountsStore;
//# sourceMappingURL=accounts-store.js.map