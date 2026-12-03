import {
  getCommunityLookupOptions,
  isCommunityRefBlocked,
  doesAddressMatchCommunityRef,
} from "./community-ref";

describe("community refs", () => {
  test("keeps .eth identifiers separate and blocks exact stored identifiers only", () => {
    const community = { name: "board.bso", publicKey: "key" };
    expect(doesAddressMatchCommunityRef("board.eth", community, community)).toBe(false);
    expect(isCommunityRefBlocked({ "board.eth": true }, community, community)).toBe(false);
    expect(isCommunityRefBlocked({ "Board.BSO": true }, community, community)).toBe(false);
    expect(isCommunityRefBlocked({ "board.bso": true }, community, community)).toBe(true);
    expect(isCommunityRefBlocked({ key: true }, community, community)).toBe(true);
  });
  test("keeps name-only community refs as names for resolver-backed lookups", () => {
    expect(getCommunityLookupOptions({ name: "blog.bitsocial.bso" })).toEqual({
      name: "blog.bitsocial.bso",
    });
  });

  test("keeps legacy address objects as address lookups", () => {
    expect(getCommunityLookupOptions({ address: "legacy-address" } as any)).toEqual({
      address: "legacy-address",
    });
  });
});
