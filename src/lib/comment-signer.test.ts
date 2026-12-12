import { isCommentBySigner, useSignerKeyStore } from "./comment-signer";

const publicKey = "C7w0aldmfDgBIL2cf9flHSxf3+o3zS9b9AWyxr9vLXg";
const privateKey = "ZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1+f4CBgoM";
const comment = { signature: { publicKey } };

describe("comment signer", () => {
  test("matches a stored public key immediately and requires both keys", () => {
    expect(isCommentBySigner(comment, { publicKey })).toBe(true);
    expect(isCommentBySigner(comment, { publicKey: "other", privateKey })).toBe(false);
    expect(isCommentBySigner(undefined, { publicKey })).toBe(false);
    expect(isCommentBySigner(comment, undefined)).toBe(false);
    expect(isCommentBySigner({}, {})).toBe(false);
    expect(isCommentBySigner(comment, {})).toBe(false);
  });

  test("loads Ed25519 for a backup missing the public key and ignores malformed keys", async () => {
    expect(isCommentBySigner(comment, { privateKey })).toBe(false);
    await vi.waitFor(() => expect(useSignerKeyStore.getState().derivePublicKey).toBeDefined());
    expect(isCommentBySigner(comment, { privateKey })).toBe(true);
    expect(isCommentBySigner(comment, { privateKey: privateKey + "=" })).toBe(true);
    expect(isCommentBySigner(comment, { privateKey: "aQ" })).toBe(false);
    expect(isCommentBySigner(comment, { privateKey: "invalid seed" })).toBe(false);
  });
});
