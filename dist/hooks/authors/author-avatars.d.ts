import { Nft, ChainProviders, Author } from "../../types.js";
/**
 * @deprecated Use suggested.avatarUrl from the author's BSIP-14 author community.
 * @param nft - The NFT object to resolve the URL of.
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export declare function useNftMetadataUrl(nft?: Nft, accountName?: string): {
    metadataUrl: string | undefined;
    error: Error | undefined;
};
/**
 * @deprecated Use suggested.avatarUrl from the author's BSIP-14 author community.
 * @param nftMetadataUrl - The NFT URL to resolve the image URL of.
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export declare function useNftImageUrl(nftMetadataUrl?: string, accountName?: string): {
    imageUrl: string | undefined;
    error: Error | undefined;
};
/** @deprecated Use suggested.avatarUrl from the author's BSIP-14 author community. */
export declare function useVerifiedAuthorAvatarSignature(author?: Author, accountName?: string): {
    verified: boolean | undefined;
    error: Error | undefined;
};
/** @deprecated Use suggested.avatarUrl from the author's BSIP-14 author community. */
export declare const setAuthorAvatarsWhitelistedTokenAddresses: (tokenAddresses: string[]) => void;
/** @deprecated Use suggested.avatarUrl from the author's BSIP-14 author community. */
export declare function useAuthorAvatarIsWhitelisted(nft?: Nft): any;
/** @deprecated Use suggested.avatarUrl from the author's BSIP-14 author community. */
export declare const getNftMessageToSign: (authorAddress: string, timestamp: number, tokenAddress: string, tokenId: string) => string;
/** @deprecated Use suggested.avatarUrl from the author's BSIP-14 author community. */
export declare const verifyAuthorAvatarSignature: (nft: Nft, authorAddress: string, chainProviders: ChainProviders) => Promise<boolean>;
//# sourceMappingURL=author-avatars.d.ts.map