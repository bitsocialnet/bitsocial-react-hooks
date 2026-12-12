export const isBsoName = (address) => typeof address === "string" && address.toLowerCase().endsWith(".bso");
export const areEquivalentCommunityAddresses = (addressA, addressB) => addressA === addressB;
export const getCommunityPublicKeyFromWire = (record) => typeof (record === null || record === void 0 ? void 0 : record.communityPublicKey) === "string" ? record.communityPublicKey : undefined;
export const getCommunityNameFromWire = (record) => typeof (record === null || record === void 0 ? void 0 : record.communityName) === "string" ? record.communityName : undefined;
//# sourceMappingURL=community-address.js.map