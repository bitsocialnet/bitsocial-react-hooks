import { base32upper } from "multiformats/bases/base32";
import { CID } from "multiformats/cid";
import { useMemo } from "react";
// Metadata only. Never resolve a gateway, load an embed, or probe a remote resource.
function parseMediaUrl(value) {
    if (typeof value !== "string" ||
        !/^(?:https?|ipfs):\/\/[^/]/i.test(value) ||
        /[\s\\]/.test(value))
        return;
    try {
        const url = new URL(value);
        if (!url.hostname || url.username || url.password)
            return;
        if (url.protocol === "ipfs:") {
            if (url.port)
                return;
            CID.parse(url.hostname, url.hostname.startsWith("B") ? base32upper.decoder : undefined);
        }
        const path = decodeURIComponent(url.pathname).toLowerCase();
        return { url: url.href, path, svg: /\.svgz?$/.test(path) };
    }
    catch (_a) {
        return;
    }
}
function classifyMedia(link, tag) {
    const { path, svg } = link;
    if (svg)
        return "webpage";
    // Prefer native protocol hints, including for links without a file extension.
    if (tag === "video" || tag === "audio")
        return tag;
    if (path.endsWith(".gif"))
        return "gif";
    if (tag === "img" || /\.(?:avif|bmp|jpe?g|jfif|png|apng|webp|heic|heif)$/.test(path))
        return "image";
    if (/\.(?:mp4|m4v|webm|mov|ogv|mkv|avi|mpeg|mpg)$/.test(path))
        return "video";
    if (/\.(?:aac|flac|m4a|mp3|oga|ogg|opus|wav|weba)$/.test(path))
        return "audio";
    return "webpage";
}
/** Derive metadata for the primary link. The thumbnail is independently supplied by the community. */
export function getCommentMedia(comment) {
    const link = parseMediaUrl(comment === null || comment === void 0 ? void 0 : comment.link);
    const thumbnail = parseMediaUrl(comment === null || comment === void 0 ? void 0 : comment.thumbnailUrl);
    return {
        mediaType: link && classifyMedia(link, comment === null || comment === void 0 ? void 0 : comment.linkHtmlTagName),
        mediaUrl: link === null || link === void 0 ? void 0 : link.url,
        thumbnailUrl: (thumbnail === null || thumbnail === void 0 ? void 0 : thumbnail.svg) ? undefined : thumbnail === null || thumbnail === void 0 ? void 0 : thumbnail.url,
    };
}
/** Reuse metadata across comment updates that do not change the media fields. */
export function useCommentMedia(options) {
    var _a;
    const { link, linkHtmlTagName, thumbnailUrl } = (_a = options === null || options === void 0 ? void 0 : options.comment) !== null && _a !== void 0 ? _a : {};
    return useMemo(() => getCommentMedia({ link, linkHtmlTagName, thumbnailUrl }), [link, linkHtmlTagName, thumbnailUrl]);
}
//# sourceMappingURL=comment-media.js.map