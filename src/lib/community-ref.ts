import assert from "./assert";
import { Comment, Communities, Community, CommunityIdentifier } from "../types";
import { getCommunityNameFromWire, getCommunityPublicKeyFromWire } from "./community-address";

type LegacyCommunityRef = {
  address: string;
  name?: string;
  publicKey?: string;
};

export type CommunityLookupRef = CommunityIdentifier | LegacyCommunityRef;

const getLegacyCommunityAddress = (communityRef: CommunityLookupRef | Community) =>
  (communityRef as LegacyCommunityRef).address;

export const getCommunityRefKey = (communityRef: CommunityLookupRef): string => {
  const communityKey =
    communityRef.publicKey || getLegacyCommunityAddress(communityRef) || communityRef.name;
  assert(typeof communityKey === "string" && communityKey.length > 0, "community ref missing key");
  return communityKey;
};

export const getCommunityRefKeys = (communityRefs: CommunityLookupRef[]) =>
  communityRefs.map(getCommunityRefKey);

export const getCommunityLookupOptions = (communityRefOrAddress: CommunityLookupRef | string) => {
  if (typeof communityRefOrAddress === "string") {
    return { address: communityRefOrAddress };
  }

  const legacyCommunityAddress = getLegacyCommunityAddress(communityRefOrAddress);
  if (legacyCommunityAddress) {
    return { address: legacyCommunityAddress };
  }

  const options: { name?: string; publicKey?: string } = {};
  if (communityRefOrAddress.name) {
    options.name = communityRefOrAddress.name;
  }
  if (communityRefOrAddress.publicKey) {
    options.publicKey = communityRefOrAddress.publicKey;
  }
  return options;
};

export const mergeCommunityRefs = (
  base: CommunityLookupRef,
  extra: CommunityLookupRef,
): CommunityLookupRef => {
  const mergedAddress = getLegacyCommunityAddress(base) || getLegacyCommunityAddress(extra);
  const mergedName = base.name || extra.name;
  const mergedPublicKey = base.publicKey || extra.publicKey;
  if (mergedPublicKey) {
    return {
      publicKey: mergedPublicKey,
      ...(mergedAddress ? { address: mergedAddress } : undefined),
      ...(mergedName ? { name: mergedName } : undefined),
    };
  }
  if (mergedAddress) {
    return {
      address: mergedAddress,
      ...(mergedName ? { name: mergedName } : undefined),
    };
  }
  assert(typeof mergedName === "string" && mergedName.length > 0, "community ref missing name");
  return { name: mergedName };
};

export const getUniqueSortedCommunityRefs = (communityRefs?: CommunityLookupRef[]) => {
  const refsByKey = new Map<string, CommunityLookupRef>();
  for (const communityRef of communityRefs || []) {
    const communityKey = getCommunityRefKey(communityRef);
    const existingCommunityRef = refsByKey.get(communityKey);
    refsByKey.set(
      communityKey,
      existingCommunityRef ? mergeCommunityRefs(existingCommunityRef, communityRef) : communityRef,
    );
  }
  return [...refsByKey.entries()]
    .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey))
    .map(([, communityRef]) => communityRef);
};

export const isCommunityRef = (value: unknown): value is CommunityLookupRef => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const communityRef = value as { address?: unknown; name?: unknown; publicKey?: unknown };
  const hasAddress = typeof communityRef.address === "string" && communityRef.address.length > 0;
  const hasName = typeof communityRef.name === "string" && communityRef.name.length > 0;
  const hasPublicKey =
    typeof communityRef.publicKey === "string" && communityRef.publicKey.length > 0;

  return hasAddress || hasName || hasPublicKey;
};

export function assertCommunityRef(
  value: unknown,
  label: string,
): asserts value is CommunityLookupRef {
  assert(isCommunityRef(value), `${label} must be an object with address, name, or publicKey`);
}

export const getCommunityRefIdentifiers = (
  communityRef: CommunityLookupRef | Community,
  community?: Community,
) => [
  getLegacyCommunityAddress(communityRef),
  communityRef.publicKey,
  communityRef.name,
  community?.address,
  community?.publicKey,
  community?.anchor?.publicKey,
  community?.name,
];

export const doesAddressMatchCommunityRef = (
  communityAddress: string | undefined,
  communityRef: CommunityLookupRef | Community,
  community?: Community,
) =>
  typeof communityAddress === "string" &&
  getCommunityRefIdentifiers(communityRef, community).includes(communityAddress);

export const hasLegacyCommunityAddress = (comment: Comment) => {
  const record = comment?.raw?.comment;
  return !!record && typeof record === "object" && "subplebbitAddress" in record;
};

export const doesCommentMatchCommunityRef = (
  comment: Comment,
  communityRef: CommunityLookupRef | Community,
  community?: Community,
) => {
  const record = comment?.raw?.comment;
  if (hasLegacyCommunityAddress(comment)) return false;
  const recordKey = getCommunityPublicKeyFromWire(record);
  const anchorKey = community?.anchor?.publicKey;
  if (anchorKey && recordKey && anchorKey !== recordKey) return false;

  const recordName = getCommunityNameFromWire(record);
  if (community?.name && recordName) {
    return recordName === community.name;
  }
  const communityKey = anchorKey || community?.publicKey;
  if (communityKey && recordKey) {
    return recordKey === communityKey;
  }
  return doesAddressMatchCommunityRef(comment?.communityAddress, communityRef, community);
};

export const doesReplyMatchParentCommunity = (
  reply: Comment,
  parent: Comment,
  community?: Community,
) => {
  // PKC's standalone RepliesPages validate against the parent comment's recorded identity.
  const parentRecord = parent.raw?.comment;
  const name = getCommunityNameFromWire(parentRecord);
  const publicKey = getCommunityPublicKeyFromWire(parentRecord);
  const parentCommunity =
    name || publicKey ? { name, publicKey, anchor: community?.anchor } : community;
  if (parentCommunity) {
    return doesCommentMatchCommunityRef(reply, parentCommunity, parentCommunity);
  }

  if (hasLegacyCommunityAddress(reply)) return false;
  const replyRecord = reply.raw?.comment;
  const replyAddress =
    getCommunityNameFromWire(replyRecord) ??
    getCommunityPublicKeyFromWire(replyRecord) ??
    reply.communityAddress;
  return replyAddress === parent.communityAddress;
};

export const findLoadedCommentCommunity = (comment: Comment, communities?: Communities) => {
  if (!comment || !communities) return;
  const matchByAddress =
    communities[comment.communityAddress] ||
    Object.values(communities).find(
      (community) =>
        community && doesAddressMatchCommunityRef(comment.communityAddress, community, community),
    );
  if (matchByAddress) return matchByAddress;

  // The recorded key can find the currently loaded board even for a parent with an old name.
  const key = getCommunityPublicKeyFromWire(comment.raw?.comment);
  if (!key) return;
  return Object.values(communities).find(
    (community) => (community?.anchor?.publicKey || community?.publicKey) === key,
  );
};

// whether an account's blocked addresses block a community, as feeds leave it out
export const isCommunityRefBlocked = (
  blockedAddresses: { [address: string]: unknown } | undefined,
  communityRef: CommunityLookupRef | undefined,
  community?: Community,
) => {
  if (!communityRef) return false;
  const identifiers = getCommunityRefIdentifiers(communityRef, community);
  return Object.keys(blockedAddresses || {}).some((address) => identifiers.includes(address));
};

export const getMatchingCommunityRefKeys = (
  communityRefs: CommunityLookupRef[],
  communityAddress: string | undefined,
  community?: Community,
) => {
  const matchingCommunityKeys = new Set<string>();
  for (const communityRef of communityRefs) {
    if (doesAddressMatchCommunityRef(communityAddress, communityRef, community)) {
      matchingCommunityKeys.add(getCommunityRefKey(communityRef));
    }
  }
  return [...matchingCommunityKeys];
};
