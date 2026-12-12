import isEqual from "../../lib/is-equal";

const VERSION = 1;
const BUCKET = 64 * 1024;
const LIMIT = 16 * 1024 * 1024;
const NONCE_BYTES = 12;
const OVERHEAD = 1 + NONCE_BYTES + 16; // version, nonce, GCM tag
const utf8 = new TextEncoder();

type ExchangeOptions = {
  syncUrl: string;
  seed: string;
  signal?: AbortSignal;
  merge: (remote: unknown | undefined) => Promise<unknown>;
};

// Only errors we construct with fixed messages may cross this boundary. Platform errors
// can contain the entire URL, a rejected key, or part of the decrypted JSON.
class SyncError extends Error {}

const parseEndpoint = (syncUrl: string) => {
  let url: URL;
  try {
    url = new URL(syncUrl);
  } catch {
    throw new SyncError("Invalid account sync URL");
  }
  const local =
    url.hostname === "localhost" ||
    url.hostname === "[::1]" ||
    /^127(?:\.\d{1,3}){3}$/.test(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && local)) ||
    url.username ||
    url.password ||
    /[?#]/.test(syncUrl)
  )
    throw new SyncError("Invalid account sync URL");
  return url;
};

const deriveKeys = async (seed: string) => {
  if (!globalThis.crypto?.subtle) throw new SyncError("Account sync requires Web Crypto");
  if (typeof seed !== "string" || !/^[A-Za-z0-9+/]{43}=?$/.test(seed))
    throw new SyncError("Invalid account sync seed");
  const bytes = Uint8Array.from(atob(seed), (c) => c.charCodeAt(0));
  const source = await crypto.subtle.importKey("raw", bytes, "HKDF", false, [
    "deriveKey",
    "deriveBits",
  ]);
  const params = (purpose: string) => ({
    name: "HKDF",
    hash: "SHA-256",
    salt: new Uint8Array(0),
    info: utf8.encode("bitsocial-account-sync/" + purpose + "/v1"),
  });
  const key = await crypto.subtle.deriveKey(
    params("encryption"),
    source,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const storeId = new Uint8Array(await crypto.subtle.deriveBits(params("store-id"), source, 256));
  const additionalData = new Uint8Array([VERSION, ...storeId]);
  return {
    key,
    additionalData,
    id: Array.from(storeId, (byte) => byte.toString(16).padStart(2, "0")).join(""),
  };
};

type Keys = Awaited<ReturnType<typeof deriveKeys>>;

const encrypt = async (json: string, { key, additionalData }: Keys) => {
  // Include the envelope in the size bucket. ASCII spaces are legal JSON whitespace.
  const encoded = utf8.encode(json);
  const size = Math.ceil((encoded.length + OVERHEAD) / BUCKET) * BUCKET;
  if (size > LIMIT) throw new SyncError("Account sync data too large");
  const padded = new Uint8Array(size - OVERHEAD);
  padded.set(encoded);
  padded.fill(0x20, encoded.length);

  const envelope = new Uint8Array(size);
  envelope[0] = VERSION;
  const iv = crypto.getRandomValues(envelope.subarray(1, 1 + NONCE_BYTES));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData },
    key,
    padded,
  );
  envelope.set(new Uint8Array(encrypted), 1 + NONCE_BYTES);
  return envelope;
};

const discard = (response: Response) => {
  void response.body?.cancel().catch(() => {});
};

const decrypt = async (response: Response, { key, additionalData }: Keys) => {
  // Do not trust Content-Length or buffer an unbounded chunked response.
  if (Number(response.headers.get("Content-Length")) > LIMIT) {
    discard(response);
    throw new SyncError("Account sync data too large");
  }
  if (!response.body) throw new SyncError("Invalid account sync data");
  const reader = response.body.getReader();
  let envelope = new Uint8Array(BUCKET);
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const nextSize = size + value.byteLength;
    if (nextSize > LIMIT) {
      void reader.cancel().catch(() => {});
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
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData },
    key,
    envelope.subarray(1 + NONCE_BYTES, size),
  );
  return new TextDecoder("utf-8", { fatal: true }).decode(plaintext).trimEnd();
};

export async function exchangeAccountData({
  syncUrl,
  seed,
  signal,
  merge,
}: ExchangeOptions): Promise<void> {
  try {
    signal?.throwIfAborted();
    const url = parseEndpoint(syncUrl);
    const keys = await deriveKeys(seed);
    url.pathname = url.pathname.replace(/\/+$/, "") + "/" + keys.id;
    const options: RequestInit = {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrer: "",
      referrerPolicy: "no-referrer",
      signal,
    };
    for (let attempt = 0; attempt < 3; attempt++) {
      signal?.throwIfAborted();
      const response = await fetch(url.href, { ...options, method: "GET" });
      let remoteJson: string | undefined;
      const headers: Record<string, string> = { "Content-Type": "application/octet-stream" };
      if (response.status === 200) {
        const etag = response.headers.get("ETag");
        if (!etag || !/^"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag)) {
          discard(response);
          throw new SyncError("Account sync requires a strong ETag");
        }
        headers["If-Match"] = etag;
        remoteJson = await decrypt(response, keys);
      } else {
        discard(response);
        if (response.status !== 404) throw new SyncError("Account sync read failed");
        headers["If-None-Match"] = "*";
      }

      signal?.throwIfAborted();
      let json: string | undefined;
      try {
        const merged = await merge(remoteJson === undefined ? undefined : JSON.parse(remoteJson));
        json = JSON.stringify(merged);
      } catch {
        throw new SyncError("Account sync merge failed");
      }
      signal?.throwIfAborted();
      if (!json) throw new SyncError("Invalid account sync data");
      // Each UTF-16 code unit takes at least one UTF-8 byte. Check before parsing
      // another copy for equality or allocating the UTF-8 buffer.
      if (json.length + OVERHEAD > LIMIT) throw new SyncError("Account sync data too large");
      // Compare JSON snapshots, even when merge mutated its input or changed key order.
      if (
        remoteJson !== undefined &&
        (remoteJson === json || isEqual(JSON.parse(remoteJson), JSON.parse(json)))
      )
        return;
      const body = await encrypt(json, keys);
      signal?.throwIfAborted();
      const result = await fetch(url.href, { ...options, method: "PUT", headers, body });
      discard(result);
      signal?.throwIfAborted();
      if (result.ok) return;
      if (result.status !== 409 && result.status !== 412)
        throw new SyncError("Account sync write failed");
    }
    throw new SyncError("Account sync conflict after three attempts");
  } catch (error) {
    if (signal?.aborted) throw new DOMException("Account sync aborted", "AbortError");
    if (error instanceof SyncError) throw error;
    throw new SyncError("Account sync failed");
  }
}
