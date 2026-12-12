type ExchangeOptions = {
    syncUrl: string;
    seed: string;
    signal?: AbortSignal;
    merge: (remote: unknown | undefined) => Promise<unknown>;
};
export declare function exchangeAccountData({ syncUrl, seed, signal, merge, }: ExchangeOptions): Promise<void>;
export {};
//# sourceMappingURL=account-sync-transport.d.ts.map