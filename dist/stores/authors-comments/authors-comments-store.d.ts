import type { PkcClient } from "../../lib/pkc-types.js";
import { AuthorCommentsOptions, Comment } from "../../types.js";
export declare const commentsPerPage = 25;
export declare const commentBufferSize = 50;
type ProfileResolution = {
    request: Promise<string>;
    subscribers: Map<string, number>;
    result?: {
        key?: string;
        error?: Error;
    };
};
type AuthorsCommentsState = {
    profileResolutions: Map<PkcClient, Map<string, ProfileResolution>>;
    subscribeToProfileName: (client: PkcClient, name: string, candidateKey: string) => () => void;
    options: {
        [authorCommentsName: string]: AuthorCommentsOptions;
    };
    loadedComments: {
        [authorCommentsName: string]: Comment[];
    };
    hasMoreBufferedComments: {
        [authorCommentsName: string]: boolean;
    };
    bufferedCommentCids: {
        [authorAddress: string]: Set<string>;
    };
    nextCommentCidsToFetch: {
        [authorAddress: string]: string | undefined;
    };
    shouldFetchNextComment: {
        [authorAddress: string]: boolean;
    };
    lastCommentCids: {
        [authorAddress: string]: string | undefined;
    };
    addAuthorCommentsToStore: Function;
    setNextCommentCidsToFetch: Function;
    incrementPageNumber: Function;
    addBufferedCommentCid: Function;
    updateLoadedComments: Function;
    setLastCommentCid: Function;
};
declare const authorsCommentsStore: import("zustand").UseBoundStore<import("zustand").StoreApi<AuthorsCommentsState>>;
export declare const resetAuthorsCommentsStore: () => Promise<void>;
export declare const resetAuthorsCommentsDatabaseAndStore: () => Promise<void>;
export default authorsCommentsStore;
//# sourceMappingURL=authors-comments-store.d.ts.map