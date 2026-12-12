import type { Account } from "../../types.js";
export declare const applyAccountChanges: (current: Account, previous: Account, next: Account) => {
    [key: string]: any;
};
type AccountMutation = (account: Account | null) => Account | undefined;
export declare const updateStoredAccount: (database: LocalForage, accountId: string, mutate: AccountMutation) => Promise<Account | null>;
export {};
//# sourceMappingURL=account-record.d.ts.map