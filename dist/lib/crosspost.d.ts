import type { Comment, Crosspost } from "../types.js";
/** Build the immutable wire payload required by pkc-js when publishing a crosspost. */
export declare const createCrosspost: (comment: Comment) => Crosspost;
/**
 * The fields pkc-js derives when it loads a comment, computed from the signed record a crosspost embeds:
 * the author's name, address, public key address and short address, and the community address. The
 * record carries only wire fields, so until the comment store loads the comment, these are missing.
 * Mirrors pkc-js buildRuntimeAuthor and buildRuntimeCommunityFields. The record is untrusted, so a
 * field that cannot be derived is left out.
 */
export declare const getEmbeddedCommentRuntimeFields: (record: Record<string, any> | undefined) => {
    author: {
        shortAddress: string;
        publicKey?: string | undefined;
        address: any;
        name?: any;
    } | undefined;
    communityAddress: string | undefined;
    shortCommunityAddress: string | undefined;
} | undefined;
//# sourceMappingURL=crosspost.d.ts.map