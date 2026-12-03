export const isBsoName = (address) => typeof address === "string" && address.toLowerCase().endsWith(".bso");
export const areEquivalentCommunityAddresses = (addressA, addressB) => addressA === addressB;
// Old signed records used one subplebbitAddress field for either a name or a key.
const isDomain = (value) => typeof value === "string" && value.includes(".");
export const getCommunityPublicKeyFromWire = (record) => {
    if (typeof (record === null || record === void 0 ? void 0 : record.communityPublicKey) === "string")
        return record.communityPublicKey;
    if (typeof (record === null || record === void 0 ? void 0 : record.subplebbitAddress) === "string" && !isDomain(record.subplebbitAddress))
        return record.subplebbitAddress;
};
export const getCommunityNameFromWire = (record) => {
    if (typeof (record === null || record === void 0 ? void 0 : record.communityName) === "string")
        return record.communityName;
    if (isDomain(record === null || record === void 0 ? void 0 : record.subplebbitAddress))
        return record.subplebbitAddress;
};
//# sourceMappingURL=community-address.js.map