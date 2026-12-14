import { Comment, Communities, Community, CommunityIdentifier } from "../types.js";
type LegacyCommunityRef = {
    address: string;
    name?: string;
    publicKey?: string;
};
export type CommunityLookupRef = CommunityIdentifier | LegacyCommunityRef;
export declare const getCommunityRefKey: (communityRef: CommunityLookupRef) => string;
export declare const getCommunityRefKeys: (communityRefs: CommunityLookupRef[]) => string[];
export declare const getCommunityLookupOptions: (communityRefOrAddress: CommunityLookupRef | string) => {
    name?: string;
    publicKey?: string;
} | {
    address: string;
};
export declare const mergeCommunityRefs: (base: CommunityLookupRef, extra: CommunityLookupRef) => CommunityLookupRef;
export declare const getUniqueSortedCommunityRefs: (communityRefs?: CommunityLookupRef[]) => CommunityLookupRef[];
export declare const isCommunityRef: (value: unknown) => value is CommunityLookupRef;
export declare function assertCommunityRef(value: unknown, label: string): asserts value is CommunityLookupRef;
export declare const getCommunityRefIdentifiers: (communityRef: CommunityLookupRef | Community, community?: Community) => any[];
export declare const doesAddressMatchCommunityRef: (communityAddress: string | undefined, communityRef: CommunityLookupRef | Community, community?: Community) => boolean;
export declare const hasLegacyCommunityAddress: (comment: Comment) => boolean;
export declare const doesCommentMatchCommunityRef: (comment: Comment, communityRef: CommunityLookupRef | Community, community?: Community) => boolean;
export declare const doesReplyMatchParentCommunity: (reply: Comment, parent: Comment, community?: Community) => boolean;
export declare const findLoadedCommentCommunity: (comment: Comment, communities?: Communities) => Community | undefined;
export declare const isCommunityRefBlocked: (blockedAddresses: {
    [address: string]: unknown;
} | undefined, communityRef: CommunityLookupRef | undefined, community?: Community) => boolean;
export declare const getMatchingCommunityRefKeys: (communityRefs: CommunityLookupRef[], communityAddress: string | undefined, community?: Community) => string[];
export {};
//# sourceMappingURL=community-ref.d.ts.map