import { isClientRetired, retainClient } from "../../stores/accounts/client-lifecycle";
import { getLogErrorCode } from "../../lib/log-tags";
import { useCallback, useMemo, useState, useEffect } from "react";
import isEqual from "../../lib/is-equal";
import useAccountsStore from "../../stores/accounts";
import useCommunitiesStore from "../../stores/communities";
import Logger from "@pkcprotocol/pkc-logger";
const log = Logger({ namespace: "bitsocial-react-hooks:accounts:hooks" });
import assert from "../../lib/assert";
import { useListCommunities, useCommunities } from "../communities";
import type {
  AccountComment,
  AccountComments,
  Account,
  Accounts,
  AccountVote,
  AccountsComments,
  AccountsCommentsReplies,
  UseAccountCommunitiesOptions,
  UseAccountCommunitiesResult,
  UseAccountVoteOptions,
  UseAccountVoteResult,
  UseAccountVotesOptions,
  UseAccountVotesResult,
  UseAccountCommentsOptions,
  UseAccountCommentsResult,
  UseAccountCommentOptions,
  UseAccountCommentResult,
  UseIsAccountCommentOptions,
  Comment,
  ModerationNotificationType,
  NotificationTarget,
  UseNotificationsOptions,
  UseNotificationsResult,
  UseAccountEditsOptions,
  UseAccountEditsResult,
  UseEditedCommentOptions,
  UseEditedCommentResult,
  UseAccountOptions,
  UseAccountResult,
  UsePubsubSubscribeOptions,
  UsePubsubSubscribeResult,
} from "../../types";
import {
  useAccountsWithCalculatedProperties,
  useAccountWithCalculatedProperties,
  useCalculatedNotifications,
} from "./utils";
import {
  COMMENT_MODERATION_AUTHOR_SUMMARY_KEY,
  getAccountEditPropertySummary,
  addShortCommunityAddressToAccountPublication,
  isModerationNotificationType,
} from "../../stores/accounts/utils";
import { addCommentModeration } from "../../lib/utils/comment-moderation";
import { isCommentBySigner, useSignerKeyStore } from "../../lib/comment-signer";
import useInterval from "../utils/use-interval";
import PkcJs from "../../lib/pkc-js";

const getCommentEditPropertyValue = (comment: any, propertyName: string) => {
  if (propertyName !== COMMENT_MODERATION_AUTHOR_SUMMARY_KEY) {
    return comment?.[propertyName];
  }

  const commentModeration = comment?.commentModeration;
  if (
    commentModeration &&
    typeof commentModeration === "object" &&
    Object.prototype.hasOwnProperty.call(commentModeration, "author")
  ) {
    return commentModeration.author;
  }

  return comment?.author?.community?.banExpiresAt !== undefined
    ? { banExpiresAt: comment.author.community.banExpiresAt }
    : undefined;
};

// A commentModeration.author.banExpiresAt of 0 only removes the ban mark (authorBanExpiresAt) from the comment it
// is published on (pkc-js 0.0.158+), so it is applied once that comment has no mark
const isCommentEditPropertyApplied = (comment: any, propertyName: string, value: any) =>
  propertyName === COMMENT_MODERATION_AUTHOR_SUMMARY_KEY && value?.banExpiresAt === 0
    ? comment?.authorBanExpiresAt === undefined
    : isEqual(getCommentEditPropertyValue(comment, propertyName), value);

const applyEditedCommentProperty = (comment: any, propertyName: string, value: any) => {
  if (propertyName !== COMMENT_MODERATION_AUTHOR_SUMMARY_KEY) {
    comment[propertyName] = value;
    return;
  }

  comment.commentModeration = comment.commentModeration ? { ...comment.commentModeration } : {};
  if (value === undefined) {
    delete comment.commentModeration.author;
  } else {
    comment.commentModeration.author = value;
  }

  // 0 removes this comment's ban mark and leaves the author's ban as it is
  if (value?.banExpiresAt === 0) {
    delete comment.authorBanExpiresAt;
    return;
  }

  comment.author = comment.author ? { ...comment.author } : {};
  comment.author.community = comment.author.community ? { ...comment.author.community } : {};
  if (value?.banExpiresAt === undefined) {
    delete comment.author.community.banExpiresAt;
  } else {
    comment.author.community.banExpiresAt = value.banExpiresAt;
  }

  // pkc-js marks the comment a ban was published on with authorBanExpiresAt, and keeps the mark after an unban
  if (typeof value?.banExpiresAt === "number" && value.banExpiresAt > 0) {
    comment.authorBanExpiresAt = value.banExpiresAt;
  }
};

/**
 * @param accountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, return
 * the active account id.
 */
export function useAccountId(accountName?: string) {
  const accountId = useAccountsStore((state) => state.accountNamesToAccountIds[accountName || ""]);
  // don't consider active account if account name is defined
  const activeAccountId = useAccountsStore((state) => !accountName && state.activeAccountId);
  const accountIdToUse = accountName ? accountId : activeAccountId;
  return accountIdToUse;
}

/**
 * @param accountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, return
 * the active account.
 */
export function useAccount(options?: UseAccountOptions): UseAccountResult {
  assert(
    !options || typeof options === "object",
    `useAccount options argument '${options}' not an object`,
  );
  const { accountName } = options || {};
  // get state
  const accountId = useAccountId(accountName);
  const accountStore = useAccountsStore((state) => state.accounts[accountId || ""]);
  const accountComments = useAccountsStore((state) => state.accountsComments[accountId || ""]);
  const accountCommentsReplies = useAccountsStore(
    (state) => state.accountsCommentsReplies[accountId || ""],
  );
  const accountDeletedNotifications = useAccountsStore(
    (state) => state.accountsDeletedNotifications[accountId || ""],
  );
  const account = useAccountWithCalculatedProperties(
    accountStore,
    accountComments,
    accountCommentsReplies,
    accountDeletedNotifications,
  );
  log("useAccount", { accountId, accountName });
  return account;
}

/**
 * Return all accounts in the order of `accountsStore.accountIds`. To reorder, use `accountsActions.setAccountsOrder(accountNames)`.
 */
export function useAccounts() {
  const accountIds = useAccountsStore((state) => state.accountIds);
  const accountsStore = useAccountsStore((state) => state.accounts);
  const accountsComments = useAccountsStore((state) => state.accountsComments);
  const accountsCommentsReplies = useAccountsStore((state) => state.accountsCommentsReplies);
  const accountsDeletedNotifications = useAccountsStore(
    (state) => state.accountsDeletedNotifications,
  );
  const accounts = useAccountsWithCalculatedProperties(
    accountsStore,
    accountsComments,
    accountsCommentsReplies,
    accountsDeletedNotifications,
  );
  const accountsArray: Account[] = useMemo(() => {
    const accountsArray = [];
    if (accountIds?.length && accounts) {
      for (const accountId of accountIds) {
        accountsArray.push(accounts[accountId]);
      }
    }
    return accountsArray;
  }, [accounts, accountIds]);

  log("useAccounts", { accountIds });

  const state = accountsArray?.length ? "succeeded" : "initializing";

  return useMemo(
    () => ({
      accounts: accountsArray,
      state,
      error: undefined,
      errors: [],
    }),
    [accountsArray, state],
  );
}

/**
 * Returns all communities where the account is a creator or moderator
 */
export function useAccountCommunities(
  options?: UseAccountCommunitiesOptions,
): UseAccountCommunitiesResult {
  assert(
    !options || typeof options === "object",
    `useAccountCommunities options argument '${options}' not an object`,
  );
  const opts = options ?? {};
  const { accountName, onlyIfCached } = opts;
  const accountId = useAccountId(accountName);
  const accountIdKey = accountId || "";
  const accountsStoreAccountCommunities = useAccountsStore(
    (state) => state.accounts[accountIdKey]?.communities,
  );

  const ownerCommunityAddresses = useListCommunities(accountName);
  const uniqueCommunityAddresses = useMemo(
    () =>
      [
        ...new Set([
          ...ownerCommunityAddresses,
          ...Object.keys(accountsStoreAccountCommunities || {}),
        ]),
      ].sort(),
    [accountsStoreAccountCommunities, ownerCommunityAddresses],
  );

  // fetch all community data
  const {
    communities: communitiesArray,
    state: communitiesState,
    error: communitiesError,
    errors: communitiesErrors,
  } = useCommunities({
    communities: uniqueCommunityAddresses.map((communityAddress) => ({ name: communityAddress })),
    accountName,
    onlyIfCached,
  });
  const communityFetchErrors = useCommunitiesStore((state: any) =>
    uniqueCommunityAddresses.flatMap((communityAddress) => state.errors[communityAddress] || []),
  );
  const accountCommunities = useMemo(() => {
    const ownerAddresses = new Set(ownerCommunityAddresses);
    return Object.fromEntries(
      uniqueCommunityAddresses.map((address, i) => [
        address,
        {
          ...communitiesArray[i],
          ...accountsStoreAccountCommunities?.[address],
          ...(ownerAddresses.has(address) ? { role: { role: "owner" } } : {}),
          address,
        },
      ]),
    );
  }, [
    accountsStoreAccountCommunities,
    ownerCommunityAddresses,
    communitiesArray,
    uniqueCommunityAddresses,
  ]);

  if (accountId) {
    log("useAccountCommunities", { communityCount: Object.keys(accountCommunities).length });
  }

  const pendingAccountCommunities = Object.values(accountCommunities).some(
    (community: any) => community?.address && !community?.updatedAt,
  );
  const errors = communityFetchErrors.length ? communityFetchErrors : communitiesErrors;
  const error = communitiesError || errors[errors.length - 1];
  const state = !accountId
    ? "initializing"
    : error
      ? "failed"
      : pendingAccountCommunities
        ? "fetching-ipns"
        : communitiesState;

  return useMemo(
    () => ({
      accountCommunities,
      state,
      error,
      errors,
    }),
    [accountCommunities, state, error, errors],
  );
}

const EMPTY_NOTIFICATION_ERRORS: Error[] = [];

// Passing markAsRead directly as an event handler (e.g. `<button onClick={markAsRead}>`)
// delivers a DOM Event (possibly from another realm/iframe) or React SyntheticEvent.
// Treat those like a zero-argument mark-all call.
const isUiEvent = (value: unknown): boolean => {
  if (!value || typeof value !== "object") {
    return false;
  }
  if (typeof Event !== "undefined" && value instanceof Event) {
    return true;
  }
  const candidate = value as Record<string, unknown>;
  // Cross-realm native DOM Event (e.g. click inside a same-origin iframe)
  if (
    /^\[object .*Event\]$/.test(Object.prototype.toString.call(value)) &&
    typeof candidate.preventDefault === "function" &&
    typeof candidate.type === "string" &&
    typeof candidate.isTrusted === "boolean"
  ) {
    return true;
  }
  if (typeof candidate.cid === "string") {
    return false;
  }
  return (
    typeof candidate.preventDefault === "function" &&
    typeof candidate.stopPropagation === "function" &&
    typeof candidate.isDefaultPrevented === "function" &&
    typeof candidate.isPropagationStopped === "function" &&
    typeof candidate.nativeEvent === "object" &&
    candidate.nativeEvent !== null
  );
};

// a notification cid string is a reply notification's cid, a moderation notification must be
// passed as the notification object because it has the cid of the account's own comment
const assertNotificationTarget = (
  notification: unknown,
  actionName: string,
): { notificationCid: string; notificationType?: ModerationNotificationType } => {
  if (typeof notification === "string") {
    assert(
      notification.length > 0,
      `useNotifications.${actionName} notification argument is an empty string`,
    );
    return { notificationCid: notification };
  }
  if (
    notification &&
    typeof notification === "object" &&
    typeof (notification as { cid?: unknown }).cid === "string" &&
    (notification as { cid: string }).cid.length > 0
  ) {
    const { cid, type } = notification as { cid: string; type?: unknown };
    return isModerationNotificationType(type)
      ? { notificationCid: cid, notificationType: type }
      : { notificationCid: cid };
  }
  throw Error(
    `useNotifications.${actionName} invalid notification argument '${notification}', expected a notification object with a cid or a notification cid string`,
  );
};

/**
 * Returns an account's notifications in an array along with actions to mark notifications read or
 * unread and remove them locally from the account's inbox. Unread notifications have
 * `markedAsRead: false`. Each notification has a `type`: 'reply' (the reply comment), or
 * 'commentApproved', 'commentDisapproved' or 'commentRemoved' when mods review one of the account's
 * comments (the account comment is in `comment`, the mod's reason in `reason`).
 *
 * @param accountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, return
 * the active account's notifications.
 */
export function useNotifications(options?: UseNotificationsOptions): UseNotificationsResult {
  assert(
    !options || typeof options === "object",
    `useNotifications options argument '${options}' not an object`,
  );
  const { accountName, onError } = options || {};
  // get state
  const accountId = useAccountId(accountName);
  const account = useAccountsStore((state) => state.accounts[accountId || ""]);
  const accountCommentsReplies = useAccountsStore(
    (state) => state.accountsCommentsReplies[accountId || ""],
  );
  const accountDeletedNotifications = useAccountsStore(
    (state) => state.accountsDeletedNotifications[accountId || ""],
  );
  const accountComments = useAccountsStore((state) => state.accountsComments[accountId || ""]);
  const accountsActionsInternal = useAccountsStore((state) => state.accountsActionsInternal);
  const notifications = useCalculatedNotifications(
    account,
    accountCommentsReplies,
    accountDeletedNotifications,
    accountComments,
  );
  const errorAccountKey = accountId ? `id:${accountId}` : `name:${accountName || ""}`;
  const [errorsByAccountKey, setErrorsByAccountKey] = useState<Record<string, Error[]>>({});
  const errors = errorsByAccountKey[errorAccountKey] || EMPTY_NOTIFICATION_ERRORS;

  const recordError = useCallback((targetAccountKey: string, error: Error) => {
    setErrorsByAccountKey((current) => ({
      ...current,
      [targetAccountKey]: [...(current[targetAccountKey] || []), error],
    }));
  }, []);

  const markAsRead = useCallback(
    async (notification?: NotificationTarget) => {
      const actionAccountKey = errorAccountKey;
      try {
        if (!account) {
          throw Error("useNotifications cannot mark as read accounts not initalized yet");
        }
        if (notification === undefined || isUiEvent(notification)) {
          await accountsActionsInternal.markNotificationsAsRead(account);
        } else {
          const { notificationCid, notificationType } = assertNotificationTarget(
            notification,
            "markAsRead",
          );
          await accountsActionsInternal.markNotificationAsRead(
            account,
            notificationCid,
            notificationType,
          );
        }
      } catch (e: any) {
        recordError(actionAccountKey, e);
        onError?.(e);
      }
    },
    [account, accountsActionsInternal, errorAccountKey, onError, recordError],
  );

  const markAsUnread = useCallback(
    async (notification: NotificationTarget) => {
      const actionAccountKey = errorAccountKey;
      try {
        if (!account) {
          throw Error("useNotifications cannot mark as unread, account not initialized yet");
        }
        const { notificationCid, notificationType } = assertNotificationTarget(
          notification,
          "markAsUnread",
        );
        await accountsActionsInternal.markNotificationAsUnread(
          account,
          notificationCid,
          notificationType,
        );
      } catch (e: any) {
        recordError(actionAccountKey, e);
        onError?.(e);
      }
    },
    [account, accountsActionsInternal, errorAccountKey, onError, recordError],
  );

  const deleteNotification = useCallback(
    async (notification: NotificationTarget) => {
      const actionAccountKey = errorAccountKey;
      try {
        if (!account) {
          throw Error("useNotifications cannot delete notification, account not initialized yet");
        }
        const { notificationCid, notificationType } = assertNotificationTarget(
          notification,
          "deleteNotification",
        );
        await accountsActionsInternal.deleteNotification(
          account,
          notificationCid,
          notificationType,
        );
      } catch (e: any) {
        recordError(actionAccountKey, e);
        onError?.(e);
      }
    },
    [account, accountsActionsInternal, errorAccountKey, onError, recordError],
  );

  const deleteAllNotifications = useCallback(async () => {
    const actionAccountKey = errorAccountKey;
    try {
      if (!account) {
        throw Error(
          "useNotifications cannot delete all notifications, account not initialized yet",
        );
      }
      await accountsActionsInternal.deleteAllNotifications(account);
    } catch (e: any) {
      recordError(actionAccountKey, e);
      onError?.(e);
    }
  }, [account, accountsActionsInternal, errorAccountKey, onError, recordError]);

  if (account) {
    log("useNotifications", { notificationCount: notifications.length });
  }

  const state = accountId ? "succeeded" : "initializing";

  return useMemo(
    () => ({
      notifications,
      markAsRead,
      markAsUnread,
      deleteNotification,
      deleteAllNotifications,
      state,
      error: errors[errors.length - 1],
      errors,
    }),
    [
      notifications,
      markAsRead,
      markAsUnread,
      deleteNotification,
      deleteAllNotifications,
      state,
      errors,
    ],
  );
}

// a pending comment or edit that nothing resolved within this time is considered failed
const pendingExpirySeconds = 60 * 20;

/** Calls onTime once Date.now() reaches time (in seconds), for states derived from the clock. */
const useTimeoutAt = (time: number | undefined, onTime: () => void) => {
  useEffect(() => {
    if (time === undefined) return;
    const timeout = setTimeout(onTime, Math.max(time * 1000 - Date.now(), 0));
    return () => clearTimeout(timeout);
  }, [time]);
};

const getAccountCommentsStates = (accountComments: AccountComment[]) => {
  // Without a cid, the account comment is still a local pending publish. It failed once its
  // publication stopped with `publishingState === "failed"`, or stopped without succeeding after a
  // publish error. pkc-js also emits errors it recovers from, while the publication keeps
  // publishing, so a recorded error alone does not make it failed. A final error that pkc-js left
  // publishing, like a rejected publish(), is recorded with state "stopped". A succeeded comment
  // normally has no cid only until its cid is saved. A duplicate-only replay verdict confirms
  // acceptance even when the community returned no cid.
  const now = Math.round(Date.now() / 1000);
  const expiryTime = now - pendingExpirySeconds;

  const states: string[] = [];
  for (const accountComment of accountComments) {
    let state = "succeeded";
    if (!accountComment.cid) {
      const ac = accountComment as AccountComment & {
        error?: Error;
        errors?: Error[];
        publishingState?: string;
        state?: string;
      };
      const hasPublishError =
        ac.error != null || (Array.isArray(ac.errors) && ac.errors.length > 0);
      const resolvedPublishFailed =
        ac.state === "stopped" &&
        (ac.publishingState === "failed" ||
          (hasPublishError && ac.publishingState !== "succeeded"));

      if (ac.publishingState === "already-published") {
        state = "succeeded";
      } else if (ac.publishingState === "unconfirmed") {
        state = "unconfirmed";
      } else if (resolvedPublishFailed) {
        state = "failed";
      } else if (accountComment.timestamp > expiryTime) {
        state = "pending";
      } else {
        state = "failed";
      }
    }
    states.push(state);
  }

  return states;
};

export const haveAccountCommentStatesChanged = (nextStates: string[], previousStates: string[]) =>
  nextStates.toString() !== previousStates.toString();

const getAccountHistorySortType = (
  sortType?: "new" | "old",
  order?: "asc" | "desc",
): "new" | "old" => {
  if (sortType === "new" || sortType === "old") {
    return sortType;
  }
  return order === "desc" ? "new" : "old";
};

const getAccountCommentWithAccountAuthor = (
  accountComment: AccountComment,
  account?: Account,
  accountId?: string,
): AccountComment => {
  const accountAuthor = account?.author;
  if (
    !accountId ||
    accountComment.accountId !== accountId ||
    !accountAuthor?.address ||
    accountComment.author?.address ||
    // a pseudonymous community published the comment under an alias, never the account identity
    accountComment.pseudonymityMode
  ) {
    return accountComment;
  }

  const accountShortAddress =
    accountAuthor.shortAddress || PkcJs.PKC.getShortAddress({ address: accountAuthor.address });

  return {
    ...accountComment,
    author: {
      ...accountAuthor,
      ...accountComment.author,
      address: accountAuthor.address,
      ...(accountShortAddress ? { shortAddress: accountShortAddress } : {}),
    },
  };
};

export function useAccountComments(options?: UseAccountCommentsOptions): UseAccountCommentsResult {
  assert(
    !options || typeof options === "object",
    `useAccountComments options argument '${options}' not an object`,
  );
  const {
    accountName,
    filter,
    commentCid,
    commentIndices,
    communityAddress,
    parentCid,
    newerThan,
    page,
    pageSize,
    sortType,
    order,
  } = options || {};
  assert(
    !filter || typeof filter === "function",
    `useAccountComments options.filter argument '${filter}' not an function`,
  );
  const accountId = useAccountId(accountName);
  const accountCommentsIndexes = useAccountsStore(
    (state) => state.accountsCommentsIndexes[accountId || ""],
  );
  const commentCidToAccountComment = useAccountsStore(
    (state) => state.commentCidsToAccountsComments[commentCid || ""],
  );
  const account = useAccountsStore((state) => state.accounts[accountId || ""]);
  const accountComments = useAccountsStore((state) => state.accountsComments[accountId || ""]);
  const [accountCommentStates, setAccountCommentStates] = useState<string[]>([]);
  const accountHistorySortType = getAccountHistorySortType(sortType, order);

  const filteredAccountComments = useMemo(() => {
    if (!accountComments) {
      return [];
    }

    let scopedAccountComments = accountComments;
    if (Array.isArray(commentIndices) && commentIndices.length > 0) {
      const normalizedCommentIndices = commentIndices
        .map((commentIndex) => Number(commentIndex))
        .filter((commentIndex) => Number.isInteger(commentIndex) && commentIndex >= 0);
      scopedAccountComments = normalizedCommentIndices
        .map((commentIndex) => accountComments[commentIndex])
        .filter(Boolean);
    } else if (commentCid) {
      const mappedIndex =
        commentCidToAccountComment?.accountId === accountId
          ? commentCidToAccountComment.accountCommentIndex
          : undefined;
      scopedAccountComments =
        typeof mappedIndex === "number" ? [accountComments[mappedIndex]].filter(Boolean) : [];
    } else if (parentCid) {
      const parentIndexes = accountCommentsIndexes?.byParentCid?.[parentCid];
      scopedAccountComments = parentIndexes?.length
        ? parentIndexes.map((index) => accountComments[index]).filter(Boolean)
        : accountComments.filter((accountComment) => accountComment.parentCid === parentCid);
    } else if (communityAddress) {
      const communityIndexes = accountCommentsIndexes?.byCommunityAddress?.[communityAddress];
      scopedAccountComments = communityIndexes?.length
        ? communityIndexes.map((index) => accountComments[index]).filter(Boolean)
        : accountComments.filter(
            (accountComment) => accountComment.communityAddress === communityAddress,
          );
    }

    if (typeof newerThan === "number") {
      const newerThanTimestamp =
        newerThan === Infinity ? 0 : Math.floor(Date.now() / 1000) - newerThan;
      scopedAccountComments = scopedAccountComments.filter(
        (accountComment) => accountComment.timestamp > newerThanTimestamp,
      );
    }
    if (filter) {
      scopedAccountComments = scopedAccountComments.filter(filter);
    }
    // comments merged from a backup of the account are appended after newer ones, so the history
    // is ordered by time; the sort is stable, so comments with the same timestamp keep their order
    if (!(Array.isArray(commentIndices) && commentIndices.length > 0)) {
      scopedAccountComments = [...scopedAccountComments].sort(
        (a, b) => (a.timestamp || 0) - (b.timestamp || 0),
      );
    }
    if (accountHistorySortType === "new") {
      scopedAccountComments = [...scopedAccountComments].reverse();
    }
    if (typeof pageSize === "number" && pageSize > 0) {
      const pageNumber = Math.max(page || 0, 0);
      const startIndex = pageNumber * pageSize;
      return scopedAccountComments.slice(startIndex, startIndex + pageSize);
    }
    return scopedAccountComments;
  }, [
    accountComments,
    accountCommentsIndexes,
    accountId,
    commentCid,
    commentIndices,
    commentCidToAccountComment,
    communityAddress,
    filter,
    newerThan,
    accountHistorySortType,
    page,
    pageSize,
    parentCid,
  ]);

  // Recheck periodically so the 20-minute “stale pending → failed” transition updates without other store events
  const delay = 60_000;
  const immediate = false;
  useInterval(
    () => {
      const states = getAccountCommentsStates(filteredAccountComments);
      if (haveAccountCommentStatesChanged(states, accountCommentStates)) {
        setAccountCommentStates(states);
      }
    },
    delay,
    immediate,
  );

  const filteredAccountCommentsWithStates = useMemo(() => {
    const states = getAccountCommentsStates(filteredAccountComments);
    return filteredAccountComments.map((comment, i) => ({
      ...getAccountCommentWithAccountAuthor(comment, account, accountId || undefined),
      state: states[i],
    }));
  }, [filteredAccountComments, accountCommentStates, account, accountId]);

  if (options) {
    log("useAccountComments", {
      accountId,
      commentCid,
      communityAddress,
      parentCid,
      page,
      pageSize,
      resultCount: filteredAccountCommentsWithStates.length,
    });
  }

  const state = accountId ? "succeeded" : "initializing";

  return useMemo(
    () => ({
      accountComments: filteredAccountCommentsWithStates,
      state,
      error: undefined,
      errors: [],
    }),
    [filteredAccountCommentsWithStates, state],
  );
}

/**
 * Returns an account's single comment, e.g. a pending comment they published.
 */
export function useAccountComment(options?: UseAccountCommentOptions): UseAccountCommentResult {
  assert(
    !options || typeof options === "object",
    `useAccountComment options argument '${options}' not an object`,
  );
  const opts = options ?? {};
  const { commentIndex, commentCid, accountName } = opts;
  const accountId = useAccountId(accountName);
  const commentCidToAccountComment = useAccountsStore(
    (state) => state.commentCidsToAccountsComments[commentCid || ""],
  );
  const account = useAccountsStore((state) => state.accounts[accountId || ""]);
  const accountComments = useAccountsStore((state) => state.accountsComments[accountId || ""]);
  const normalizedCommentIndex = commentIndex === undefined ? undefined : Number(commentIndex);
  const resolvedCommentIndex =
    typeof normalizedCommentIndex === "number" &&
    Number.isInteger(normalizedCommentIndex) &&
    normalizedCommentIndex >= 0
      ? normalizedCommentIndex
      : commentCidToAccountComment && commentCidToAccountComment.accountId === accountId
        ? commentCidToAccountComment.accountCommentIndex
        : undefined;
  const storedAccountComment = useMemo(() => {
    if (typeof resolvedCommentIndex !== "number") {
      return undefined;
    }
    return accountComments?.[resolvedCommentIndex];
  }, [accountComments, resolvedCommentIndex]);
  const state = storedAccountComment
    ? getAccountCommentsStates([storedAccountComment])[0]
    : "initializing";
  // rerender when a pending comment expires, even if no store update rerenders the hook
  const [, setPendingExpiryRerenders] = useState(0);
  useTimeoutAt(
    state === "pending" ? storedAccountComment!.timestamp + pendingExpirySeconds : undefined,
    () => setPendingExpiryRerenders((rerenders) => rerenders + 1),
  );

  return useMemo(() => {
    const accountComment = (
      storedAccountComment
        ? getAccountCommentWithAccountAuthor(storedAccountComment, account, accountId || undefined)
        : {}
    ) as Partial<AccountComment> & {
      error?: Error;
      errors?: Error[];
    };
    return {
      ...accountComment,
      state,
      error: accountComment.error,
      errors: accountComment.errors || [],
    } as UseAccountCommentResult;
  }, [storedAccountComment, account, accountId, state]);
}

type AccountsStoreState = ReturnType<typeof useAccountsStore.getState>;

// A pending account comment has no cid yet, only its index in the account's history. For a cid,
// commentCidsToAccountsComments names only the last account holding the comment, so the history
// is scanned only when another account holds the same cid, e.g. a backup imported next to the
// account it was exported from. A cid nobody holds costs one lookup.
const isInAccountComments = (
  state: AccountsStoreState,
  accountId: string | undefined,
  comment: Comment | undefined,
) => {
  if (!accountId || !comment) {
    return false;
  }
  const commentCid = comment.cid;
  if (typeof commentCid !== "string") {
    return (
      typeof comment.index === "number" &&
      comment.accountId === accountId &&
      state.accountsComments[accountId]?.[comment.index]?.accountId === accountId
    );
  }
  const mapping = state.commentCidsToAccountsComments[commentCid];
  if (!mapping) {
    return false;
  }
  return (
    mapping.accountId === accountId ||
    (state.accountsComments[accountId] || []).some(
      (accountComment) => accountComment?.cid === commentCid,
    )
  );
};

/**
 * A comment belongs to the account if it appears in its local history (including pending comments)
 * or bears its signing key. A community that re-signs a comment under an alias replaces the
 * account's signature, so recognizing that comment requires the account's history.
 * Defaults to the active account. Use this outside React to check the replies in a thread.
 *
 * Pass comments loaded through the hooks or pkc-js. Verify comments from other sources with
 * validateComment first.
 *
 * Older backups missing signer.publicKey require a lazy Ed25519 lookup. A signature match returns
 * false until the lookup loads. useIsAccountComment rerenders when it is ready.
 */
export function isAccountComment(
  comment: Comment | undefined,
  options?: Pick<UseIsAccountCommentOptions, "accountName">,
): boolean {
  const state = useAccountsStore.getState();
  const accountId = options?.accountName
    ? state.accountNamesToAccountIds[options.accountName]
    : state.activeAccountId;
  const account = state.accounts[accountId || ""];
  if (!comment || !account) {
    return false;
  }
  return (
    isInAccountComments(state, accountId, comment) || isCommentBySigner(comment, account.signer)
  );
}

/**
 * Whether the account published `comment`, see isAccountComment. Rerenders when the account or
 * its history changes whether the comment is the account's.
 */
export function useIsAccountComment(options?: UseIsAccountCommentOptions): boolean {
  assert(
    !options || typeof options === "object",
    `useIsAccountComment options argument '${options}' not an object`,
  );
  const { comment, accountName } = options ?? {};
  const accountId = useAccountId(accountName) || undefined;
  const signer = useAccountsStore((state) => state.accounts[accountId || ""]?.signer);
  const inAccountComments = useAccountsStore((state) =>
    isInAccountComments(state, accountId, comment),
  );
  const derivePublicKey = useSignerKeyStore((state) => state.derivePublicKey);
  return inAccountComments || isCommentBySigner(comment, signer, derivePublicKey);
}

/**
 * Returns the own user's votes stored locally, even those not yet published by the community owner.
 * Check UseAccountCommentsOptions type in types.tsx to filter them, e.g. filter = {communityAddresses: ['memes.bso']}.
 */
export function useAccountVotes(options?: UseAccountVotesOptions): UseAccountVotesResult {
  assert(
    !options || typeof options === "object",
    `useAccountVotes options argument '${options}' not an object`,
  );
  const opts = options ?? {};
  const {
    accountName,
    filter,
    vote,
    commentCid,
    communityAddress,
    newerThan,
    page,
    pageSize,
    sortType,
    order,
  } = opts;
  assert(
    !filter || typeof filter === "function",
    `useAccountVotes options.filter argument '${filter}' not an function`,
  );
  const accountId = useAccountId(accountName);
  const accountVotes = useAccountsStore((state) => state.accountsVotes[accountId || ""]);
  const accountHistorySortType = getAccountHistorySortType(sortType, order);

  const filteredAccountVotesArray = useMemo(() => {
    let accountVotesArray: AccountVote[] = [];
    if (!accountVotes) {
      return accountVotesArray;
    }
    for (const i in accountVotes) {
      accountVotesArray.push(addShortCommunityAddressToAccountPublication(accountVotes[i]));
    }
    if (typeof vote === "number") {
      accountVotesArray = accountVotesArray.filter((accountVote) => accountVote.vote === vote);
    }
    if (commentCid) {
      accountVotesArray = accountVotesArray.filter(
        (accountVote) => accountVote.commentCid === commentCid,
      );
    }
    if (communityAddress) {
      accountVotesArray = accountVotesArray.filter(
        (accountVote) => accountVote.communityAddress === communityAddress,
      );
    }
    if (typeof newerThan === "number") {
      const newerThanTimestamp =
        newerThan === Infinity ? 0 : Math.floor(Date.now() / 1000) - newerThan;
      accountVotesArray = accountVotesArray.filter(
        (accountVote) => accountVote.timestamp > newerThanTimestamp,
      );
    }
    if (filter) {
      accountVotesArray = accountVotesArray.filter(filter);
    }
    accountVotesArray = [...accountVotesArray].sort(
      (firstVote, secondVote) => (firstVote.timestamp || 0) - (secondVote.timestamp || 0),
    );
    if (accountHistorySortType === "new") {
      accountVotesArray = [...accountVotesArray].reverse();
    }
    if (typeof pageSize === "number" && pageSize > 0) {
      const pageNumber = Math.max(page || 0, 0);
      const startIndex = pageNumber * pageSize;
      accountVotesArray = accountVotesArray.slice(startIndex, startIndex + pageSize);
    }
    return accountVotesArray;
  }, [
    accountVotes,
    accountHistorySortType,
    commentCid,
    communityAddress,
    filter,
    newerThan,
    page,
    pageSize,
    vote,
  ]);

  if (accountVotes && options) {
    log("useAccountVotes", {
      accountId,
      commentCid,
      communityAddress,
      page,
      pageSize,
      resultCount: filteredAccountVotesArray.length,
    });
  }

  // TODO: add failed / pending states

  const state = accountId ? "succeeded" : "initializing";

  return useMemo(
    () => ({
      accountVotes: filteredAccountVotesArray,
      state,
      error: undefined,
      errors: [],
    }),
    [filteredAccountVotesArray, state],
  );
}

/**
 * Returns an account's single vote on a comment, e.g. to know if you already voted on a comment.
 */
export function useAccountVote(options?: UseAccountVoteOptions): UseAccountVoteResult {
  assert(
    !options || typeof options === "object",
    `useAccountVote options argument '${options}' not an object`,
  );
  const opts = options ?? {};
  const { commentCid, accountName } = opts;
  const accountId = useAccountId(accountName);
  const accountIdKey = accountId || "";
  const commentCidKey = commentCid || "";
  const accountVotes = useAccountsStore((state) => state.accountsVotes[accountIdKey]);
  const accountVote: any = addShortCommunityAddressToAccountPublication(
    accountVotes?.[commentCidKey],
  );
  const state = accountId && commentCid ? "succeeded" : "initializing";

  // TODO: add failed / pending state

  return useMemo(
    () => ({
      ...accountVote,
      state,
      error: undefined,
      errors: [],
    }),
    [accountVote, state],
  );
}

/**
 * Returns all the comment and community edits published by an account.
 */
export function useAccountEdits(options?: UseAccountEditsOptions): UseAccountEditsResult {
  assert(
    !options || typeof options === "object",
    `useAccountEdits options argument '${options}' not an object`,
  );
  const opts = options ?? {};
  const { filter, accountName } = opts;
  assert(
    !filter || typeof filter === "function",
    `useAccountEdits options.filter argument '${filter}' not an function`,
  );
  const accountId = useAccountId(accountName);
  const ensureAccountEditsLoaded = useAccountsStore(
    (state) => state.accountsActionsInternal.ensureAccountEditsLoaded,
  );
  const accountEdits = useAccountsStore((state) => state.accountsEdits[accountId || ""]);
  const accountEditsLoaded = useAccountsStore(
    (state) => state.accountsEditsLoaded[accountId || ""],
  );

  // the edit history of this account failed to load from the database
  const [loadError, setLoadError] = useState<{ accountId: string; error: Error }>();
  // another account loads its own edits, and coming back to this one loads them again
  if (loadError && loadError.accountId !== accountId) {
    setLoadError(undefined);
  }

  useEffect(() => {
    if (!accountId || accountEditsLoaded) {
      return;
    }
    // a new load replaces the failure of the previous one
    setLoadError(undefined);
    // a load the hook moved on from, e.g. of the previous account, doesn't report its failure
    let isCurrentLoad = true;
    ensureAccountEditsLoaded(accountId).catch((error: unknown) => {
      log.error("useAccountEdits ensureAccountEditsLoaded error", { accountId, error });
      if (isCurrentLoad) {
        setLoadError({ accountId, error: error instanceof Error ? error : Error(String(error)) });
      }
    });
    return () => {
      isCurrentLoad = false;
    };
  }, [accountEditsLoaded, accountId, ensureAccountEditsLoaded]);

  const accountEditsArray = useMemo(() => {
    const accountEditsArray = [];
    for (const i in accountEdits || {}) {
      accountEditsArray.push(...accountEdits[i].map(addShortCommunityAddressToAccountPublication));
    }
    // sort by oldest first
    return accountEditsArray.sort((a, b) => a.timestamp - b.timestamp);
  }, [accountEdits]);

  const filteredAccountEditsArray = useMemo(() => {
    if (!filter) {
      return accountEditsArray;
    }
    return accountEditsArray.filter(filter);
  }, [accountEditsArray, filter]);

  // TODO: add the pending and failed publishing states of each edit, see docs/TODO.md

  const error =
    accountId && !accountEditsLoaded && loadError?.accountId === accountId
      ? loadError.error
      : undefined;
  const state = !accountId
    ? "initializing"
    : accountEditsLoaded
      ? "succeeded"
      : error
        ? "failed"
        : "initializing";

  return useMemo(
    () => ({
      accountEdits: filteredAccountEditsArray,
      state,
      error,
      errors: error ? [error] : [],
    }),
    [filteredAccountEditsArray, state, error],
  );
}

/**
 * Returns the comment edited (if has any edits), as well as the pending, succeeded or failed state of the edit.
 */
export function useEditedComment(options?: UseEditedCommentOptions): UseEditedCommentResult {
  assert(
    !options || typeof options === "object",
    `useEditedComment options argument '${options}' not an object`,
  );
  const opts = options ?? {};
  const { comment, accountName } = opts;
  const accountId = useAccountId(accountName);
  const accountIdKey = accountId || "";
  const commentCidKey = (comment && comment.cid) || "";
  const commentEdits = useAccountsStore(
    (state) => state.accountsEdits[accountIdKey]?.[commentCidKey],
  );
  const commentEditSummary = useAccountsStore(
    (state) => state.accountsEditsSummaries[accountIdKey]?.[commentCidKey],
  );

  let initialState = "initializing";
  if (accountId && comment && comment.cid) {
    initialState = "unedited";
  }

  // bumped when an edit stops being too recent to evaluate, so the memo below evaluates it again
  const [pendingExpiryRerenders, setPendingExpiryRerenders] = useState(0);
  const { editedResult, pendingEditsExpireAt } = useMemo(() => {
    const editedResult: any = {
      editedComment: undefined,
      succeededEdits: {},
      pendingEdits: {},
      failedEdits: {},
      state: undefined,
    };
    // when the earliest edit that is pending only because it is recent expires
    let pendingEditsExpireAt: number | undefined;

    // there are no edits
    const propertyNameEdits: any =
      commentEdits?.length > 0 ? getAccountEditPropertySummary(commentEdits) : commentEditSummary;

    if (!propertyNameEdits || Object.keys(propertyNameEdits).length === 0) {
      return { editedResult, pendingEditsExpireAt };
    }

    const now = Math.round(Date.now() / 1000);
    // no longer consider an edit pending ater an expiry time of 20 minutes
    const expiryTime = pendingExpirySeconds;
    const expirePendingEditLater = (propertyNameEdit: any) => {
      const expireAt = propertyNameEdit.timestamp + expiryTime;
      pendingEditsExpireAt = Math.min(pendingEditsExpireAt ?? expireAt, expireAt);
    };

    // iterate over propertyNameEdits and find if succeeded, pending or failed
    for (const propertyName in propertyNameEdits) {
      const propertyNameEdit = propertyNameEdits[propertyName];

      const setPropertyNameEditState = (state: "succeeded" | "pending" | "failed") => {
        // set propertyNameEdit e.g. editedResult.succeededEdits.removed = true
        editedResult[`${state}Edits`][propertyName] = propertyNameEdit.value;

        // if any propertyNameEdit failed, consider the commentEdit failed
        if (state === "failed") {
          editedResult.state = "failed";
        }
        // if all propertyNameEdit succeeded, consider the commentEdit succeeded
        if (state === "succeeded" && !editedResult.state) {
          editedResult.state = "succeeded";
        }
        // if any propertyNameEdit are pending, and none have failed, consider the commentEdit pending
        if (state === "pending" && editedResult.state !== "failed") {
          editedResult.state = "pending";
        }
      };

      // Without a newer update we can only treat recent edits as pending. Older edits that never
      // produced any update are effectively stale and should stop shadowing the live comment.
      if (!comment?.updatedAt) {
        if (isCommentEditPropertyApplied(comment, propertyName, propertyNameEdit.value)) {
          setPropertyNameEditState("succeeded");
        } else if (propertyNameEdit.timestamp > now - expiryTime) {
          setPropertyNameEditState("pending");
          expirePendingEditLater(propertyNameEdit);
        } else {
          setPropertyNameEditState("failed");
        }
        continue;
      }

      // comment.updatedAt is older than propertyNameEdit, propertyNameEdit is pending
      // because we haven't received the update yet and can't evaluate
      if (comment.updatedAt < propertyNameEdit.timestamp) {
        setPropertyNameEditState("pending");
        continue;
      }

      // comment.updatedAt is newer than propertyNameEdit, a comment update
      // has been received after the edit was published so we can evaluate
      else {
        // comment has propertyNameEdit, propertyNameEdit succeeded
        if (isCommentEditPropertyApplied(comment, propertyName, propertyNameEdit.value)) {
          setPropertyNameEditState("succeeded");
          continue;
        }

        // comment does not have propertyNameEdit
        else {
          // propertyNameEdit is newer than 20min, it is too recent to evaluate
          // so we should assume pending
          if (propertyNameEdit.timestamp > now - expiryTime) {
            setPropertyNameEditState("pending");
            expirePendingEditLater(propertyNameEdit);
            continue;
          }

          // propertyNameEdit is older than 20min, we can evaluate it
          else {
            // comment update was received too shortly after propertyNameEdit was
            // published, assume pending until a more recent comment update is received
            const timeSinceUpdate = comment.updatedAt - propertyNameEdit.timestamp;
            if (timeSinceUpdate < expiryTime) {
              setPropertyNameEditState("pending");
              continue;
            }

            // comment update time is sufficiently distanced from propertyNameEdit
            // and comment doesn't have propertyNameEdit, assume failed
            else {
              setPropertyNameEditState("failed");
              continue;
            }
          }
        }
      }
    }

    // define editedComment
    editedResult.editedComment = { ...comment };
    // add pending and succeeded props so the editor can see his changes right away
    // don't add failed edits to reflect the current state of the edited comment
    for (const propertyName in editedResult.pendingEdits) {
      applyEditedCommentProperty(
        editedResult.editedComment,
        propertyName,
        editedResult.pendingEdits[propertyName],
      );
    }
    for (const propertyName in editedResult.succeededEdits) {
      applyEditedCommentProperty(
        editedResult.editedComment,
        propertyName,
        editedResult.succeededEdits[propertyName],
      );
    }
    editedResult.editedComment = addCommentModeration(editedResult.editedComment);

    return { editedResult, pendingEditsExpireAt };
  }, [comment, commentEditSummary, commentEdits, pendingExpiryRerenders]);
  useTimeoutAt(pendingEditsExpireAt, () => setPendingExpiryRerenders((rerenders) => rerenders + 1));

  return useMemo(
    () => ({
      ...editedResult,
      state: editedResult.state || initialState,
      error: undefined,
      errors: [],
    }),
    [editedResult, initialState],
  );
}

type TopicSubscription = {
  users: number;
  ready: Promise<void>;
  closing?: Promise<void>;
  release: () => void;
};
const topicSubscriptions = new WeakMap<object, Map<string, TopicSubscription>>();

// pkc-js keeps a single handler per topic, even if several hooks need it. Share both
// the pending subscribe and its client lease, including across a Strict Mode remount.
const joinTopic = (client: Account["pkc"], communityAddress: string) => {
  const topics = topicSubscriptions.get(client) ?? new Map<string, TopicSubscription>();
  const previous = topics.get(communityAddress);
  const subscribe = async () => {
    // A late unsubscribe must not remove a newly mounted hook's subscription.
    if (previous?.closing) await previous.closing;
    await client.pubsubSubscribe(communityAddress);
  };
  const topic: TopicSubscription =
    previous && !previous.closing
      ? previous
      : { users: 0, release: retainClient(client), ready: subscribe() };
  const release = () => {
    if (topics.get(communityAddress) === topic) topics.delete(communityAddress);
    topic.release();
  };
  if (topic !== previous) {
    topicSubscriptions.set(client, topics);
    topics.set(communityAddress, topic);
    void topic.ready.catch(release);
  }
  topic.users++;
  const unsubscribe = async () => {
    try {
      await client.pubsubUnsubscribe(communityAddress);
    } catch (error) {
      log.error("usePubsubSubscribe pkc.pubsubUnsubscribe error", {
        communityAddress,
        errorCode: getLogErrorCode(error),
      });
    } finally {
      release();
    }
  };
  const leave = async () => {
    topic.users--;
    if (topic.users) return;
    try {
      await topic.ready;
    } catch {
      return; // subscribe failed and already released its client
    }
    if (!topic.users && !topic.closing) topic.closing = unsubscribe();
  };
  return { ready: topic.ready, leave };
};

/**
 * This hook should be added to pages where the user is likely to publish something, i,e. the
 * submit page and the /c/<commentCid> page, it improves the speed of publishing to the pubsub
 * by subscribing to the pubsub right away.
 *
 * @param accountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'.
 * @param communityAddress - The community address to subscribe to, e.g. 'news.bso'.
 */
export function usePubsubSubscribe(options?: UsePubsubSubscribeOptions): UsePubsubSubscribeResult {
  assert(
    !options || typeof options === "object",
    `usePubsubSubscribe options argument '${options}' not an object`,
  );
  const opts = options ?? {};
  const { accountName, communityAddress } = opts;
  const accountId = useAccountId(accountName);
  const accountIdKey = accountId || "";
  const account = useAccountsStore((state) => state.accounts[accountIdKey]);
  const [state, setState] = useState("initializing");
  const [errors, setErrors] = useState<Error[]>([]);

  useEffect(() => {
    const client = account?.pkc;
    if (!client || !communityAddress || isClientRetired(client)) return;
    // pkc-js can unsubscribe every topic on its Kubo client during destroy if even
    // one pre-subscription remains. Finish unsubscribing before releasing this client.
    const { ready, leave } = joinTopic(client, communityAddress);
    let disposed = false;
    setState("subscribing");
    void ready
      .then(() => {
        if (!disposed) setState("succeeded");
      })
      .catch((error: Error) => {
        if (disposed) return;
        setErrors((previous) => [...previous, error]);
        setState("failed");
        log.error("usePubsubSubscribe pkc.pubsubSubscribe error", {
          communityAddress,
          errorCode: getLogErrorCode(error),
        });
      });

    return () => {
      disposed = true;
      void leave();
    };
  }, [account?.pkc, communityAddress]);

  return useMemo(
    () => ({
      state,
      error: errors[errors.length - 1],
      errors,
    }),
    [state, errors],
  );
}
