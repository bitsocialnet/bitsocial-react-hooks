import assert from "./assert";
import { Comment, Communities, Community, CommunityIdentifier } from "../types";
import { areEquivalentCommunityAddresses } from "./community-address";
import { isHistoricalCommentCommunityMember } from "./comment-community-membership";

type LegacyCommunityRef = {
  address: string;
  name?: string;
  publicKey?: string;
};

export type CommunityLookupRef = CommunityIdentifier | LegacyCommunityRef;

const getLegacyCommunityAddress = (communityRef: CommunityLookupRef) =>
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

export const doesAddressMatchCommunityRef = (
  communityAddress: string | undefined,
  communityRef: CommunityLookupRef,
  community?: Community,
) => {
  if (typeof communityAddress !== "string") {
    return false;
  }

  const legacyCommunityAddress = getLegacyCommunityAddress(communityRef);
  if (legacyCommunityAddress) {
    if (communityAddress === legacyCommunityAddress) {
      return true;
    }
    if (areEquivalentCommunityAddresses(communityAddress, legacyCommunityAddress)) {
      return true;
    }
  }
  if (communityRef.publicKey && communityAddress === communityRef.publicKey) {
    return true;
  }
  if (communityRef.name) {
    if (communityAddress === communityRef.name) {
      return true;
    }
    if (areEquivalentCommunityAddresses(communityAddress, communityRef.name)) {
      return true;
    }
  }

  const communityIdentifiers = [community?.address, community?.publicKey, community?.name];
  for (const identifier of communityIdentifiers) {
    if (typeof identifier !== "string") {
      continue;
    }
    if (communityAddress === identifier) {
      return true;
    }
    if (areEquivalentCommunityAddresses(communityAddress, identifier)) {
      return true;
    }
  }

  return false;
};

// A signed historical comment may remain a member, without making its old spelling an alias
// for subscriptions, account deletion, blocks, or other identity-list entries.
export const doesCommentMatchCommunityRef = (
  comment: Comment,
  communityRef: CommunityLookupRef | Community,
  community?: Community,
) => {
  const record = comment?.raw?.comment;
  if (community?.name && typeof record?.communityName === "string") {
    if (
      community.anchor?.publicKey &&
      record.communityPublicKey &&
      record.communityPublicKey !== community.anchor.publicKey
    ) {
      return false;
    }
    return (
      areEquivalentCommunityAddresses(record.communityName, community.name) ||
      isHistoricalCommentCommunityMember(comment, community)
    );
  }
  return (
    doesAddressMatchCommunityRef(
      comment?.communityAddress,
      communityRef as CommunityLookupRef,
      community,
    ) || Boolean(community && isHistoricalCommentCommunityMember(comment, community))
  );
};

export const findLoadedCommentCommunity = (comment: Comment, communities?: Communities) => {
  if (!comment || !communities) return;
  return (
    communities[comment.communityAddress] ||
    Object.values(communities).find(
      (community) =>
        community &&
        (doesAddressMatchCommunityRef(
          comment.communityAddress,
          community as CommunityLookupRef,
          community,
        ) ||
          isHistoricalCommentCommunityMember(comment, community)),
    )
  );
};

// whether an account's blocked addresses block a community, as feeds leave it out
export const isCommunityRefBlocked = (
  blockedAddresses: { [address: string]: unknown } | undefined,
  communityRef: CommunityLookupRef | undefined,
  community?: Community,
) => {
  if (!communityRef) return false;
  const identifiers = [
    getLegacyCommunityAddress(communityRef),
    communityRef.publicKey,
    communityRef.name,
    community?.address,
    community?.publicKey,
    community?.name,
  ];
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
