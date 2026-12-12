import { renderHook } from "@testing-library/react";
import { getCommentMedia, useCommentMedia } from "./comment-media";

const thumbnailUrl = "https://thumb.example/preview.webp";

test.each([
  ["https://media.example/photo.JPG?format=mp4#x", undefined, "image"],
  ["https://media.example/a%2Egif", "img", "gif"],
  ["https://media.example/file.WEBM", undefined, "video"],
  ["https://media.example/file.M4A", undefined, "audio"],
  ["https://media.example/file.jpg/next?track=.mp3", undefined, "webpage"],
  ["https://youtube.com/watch?v=id", undefined, "webpage"],
  ["https://media.example/file.xyz", "iframe", "webpage"],
  ["https://media.example/file", "img", "image"],
  ["https://media.example/file.mp4", "audio", "audio"],
  ["https://media.example/file.jpg", "video", "video"],
  ["https://media.example/file.SvG", "img", "webpage"],
  [
    "ipfs://BAFYBEIHPJHKEUIQ3K6NQA3FKGEIGERI7IEBTRSUYUEY5Y6VY36N345XMBI/clip.mp4",
    undefined,
    "video",
  ],
  ["ipfs://QmeSjSinHpPnmXmspMjwiXyN6zS4E9zccariGR3jxcaWtq/clip.mp4", undefined, "video"],
])("classifies %s using its path and native %s hint", (link, linkHtmlTagName, mediaType) => {
  expect(getCommentMedia({ link, linkHtmlTagName, thumbnailUrl })).toEqual({
    mediaType,
    mediaUrl: link,
    thumbnailUrl,
  });
});

test.each([
  undefined,
  null,
  7,
  {},
  "not a url",
  "//example.com/file.png",
  "https:///file.png",
  "https://example.com/%ZZ.png",
  "https://user:password@example.com/photo.jpg",
  "javascript:alert(1)",
  "data:image/png;base64,abc",
  "file:///photo.jpg",
  "ipfs://not-a-cid/photo.jpg",
])("rejects an invalid or unsafe URL independently in either field (%j)", (value) => {
  expect(getCommentMedia({ link: value, thumbnailUrl, linkHtmlTagName: "img" })).toStrictEqual({
    mediaType: undefined,
    mediaUrl: undefined,
    thumbnailUrl,
  });
  expect(getCommentMedia({ link: thumbnailUrl, thumbnailUrl: value })).toStrictEqual({
    mediaType: "image",
    mediaUrl: thumbnailUrl,
    thumbnailUrl: undefined,
  });
});

test("missing media, SVG previews and provider URLs do not produce invented thumbnails", () => {
  expect(getCommentMedia()).toStrictEqual({
    mediaType: undefined,
    mediaUrl: undefined,
    thumbnailUrl: undefined,
  });
  expect(
    getCommentMedia({ thumbnailUrl: "https://example.com/a.%73vgz" }).thumbnailUrl,
  ).toBeUndefined();
  expect(getCommentMedia({ link: "https://youtu.be/abc" }).thumbnailUrl).toBeUndefined();
});

test("memoizes only the media fields and does not fetch", () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  const comment = {
    link: "https://example.com/track",
    linkHtmlTagName: "audio",
    thumbnailUrl,
    replyCount: 0,
  };
  const rendered = renderHook((comment) => useCommentMedia({ comment }), { initialProps: comment });
  try {
    const first = rendered.result.current;
    expect(first).toEqual({ mediaType: "audio", mediaUrl: comment.link, thumbnailUrl });
    rendered.rerender({ ...comment, replyCount: 1 });
    expect(rendered.result.current).toBe(first);
    rendered.rerender({ ...comment, linkHtmlTagName: "video" });
    expect(rendered.result.current.mediaType).toBe("video");
    rendered.rerender({ ...comment, link: "https://example.com/other" });
    expect(rendered.result.current.mediaUrl).toBe("https://example.com/other");
    rendered.rerender({ ...comment, thumbnailUrl: "javascript:alert(1)" });
    expect(rendered.result.current.thumbnailUrl).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    rendered.unmount();
    fetch.mockRestore();
  }
});
