import { type SyncMetadata } from "./sync-metadata.js";
import { Account, PublishCommentOptions, PublishVoteOptions, PublishCommentEditOptions, PublishCommentModerationOptions, PublishCommunityEditOptions, CreateCommunityOptions, ExportCommunityOptions, CommunityExport, AccountComment } from "../../types.js";
/** Returns state update or {} when accountComment not yet in state (no-op). Exported for coverage. */
export declare const maybeUpdateAccountComment: (accountsComments: Record<string, any[]>, accountId: string, index: number, updater: (accountComments: any[], accountComment: any) => void) => {
    accountsComments?: undefined;
} | {
    accountsComments: {
        [x: string]: any[];
    };
};
export declare const doesStoredAccountEditMatch: (storedAccountEdit: any, targetStoredAccountEdit: any) => boolean;
export declare const sanitizeStoredAccountEdit: (storedAccountEdit: any) => any;
export declare const addStoredAccountEditSummaryToState: (accountsEditsSummaries: Record<string, Record<string, any>>, accountId: string, storedAccountEdit: any) => {
    accountsEditsSummaries: Record<string, Record<string, any>>;
};
export declare const removeStoredAccountEditSummaryFromState: (accountsEditsSummaries: Record<string, Record<string, any>>, accountsEdits: Record<string, Record<string, any[]>>, accountId: string, storedAccountEdit: any) => {
    accountsEditsSummaries: Record<string, Record<string, any>>;
};
export declare const hasTerminalChallengeVerificationError: (challengeVerification: any) => boolean;
export declare const addStoredAccountEditToState: (accountsEdits: Record<string, Record<string, any[]>>, accountId: string, storedAccountEdit: any, storedTargetEdits?: any[]) => {
    accountsEdits: Record<string, Record<string, any[]>>;
};
export declare const removeStoredAccountEditFromState: (accountsEdits: Record<string, Record<string, any[]>>, accountId: string, storedAccountEdit: any) => {
    accountsEdits: Record<string, Record<string, any[]>>;
};
export declare const createAccount: (accountName?: string) => Promise<void>;
export declare const deleteAccount: (accountName?: string) => Promise<void>;
export declare const setActiveAccount: (accountName: string) => Promise<void>;
export declare const setAccount: (account: Account) => Promise<void>;
/** Explicit rotation changes the wallet address. A pass on the old address cannot move with it. */
export declare const rotateAccountEthWallet: (accountName?: string) => Promise<{
    address: string;
    timestamp: number;
    signature: {
        signature: string;
        type: string;
    };
}>;
export declare const setAccountsOrder: (newOrderedAccountNames: string[]) => Promise<void>;
export declare const mergeImportedAccountHistory: (account: Account, imported: any, { sync }?: {
    sync?: boolean | undefined;
}) => Promise<Account>;
export declare const importAccount: (serializedAccount: string) => Promise<Account>;
export declare const exportAccount: (accountName?: string) => Promise<string>;
export declare const exportCommunity: (communityAddressOrAddresses?: string | string[], exportCommunityOptions?: ExportCommunityOptions, accountName?: string) => Promise<CommunityExport[]>;
export declare const applySyncSettings: (account: Account, remote: SyncMetadata) => Promise<Set<string>>;
export declare const applySyncCommentDeletions: (account: Account, deleted: Set<string>) => Promise<void>;
export declare const subscribe: (communityAddress: string, accountName?: string) => Promise<void>;
export declare const unsubscribe: (communityAddress: string, accountName?: string) => Promise<void>;
export declare const blockAddress: (address: string, accountName?: string) => Promise<void>;
export declare const unblockAddress: (address: string, accountName?: string) => Promise<void>;
export declare const blockCid: (cid: string, accountName?: string) => Promise<void>;
export declare const unblockCid: (cid: string, accountName?: string) => Promise<void>;
export declare const saveComment: (commentCid: string, accountName?: string) => Promise<void>;
export declare const unsaveComment: (commentCid: string, accountName?: string) => Promise<void>;
export declare const publishComment: (publishCommentOptions: PublishCommentOptions, accountName?: string) => Promise<AccountComment>;
export declare const retryFailedComment: (failed: AccountComment, options: PublishCommentOptions, accountName?: string) => Promise<AccountComment>;
export declare const deleteComment: (commentCidOrAccountCommentIndex: string | number, accountName?: string) => Promise<void>;
export declare const publishVote: (publishVoteOptions: PublishVoteOptions, accountName?: string) => Promise<void>;
/**
 * Stops the vote publications still waiting on a challenge for a comment and restores the account
 * vote they optimistically replaced. Does nothing once the vote has been verified.
 */
export declare const abandonVote: (commentCid: string, accountName?: string) => Promise<void>;
export declare const publishCommentEdit: (publishCommentEditOptions: PublishCommentEditOptions, accountName?: string) => Promise<void>;
export declare const publishCommentModeration: (publishCommentModerationOptions: PublishCommentModerationOptions, accountName?: string) => Promise<void>;
export declare const publishCommunityEdit: (communityAddress: string, publishCommunityEditOptions: PublishCommunityEditOptions, accountName?: string) => Promise<void>;
export declare const createCommunity: (createCommunityOptions: CreateCommunityOptions, accountName?: string) => Promise<any>;
export declare const deleteCommunity: (communityAddress: string, accountName?: string) => Promise<void>;
//# sourceMappingURL=accounts-actions.d.ts.map