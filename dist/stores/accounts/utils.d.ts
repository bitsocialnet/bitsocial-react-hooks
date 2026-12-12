import { Account, Communities, AccountComment, AccountsComments, AccountsCommentsIndexes, AccountCommentsIndex, CommentCidsToAccountsComments, Comment, AccountEdit, AccountEditsSummary, AccountVote, ModerationNotificationType } from "../../types.js";
export declare const resolveAccountRole: (account: Account, community: Communities[string]) => Promise<any>;
export declare const getAccountCommunities: (account: Account, source: Communities | (() => Communities)) => Promise<any>;
export declare const getCommentCidsToAccountsComments: (accountsComments: AccountsComments) => CommentCidsToAccountsComments;
export declare const compactStoredOriginalComment: (originalComment: any) => any;
export declare const sanitizeAccountCommentForState: (comment: Comment) => any;
export declare const sanitizeStoredAccountComment: (comment: Comment) => any;
export declare const getAccountCommentsIndex: (accountComments: AccountComment[] | undefined) => AccountCommentsIndex;
export declare const getAccountsCommentsIndexes: (accountsComments: AccountsComments) => AccountsCommentsIndexes;
export declare const COMMENT_MODERATION_AUTHOR_SUMMARY_KEY = "commentModeration.author";
export declare const getAccountEditPropertySummary: (accountEdits: AccountEdit[] | undefined, previous?: AccountEditsSummary[string]) => {
    [propertyName: string]: import("../../types.js").AccountEditPropertySummary;
};
export declare const getAccountsEditsSummary: (accountEdits: {
    [commentCidOrCommunityAddress: string]: AccountEdit[];
}) => AccountEditsSummary;
interface CommentLinkDimensions {
    linkWidth?: number;
    linkHeight?: number;
    linkHtmlTagName?: "img" | "video" | "audio";
}
export declare const fetchCommentLinkDimensions: (link: string) => Promise<CommentLinkDimensions>;
export declare const signedCommentIdentity: (comment: any) => string;
export declare const isSameAccountComment: (comment: any, otherComment: any) => boolean;
export declare const getInitAccountCommentsToUpdate: (accountsComments: AccountsComments) => {
    accountComment: AccountComment;
    accountId: string;
}[];
export declare const moderationNotificationTypes: ModerationNotificationType[];
export declare const isModerationNotificationType: (type: unknown) => type is ModerationNotificationType;
export declare const getModerationNotificationKey: (type: ModerationNotificationType, cid: string) => string;
export declare const getAccountCommentDepth: (comment: Comment) => number | undefined;
export declare const getAccountCommentPostCid: (comment: Comment, ...additionalParentCandidates: (Comment | undefined)[]) => string | undefined;
export declare const getFreshestLoadedComment: (commentCid: string, ...additionalCandidates: (Comment | undefined)[]) => Comment | undefined;
export declare const addShortAddressesToAccountComment: (comment: Comment) => Comment;
export declare const addShortCommunityAddressToAccountPublication: <Publication extends AccountVote | AccountEdit | undefined>(publication: Publication) => Publication;
declare const utils: {
    getAccountCommunities: (account: Account, source: Communities | (() => Communities)) => Promise<any>;
    getCommentCidsToAccountsComments: (accountsComments: AccountsComments) => CommentCidsToAccountsComments;
    getAccountCommentsIndex: (accountComments: AccountComment[] | undefined) => AccountCommentsIndex;
    getAccountsCommentsIndexes: (accountsComments: AccountsComments) => AccountsCommentsIndexes;
    sanitizeAccountCommentForState: (comment: Comment) => any;
    sanitizeStoredAccountComment: (comment: Comment) => any;
    getAccountEditPropertySummary: (accountEdits: AccountEdit[] | undefined, previous?: AccountEditsSummary[string]) => {
        [propertyName: string]: import("../../types.js").AccountEditPropertySummary;
    };
    getAccountsEditsSummary: (accountEdits: {
        [commentCidOrCommunityAddress: string]: AccountEdit[];
    }) => AccountEditsSummary;
    fetchCommentLinkDimensions: (link: string) => Promise<CommentLinkDimensions>;
    getInitAccountCommentsToUpdate: (accountsComments: AccountsComments) => {
        accountComment: AccountComment;
        accountId: string;
    }[];
    getAccountCommentDepth: (comment: Comment) => number | undefined;
    getAccountCommentPostCid: (comment: Comment, ...additionalParentCandidates: (Comment | undefined)[]) => string | undefined;
    getFreshestLoadedComment: (commentCid: string, ...additionalCandidates: (Comment | undefined)[]) => Comment | undefined;
    addShortAddressesToAccountComment: (comment: Comment) => Comment;
    addShortCommunityAddressToAccountPublication: <Publication extends AccountVote | AccountEdit | undefined>(publication: Publication) => Publication;
    promiseAny: <T>(promises: Promise<T>[]) => Promise<T>;
};
export default utils;
//# sourceMappingURL=utils.d.ts.map