import { areEquivalentCommunityAddresses } from "./community-address";

describe("community-address", () => {
  test("requires exact spelling for .bso names", () => {
    expect(areEquivalentCommunityAddresses("music-posting.bso", "music-posting.bso")).toBe(true);
    expect(areEquivalentCommunityAddresses("Music-Posting.BSO", "music-posting.bso")).toBe(false);
    expect(areEquivalentCommunityAddresses("music-posting.bso", "other-posting.bso")).toBe(false);
  });

  test("keeps .eth names separate from .bso names", () => {
    expect(areEquivalentCommunityAddresses("music-posting.eth", "music-posting.bso")).toBe(false);
    expect(areEquivalentCommunityAddresses("music-posting.bso", "music-posting.eth")).toBe(false);
  });

  test("requires exact spelling for other addresses", () => {
    expect(areEquivalentCommunityAddresses("Music-Posting.ETH", "music-posting.eth")).toBe(false);
    expect(areEquivalentCommunityAddresses("music-posting.eth", "music-posting.eth")).toBe(true);
    expect(areEquivalentCommunityAddresses("Music-Key", "music-key")).toBe(false);
    expect(areEquivalentCommunityAddresses("music-key", "music-key")).toBe(true);
  });
});
