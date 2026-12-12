import Logger from "@pkcprotocol/pkc-logger";
import { fromString as uint8ArrayFromString } from "uint8arrays/from-string";
import { toString as uint8ArrayToString } from "uint8arrays/to-string";
import createStore from "zustand";
import { getLogErrorCode } from "./log-tags.js";
const log = Logger({ namespace: "bitsocial-react-hooks:comment-signer" });
// Only older backups without signer.publicKey need Ed25519 in the browser.
export const useSignerKeyStore = createStore(() => ({}));
const signerPublicKeys = new WeakMap();
let loading;
const getSignerPublicKey = (signer, derivePublicKey) => {
    if (typeof signer.publicKey === "string")
        return signer.publicKey;
    if (typeof signer.privateKey !== "string")
        return;
    if (!derivePublicKey) {
        loading || (loading = import("@noble/curves/ed25519.js").then(({ ed25519 }) => useSignerKeyStore.setState({ derivePublicKey: ed25519.getPublicKey }), (error) => {
            loading = undefined;
            log.error("loading Ed25519 failed", { errorCode: getLogErrorCode(error) });
        }));
        return;
    }
    if (!signerPublicKeys.has(signer)) {
        let publicKey;
        try {
            const seed = uint8ArrayFromString(signer.privateKey.replace(/=+$/, ""), "base64");
            if (seed.length === 32)
                publicKey = uint8ArrayToString(derivePublicKey(seed), "base64");
        }
        catch (_a) {
            // A malformed backup cannot prove authorship.
        }
        signerPublicKeys.set(signer, publicKey);
    }
    return signerPublicKeys.get(signer);
};
// Only compare keys on comments whose signatures have already been verified.
export const isCommentBySigner = (comment, signer, derivePublicKey = useSignerKeyStore.getState().derivePublicKey) => {
    var _a;
    const key = (_a = comment === null || comment === void 0 ? void 0 : comment.signature) === null || _a === void 0 ? void 0 : _a.publicKey;
    if (!signer || typeof key !== "string" || !key)
        return false;
    return key === getSignerPublicKey(signer, derivePublicKey);
};
//# sourceMappingURL=comment-signer.js.map