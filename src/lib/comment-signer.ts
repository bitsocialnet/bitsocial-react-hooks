import Logger from "@pkcprotocol/pkc-logger";
import { fromString as uint8ArrayFromString } from "uint8arrays/from-string";
import { toString as uint8ArrayToString } from "uint8arrays/to-string";
import createStore from "zustand";
import type { Comment } from "../types";
import { getLogErrorCode } from "./log-tags";

const log = Logger({ namespace: "bitsocial-react-hooks:comment-signer" });
type Signer = { privateKey?: string; publicKey?: string };
type DerivePublicKey = (seed: Uint8Array) => Uint8Array;

// Only older backups without signer.publicKey need Ed25519 in the browser.
export const useSignerKeyStore = createStore<{ derivePublicKey?: DerivePublicKey }>(() => ({}));
const signerPublicKeys = new WeakMap<Signer, string | undefined>();
let loading: Promise<void> | undefined;

const getSignerPublicKey = (signer: Signer, derivePublicKey?: DerivePublicKey) => {
  if (typeof signer.publicKey === "string") return signer.publicKey;
  if (typeof signer.privateKey !== "string") return;
  if (!derivePublicKey) {
    loading ||= import("@noble/curves/ed25519.js").then(
      ({ ed25519 }) => useSignerKeyStore.setState({ derivePublicKey: ed25519.getPublicKey }),
      (error) => {
        loading = undefined;
        log.error("loading Ed25519 failed", { errorCode: getLogErrorCode(error) });
      },
    );
    return;
  }
  if (!signerPublicKeys.has(signer)) {
    let publicKey: string | undefined;
    try {
      const seed = uint8ArrayFromString(signer.privateKey.replace(/=+$/, ""), "base64");
      if (seed.length === 32) publicKey = uint8ArrayToString(derivePublicKey(seed), "base64");
    } catch {
      // A malformed backup cannot prove authorship.
    }
    signerPublicKeys.set(signer, publicKey);
  }
  return signerPublicKeys.get(signer);
};

// Only compare keys on comments whose signatures have already been verified.
export const isCommentBySigner = (
  comment: Comment | undefined,
  signer: Signer | undefined,
  derivePublicKey = useSignerKeyStore.getState().derivePublicKey,
): boolean => {
  const key = comment?.signature?.publicKey;
  if (!signer || typeof key !== "string" || !key) return false;
  return key === getSignerPublicKey(signer, derivePublicKey);
};
