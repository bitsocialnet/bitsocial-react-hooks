import type { Account, AccountKarma, AccountsCommentsReplies, AccountCommentsReplies, AccountDeletedNotifications, AccountsDeletedNotifications, AccountsComments, AccountComments, Accounts, AccountsNotifications, Notification } from "../../types.js";
export declare const useCalculatedNotifications: (account?: Account, accountCommentsReplies?: AccountCommentsReplies, accountDeletedNotifications?: AccountDeletedNotifications, accountComments?: AccountComments) => Notification[];
export declare const useCalculatedAccountsNotifications: (accounts?: Accounts, accountsCommentsReplies?: AccountsCommentsReplies, accountsDeletedNotifications?: AccountsDeletedNotifications, accountsComments?: AccountsComments) => AccountsNotifications;
export declare const useAccountWithCalculatedProperties: (account?: Account, accountComments?: AccountComments, accountCommentsReplies?: AccountCommentsReplies, accountDeletedNotifications?: AccountDeletedNotifications) => {
    karma: AccountKarma;
    karmaByCommunity: Record<string, AccountKarma>;
    unreadNotificationCount: number;
} | undefined;
export declare const useAccountsWithCalculatedProperties: (accounts?: Accounts, accountsComments?: AccountsComments, accountsCommentsReplies?: AccountsCommentsReplies, accountsDeletedNotifications?: AccountsDeletedNotifications) => Accounts | undefined;
//# sourceMappingURL=utils.d.ts.map