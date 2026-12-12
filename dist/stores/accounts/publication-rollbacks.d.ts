export declare const hasFailedRollbacks: (accountId: string) => boolean;
export declare function onRollbacksSettled(accountId: string, callback: () => void): void;
export declare function clearFailedRollbacks(accountId: string): void;
export declare function retryFailedRollbacks(accountId: string): Promise<void>;
export declare function persistRollback(accountId: string, write: () => Promise<unknown>): Promise<void>;
//# sourceMappingURL=publication-rollbacks.d.ts.map