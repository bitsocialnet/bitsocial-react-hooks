import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { getSignedCommentField } from "./utils";
import type { Account } from "../../types";

export const syncFields = ["subscriptions", "blockedAddresses", "blockedCids"] as const;
type Field = (typeof syncFields)[number];
type Entry = { value: string; updatedAt: number; removed: boolean };
export type SyncMetadata = Record<Field, Entry[]> & { deletedComments: string[] };

const list = (account: Account, field: Field): string[] =>
  field === "subscriptions"
    ? (account.subscriptions ?? [])
    : Object.keys(account[field] ?? {}).filter((key) => account[field][key]);

function latest(entries: Entry[]) {
  const byValue = new Map<string, Entry>();
  for (const entry of entries) {
    const previous = byValue.get(entry.value);
    if (
      !previous ||
      previous.updatedAt < entry.updatedAt ||
      (previous.updatedAt === entry.updatedAt && entry.removed)
    ) {
      byValue.set(entry.value, entry);
    }
  }
  return byValue;
}

// Before the first observed change, a local value has no clock. Reading a backup or
// switching on sync must not turn that value into a new subscription.
export function getSyncMetadata(account: Account): SyncMetadata {
  const stored: Partial<SyncMetadata> = account.syncMetadata ?? {};
  const metadata = { deletedComments: stored.deletedComments ?? [] } as SyncMetadata;
  for (const field of syncFields) {
    const entries = latest(stored[field] ?? []);
    for (const value of list(account, field)) {
      if (!entries.has(value)) entries.set(value, { value, updatedAt: 0, removed: false });
    }
    metadata[field] = [...entries.values()];
  }
  return metadata;
}

// This transform runs in the same transaction as both setAccount and granular list writes.
// Never trust a stale tab's copy of the clocks.
export function trackListChanges(previous: Account, next: Account) {
  let metadata: SyncMetadata | undefined;
  for (const field of syncFields) {
    if (previous[field] === next[field]) continue;
    const before = new Set(list(previous, field));
    const after = new Set(list(next, field));
    const changes = [...new Set([...before, ...after])].filter(
      (value) => before.has(value) !== after.has(value),
    );
    if (!changes.length) continue;
    metadata ??= getSyncMetadata(previous);
    const entries = latest(metadata[field]);
    for (const value of changes) {
      entries.set(value, {
        value,
        updatedAt: Math.max(Date.now(), (entries.get(value)?.updatedAt ?? 0) + 1),
        removed: !after.has(value),
      });
    }
    metadata[field] = [...entries.values()];
  }
  if (metadata || previous.syncMetadata) next.syncMetadata = metadata ?? previous.syncMetadata;
  else delete next.syncMetadata;
  return next;
}

export function mergeSyncMetadata(account: Account, remote: SyncMetadata) {
  const metadata = getSyncMetadata(account);
  const updated: Account = { ...account, syncMetadata: metadata };
  for (const field of syncFields) {
    const merged = latest([...metadata[field], ...remote[field]]);
    metadata[field] = [...merged.values()];
    const values = new Set(
      metadata[field].filter((entry) => !entry.removed).map((entry) => entry.value),
    );
    if (field === "subscriptions") {
      const kept = list(account, field).filter((value) => values.delete(value));
      updated[field] = [...kept, ...values];
    } else {
      updated[field] = Object.fromEntries(Array.from(values, (value) => [value, true]));
    }
  }
  metadata.deletedComments = [
    ...new Set([...metadata.deletedComments, ...remote.deletedComments]),
  ].sort();
  return updated;
}

// Match the same signed fields as history import without keeping deleted post text.
// A confirmed deletion also covers an earlier pending copy, but never another CID.
function pendingIdentity(comment: any) {
  const signed = JSON.stringify([
    comment.timestamp,
    comment.communityAddress,
    comment.parentCid,
    getSignedCommentField(comment, "content"),
    getSignedCommentField(comment, "title"),
    getSignedCommentField(comment, "link"),
  ]);
  return bytesToHex(sha256(utf8ToBytes(signed)));
}
export const commentDeletionKeys = (comment: any) => {
  const hash = pendingIdentity(comment);
  return comment.cid ? ["cid:" + comment.cid, "unconfirmed:" + hash] : ["pending:" + hash];
};
export const wasDeleted = (deleted: Set<string>, comment: any) => {
  if (!deleted.size) return false;
  if (comment.cid && deleted.has("cid:" + comment.cid)) return true;
  const hash = pendingIdentity(comment);
  return deleted.has("pending:" + hash) || (!comment.cid && deleted.has("unconfirmed:" + hash));
};
