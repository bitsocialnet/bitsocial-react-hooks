import type { Account } from "../../types.js";
type Handoff = (replacement?: Account) => void;
export declare function retainClient(client: any): () => void;
export declare function withClient<T>(client: any, work: () => Promise<T>): Promise<T>;
export declare const isClientRetired: (client: any) => boolean;
export declare function getCurrentAccount(account: Account): Account | undefined;
export declare function onClientRetired(client: any, handler: Handoff): () => void;
export declare function retireClient(client: any, replacement?: Account): void;
export {};
//# sourceMappingURL=client-lifecycle.d.ts.map