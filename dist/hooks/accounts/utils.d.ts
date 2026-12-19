import type { Account, AccountKarma, AccountsCommentsReplies, AccountCommentsReplies, AccountDeletedNotifications, AccountsDeletedNotifications, AccountsComments, AccountComments, Accounts, AccountsNotifications, Notification } from "../../types.js";
import useAccountsStore from "../../stores/accounts/index.js";
export declare const getAccountId: (state: ReturnType<typeof useAccountsStore.getState>, accountName?: string) => string | undefined;
export declare const useStoredAccount: (accountName?: string) => Account;
export declare const getUnreadNotificationCount: (account?: Account, replies?: AccountCommentsReplies, deleted?: AccountDeletedNotifications, comments?: AccountComments) => number;
export declare const useCalculatedNotifications: (account?: Account, accountCommentsReplies?: AccountCommentsReplies, accountDeletedNotifications?: AccountDeletedNotifications, accountComments?: AccountComments) => Notification[];
export declare const useCalculatedAccountsNotifications: (accounts?: Accounts, accountsCommentsReplies?: AccountsCommentsReplies, accountsDeletedNotifications?: AccountsDeletedNotifications, accountsComments?: AccountsComments) => AccountsNotifications;
export declare const useAccountWithCalculatedProperties: (account?: Account, accountComments?: AccountComments, accountCommentsReplies?: AccountCommentsReplies, accountDeletedNotifications?: AccountDeletedNotifications) => {
    unreadNotificationCount: number;
    karma: {
        replyUpvoteCount: number;
        replyDownvoteCount: number;
        replyScore: number;
        postUpvoteCount: number;
        postDownvoteCount: number;
        postScore: number;
        upvoteCount: number;
        downvoteCount: number;
        score: number;
    };
    karmaByCommunity: Record<string, AccountKarma>;
} | undefined;
export declare const useAccountWithKarma: (account: Account | undefined, accountComments: AccountComments | undefined, unreadNotificationCount: number) => {
    unreadNotificationCount: number;
    karma: {
        replyUpvoteCount: number;
        replyDownvoteCount: number;
        replyScore: number;
        postUpvoteCount: number;
        postDownvoteCount: number;
        postScore: number;
        upvoteCount: number;
        downvoteCount: number;
        score: number;
    };
    karmaByCommunity: Record<string, AccountKarma>;
} | undefined;
export declare const useAccountsWithCalculatedProperties: (accounts?: Accounts, accountsComments?: AccountsComments, accountsCommentsReplies?: AccountsCommentsReplies, accountsDeletedNotifications?: AccountsDeletedNotifications) => Accounts | undefined;
//# sourceMappingURL=utils.d.ts.map