import type { Comment, Community } from "../types";
import { isBsoName } from "./community-address";

// SEED_END() of the deployed BSIP-13 registry, 0x85085e9074542F7608D6B54F1151448f0f54b011.
export const BSO_SEED_END = 1796640815;

export const getCommunityIdentityPublicKey = (community: Community) =>
  community.anchor?.publicKey || community.publicKey;

/**
 * BSIP-13's stored-comment exception. The caller must verify the raw record's signature;
 * wrapper fields, a shared signer, or a resolved name alone cannot establish this exception.
 */
export const isHistoricalCommentCommunityMember = (comment: Comment, community: Community) => {
  const record = comment?.raw?.comment;
  const commentName = record?.communityName;
  const communityName = community?.name;
  const signedPropertyNames = record?.signature?.signedPropertyNames;
  if (
    typeof commentName !== "string" ||
    typeof record?.signature?.publicKey !== "string" ||
    typeof community?.signature?.publicKey !== "string" ||
    comment?.raw?.commentUpdate?.signature?.publicKey !== community.signature.publicKey ||
    typeof communityName !== "string" ||
    typeof record?.communityPublicKey !== "string" ||
    !record.communityPublicKey ||
    record.communityPublicKey !== getCommunityIdentityPublicKey(community) ||
    typeof record.timestamp !== "number" ||
    !Number.isFinite(record.timestamp) ||
    record.timestamp < 0 ||
    record.timestamp >= BSO_SEED_END ||
    !Array.isArray(signedPropertyNames) ||
    !["communityName", "communityPublicKey", "timestamp"].every((key) =>
      signedPropertyNames.includes(key),
    )
  ) {
    return false;
  }

  // Stored spellings only: no name resolution and no equivalence outside this exception.
  const oppositeSuffixes =
    (isBsoName(commentName) && communityName.endsWith(".eth")) ||
    (commentName.endsWith(".eth") && isBsoName(communityName));
  return oppositeSuffixes && commentName.slice(0, -4) === communityName.slice(0, -4);
};
