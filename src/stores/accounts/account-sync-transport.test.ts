// @vitest-environment node
import { createDecipheriv, hkdfSync } from "node:crypto";
import { exchangeAccountData } from "./account-sync-transport";

const syncUrl = "https://sync.example/private/";
const seedBytes = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
const seed = seedBytes.toString("base64");
const bucket = 64 * 1024;
const limit = 16 * 1024 * 1024;
const request = vi.fn<(url: string, options: RequestInit) => Promise<Response>>();
const exchange = (merge: (remote: unknown) => Promise<unknown>, signal?: AbortSignal) =>
  exchangeAccountData({ syncUrl, seed, signal, merge });
const status = (status: number) => new Response(null, { status });
const upload = (index: number) => request.mock.calls[index][1].body as Uint8Array<ArrayBuffer>;
const initialUpload = async (data: unknown) => {
  request.mockResolvedValueOnce(status(404)).mockResolvedValueOnce(status(201));
  await exchange(async () => data);
  const bytes = upload(1);
  request.mockClear();
  return bytes;
};
const stored = (bytes: Uint8Array<ArrayBuffer>) =>
  new Response(bytes, { headers: { ETag: '"remote-v2"' } });

beforeEach(() => {
  request.mockReset();
  vi.stubGlobal("fetch", request);
});
afterEach(() => vi.unstubAllGlobals());

test("a first write uses an opaque path, private request options and a padded v1 envelope", async () => {
  const data = { posts: ["private 📨"], subscriptions: ["board.bso"] };
  const signal = new AbortController().signal;
  request.mockResolvedValueOnce(status(404)).mockResolvedValueOnce(status(201));
  await exchangeAccountData({
    syncUrl,
    seed: seed.replace(/=$/, ""),
    signal,
    merge: async () => data,
  });
  const derive = (purpose: string) =>
    Buffer.from(hkdfSync("sha256", seedBytes, "", "bitsocial-account-sync/" + purpose + "/v1", 32));
  const storeId = derive("store-id");
  const endpoint = syncUrl + storeId.toString("hex");
  expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
    [endpoint, "GET"],
    [endpoint, "PUT"],
  ]);
  for (const [, options] of request.mock.calls) {
    expect(options).toMatchObject({
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrer: "",
      referrerPolicy: "no-referrer",
    });
    expect(options.signal).toBe(signal);
  }
  expect(request.mock.calls[1][1].headers).toEqual({
    "Content-Type": "application/octet-stream",
    "If-None-Match": "*",
  });

  // Decode independently, so matching bugs in the writer and reader would still fail.
  const bytes = upload(1);
  expect(bytes.byteLength).toBe(bucket);
  expect(bytes[0]).toBe(1);
  const decipher = createDecipheriv("aes-256-gcm", derive("encryption"), bytes.subarray(1, 13));
  decipher.setAAD(Buffer.concat([Buffer.from([1]), storeId]));
  decipher.setAuthTag(bytes.subarray(-16));
  const clear = Buffer.concat([decipher.update(bytes.subarray(13, -16)), decipher.final()]);
  const json = Buffer.from(JSON.stringify(data));
  expect(clear.subarray(0, json.length).equals(json)).toBe(true);
  expect(clear.subarray(json.length).every((byte) => byte === 0x20)).toBe(true);
});

test("unchanged JSON skips the PUT even when object keys are reordered", async () => {
  const data = { a: ["📝".repeat(bucket / 4)], b: 3 };
  const bytes = await initialUpload(data);
  expect(bytes.byteLength).toBe(2 * bucket);
  request.mockResolvedValueOnce(stored(bytes));
  await exchange(async (remote) => {
    expect(remote).toEqual(data);
    return { b: data.b, a: data.a };
  });
  expect(request).toHaveBeenCalledTimes(1);
});

test.each([409, 412])(
  "on %s, reread and merge against the winner using its strong ETag",
  async (conflict) => {
    const bytes = await initialUpload({ values: ["other"] });
    request
      .mockResolvedValueOnce(status(404))
      .mockResolvedValueOnce(status(conflict))
      .mockResolvedValueOnce(stored(bytes))
      .mockResolvedValueOnce(status(204));
    const merge = vi.fn(async (remote: unknown) => {
      const data = (remote ?? { values: [] }) as { values: string[] };
      data.values.push("mine");
      return data;
    });
    await exchange(merge);
    expect(merge).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[3][1].headers).toEqual({
      "If-Match": '"remote-v2"',
      "Content-Type": "application/octet-stream",
    });
    expect(upload(1).subarray(1, 13)).not.toEqual(upload(3).subarray(1, 13));
    request.mockResolvedValueOnce(stored(upload(3)));
    const check = vi.fn(async (data: unknown) => data);
    await exchange(check);
    expect(check).toHaveBeenCalledWith({ values: ["other", "mine"] });
    expect(request).toHaveBeenCalledTimes(5);
  },
);

test("read and write errors do not cause a blind overwrite or a retry", async () => {
  const merge = vi.fn(async () => ({}));
  request.mockResolvedValueOnce(status(403));
  await expect(exchange(merge)).rejects.toThrow(/read failed/);
  expect(merge).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(status(404)).mockResolvedValueOnce(status(503));
  await expect(exchange(merge)).rejects.toThrow(/write failed/);
  expect(request.mock.calls.map(([, init]) => init.method)).toEqual(["GET", "GET", "PUT"]);
});

test("three conflicting writes fail without an unconditional overwrite", async () => {
  const bytes = await initialUpload({ n: 1 });
  for (let i = 0; i < 3; i++) {
    request.mockResolvedValueOnce(stored(bytes)).mockResolvedValueOnce(status(412));
  }
  await expect(exchange(async () => ({ n: 2 }))).rejects.toThrow(/conflict/i);
  expect(request).toHaveBeenCalledTimes(6);
  for (const i of [1, 3, 5])
    expect(new Headers(request.mock.calls[i][1].headers).get("If-Match")).toBe('"remote-v2"');
  expect(upload(1).subarray(1, 13)).not.toEqual(upload(3).subarray(1, 13));
});

test("tampered envelopes, truncation and another signer's data never reach merge or PUT", async () => {
  const bytes = await initialUpload({ secret: "mine" });
  const merge = vi.fn(async () => ({}));
  for (const offset of [0, 1, 13, bytes.length - 1]) {
    const corrupted = bytes.slice();
    corrupted[offset] ^= 1;
    request.mockResolvedValueOnce(stored(corrupted));
    await expect(exchange(merge)).rejects.toThrow(/sync/i);
  }
  request.mockResolvedValueOnce(stored(bytes.slice(0, -1))).mockResolvedValueOnce(stored(bytes));
  await expect(exchange(merge)).rejects.toThrow(/invalid/i);
  await expect(
    exchangeAccountData({ syncUrl, seed: Buffer.alloc(32, 9).toString("base64"), merge }),
  ).rejects.toThrow(/sync/i);
  expect(merge).not.toHaveBeenCalled();
  expect(request.mock.calls.every(([, init]) => init.method === "GET")).toBe(true);
});

test.each([undefined, 'W/"weak"', "*", "unquoted", '"one", "two"'])(
  "rejects unusable ETag %s",
  async (etag) => {
    request.mockResolvedValueOnce(new Response("ignored", { headers: etag ? { ETag: etag } : {} }));
    const merge = vi.fn(async () => ({}));
    await expect(exchange(merge)).rejects.toThrow(/strong ETag/);
    expect(merge).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
  },
);

test("oversized encrypted responses are bounded even without a Content-Length", async () => {
  const cancel = vi.fn();
  const chunk = new Uint8Array(bucket);
  const stream = new ReadableStream({
    pull(controller) {
      controller.enqueue(chunk);
    },
    cancel,
  });
  request.mockResolvedValueOnce(new Response(stream, { headers: { ETag: '"large"' } }));
  const merge = vi.fn(async () => ({}));
  await expect(exchange(merge)).rejects.toThrow(/too large/);
  expect(merge).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledTimes(1);
});

test("the 16 MiB cap includes the header and authentication tag", async () => {
  request.mockResolvedValueOnce(status(404));
  await expect(exchange(async () => ({ data: "x".repeat(limit - 29) }))).rejects.toThrow(
    /too large/,
  );
  expect(request).toHaveBeenCalledTimes(1);
});

test.each([
  "http://sync.example",
  "http://127.0.0.1.example",
  "http://localhost.example",
  "file:///tmp/sync",
  "https://name:password@sync.example",
  syncUrl + "?secret",
  syncUrl + "#secret",
])("refuses unsafe sync endpoints before network access (%s)", async (url) => {
  await expect(
    exchangeAccountData({ syncUrl: url, seed, merge: async () => ({}) }),
  ).rejects.toThrow(/invalid/i);
  expect(request).not.toHaveBeenCalled();
});

test.each(["localhost", "127.0.0.1", "[::1]"])("allows loopback HTTP on %s", async (host) => {
  const base = "http://" + host + ":8000/store";
  request.mockResolvedValueOnce(status(404)).mockResolvedValueOnce(status(204));
  await exchangeAccountData({ syncUrl: base, seed, merge: async () => ({}) });
  const url = request.mock.calls[0][0];
  expect(url.startsWith(base + "/")).toBe(true);
  expect(url).toMatch(/\/store\/[0-9a-f]{64}$/);
});

test("platform and merge errors do not expose the endpoint or signer", async () => {
  const failure = Error(syncUrl + seed);
  request.mockRejectedValueOnce(failure).mockResolvedValueOnce(status(404));
  await expect(exchange(async () => ({}))).rejects.toThrow(/^Account sync failed$/);
  await expect(
    exchange(async () => {
      throw failure;
    }),
  ).rejects.toThrow(/^Account sync merge failed$/);
  await expect(
    exchangeAccountData({ syncUrl, seed: "invalid", merge: async () => ({}) }),
  ).rejects.toThrow(/^Invalid account sync seed$/);
  expect(request).toHaveBeenCalledTimes(2);
});

test("abort while merging prevents the write without exposing the abort reason", async () => {
  const controller = new AbortController();
  request.mockResolvedValueOnce(status(404));
  await expect(
    exchange(async () => {
      controller.abort(Error(syncUrl + seed));
      return {};
    }, controller.signal),
  ).rejects.toMatchObject({ name: "AbortError", message: "Account sync aborted" });
  expect(request).toHaveBeenCalledTimes(1);
});
