export const isBsoName = (address?: string) =>
  typeof address === "string" && address.toLowerCase().endsWith(".bso");

export const areEquivalentCommunityAddresses = (addressA?: string, addressB?: string) =>
  addressA === addressB;

// Old signed records used one subplebbitAddress field for either a name or a key.
const isDomain = (value: unknown): value is string =>
  typeof value === "string" && value.includes(".");

export const getCommunityPublicKeyFromWire = (record?: Record<string, any>): string | undefined => {
  if (typeof record?.communityPublicKey === "string") return record.communityPublicKey;
  if (typeof record?.subplebbitAddress === "string" && !isDomain(record.subplebbitAddress))
    return record.subplebbitAddress;
};

export const getCommunityNameFromWire = (record?: Record<string, any>): string | undefined => {
  if (typeof record?.communityName === "string") return record.communityName;
  if (isDomain(record?.subplebbitAddress)) return record.subplebbitAddress;
};
