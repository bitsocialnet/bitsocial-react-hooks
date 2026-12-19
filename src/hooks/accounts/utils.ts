import { authorIsBlocked } from "../../lib/author-identity";
import type {
  Account,
  AccountComment,
  AccountCommentReply,
  AccountKarma,
  AccountsCommentsReplies,
  AccountCommentsReplies,
  AccountDeletedNotifications,
  AccountsDeletedNotifications,
  AccountsComments,
  AccountComments,
  Accounts,
  AccountsNotifications,
  Notification,
  ModerationNotificationType,
} from "../../types";
import { useMemo, useState, useEffect } from "react";
import memoize from "../../lib/memoize";
import PkcJs from "../../lib/pkc-js";
import useAccountsStore from "../../stores/accounts";
import {
  getModerationNotificationKey,
  moderationNotificationTypes,
} from "../../stores/accounts/utils";

export const getAccountId = (
  state: ReturnType<typeof useAccountsStore.getState>,
  accountName?: string,
) => (accountName ? state.accountNamesToAccountIds[accountName] : state.activeAccountId);

// Internal readers that only need stored fields shouldn't subscribe to history or inbox changes.
export const useStoredAccount = (accountName?: string) =>
  useAccountsStore((state) => state.accounts[getAccountId(state, accountName) || ""]);

// A reply map, its deletion markers and block lists are replaced independently.
// Keep only the latest calculation for a live map, and let old snapshots be collected.
type NotificationSummary = {
  replies: AccountCommentReply[];
  moderation: Notification[];
  unreadNotificationCount: number;
};
const notificationCache = new WeakMap<
  AccountCommentsReplies,
  {
    blockedAddresses: Account["blockedAddresses"];
    blockedCids: Account["blockedCids"];
    deleted?: AccountDeletedNotifications;
    moderation: Notification[];
    summary: NotificationSummary;
  }
>();
const noNotifications: NotificationSummary = {
  replies: [],
  moderation: [],
  unreadNotificationCount: 0,
};

const getNotificationSummary = (
  account?: Account,
  replies?: AccountCommentsReplies,
  deleted?: AccountDeletedNotifications,
  comments?: AccountComments,
): NotificationSummary => {
  if (!account || !replies) return noNotifications;
  const { blockedAddresses, blockedCids } = account;
  const cached = notificationCache.get(replies);
  const moderation = getModerationNotifications(comments, cached?.moderation);
  if (
    cached &&
    cached.blockedAddresses === blockedAddresses &&
    cached.blockedCids === blockedCids &&
    cached.deleted === deleted &&
    cached.moderation === moderation
  ) {
    return cached.summary;
  }

  const visibleReplies = getVisibleReplies(replies, blockedAddresses, blockedCids, deleted);
  const visibleModeration = moderation.filter(
    (item) =>
      !deleted?.[getModerationNotificationKey(item.type as ModerationNotificationType, item.cid)] &&
      !blockedAddresses?.[item.communityAddress] &&
      !blockedCids?.[item.cid] &&
      !blockedCids?.[item.postCid],
  );
  let unreadNotificationCount = 0;
  for (const item of visibleReplies) if (!item.markedAsRead) unreadNotificationCount++;
  for (const item of visibleModeration) if (!item.markedAsRead) unreadNotificationCount++;
  const summary = {
    replies: visibleReplies,
    moderation: visibleModeration,
    unreadNotificationCount,
  };
  notificationCache.set(replies, { blockedAddresses, blockedCids, deleted, moderation, summary });
  return summary;
};

// Only inboxes need sorted notification objects. Keep each hook's mutable wrappers private
// and reuse them until the store replaces the underlying reply or moderation event.
const useNotificationList = () =>
  useMemo(() => {
    const items = new WeakMap<object, Notification>();
    const notification = (
      source: Notification | AccountCommentReply,
      type: Notification["type"],
    ) => {
      let item = items.get(source);
      if (!item) {
        item = { ...source, type };
        items.set(source, item);
      }
      return item;
    };
    return ({ replies, moderation }: NotificationSummary) => {
      const result = replies.map((reply) => notification(reply, "reply"));
      for (const item of moderation) result.push(notification(item, item.type));
      return result.sort((a, b) => b.timestamp - a.timestamp);
    };
  }, []);

export const getUnreadNotificationCount = (
  account?: Account,
  replies?: AccountCommentsReplies,
  deleted?: AccountDeletedNotifications,
  comments?: AccountComments,
) => getNotificationSummary(account, replies, deleted, comments).unreadNotificationCount;

export const useCalculatedNotifications = (
  account?: Account,
  accountCommentsReplies?: AccountCommentsReplies,
  accountDeletedNotifications?: AccountDeletedNotifications,
  accountComments?: AccountComments,
) => {
  const summary = getNotificationSummary(
    account,
    accountCommentsReplies,
    accountDeletedNotifications,
    accountComments,
  );
  const list = useNotificationList();
  return useMemo(() => list(summary), [list, summary]);
};

export const useCalculatedAccountsNotifications = (
  accounts?: Accounts,
  accountsCommentsReplies?: AccountsCommentsReplies,
  accountsDeletedNotifications?: AccountsDeletedNotifications,
  accountsComments?: AccountsComments,
) => {
  const list = useNotificationList();
  // Preserve this hook's result when unrelated comments or account settings change.
  const assemble = useMemo(
    () =>
      memoize(
        (...entries: (string | NotificationSummary)[]) => {
          const result: AccountsNotifications = {};
          for (let i = 0; i < entries.length; i += 2) {
            result[entries[i] as string] = list(entries[i + 1] as NotificationSummary);
          }
          return result;
        },
        { max: 1 },
      ),
    [list],
  );
  const entries: (string | NotificationSummary)[] = [];
  for (const id in accountsCommentsReplies) {
    entries.push(
      id,
      getNotificationSummary(
        // A partial accounts map can lack block lists for replies that are already loaded.
        accounts && (accounts[id] ?? {}),
        accountsCommentsReplies[id],
        accountsDeletedNotifications?.[id],
        accountsComments?.[id],
      ),
    );
  }
  return assemble(...entries);
};

// the store replaces an account comment when the comment or its moderation notifications change, so
// they are rebuilt from that object only, and `comment` is always the account's current comment
const accountCommentModerationNotificationsCache = new WeakMap<object, Notification[]>();
const getAccountCommentModerationNotifications = (accountComment: any): Notification[] => {
  let moderationNotifications = accountCommentModerationNotificationsCache.get(accountComment);
  if (!moderationNotifications) {
    moderationNotifications = [];
    for (const type of moderationNotificationTypes) {
      const moderationNotification = accountComment.moderationNotifications[type];
      if (!moderationNotification) {
        continue;
      }
      moderationNotifications.push({
        type: type as ModerationNotificationType,
        cid: accountComment.cid,
        postCid: accountComment.postCid,
        parentCid: accountComment.parentCid,
        communityAddress: accountComment.communityAddress,
        shortCommunityAddress: accountComment.shortCommunityAddress,
        reason: moderationNotification.reason,
        timestamp: moderationNotification.timestamp,
        markedAsRead: moderationNotification.markedAsRead,
        comment: accountComment,
      });
    }
    accountCommentModerationNotificationsCache.set(accountComment, moderationNotifications);
  }
  return moderationNotifications;
};

const emptyModerationNotifications: Notification[] = [];
const moderationByHistory = new WeakMap<AccountComments, Notification[]>();
const getModerationNotifications = (
  comments?: AccountComments,
  previous?: Notification[],
): Notification[] => {
  if (!comments) return emptyModerationNotifications;
  const cached = moderationByHistory.get(comments);
  if (cached) return cached;

  const notifications: Notification[] = [];
  for (const comment of comments) {
    if (comment?.moderationNotifications && comment.cid) {
      notifications.push(...getAccountCommentModerationNotifications(comment));
    }
  }
  // A vote on an unrelated comment shouldn't rebuild the inbox.
  const result = !notifications.length
    ? emptyModerationNotifications
    : previous?.length === notifications.length &&
        previous.every((item, i) => item === notifications[i])
      ? previous
      : notifications;
  moderationByHistory.set(comments, result);
  return result;
};

const getVisibleReplies = (
  accountCommentsReplies: AccountCommentsReplies,
  accountBlockedAddresses?: { [address: string]: boolean },
  accountBlockedCids?: { [cid: string]: boolean },
  accountDeletedNotifications?: AccountDeletedNotifications,
) => {
  const replyNotifications: AccountCommentReply[] = [];
  for (const replyCid in accountCommentsReplies) {
    const reply = accountCommentsReplies[replyCid];
    if (!reply || accountDeletedNotifications?.[reply.cid || replyCid]) {
      continue;
    }
    if (
      accountBlockedAddresses?.[reply.communityAddress] ||
      authorIsBlocked(reply.author, (value) => !!accountBlockedAddresses?.[value])
    ) {
      continue;
    }
    if (
      accountBlockedCids?.[reply.cid] ||
      accountBlockedCids?.[reply.parentCid] ||
      accountBlockedCids?.[reply.postCid]
    ) {
      continue;
    }
    replyNotifications.push(reply);
  }
  return replyNotifications;
};

export const useAccountWithCalculatedProperties = (
  account?: Account,
  accountComments?: AccountComments,
  accountCommentsReplies?: AccountCommentsReplies,
  accountDeletedNotifications?: AccountDeletedNotifications,
) =>
  useAccountWithKarma(
    account,
    accountComments,
    getUnreadNotificationCount(
      account,
      accountCommentsReplies,
      accountDeletedNotifications,
      accountComments,
    ),
  );

export const useAccountWithKarma = (
  account: Account | undefined,
  accountComments: AccountComments | undefined,
  unreadNotificationCount: number,
) => {
  const scores = useMemo(() => copyAccountKarma(accountComments), [accountComments]);
  const shortAddress =
    account?.author?.address && PkcJs.PKC.getShortAddress({ address: account?.author?.address });
  return useMemo(() => {
    if (!account) {
      return;
    }

    if (shortAddress) {
      account = { ...account, author: { ...account.author, shortAddress } };
    }

    return { ...account, ...scores, unreadNotificationCount };
  }, [account, scores, unreadNotificationCount, shortAddress]);
};

// add calculated properties to accounts, like karma and unreadNotificationCount
export const useAccountsWithCalculatedProperties = (
  accounts?: Accounts,
  accountsComments?: AccountsComments,
  accountsCommentsReplies?: AccountsCommentsReplies,
  accountsDeletedNotifications?: AccountsDeletedNotifications,
) => {
  const accountsShortAuthorAddresses = useAccountsAuthorShortAddresses(accounts);

  return useMemo(() => {
    if (!accounts) {
      return;
    }
    if (!accountsComments) {
      return accounts;
    }
    const accountsWithCalculatedProperties: Accounts = {};
    for (const accountId in accounts) {
      const account: Account = {
        ...accounts[accountId],
        ...copyAccountKarma(accountsComments[accountId]),
        unreadNotificationCount: getUnreadNotificationCount(
          accounts[accountId],
          accountsCommentsReplies?.[accountId],
          accountsDeletedNotifications?.[accountId],
          accountsComments[accountId],
        ),
      };
      if (account.author) {
        const shortAddr = accountsShortAuthorAddresses[accountId];
        if (shortAddr !== undefined || !account.author.shortAddress) {
          account.author = { ...account.author, shortAddress: shortAddr };
        }
      }
      accountsWithCalculatedProperties[accountId] = account;
    }
    return accountsWithCalculatedProperties;
  }, [
    accounts,
    accountsComments,
    accountsCommentsReplies,
    accountsDeletedNotifications,
    accountsShortAuthorAddresses,
  ]);
};

const emptyKarma = (): AccountKarma => ({
  replyUpvoteCount: 0,
  replyDownvoteCount: 0,
  replyScore: 0,
  postUpvoteCount: 0,
  postDownvoteCount: 0,
  postScore: 0,
  upvoteCount: 0,
  downvoteCount: 0,
  score: 0,
});

const addCommentKarma = (karma: AccountKarma, comment: AccountComment) => {
  const up = comment.upvoteCount || 0;
  const down = comment.downvoteCount || 0;
  if (comment.parentCid) {
    karma.replyUpvoteCount += up;
    karma.replyDownvoteCount += down;
    karma.replyScore += up - down;
  } else {
    karma.postUpvoteCount += up;
    karma.postDownvoteCount += down;
    karma.postScore += up - down;
  }
  karma.upvoteCount += up;
  karma.downvoteCount += down;
  karma.score += up - down;
};

const karmaByHistory = new WeakMap<
  AccountComments,
  {
    karma: AccountKarma;
    karmaByCommunity: Record<string, AccountKarma>;
  }
>();

const getAccountKarma = (accountComments?: AccountComments) => {
  const cached = accountComments && karmaByHistory.get(accountComments);
  if (cached) return cached;
  const karma = emptyKarma();
  const karmaByCommunity: Record<string, AccountKarma> = Object.create(null);
  for (const comment of accountComments ?? []) {
    addCommentKarma(karma, comment);
    const address = comment.communityAddress;
    if (typeof address === "string" && address) {
      addCommentKarma((karmaByCommunity[address] ??= emptyKarma()), comment);
    }
  }

  const result = { karma, karmaByCommunity };
  if (accountComments) karmaByHistory.set(accountComments, result);
  return result;
};

// Account results are mutable. Share the history scan, never another consumer's score objects.
const copyAccountKarma = (comments?: AccountComments) => {
  const scores = getAccountKarma(comments);
  const karmaByCommunity: Record<string, AccountKarma> = Object.create(null);
  for (const address in scores.karmaByCommunity) {
    karmaByCommunity[address] = { ...scores.karmaByCommunity[address] };
  }
  return { karma: { ...scores.karma }, karmaByCommunity };
};

const useAccountsAuthorShortAddresses = (accounts?: Accounts) => {
  const [shortAddresses, setShortAddresses] = useState<{ [accountId: string]: string }>({});
  useEffect(() => {
    (async () => {
      const newShortAddresses: { [accountId: string]: string } = {};
      let shouldUpdate = false;
      for (const accountId in accounts || {}) {
        const address: string | undefined = accounts?.[accountId]?.author?.address;
        if (!address) continue;
        newShortAddresses[accountId] = PkcJs.PKC.getShortAddress({ address });
        if (shortAddresses[accountId] !== newShortAddresses[accountId]) {
          shouldUpdate = true;
        }
      }
      if (shouldUpdate) {
        setShortAddresses(newShortAddresses);
      }
    })();
  }, [accounts]);
  return shortAddresses;
};
