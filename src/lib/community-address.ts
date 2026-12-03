export const isBsoName = (address?: string) =>
  typeof address === "string" && address.toLowerCase().endsWith(".bso");

export const areEquivalentCommunityAddresses = (addressA?: string, addressB?: string) =>
  addressA === addressB ||
  (typeof addressA === "string" &&
    typeof addressB === "string" &&
    addressA.toLowerCase() === addressB.toLowerCase() &&
    isBsoName(addressA));
