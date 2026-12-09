import assert from "./assert";
import type { Comment, Crosspost } from "../types";
import utils from "./utils";
import { fromString as uint8ArrayFromString } from "uint8arrays/from-string";
import PkcJs from "./pkc-js";
import { getPkcAddressFromPublicKey } from "./pkc-address";
import { getCommunityNameFromWire, getCommunityPublicKeyFromWire } from "./community-address";

/** Build the immutable wire payload required by pkc-js when publishing a crosspost. */
export const createCrosspost = (comment: Comment): Crosspost => {
  assert(
    typeof comment?.cid === "string" && comment.cid.length > 0,
    "createCrosspost comment.cid not a string",
  );
  assert(
    comment?.raw?.comment && typeof comment.raw.comment === "object",
    "createCrosspost comment.raw.comment not an object",
  );

  return {
    cid: comment.cid,
    comment: utils.clone(comment.raw.comment),
  };
};

const getShortAddress = (address: string): string => {
  try {
    return PkcJs.PKC.getShortAddress({ address }) || address;
  } catch {
    return address;
  }
};

/**
 * The fields pkc-js derives when it loads a comment, computed from the signed record a crosspost embeds:
 * the author's name, address, public key address and short address, and the community address. The
 * record carries only wire fields, so until the comment store loads the comment, these are missing.
 * Mirrors pkc-js buildRuntimeAuthor and buildRuntimeCommunityFields. The record is untrusted, so a
 * field that cannot be derived is left out.
 */
export const getEmbeddedCommentRuntimeFields = (record: Record<string, any> | undefined) => {
  if (!record || typeof record !== "object") return undefined;

  let authorPublicKey: string | undefined;
  const signaturePublicKey = record.signature?.publicKey;
  if (typeof signaturePublicKey === "string") {
    try {
      // An Ed25519 public key is 32 bytes; any other length would still encode to an address.
      if (uint8ArrayFromString(signaturePublicKey, "base64").length === 32) {
        authorPublicKey = getPkcAddressFromPublicKey(signaturePublicKey);
      }
    } catch {}
  }
  const wireAuthor = record.author && typeof record.author === "object" ? record.author : {};
  // Old signed records put a name in author.address; newer ones use author.name.
  const authorName =
    typeof wireAuthor.name === "string"
      ? wireAuthor.name
      : typeof wireAuthor.address === "string" && wireAuthor.address.includes(".")
        ? wireAuthor.address
        : undefined;
  const authorAddress = authorName || authorPublicKey;
  const author = authorAddress
    ? {
        ...(authorName ? { name: authorName } : undefined),
        address: authorAddress,
        ...(authorPublicKey ? { publicKey: authorPublicKey } : undefined),
        shortAddress: getShortAddress(authorAddress),
      }
    : undefined;

  const communityAddress =
    getCommunityNameFromWire(record) || getCommunityPublicKeyFromWire(record);
  return {
    author,
    communityAddress,
    shortCommunityAddress: communityAddress ? getShortAddress(communityAddress) : undefined,
  };
};
