var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import isEqual from "../../lib/is-equal.js";
const VERSION = 1;
const BUCKET = 64 * 1024;
const LIMIT = 16 * 1024 * 1024;
const NONCE_BYTES = 12;
const OVERHEAD = 1 + NONCE_BYTES + 16; // version, nonce, GCM tag
const utf8 = new TextEncoder();
// Only errors we construct with fixed messages may cross this boundary. Platform errors
// can contain the entire URL, a rejected key, or part of the decrypted JSON.
class SyncError extends Error {
}
const parseEndpoint = (syncUrl) => {
    let url;
    try {
        url = new URL(syncUrl);
    }
    catch (_a) {
        throw new SyncError("Invalid account sync URL");
    }
    const local = url.hostname === "localhost" ||
        url.hostname === "[::1]" ||
        /^127(?:\.\d{1,3}){3}$/.test(url.hostname);
    if ((url.protocol !== "https:" && !(url.protocol === "http:" && local)) ||
        url.username ||
        url.password ||
        /[?#]/.test(syncUrl))
        throw new SyncError("Invalid account sync URL");
    return url;
};
const deriveKeys = (seed) => __awaiter(void 0, void 0, void 0, function* () {
    var _a;
    if (!((_a = globalThis.crypto) === null || _a === void 0 ? void 0 : _a.subtle))
        throw new SyncError("Account sync requires Web Crypto");
    if (typeof seed !== "string" || !/^[A-Za-z0-9+/]{43}=?$/.test(seed))
        throw new SyncError("Invalid account sync seed");
    const bytes = Uint8Array.from(atob(seed), (c) => c.charCodeAt(0));
    const source = yield crypto.subtle.importKey("raw", bytes, "HKDF", false, [
        "deriveKey",
        "deriveBits",
    ]);
    const params = (purpose) => ({
        name: "HKDF",
        hash: "SHA-256",
        salt: new Uint8Array(0),
        info: utf8.encode("bitsocial-account-sync/" + purpose + "/v1"),
    });
    const key = yield crypto.subtle.deriveKey(params("encryption"), source, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const storeId = new Uint8Array(yield crypto.subtle.deriveBits(params("store-id"), source, 256));
    const additionalData = new Uint8Array([VERSION, ...storeId]);
    return {
        key,
        additionalData,
        id: Array.from(storeId, (byte) => byte.toString(16).padStart(2, "0")).join(""),
    };
});
const encrypt = (json_1, _a) => __awaiter(void 0, [json_1, _a], void 0, function* (json, { key, additionalData }) {
    // Include the envelope in the size bucket. ASCII spaces are legal JSON whitespace.
    const encoded = utf8.encode(json);
    const size = Math.ceil((encoded.length + OVERHEAD) / BUCKET) * BUCKET;
    if (size > LIMIT)
        throw new SyncError("Account sync data too large");
    const padded = new Uint8Array(size - OVERHEAD);
    padded.set(encoded);
    padded.fill(0x20, encoded.length);
    const envelope = new Uint8Array(size);
    envelope[0] = VERSION;
    const iv = crypto.getRandomValues(envelope.subarray(1, 1 + NONCE_BYTES));
    const encrypted = yield crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, key, padded);
    envelope.set(new Uint8Array(encrypted), 1 + NONCE_BYTES);
    return envelope;
});
const discard = (response) => {
    var _a;
    void ((_a = response.body) === null || _a === void 0 ? void 0 : _a.cancel().catch(() => { }));
};
const decrypt = (response_1, _a) => __awaiter(void 0, [response_1, _a], void 0, function* (response, { key, additionalData }) {
    // Do not trust Content-Length or buffer an unbounded chunked response.
    if (Number(response.headers.get("Content-Length")) > LIMIT) {
        discard(response);
        throw new SyncError("Account sync data too large");
    }
    if (!response.body)
        throw new SyncError("Invalid account sync data");
    const reader = response.body.getReader();
    let envelope = new Uint8Array(BUCKET);
    let size = 0;
    while (true) {
        const { done, value } = yield reader.read();
        if (done)
            break;
        const nextSize = size + value.byteLength;
        if (nextSize > LIMIT) {
            void reader.cancel().catch(() => { });
            throw new SyncError("Account sync data too large");
        }
        if (nextSize > envelope.length) {
            const larger = new Uint8Array(Math.min(LIMIT, Math.max(envelope.length * 2, nextSize)));
            larger.set(envelope);
            envelope = larger;
        }
        envelope.set(value, size);
        size = nextSize;
    }
    if (size % BUCKET !== 0 || envelope[0] !== VERSION)
        throw new SyncError("Invalid account sync data");
    const iv = envelope.subarray(1, 1 + NONCE_BYTES);
    const plaintext = yield crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData }, key, envelope.subarray(1 + NONCE_BYTES, size));
    return new TextDecoder("utf-8", { fatal: true }).decode(plaintext).trimEnd();
});
export function exchangeAccountData(_a) {
    return __awaiter(this, arguments, void 0, function* ({ syncUrl, seed, signal, merge, }) {
        try {
            signal === null || signal === void 0 ? void 0 : signal.throwIfAborted();
            const url = parseEndpoint(syncUrl);
            const keys = yield deriveKeys(seed);
            url.pathname = url.pathname.replace(/\/+$/, "") + "/" + keys.id;
            const options = {
                cache: "no-store",
                credentials: "omit",
                redirect: "error",
                referrer: "",
                referrerPolicy: "no-referrer",
                signal,
            };
            for (let attempt = 0; attempt < 3; attempt++) {
                signal === null || signal === void 0 ? void 0 : signal.throwIfAborted();
                const response = yield fetch(url.href, Object.assign(Object.assign({}, options), { method: "GET" }));
                let remoteJson;
                const headers = { "Content-Type": "application/octet-stream" };
                if (response.status === 200) {
                    const etag = response.headers.get("ETag");
                    if (!etag || !/^"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag)) {
                        discard(response);
                        throw new SyncError("Account sync requires a strong ETag");
                    }
                    headers["If-Match"] = etag;
                    remoteJson = yield decrypt(response, keys);
                }
                else {
                    discard(response);
                    if (response.status !== 404)
                        throw new SyncError("Account sync read failed");
                    headers["If-None-Match"] = "*";
                }
                signal === null || signal === void 0 ? void 0 : signal.throwIfAborted();
                let json;
                try {
                    const merged = yield merge(remoteJson === undefined ? undefined : JSON.parse(remoteJson));
                    json = JSON.stringify(merged);
                }
                catch (_b) {
                    throw new SyncError("Account sync merge failed");
                }
                signal === null || signal === void 0 ? void 0 : signal.throwIfAborted();
                if (!json)
                    throw new SyncError("Invalid account sync data");
                // Each UTF-16 code unit takes at least one UTF-8 byte. Check before parsing
                // another copy for equality or allocating the UTF-8 buffer.
                if (json.length + OVERHEAD > LIMIT)
                    throw new SyncError("Account sync data too large");
                // Compare JSON snapshots, even when merge mutated its input or changed key order.
                if (remoteJson !== undefined &&
                    (remoteJson === json || isEqual(JSON.parse(remoteJson), JSON.parse(json))))
                    return;
                const body = yield encrypt(json, keys);
                signal === null || signal === void 0 ? void 0 : signal.throwIfAborted();
                const result = yield fetch(url.href, Object.assign(Object.assign({}, options), { method: "PUT", headers, body }));
                discard(result);
                signal === null || signal === void 0 ? void 0 : signal.throwIfAborted();
                if (result.ok)
                    return;
                if (result.status !== 409 && result.status !== 412)
                    throw new SyncError("Account sync write failed");
            }
            throw new SyncError("Account sync conflict after three attempts");
        }
        catch (error) {
            if (signal === null || signal === void 0 ? void 0 : signal.aborted)
                throw new DOMException("Account sync aborted", "AbortError");
            if (error instanceof SyncError)
                throw error;
            throw new SyncError("Account sync failed");
        }
    });
}
//# sourceMappingURL=account-sync-transport.js.map