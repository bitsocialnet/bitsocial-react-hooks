export const isBsoName = (address?: string) =>
  typeof address === "string" && address.toLowerCase().endsWith(".bso");

export const areEquivalentCommunityAddresses = (addressA?: string, addressB?: string) =>
  addressA === addressB;

export const getCommunityPublicKeyFromWire = (record?: Record<string, any>): string | undefined =>
  typeof record?.communityPublicKey === "string" ? record.communityPublicKey : undefined;

export const getCommunityNameFromWire = (record?: Record<string, any>): string | undefined =>
  typeof record?.communityName === "string" ? record.communityName : undefined;
