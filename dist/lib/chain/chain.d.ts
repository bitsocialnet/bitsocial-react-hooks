import { Account, Wallet } from "../../types.js";
export declare const preloadAccountChainLibraries: () => void;
export declare const getNftImageUrl: (...args: any) => Promise<any>;
export declare const getNftMetadataUrl: (...args: any) => Promise<any>;
export declare const getNftOwner: (...args: any) => Promise<any>;
export declare const resolveBsoPublicKey: (...args: any) => Promise<any>;
/** Generate a new built-in wallet. The former author address argument is ignored. */
export declare const getEthWalletFromPkcPrivateKey: (privateKeyBase64: string, _authorAddress?: string) => Promise<{
    address: string;
    timestamp: number;
    signature: {
        signature: string;
        type: string;
    };
} | undefined>;
export declare const getEthPrivateKeyFromPkcPrivateKey: (privateKeyBase64: string, _authorAddress?: string) => Promise<`0x${string}` | undefined>;
/** Restore the account's built-in proof after an external login, respecting its wallet generation. */
export declare const getAccountEthWallet: (account: Account) => Promise<{
    address: string;
    timestamp: number;
    signature: {
        signature: string;
        type: string;
    };
} | undefined>;
export declare const isAccountEthWallet: (account: Account) => Promise<boolean>;
/**
 * Resolve when `wallet` is a valid BSIP-22 proof for the author key address `authorPublicKey`
 * (12D3KooW..., never author.address), throw otherwise, including for a signature type this check
 * doesn't implement. Use verifyAuthorWallet to tell invalid and unknown entries apart.
 */
export declare const validateEthWallet: (wallet: Wallet, authorPublicKey: string) => Promise<void>;
declare const _default: {
    getNftOwner: (...args: any) => Promise<any>;
    getNftMetadataUrl: (...args: any) => Promise<any>;
    getNftImageUrl: (...args: any) => Promise<any>;
    resolveBsoPublicKey: (...args: any) => Promise<any>;
    getEthWalletFromPkcPrivateKey: (privateKeyBase64: string, _authorAddress?: string) => Promise<{
        address: string;
        timestamp: number;
        signature: {
            signature: string;
            type: string;
        };
    } | undefined>;
    getEthPrivateKeyFromPkcPrivateKey: (privateKeyBase64: string, _authorAddress?: string) => Promise<`0x${string}` | undefined>;
    getAccountEthWallet: (account: Account) => Promise<{
        address: string;
        timestamp: number;
        signature: {
            signature: string;
            type: string;
        };
    } | undefined>;
    isAccountEthWallet: (account: Account) => Promise<boolean>;
    validateEthWallet: (wallet: Wallet, authorPublicKey: string) => Promise<void>;
};
export default _default;
//# sourceMappingURL=chain.d.ts.map