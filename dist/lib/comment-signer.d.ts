import type { Comment } from "../types.js";
type Signer = {
    privateKey?: string;
    publicKey?: string;
};
type DerivePublicKey = (seed: Uint8Array) => Uint8Array;
export declare const useSignerKeyStore: import("zustand").UseBoundStore<import("zustand").StoreApi<{
    derivePublicKey?: DerivePublicKey;
}>>;
export declare const isCommentBySigner: (comment: Comment | undefined, signer: Signer | undefined, derivePublicKey?: DerivePublicKey | undefined) => boolean;
export {};
//# sourceMappingURL=comment-signer.d.ts.map