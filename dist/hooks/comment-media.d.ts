import type { Comment, CommentMedia, UseCommentMediaOptions } from "../types.js";
/** Derive metadata for the primary link. The thumbnail is independently supplied by the community. */
export declare function getCommentMedia(comment?: Comment): CommentMedia;
/** Reuse metadata across comment updates that do not change the media fields. */
export declare function useCommentMedia(options?: UseCommentMediaOptions): CommentMedia;
//# sourceMappingURL=comment-media.d.ts.map