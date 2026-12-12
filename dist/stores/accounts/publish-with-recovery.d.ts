import type { ChallengeVerification } from "../../types.js";
declare const duplicateReasons: {
    readonly comment: readonly ["ERR_DUPLICATE_COMMENT", "Comment is duplicated"];
    readonly commentEdit: readonly ["ERR_DUPLICATE_COMMENT_EDIT", "CommentEdit is duplicated"];
    readonly commentModeration: readonly ["ERR_DUPLICATE_COMMENT_MODERATION", "CommentModeration is duplicated"];
    readonly vote: readonly [];
    readonly communityEdit: readonly [];
};
export declare const isPublishEndingError: (publication: any, error: any) => boolean;
type PublishAttempt = {
    type: keyof typeof duplicateReasons;
    isReplay: boolean;
    createFromSigned: (signed: any) => Promise<any>;
    onReplay: (publication: any) => void;
    canReplay?: (timeout: unknown) => boolean;
    onVerification: (verification: ChallengeVerification, alreadyPublished?: boolean) => void;
    onError: (error: any) => void;
    onRejection: (error: any) => void;
    onPublishingStateChange: (state: string, alreadyPublished?: boolean) => void;
};
export declare const publishWithRecovery: (publication: any, attempt: PublishAttempt) => Promise<void>;
export {};
//# sourceMappingURL=publish-with-recovery.d.ts.map