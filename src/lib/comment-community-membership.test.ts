import { BSO_SEED_END, isHistoricalCommentCommunityMember } from "./comment-community-membership";

const community = {
  name: "board.bso",
  publicKey: "identity-key",
  signature: { publicKey: "community-signer" },
};
const createComment = () => ({
  communityAddress: "board.eth",
  raw: {
    comment: {
      communityName: "board.eth",
      communityPublicKey: "identity-key",
      timestamp: BSO_SEED_END - 1,
      signature: {
        publicKey: "author-signer",
        signedPropertyNames: ["communityName", "communityPublicKey", "timestamp"],
      },
    },
    commentUpdate: { signature: { publicKey: "community-signer" } },
  },
});

describe("historical comment community membership", () => {
  test("retains the same stored label, identity key and pre-SEED_END timestamp", () => {
    expect(isHistoricalCommentCommunityMember(createComment(), community)).toBe(true);
    const reverse = createComment();
    reverse.raw.comment.communityName = "board.bso";
    expect(isHistoricalCommentCommunityMember(reverse, { ...community, name: "board.eth" })).toBe(
      true,
    );
  });

  test.each([
    { timestamp: BSO_SEED_END },
    { timestamp: BSO_SEED_END + 1 },
    { timestamp: NaN },
    { timestamp: undefined },
    { communityName: "other.eth" },
    { communityName: "Board.eth" },
    { communityName: "board.ETH" },
    { communityPublicKey: "old-identity-key" },
    { communityPublicKey: undefined },
  ])("rejects an ineligible signed record: %j", (change) => {
    const comment = createComment();
    Object.assign(comment.raw.comment, change);
    expect(isHistoricalCommentCommunityMember(comment, community)).toBe(false);
  });

  test("requires raw signed evidence and the loaded community's update signer", () => {
    const comment = createComment();
    expect(isHistoricalCommentCommunityMember(comment.raw.comment, community)).toBe(false);
    comment.raw.comment.signature.signedPropertyNames = ["communityName", "timestamp"];
    expect(isHistoricalCommentCommunityMember(comment, community)).toBe(false);
    const otherSigned = createComment();
    otherSigned.raw.commentUpdate.signature.publicKey = "other-community-signer";
    expect(isHistoricalCommentCommunityMember(otherSigned, community)).toBe(false);
    expect(
      isHistoricalCommentCommunityMember(createComment(), { ...community, signature: undefined }),
    ).toBe(false);
  });

  test("uses a delegated community's anchor, not its rotating minter key", () => {
    const delegated = {
      ...community,
      publicKey: "minter-key",
      anchor: { publicKey: "identity-key" },
    };
    expect(isHistoricalCommentCommunityMember(createComment(), delegated)).toBe(true);
    const comment = createComment();
    comment.raw.comment.communityPublicKey = "minter-key";
    expect(isHistoricalCommentCommunityMember(comment, delegated)).toBe(false);
  });
});
