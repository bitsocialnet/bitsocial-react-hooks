import type { Account } from "../../types.js";
export declare const syncFields: readonly ["subscriptions", "blockedAddresses", "blockedCids"];
type Field = (typeof syncFields)[number];
type Entry = {
    value: string;
    updatedAt: number;
    removed: boolean;
};
export type SyncMetadata = Record<Field, Entry[]> & {
    deletedComments: string[];
};
export declare function getSyncMetadata(account: Account): SyncMetadata;
export declare function trackListChanges(previous: Account, next: Account): Account;
export declare function mergeSyncMetadata(account: Account, remote: SyncMetadata): Account;
export declare const commentDeletionKeys: (comment: any) => string[];
export declare const wasDeleted: (deleted: Set<string>, comment: any) => boolean;
export {};
//# sourceMappingURL=sync-metadata.d.ts.map