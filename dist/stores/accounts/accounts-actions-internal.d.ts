import { Account, Comment, Community, ModerationNotificationType } from "../../types.js";
export declare const beginDeletingAccountNotifications: (accountId: string) => void;
export declare const endDeletingAccountNotifications: (accountId: string) => void;
export declare const beginResettingAccountNotifications: () => void;
export declare const endResettingAccountNotifications: () => void;
export declare const waitForAccountNotificationsMutations: (accountId?: string) => Promise<void>;
export declare const startUpdatingAccountCommentOnCommentUpdateEvents: (comment: Comment, account: Account, accountCommentIndex: number) => Promise<void>;
export declare const addCidToAccountComment: (comment: Comment) => Promise<void>;
export declare const ensureAccountEditsLoaded: (accountId: string) => Promise<void>;
export declare const reloadAccountEditsAfterMerge: (accountId: string) => Promise<void>;
export declare const resetLazyAccountHistoryLoaders: () => void;
export declare const markNotificationsAsRead: (account: Account) => Promise<void>;
export declare const markNotificationAsRead: (account: Account, notificationCid: string, notificationType?: ModerationNotificationType) => Promise<void>;
export declare const markNotificationAsUnread: (account: Account, notificationCid: string, notificationType?: ModerationNotificationType) => Promise<void>;
export declare const deleteNotification: (account: Account, notificationCid: string, notificationType?: ModerationNotificationType) => Promise<void>;
export declare const deleteAllNotifications: (account: Account) => Promise<void>;
export declare const addCommunityRoleToAccountsCommunities: (community: Community) => Promise<void>;
//# sourceMappingURL=accounts-actions-internal.d.ts.map