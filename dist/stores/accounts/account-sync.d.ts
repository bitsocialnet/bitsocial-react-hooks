import type { AccountSyncOptions } from "../../types.js";
/** One user-initiated exchange with the chosen store. */
export declare function syncAccount(options: AccountSyncOptions): Promise<void>;
/** Batch local changes into one exchange per minute. Returns a cleanup function. */
export declare function startAccountSync(options: AccountSyncOptions & {
    onError?: (error: Error) => void;
}): () => void;
//# sourceMappingURL=account-sync.d.ts.map