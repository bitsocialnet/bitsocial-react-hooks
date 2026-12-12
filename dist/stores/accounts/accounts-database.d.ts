import { Accounts, CreateCommentOptions, Account, Comment, AccountsComments, AccountCommentModerationNotifications, AccountCommentReply, AccountsCommentsReplies, AccountDeletedNotifications, AccountsDeletedNotifications, AccountEditsSummary } from "../../types.js";
export declare const replaceDatabaseArraysWithRollback: (replacements: {
    database: any;
    items: any[];
    metadata: Record<string, any>;
}[]) => Promise<void>;
type AddAccountOptions = {
    returnHydratedAccount?: boolean;
    previousAccount?: Account;
};
type ImportedAccountHistory = {
    accountComments?: Comment[];
    accountVotes?: CreateCommentOptions[];
    accountEdits?: CreateCommentOptions[];
};
declare const database: {
    accountsDatabase: LocalForage;
    accountsMetadataDatabase: LocalForage;
    getAccountsVotes: (accountIds: string[]) => Promise<any>;
    getAccountVotes: (accountId: string) => Promise<any>;
    addAccountVote: (accountId: string, createVoteOptions: CreateCommentOptions) => Promise<void>;
    getAccountsComments: (accountIds: string[]) => Promise<AccountsComments>;
    getAccountComments: (accountId: string) => Promise<any[]>;
    addAccountComment: (accountId: string, comment: CreateCommentOptions | Comment, accountCommentIndex?: number) => Promise<void>;
    updateAccountCommentModerationNotifications: (accountId: string, accountCommentIndex: number, commentCid: string, updateModerationNotifications: (moderationNotifications: AccountCommentModerationNotifications) => AccountCommentModerationNotifications) => Promise<void>;
    deleteAccountComment: (accountId: string, accountCommentIndex: number) => Promise<void>;
    addAccount: (account: Account, options?: AddAccountOptions) => Promise<Account | undefined>;
    rememberAccountSnapshot: (account: Account) => void;
    getAccountSnapshot: (account: Account) => Account;
    updateAccount: (accountId: string, update: (account: Account) => Account | undefined) => Promise<Account | null>;
    removeAccount: (account: Account) => Promise<void>;
    repairAccountsMetadata: () => Promise<string[]>;
    getExportedAccountJson: (accountId: string) => Promise<string>;
    getAccounts: (accountIds: string[]) => Promise<Accounts>;
    getAccount: (accountId: string) => Promise<Account>;
    addAccountCommentReply: (accountId: string, reply: AccountCommentReply) => Promise<void>;
    removeAccountCommentReply: (accountId: string, replyCid: string) => Promise<void>;
    getAccountCommentsReplies: (accountId: string) => Promise<{}>;
    getAccountsCommentsReplies: (accountIds: string[]) => Promise<AccountsCommentsReplies>;
    addAccountDeletedNotification: (accountId: string, replyCid: string) => Promise<void>;
    removeAccountDeletedNotifications: (accountId: string, notificationKeys: string[]) => Promise<void>;
    isAccountNotificationDeleted: (accountId: string, replyCid: string) => Promise<boolean>;
    getAccountDeletedNotifications: (accountId: string) => Promise<AccountDeletedNotifications>;
    getAccountsDeletedNotifications: (accountIds: string[]) => Promise<AccountsDeletedNotifications>;
    getAccountsEdits: (accountIds: string[]) => Promise<any>;
    getAccountEdits: (accountId: string) => Promise<any>;
    getAccountsEditsSummaries: (accountIds: string[]) => Promise<{
        [k: string]: AccountEditsSummary;
    }>;
    getAccountEditsSummary: (accountId: string) => Promise<AccountEditsSummary>;
    addAccountEdit: (accountId: string, createEditOptions: CreateCommentOptions) => Promise<void>;
    deleteAccountEdit: (accountId: string, editToDelete: CreateCommentOptions) => Promise<boolean>;
    importAccountHistory: (accountId: string, accountHistory: ImportedAccountHistory) => Promise<{
        accountComments: any[];
        accountVotes: {
            [k: string]: Record<string, any>;
        };
        accountEditsSummary: AccountEditsSummary;
    }>;
    mergeAccountHistory: (accountId: string, accountHistory: ImportedAccountHistory, { onEditsSummaryChanged, }?: {
        onEditsSummaryChanged?: (summary: Record<string, any>) => void;
    }) => Promise<{
        replacedAccountComments: any[];
        appendedAccountComments: any[];
        changedAccountVotes: Record<string, {
            vote: any;
            previousVote: any;
        }>;
        changedAccountEditsSummary: AccountEditsSummary;
        error: any;
    }>;
    accountVersion: number;
    migrate: () => Promise<void>;
    getAccountsDatabaseName: (databaseName: string) => string;
    getPerAccountDatabaseName: (databaseName: string, accountId: string) => string;
};
export default database;
//# sourceMappingURL=accounts-database.d.ts.map