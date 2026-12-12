import type { Comment, Comments, Feeds, RepliesFeedsOptions } from "../../types.js";
import type accountsStore from "../accounts/index.js";
type AccountState = ReturnType<typeof accountsStore.getState>;
export type NotificationReplies = Map<string, Map<string, Comment[]>>;
export declare const isNotificationReply: (reply: Comment) => boolean;
export declare const hasNotifications: ({ accountsCommentsReplies }: AccountState) => boolean;
export declare const getNotificationReplies: (feedsOptions: RepliesFeedsOptions, comments: Comments, { accounts, accountsCommentsReplies, accountsDeletedNotifications }: AccountState) => Promise<NotificationReplies>;
export declare const reconcileNotificationReplies: (feedsOptions: RepliesFeedsOptions, loadedFeeds: Feeds, filteredSortedFeeds: Feeds, { accounts }: AccountState) => Promise<Feeds>;
export declare const notificationInputsChanged: (current: AccountState, previous: AccountState) => boolean;
export declare const notificationRepliesInvalidated: (replies: NotificationReplies | undefined, current: AccountState, previous: AccountState) => boolean;
export {};
//# sourceMappingURL=notification-replies.d.ts.map