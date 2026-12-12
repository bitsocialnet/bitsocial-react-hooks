import { base32upper } from "multiformats/bases/base32";
import { CID } from "multiformats/cid";
import { useMemo } from "react";
import type { Comment, CommentMedia, UseCommentMediaOptions } from "../types";

// Metadata only. Never resolve a gateway, load an embed, or probe a remote resource.
function parseMediaUrl(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^(?:https?|ipfs):\/\/[^/]/i.test(value) ||
    /[\s\\]/.test(value)
  )
    return;
  try {
    const url = new URL(value);
    if (!url.hostname || url.username || url.password) return;
    if (url.protocol === "ipfs:") {
      if (url.port) return;
      CID.parse(url.hostname, url.hostname.startsWith("B") ? base32upper.decoder : undefined);
    }
    const path = decodeURIComponent(url.pathname).toLowerCase();
    return { url: url.href, path, svg: /\.svgz?$/.test(path) };
  } catch {
    return;
  }
}

function classifyMedia(
  link: NonNullable<ReturnType<typeof parseMediaUrl>>,
  tag: unknown,
): CommentMedia["mediaType"] {
  const { path, svg } = link;
  if (svg) return "webpage";
  // Prefer native protocol hints, including for links without a file extension.
  if (tag === "video" || tag === "audio") return tag;
  if (path.endsWith(".gif")) return "gif";
  if (tag === "img" || /\.(?:avif|bmp|jpe?g|jfif|png|apng|webp|heic|heif)$/.test(path))
    return "image";
  if (/\.(?:mp4|m4v|webm|mov|ogv|mkv|avi|mpeg|mpg)$/.test(path)) return "video";
  if (/\.(?:aac|flac|m4a|mp3|oga|ogg|opus|wav|weba)$/.test(path)) return "audio";
  return "webpage";
}

/** Derive metadata for the primary link. The thumbnail is independently supplied by the community. */
export function getCommentMedia(comment?: Comment): CommentMedia {
  const link = parseMediaUrl(comment?.link);
  const thumbnail = parseMediaUrl(comment?.thumbnailUrl);
  return {
    mediaType: link && classifyMedia(link, comment?.linkHtmlTagName),
    mediaUrl: link?.url,
    thumbnailUrl: thumbnail?.svg ? undefined : thumbnail?.url,
  };
}

/** Reuse metadata across comment updates that do not change the media fields. */
export function useCommentMedia(options?: UseCommentMediaOptions): CommentMedia {
  const { link, linkHtmlTagName, thumbnailUrl } = options?.comment ?? {};
  return useMemo(
    () => getCommentMedia({ link, linkHtmlTagName, thumbnailUrl }),
    [link, linkHtmlTagName, thumbnailUrl],
  );
}
