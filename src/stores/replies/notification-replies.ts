import type { Comment, Comments, Feeds, RepliesFeedsOptions } from "../../types";
import isEqual from "../../lib/is-equal";
import { authorIsBlocked } from "../../lib/author-identity";
import { isFlatSortType, resolveReplySortType } from "../../lib/page-sorts";
import { commentIsValid } from "../../lib/utils";
import type accountsStore from "../accounts";

type AccountState = ReturnType<typeof accountsStore.getState>;
export type NotificationReplies = Map<string, Map<string, Comment[]>>;

// The account store replaces a notification on updates. Keep the validated thread copy
// separate so neither inbox metadata nor its provisional status leaks into page records.
const validated = new WeakMap<object, WeakMap<Comment, Comment>>();
const provisional = new WeakSet<Comment>();
export const isNotificationReply = (reply: Comment) => provisional.has(reply);

const validateReply = async (source: Comment, pkc: object) => {
  let cache = validated.get(pkc);
  if (!cache) {
    cache = new WeakMap();
    validated.set(pkc, cache);
  }
  if (cache.has(source)) return cache.get(source);
  const { markedAsRead: _markedAsRead, ...reply } = source;
  // An invalid inbox entry must not disqualify the community's actual pages.
  if (!(await commentIsValid(reply, { validateReplies: false, blockCommunity: false }, pkc)))
    return;
  provisional.add(reply);
  cache.set(source, reply);
  return reply;
};

// With no inbox entries a feed update needs neither a parent index nor any key checks.
export const hasNotifications = ({ accountsCommentsReplies }: AccountState) =>
  Object.values(accountsCommentsReplies ?? {}).some((inbox) => Object.keys(inbox).length > 0);

// Index each selected account's inbox once per pass for all its nested feeds.
export const getNotificationReplies = async (
  feedsOptions: RepliesFeedsOptions,
  comments: Comments,
  { accounts, accountsCommentsReplies, accountsDeletedNotifications }: AccountState,
) => {
  const replies: NotificationReplies = new Map();
  if (!accountsCommentsReplies) return replies;
  const parents = new Map<string, { direct: Set<string>; flatPosts: Set<string> }>();
  for (const { accountId, commentCid, flat, postCid, sortType } of Object.values(feedsOptions)) {
    if (!accountsCommentsReplies[accountId]) continue;
    if (!parents.has(accountId))
      parents.set(accountId, { direct: new Set(), flatPosts: new Set() });
    const { direct, flatPosts } = parents.get(accountId)!;
    direct.add(commentCid);
    if (flat || isFlatSortType(sortType ?? resolveReplySortType(comments[commentCid])))
      flatPosts.add(postCid ?? commentCid);
  }
  for (const [accountId, { direct, flatPosts }] of parents) {
    const account = accounts[accountId];
    if (!account?.pkc) continue;
    const { blockedAddresses, blockedCids } = account;
    const candidates = Object.entries(accountsCommentsReplies[accountId]).filter(
      ([cid, reply]) =>
        cid &&
        reply?.cid === cid &&
        reply.parentCid &&
        reply.cid !== reply.parentCid &&
        (direct.has(reply.parentCid) || flatPosts.has(reply.postCid)) &&
        !accountsDeletedNotifications?.[accountId]?.[cid] &&
        !blockedAddresses?.[reply.communityAddress] &&
        !blockedAddresses?.[reply.raw?.comment?.communityPublicKey ?? reply.communityPublicKey] &&
        !blockedAddresses?.[reply.raw?.comment?.communityName ?? reply.communityName] &&
        !authorIsBlocked(reply.author, (value) => !!blockedAddresses?.[value]) &&
        !blockedCids?.[cid] &&
        !blockedCids?.[reply.parentCid] &&
        !blockedCids?.[reply.postCid] &&
        !reply.pendingApproval &&
        reply.approved !== false &&
        !reply.removed &&
        !reply.deleted &&
        !reply.purged,
    );
    if (!candidates.length) continue;
    const byParent = new Map<string, Comment[]>();
    const checked = await Promise.all(
      candidates.map(([, reply]) => validateReply(reply, account.pkc)),
    );
    for (const reply of checked) {
      if (!reply) continue;
      if (!byParent.has(reply.parentCid)) byParent.set(reply.parentCid, []);
      byParent.get(reply.parentCid)!.push(reply);
    }
    replies.set(accountId, byParent);
  }
  return replies;
};

// Loaded feeds normally keep their original objects and order. An inbox-only reply
// instead follows its notification until the actual page can take over its slot.
export const reconcileNotificationReplies = async (
  feedsOptions: RepliesFeedsOptions,
  loadedFeeds: Feeds,
  filteredSortedFeeds: Feeds,
  { accounts }: AccountState,
) => {
  let next = loadedFeeds;
  for (const [feedName, feed] of Object.entries(loadedFeeds)) {
    if (!feed.some(isNotificationReply)) continue;
    const byCid = new Map(filteredSortedFeeds[feedName]?.map((reply) => [reply.cid, reply]));
    const updated: Comment[] = [];
    for (const entry of feed) {
      if (!isNotificationReply(entry)) {
        updated.push(entry);
        continue;
      }
      const reply = byCid.get(entry.cid);
      if (!reply) continue;
      if (
        isNotificationReply(reply) ||
        (await commentIsValid(
          reply,
          { validateReplies: false },
          accounts[feedsOptions[feedName].accountId]?.pkc,
        ))
      ) {
        updated.push(reply);
      }
    }
    if (updated.length === feed.length && updated.every((reply, i) => reply === feed[i])) continue;
    if (next === loadedFeeds) next = { ...loadedFeeds };
    next[feedName] = updated;
  }
  return next;
};

const visibilityChanged = (current: AccountState, previous: AccountState, id: string) =>
  current.accounts[id]?.blockedAddresses !== previous.accounts[id]?.blockedAddresses ||
  current.accounts[id]?.blockedCids !== previous.accounts[id]?.blockedCids ||
  current.accounts[id]?.pkc !== previous.accounts[id]?.pkc;

export const notificationInputsChanged = (current: AccountState, previous: AccountState) =>
  current.accountsCommentsReplies !== previous.accountsCommentsReplies ||
  current.accountsDeletedNotifications !== previous.accountsDeletedNotifications ||
  (current.accounts !== previous.accounts &&
    Object.keys(previous.accountsCommentsReplies ?? {}).some((id) =>
      visibilityChanged(current, previous, id),
    ));

// Inbox writes already schedule a follow-up pass. Only discard completed validation
// when a row this pass could show changed or is no longer visible to its account.
export const notificationRepliesInvalidated = (
  replies: NotificationReplies | undefined,
  current: AccountState,
  previous: AccountState,
) => {
  if (!replies?.size || !notificationInputsChanged(current, previous)) return false;
  for (const [id, byParent] of replies) {
    if (!byParent.size) continue;
    if (visibilityChanged(current, previous, id)) return true;
    for (const rows of byParent.values()) {
      for (const reply of rows) {
        const source = current.accountsCommentsReplies[id]?.[reply.cid];
        if (!source || current.accountsDeletedNotifications?.[id]?.[reply.cid]) return true;
        if (source === previous.accountsCommentsReplies[id]?.[reply.cid]) continue;
        const { markedAsRead: _markedAsRead, ...updated } = source;
        if (!isEqual(updated, reply)) return true;
      }
    }
  }
  return false;
};
