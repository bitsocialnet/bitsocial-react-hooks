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
  AccountCommentReply,
} from "../../types";
import { useMemo, useState, useEffect } from "react";
import memoize from "../../lib/memoize";
import utils from "../../lib/utils";
import PkcJs from "../../lib/pkc-js";
import Logger from "@pkcprotocol/pkc-logger";
const log = Logger("bitsocial-react-hooks:accounts:hooks");

export const useCalculatedNotifications = (
  account?: Account,
  accountCommentsReplies?: AccountCommentsReplies,
  accountDeletedNotifications?: AccountDeletedNotifications,
) => {
  return useMemo(() => {
    if (!account || !accountCommentsReplies) {
      return [];
    }
    // get reply notifications only
    // TODO: at some point we should also add upvote notifications like 'your post has gotten 10 upvotes'
    return getReplyNotificationsFromAccountCommentsReplies(
      accountCommentsReplies,
      account?.blockedAddresses,
      account?.blockedCids,
      accountDeletedNotifications,
    );
  }, [
    accountCommentsReplies,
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

  return useMemo(() => {
    const accountsNotifications: AccountsNotifications = {};
    if (!accountsCommentsReplies) {
      return accountsNotifications;
    }
    for (const accountId in accountsCommentsReplies) {
      // get reply notifications only
      // TODO: at some point we should also add upvote notifications like 'your post has gotten 10 upvotes'
      accountsNotifications[accountId] = getReplyNotificationsFromAccountCommentsReplies(
        accountsCommentsReplies[accountId],
        accountsBlockedAddresses[accountId],
        accountsBlockedCids[accountId],
        accountsDeletedNotifications?.[accountId],
      );
    }
    return accountsNotifications;
  }, [
    accountsCommentsReplies,
    accountsBlockedAddresses,
    accountsBlockedCids,
    accountsDeletedNotifications,
  ]);
};

const getReplyNotificationsFromAccountCommentsReplies = (
  accountCommentsReplies: AccountCommentsReplies,
  accountBlockedAddresses?: { [address: string]: boolean },
  accountBlockedCids?: { [cid: string]: boolean },
  accountDeletedNotifications?: AccountDeletedNotifications,
) => {
  // get reply notifications
  const replyNotifications: AccountCommentReply[] = [];
  for (const replyCid in accountCommentsReplies) {
    const reply = accountCommentsReplies[replyCid];
    if (!reply || accountDeletedNotifications?.[reply.cid || replyCid]) {
      continue;
    }
    if (
      accountBlockedAddresses?.[reply.communityAddress] ||
      accountBlockedAddresses?.[reply.author?.address]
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
  return replyNotifications.sort((a, b) => b.timestamp - a.timestamp);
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
