import type { Account } from "../../types.js";
import type { ChallengeVerification } from "../../types.js";
export declare const pendingExpirySeconds: number;
declare const duplicateReasons: {
    readonly comment: readonly ["ERR_DUPLICATE_COMMENT", "Comment is duplicated"];
    readonly commentEdit: readonly ["ERR_DUPLICATE_COMMENT_EDIT", "CommentEdit is duplicated"];
    readonly commentModeration: readonly ["ERR_DUPLICATE_COMMENT_MODERATION", "CommentModeration is duplicated"];
    readonly vote: readonly [];
    readonly communityEdit: readonly [];
};
export declare const isPublishEndingError: (publication: any, error: any) => boolean;
export declare function withSyncHistory<T>(accountId: string, merge: () => Promise<T>): Promise<T>;
export declare const getPublicationGeneration: (accountId: string) => number;
export declare const isPublishing: (accountId: string) => boolean;
export declare function withPublisher<T>(account: Account, work: () => Promise<T>): Promise<T>;
export declare const getPendingEdits: (accountId: string) => any[];
export declare const releasePublicationClient: (publication: object) => void;
export declare const resetPublications: () => void;
type PublishAttempt = {
    account: Account;
    type: keyof typeof duplicateReasons;
    isReplay: boolean;
    onUnconfirmed?: (error: Error) => Promise<void>;
    createFromSigned: (signed: any) => Promise<any>;
    onReplay: (publication: any) => void;
    canReplay?: (timeout: unknown) => boolean;
    onVerification: (verification: ChallengeVerification, alreadyPublished?: boolean) => void;
    onError: (error: any) => void;
    onRejection: (error: any) => void;
    onStop?: () => Promise<void> | void;
    onPublishingStateChange: (state: string, alreadyPublished?: boolean) => void;
};
export declare const publishWithRecovery: (publication: any, attempt: PublishAttempt) => Promise<void>;
export {};
//# sourceMappingURL=publish-with-recovery.d.ts.map