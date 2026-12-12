import { authorIsBlocked } from "../../lib/author-identity";
import assert from "../../lib/assert";
import type {
  Account,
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
import utils from "../../lib/utils";
import PkcJs from "../../lib/pkc-js";
import Logger from "@pkcprotocol/pkc-logger";
import {
  getModerationNotificationKey,
  moderationNotificationTypes,
} from "../../stores/accounts/utils";
const log = Logger({ namespace: "bitsocial-react-hooks:accounts:hooks" });

export const useCalculatedNotifications = (
  account?: Account,
  accountCommentsReplies?: AccountCommentsReplies,
  accountDeletedNotifications?: AccountDeletedNotifications,
  accountComments?: AccountComments,
) => {
  const moderationNotifications = getModerationNotifications(accountComments);
  return useMemo(() => {
    if (!account || !accountCommentsReplies) {
      return [];
    }
    // TODO: at some point we should also add upvote notifications like 'your post has gotten 10 upvotes'
    return getNotifications(
      accountCommentsReplies,
      moderationNotifications,
      account?.blockedAddresses,
      account?.blockedCids,
      accountDeletedNotifications,
    );
  }, [
    accountCommentsReplies,
    moderationNotifications,
    account?.blockedAddresses,
    account?.blockedCids,
    accountDeletedNotifications,
  ]);
};

// accountsBlockedAddresses must be cached to prevent rerenders
// TODO: add accountsBlockedAddresses as an object in the store that can easily be === checked for equality
const getAccountsBlockedAddressesNoCache = (...args: any) => {
  const accountsBlockedAddresses: { [accountId: string]: { [address: string]: boolean } } = {};
  const separator = Math.ceil(args.length / 2);
  for (const [i] of args.entries()) {
    const accountId = args[i];
    const accountBlockedAddresses = args[i + separator];
    if (accountBlockedAddresses) {
      accountsBlockedAddresses[accountId] = accountBlockedAddresses;
    }
  }
  return accountsBlockedAddresses;
};
const getAccountsBlockedAddressesCached = memoize(getAccountsBlockedAddressesNoCache, { max: 100 });

// accountsBlockedCids must be cached to prevent rerenders
// TODO: add accountsBlockedCids as an object in the store that can easily be === checked for equality
const getAccountsBlockedCidsNoCache = (...args: any) => {
  const accountsBlockedCids: { [accountId: string]: { [cid: string]: boolean } } = {};
  const separator = Math.ceil(args.length / 2);
  for (const [i] of args.entries()) {
    const accountId = args[i];
    const accountBlockedCids = args[i + separator];
    if (accountBlockedCids) {
      accountsBlockedCids[accountId] = accountBlockedCids;
    }
  }
  return accountsBlockedCids;
};
const getAccountsBlockedCidsCached = memoize(getAccountsBlockedCidsNoCache, { max: 100 });

export const useCalculatedAccountsNotifications = (
  accounts?: Accounts,
  accountsCommentsReplies?: AccountsCommentsReplies,
  accountsDeletedNotifications?: AccountsDeletedNotifications,
  accountsComments?: AccountsComments,
) => {
  // accountsBlockedAddresses and accountsBlockedCids must be cached to prevent rerenders
  // TODO: add accountsBlockedAddresses and accountsBlockedCids as objects in the store that can easily be === checked for equality
  let accountsBlockedAddresses: any;
  let accountsBlockedCids: any;
  if (accounts && accountsCommentsReplies) {
    const accountIds = Object.keys(accountsCommentsReplies);
    const accountsBlockedAddressesArray = accountIds.map(
      (accountId) => accounts[accountId]?.blockedAddresses,
    );
    accountsBlockedAddresses = getAccountsBlockedAddressesCached(
      ...accountIds,
      ...accountsBlockedAddressesArray,
    );
    const accountsBlockedCidsArray = accountIds.map(
      (accountId) => accounts[accountId]?.blockedCids,
    );
    accountsBlockedCids = getAccountsBlockedCidsCached(...accountIds, ...accountsBlockedCidsArray);
  }
  // cached, so updates to the account's other comments keep the same arrays
  const accountsModerationNotifications: { [accountId: string]: Notification[] } = {};
  for (const accountId in accountsCommentsReplies) {
    accountsModerationNotifications[accountId] = getModerationNotifications(
      accountsComments?.[accountId],
    );
  }
  const accountsModerationNotificationsCached = getAccountsModerationNotificationsCached(
    ...Object.keys(accountsModerationNotifications),
    ...Object.values(accountsModerationNotifications),
  );

  return useMemo(() => {
    const accountsNotifications: AccountsNotifications = {};
    if (!accountsCommentsReplies) {
      return accountsNotifications;
    }
    for (const accountId in accountsCommentsReplies) {
      // TODO: at some point we should also add upvote notifications like 'your post has gotten 10 upvotes'
      accountsNotifications[accountId] = getNotifications(
        accountsCommentsReplies[accountId],
        accountsModerationNotificationsCached[accountId] || [],
        accountsBlockedAddresses[accountId],
        accountsBlockedCids[accountId],
        accountsDeletedNotifications?.[accountId],
      );
    }
    return accountsNotifications;
  }, [
    accountsCommentsReplies,
    accountsModerationNotificationsCached,
    accountsBlockedAddresses,
    accountsBlockedCids,
    accountsDeletedNotifications,
  ]);
};

// accountsModerationNotifications must be cached to prevent rerenders
const getAccountsModerationNotificationsNoCache = (...args: any) => {
  const accountsModerationNotifications: { [accountId: string]: Notification[] } = {};
  const separator = Math.ceil(args.length / 2);
  for (let i = 0; i < separator; i++) {
    accountsModerationNotifications[args[i]] = args[i + separator];
  }
  return accountsModerationNotifications;
};
const getAccountsModerationNotificationsCached = memoize(
  getAccountsModerationNotificationsNoCache,
  { max: 100 },
);

const getNotifications = (
  accountCommentsReplies: AccountCommentsReplies,
  moderationNotifications: Notification[],
  accountBlockedAddresses?: { [address: string]: boolean },
  accountBlockedCids?: { [cid: string]: boolean },
  accountDeletedNotifications?: AccountDeletedNotifications,
) => {
  const notifications = getReplyNotificationsFromAccountCommentsReplies(
    accountCommentsReplies,
    accountBlockedAddresses,
    accountBlockedCids,
    accountDeletedNotifications,
  );
  for (const moderationNotification of moderationNotifications) {
    if (
      accountDeletedNotifications?.[
        getModerationNotificationKey(
          moderationNotification.type as ModerationNotificationType,
          moderationNotification.cid,
        )
      ] ||
      accountBlockedAddresses?.[moderationNotification.communityAddress] ||
      accountBlockedCids?.[moderationNotification.cid] ||
      accountBlockedCids?.[moderationNotification.postCid]
    ) {
      continue;
    }
    notifications.push(moderationNotification);
  }
  return notifications.sort((a, b) => b.timestamp - a.timestamp);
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

// the account's other comments change on every vote or reply update, so the previous array is kept
// while it has the same notification objects, which keeps the notifications array stable
const previousModerationNotifications = new Map<string, Notification[]>();
const emptyModerationNotifications: Notification[] = [];
const getModerationNotifications = (accountComments?: AccountComments): Notification[] => {
  const moderationNotifications: Notification[] = [];
  let accountId = "";
  for (const accountComment of accountComments || []) {
    if (!accountComment?.moderationNotifications || !accountComment.cid) {
      continue;
    }
    accountId = accountComment.accountId ?? accountId;
    moderationNotifications.push(...getAccountCommentModerationNotifications(accountComment));
  }
  if (moderationNotifications.length === 0) {
    return emptyModerationNotifications;
  }
  const previous = previousModerationNotifications.get(accountId);
  if (
    previous?.length === moderationNotifications.length &&
    previous.every(
      (moderationNotification, i) => moderationNotification === moderationNotifications[i],
    )
  ) {
    return previous;
  }
  previousModerationNotifications.set(accountId, moderationNotifications);
  return moderationNotifications;
};

const getReplyNotificationsFromAccountCommentsReplies = (
  accountCommentsReplies: AccountCommentsReplies,
  accountBlockedAddresses?: { [address: string]: boolean },
  accountBlockedCids?: { [cid: string]: boolean },
  accountDeletedNotifications?: AccountDeletedNotifications,
) => {
  // get reply notifications
  const replyNotifications: Notification[] = [];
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
    replyNotifications.push({ ...reply, type: "reply" });
  }
  return replyNotifications;
};

// add calculated properties to accounts, like karma and unreadNotificationCount
const useAccountCalculatedProperties = (
  account?: Account,
  accountComments?: AccountComments,
  accountCommentsReplies?: AccountCommentsReplies,
  accountDeletedNotifications?: AccountDeletedNotifications,
) => {
  const notifications = useCalculatedNotifications(
    account,
    accountCommentsReplies,
    accountDeletedNotifications,
    accountComments,
  );
  return useMemo(() => {
    return getAccountCalculatedProperties(accountComments, notifications);
  }, [accountComments, notifications]);
};

export const useAccountWithCalculatedProperties = (
  account?: Accounts,
  accountComments?: AccountComments,
  accountCommentsReplies?: AccountCommentsReplies,
  accountDeletedNotifications?: AccountDeletedNotifications,
) => {
  const accountCalculatedProperties = useAccountCalculatedProperties(
    account,
    accountComments,
    accountCommentsReplies,
    accountDeletedNotifications,
  );
  const shortAddress =
    account?.author?.address && PkcJs.PKC.getShortAddress({ address: account?.author?.address });
  return useMemo(() => {
    if (!account) {
      return;
    }

    if (shortAddress) {
      account = { ...account, author: { ...account.author, shortAddress } };
    }

    return { ...account, ...accountCalculatedProperties };
  }, [account, accountCalculatedProperties, shortAddress]);
};

// add calculated properties to accounts, like karma and unreadNotificationCount
export const useAccountsWithCalculatedProperties = (
  accounts?: Accounts,
  accountsComments?: AccountsComments,
  accountsCommentsReplies?: AccountsCommentsReplies,
  accountsDeletedNotifications?: AccountsDeletedNotifications,
) => {
  const accountsNotifications = useCalculatedAccountsNotifications(
    accounts,
    accountsCommentsReplies,
    accountsDeletedNotifications,
    accountsComments,
  );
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
      // must cache getAccountCalculatedProperties() or it recalculates every account, instead of only the one changed
      const accountCalculatedProperties = getAccountCalculatedProperties(
        accountsComments[accountId],
        accountsNotifications[accountId],
      );
      const account = { ...accounts[accountId], ...accountCalculatedProperties };
      if (account.author) {
        const shortAddr = accountsShortAuthorAddresses[accountId];
        if (shortAddr !== undefined || !account.author.shortAddress) {
          account.author = { ...account.author, shortAddress: shortAddr };
        }
      }
      accountsWithCalculatedProperties[accountId] = account;
    }
    return accountsWithCalculatedProperties;
  }, [accounts, accountsComments, accountsNotifications, accountsShortAuthorAddresses]);
};

const getAccountCalculatedPropertiesNoCache = (
  accountComments?: AccountComments,
  notifications?: Notification[],
) => {
  const accountCalculatedProperties: any = {};

  // add karma
  const karma = {
    replyUpvoteCount: 0,
    replyDownvoteCount: 0,
    replyScore: 0,
    postUpvoteCount: 0,
    postDownvoteCount: 0,
    postScore: 0,
    upvoteCount: 0,
    downvoteCount: 0,
    score: 0,
  };
  const comments = accountComments ?? [];
  for (const comment of comments) {
    if (comment.parentCid && comment.upvoteCount) {
      karma.replyUpvoteCount += comment.upvoteCount;
    }
    if (comment.parentCid && comment.downvoteCount) {
      karma.replyDownvoteCount += comment.downvoteCount;
    }
    if (!comment.parentCid && comment.upvoteCount) {
      karma.postUpvoteCount += comment.upvoteCount;
    }
    if (!comment.parentCid && comment.downvoteCount) {
      karma.postDownvoteCount += comment.downvoteCount;
    }
  }
  karma.replyScore = karma.replyUpvoteCount - karma.replyDownvoteCount;
  karma.postScore = karma.postUpvoteCount - karma.postDownvoteCount;
  karma.upvoteCount = karma.replyUpvoteCount + karma.postUpvoteCount;
  karma.downvoteCount = karma.replyDownvoteCount + karma.postDownvoteCount;
  karma.score = karma.upvoteCount - karma.downvoteCount;
  accountCalculatedProperties.karma = karma;

  // add unreadNotificationCount
  let unreadNotificationCount = 0;
  const notifs = notifications ?? [];
  for (const notification of notifs) {
    if (!notification.markedAsRead) {
      unreadNotificationCount++;
    }
  }
  accountCalculatedProperties.unreadNotificationCount = unreadNotificationCount;

  return accountCalculatedProperties;
};
const getAccountCalculatedProperties = memoize(getAccountCalculatedPropertiesNoCache, { max: 100 });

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
