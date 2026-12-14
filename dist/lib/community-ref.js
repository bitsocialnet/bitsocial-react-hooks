import assert from "./assert.js";
import { getCommunityNameFromWire, getCommunityPublicKeyFromWire } from "./community-address.js";
const getLegacyCommunityAddress = (communityRef) => communityRef.address;
export const getCommunityRefKey = (communityRef) => {
    const communityKey = communityRef.publicKey || getLegacyCommunityAddress(communityRef) || communityRef.name;
    assert(typeof communityKey === "string" && communityKey.length > 0, "community ref missing key");
    return communityKey;
};
export const getCommunityRefKeys = (communityRefs) => communityRefs.map(getCommunityRefKey);
export const getCommunityLookupOptions = (communityRefOrAddress) => {
    if (typeof communityRefOrAddress === "string") {
        return { address: communityRefOrAddress };
    }
    const legacyCommunityAddress = getLegacyCommunityAddress(communityRefOrAddress);
    if (legacyCommunityAddress) {
        return { address: legacyCommunityAddress };
    }
    const options = {};
    if (communityRefOrAddress.name) {
        options.name = communityRefOrAddress.name;
    }
    if (communityRefOrAddress.publicKey) {
        options.publicKey = communityRefOrAddress.publicKey;
    }
    return options;
};
export const mergeCommunityRefs = (base, extra) => {
    const mergedAddress = getLegacyCommunityAddress(base) || getLegacyCommunityAddress(extra);
    const mergedName = base.name || extra.name;
    const mergedPublicKey = base.publicKey || extra.publicKey;
    if (mergedPublicKey) {
        return Object.assign(Object.assign({ publicKey: mergedPublicKey }, (mergedAddress ? { address: mergedAddress } : undefined)), (mergedName ? { name: mergedName } : undefined));
    }
    if (mergedAddress) {
        return Object.assign({ address: mergedAddress }, (mergedName ? { name: mergedName } : undefined));
    }
    assert(typeof mergedName === "string" && mergedName.length > 0, "community ref missing name");
    return { name: mergedName };
};
export const getUniqueSortedCommunityRefs = (communityRefs) => {
    const refsByKey = new Map();
    for (const communityRef of communityRefs || []) {
        const communityKey = getCommunityRefKey(communityRef);
        const existingCommunityRef = refsByKey.get(communityKey);
        refsByKey.set(communityKey, existingCommunityRef ? mergeCommunityRefs(existingCommunityRef, communityRef) : communityRef);
    }
    return [...refsByKey.entries()]
        .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey))
        .map(([, communityRef]) => communityRef);
};
export const isCommunityRef = (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return false;
    }
    const communityRef = value;
    const hasAddress = typeof communityRef.address === "string" && communityRef.address.length > 0;
    const hasName = typeof communityRef.name === "string" && communityRef.name.length > 0;
    const hasPublicKey = typeof communityRef.publicKey === "string" && communityRef.publicKey.length > 0;
    return hasAddress || hasName || hasPublicKey;
};
export function assertCommunityRef(value, label) {
    assert(isCommunityRef(value), `${label} must be an object with address, name, or publicKey`);
}
export const getCommunityRefIdentifiers = (communityRef, community) => {
    var _a;
    return [
        getLegacyCommunityAddress(communityRef),
        communityRef.publicKey,
        communityRef.name,
        community === null || community === void 0 ? void 0 : community.address,
        community === null || community === void 0 ? void 0 : community.publicKey,
        (_a = community === null || community === void 0 ? void 0 : community.anchor) === null || _a === void 0 ? void 0 : _a.publicKey,
        community === null || community === void 0 ? void 0 : community.name,
    ];
};
export const doesAddressMatchCommunityRef = (communityAddress, communityRef, community) => typeof communityAddress === "string" &&
    getCommunityRefIdentifiers(communityRef, community).includes(communityAddress);
export const hasLegacyCommunityAddress = (comment) => {
    var _a;
    const record = (_a = comment === null || comment === void 0 ? void 0 : comment.raw) === null || _a === void 0 ? void 0 : _a.comment;
    return !!record && typeof record === "object" && "subplebbitAddress" in record;
};
export const doesCommentMatchCommunityRef = (comment, communityRef, community) => {
    var _a, _b;
    const record = (_a = comment === null || comment === void 0 ? void 0 : comment.raw) === null || _a === void 0 ? void 0 : _a.comment;
    if (hasLegacyCommunityAddress(comment))
        return false;
    const recordKey = getCommunityPublicKeyFromWire(record);
    const anchorKey = (_b = community === null || community === void 0 ? void 0 : community.anchor) === null || _b === void 0 ? void 0 : _b.publicKey;
    if (anchorKey && recordKey && anchorKey !== recordKey)
        return false;
    const recordName = getCommunityNameFromWire(record);
    if ((community === null || community === void 0 ? void 0 : community.name) && recordName) {
        return recordName === community.name;
    }
    const communityKey = anchorKey || (community === null || community === void 0 ? void 0 : community.publicKey);
    if (communityKey && recordKey) {
        return recordKey === communityKey;
    }
    return doesAddressMatchCommunityRef(comment === null || comment === void 0 ? void 0 : comment.communityAddress, communityRef, community);
};
export const doesReplyMatchParentCommunity = (reply, parent, community) => {
    var _a, _b, _c, _d;
    // PKC's standalone RepliesPages validate against the parent comment's recorded identity.
    const parentRecord = (_a = parent.raw) === null || _a === void 0 ? void 0 : _a.comment;
    const name = getCommunityNameFromWire(parentRecord);
    const publicKey = getCommunityPublicKeyFromWire(parentRecord);
    const parentCommunity = name || publicKey ? { name, publicKey, anchor: community === null || community === void 0 ? void 0 : community.anchor } : community;
    if (parentCommunity) {
        return doesCommentMatchCommunityRef(reply, parentCommunity, parentCommunity);
    }
    if (hasLegacyCommunityAddress(reply))
        return false;
    const replyRecord = (_b = reply.raw) === null || _b === void 0 ? void 0 : _b.comment;
    const replyAddress = (_d = (_c = getCommunityNameFromWire(replyRecord)) !== null && _c !== void 0 ? _c : getCommunityPublicKeyFromWire(replyRecord)) !== null && _d !== void 0 ? _d : reply.communityAddress;
    return replyAddress === parent.communityAddress;
};
export const findLoadedCommentCommunity = (comment, communities) => {
    var _a;
    if (!comment || !communities)
        return;
    const matchByAddress = communities[comment.communityAddress] ||
        Object.values(communities).find((community) => community && doesAddressMatchCommunityRef(comment.communityAddress, community, community));
    if (matchByAddress)
        return matchByAddress;
    // The recorded key can find the currently loaded board even for a parent with an old name.
    const key = getCommunityPublicKeyFromWire((_a = comment.raw) === null || _a === void 0 ? void 0 : _a.comment);
    if (!key)
        return;
    return Object.values(communities).find((community) => { var _a; return (((_a = community === null || community === void 0 ? void 0 : community.anchor) === null || _a === void 0 ? void 0 : _a.publicKey) || (community === null || community === void 0 ? void 0 : community.publicKey)) === key; });
};
// whether an account's blocked addresses block a community, as feeds leave it out
export const isCommunityRefBlocked = (blockedAddresses, communityRef, community) => {
    if (!communityRef)
        return false;
    const identifiers = getCommunityRefIdentifiers(communityRef, community);
    return Object.keys(blockedAddresses || {}).some((address) => identifiers.includes(address));
};
export const getMatchingCommunityRefKeys = (communityRefs, communityAddress, community) => {
    const matchingCommunityKeys = new Set();
    for (const communityRef of communityRefs) {
        if (doesAddressMatchCommunityRef(communityAddress, communityRef, community)) {
            matchingCommunityKeys.add(getCommunityRefKey(communityRef));
        }
    }
    return [...matchingCommunityKeys];
};
//# sourceMappingURL=community-ref.js.map