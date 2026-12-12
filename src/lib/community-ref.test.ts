import {
  getCommunityLookupOptions,
  isCommunityRefBlocked,
  doesAddressMatchCommunityRef,
  doesCommentMatchCommunityRef,
} from "./community-ref";

describe("community refs", () => {
  test("keeps .eth identifiers separate and blocks exact stored identifiers only", () => {
    const community = { name: "board.bso", publicKey: "key" };
    expect(doesAddressMatchCommunityRef("board.eth", community, community)).toBe(false);
    expect(doesAddressMatchCommunityRef("Board.BSO", community, community)).toBe(false);
    expect(isCommunityRefBlocked({ "board.eth": true }, community, community)).toBe(false);
    expect(isCommunityRefBlocked({ "Board.BSO": true }, community, community)).toBe(false);
    expect(isCommunityRefBlocked({ "board.bso": true }, community, community)).toBe(true);
    expect(isCommunityRefBlocked({ key: true }, community, community)).toBe(true);
  });

  test("checks the stored legacy name even when the wrapper identifies the current board", () => {
    const community = { name: "board.bso", publicKey: "key" };
    const comment = {
      communityAddress: "board.bso",
      raw: { comment: { subplebbitAddress: "board.eth" } },
    };
    expect(doesCommentMatchCommunityRef(comment, community, community)).toBe(false);
    comment.raw.comment.subplebbitAddress = "board.bso";
    expect(doesCommentMatchCommunityRef(comment, community, community)).toBe(false);
  });
  test("keeps name-only community refs as names for resolver-backed lookups", () => {
    expect(getCommunityLookupOptions({ name: "blog.bitsocial.bso" })).toEqual({
      name: "blog.bitsocial.bso",
    });
  });

  test("matches a key-only record against the loaded named board's key", () => {
    const community = { name: "board.bso", publicKey: "board-key" };
    const comment = {
      communityAddress: "board.bso",
      raw: { comment: { communityPublicKey: "other-key" } },
    };
    expect(doesCommentMatchCommunityRef(comment, community, community)).toBe(false);
    comment.raw.comment.communityPublicKey = "board-key";
    expect(doesCommentMatchCommunityRef(comment, community, community)).toBe(true);
    const rotated = {
      raw: { comment: { communityName: community.name, communityPublicKey: "previous-key" } },
    };
    expect(doesCommentMatchCommunityRef(rotated, community, community)).toBe(true);
  });

  test("keeps legacy address objects as address lookups", () => {
    expect(getCommunityLookupOptions({ address: "legacy-address" } as any)).toEqual({
      address: "legacy-address",
    });
  });
});
