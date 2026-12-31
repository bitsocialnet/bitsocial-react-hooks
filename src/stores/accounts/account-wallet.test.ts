import { ethers } from "ethers";
import chain from "../../lib/chain";
import { getWalletMessageToSign, verifyAuthorWallet } from "../../lib/chain/author-wallet-proof";
import { restorePkcJs, setPkcJs } from "../../lib/pkc-js";
import PkcJsMock, { PKC } from "../../lib/pkc-js/pkc-js-mock";
import testUtils from "../../lib/test-utils";
import {
  createAccount,
  exportAccount,
  importAccount,
  rotateAccountEthWallet,
  setAccount,
  setActiveAccount,
} from "./accounts-actions";
import accountsStore from "./accounts-store";
import accountsDatabase from "./accounts-database";

const signer = {
  type: "ed25519",
  privateKey: "Q2dsIzBWgHZuof0Aq1KhtMhmW2z5gM8NYY0NL+daBcI",
  address: "12D3KooWNzFJQ7CCcSCZNg7925WWHMzqVS4qe663PfQ3uBNCHZQb",
};
const legacyAddress = "0x9097084f571AF3BFcc64E4dcA33FB3223071E4aB";
const hkdfAddress = "0x0968619CAB79E712Fc6536f3335d8aa4C01Bd96D";

// Sign a valid BSIP-22 proof independently, as a v7 client would have done.
const v7Backup = async (
  key: Uint8Array = Buffer.from(signer.privateKey, "base64"),
  timestamp = 1759958639,
) => {
  const wallet = new ethers.Wallet(`0x${Buffer.from(key).toString("hex")}`);
  const signature = await wallet.signMessage(
    getWalletMessageToSign(signer.address, wallet.address, timestamp),
  );
  const eth = { address: wallet.address, timestamp, signature: { signature, type: "eip191" } };
  const account = {
    version: 7,
    id: "old-device",
    name: "Imported",
    signer,
    author: { address: signer.address, wallets: { eth, sol: { address: "sol" } } },
  };
  return JSON.stringify({ account });
};

const createFreshAccount = async () => {
  vi.spyOn(PKC.prototype, "createSigner").mockResolvedValueOnce(signer);
  await createAccount("Fresh");
  const { accounts, accountNamesToAccountIds } = accountsStore.getState();
  return accounts[accountNamesToAccountIds.Fresh];
};

describe("account ETH wallets", () => {
  beforeAll(() => setPkcJs(PkcJsMock));
  beforeEach(async () => testUtils.resetDatabasesAndStores());
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => restorePkcJs());

  test("a v7 backup keeps its valid legacy proof and records seed exposure", async () => {
    const backup = await v7Backup();
    const account = await importAccount(backup);
    const original = JSON.parse(backup).account.author.wallets.eth;
    expect(original.address).toBe(legacyAddress);
    expect(verifyAuthorWallet(original, signer.address).outcome).toBe("valid");
    const migrated = {
      version: 8,
      ethWalletDerivation: "legacy",
      signerSeedExposed: true,
      author: { wallets: { eth: original } },
    };
    expect(account).toMatchObject(migrated);
    expect(JSON.parse(await exportAccount(account.name)).account).toMatchObject(migrated);
  });

  test("a v7 Bitbones backup keeps the proven tipping wallet alongside an external ETH login", async () => {
    const backup = JSON.parse(await v7Backup(new Uint8Array(32).fill(2)));
    const { wallets } = backup.account.author;
    wallets.evm = JSON.parse(await v7Backup()).account.author.wallets.eth;
    const account = await importAccount(JSON.stringify(backup));
    expect(account.author.wallets).toEqual(wallets);
    expect(account.ethWalletDerivation).toBe("legacy");
    expect(account.signerSeedExposed).toBe(true);
    expect((await chain.getAccountEthWallet(account))?.address).toBe(legacyAddress);
    expect(await chain.isAccountEthWallet(account)).toBe(false);

    // Disconnect the external login, rotate, then reconnect it with the old evm proof still present.
    await setAccount({
      ...account,
      author: { ...account.author, wallets: { ...wallets, eth: wallets.evm } },
    });
    await rotateAccountEthWallet(account.name);
    const rotated = accountsStore.getState().accounts[account.id];
    await setAccount({ ...rotated, author: { ...rotated.author, wallets } });
    const exported = await exportAccount(account.name);
    await testUtils.resetDatabasesAndStores();
    const restored = await importAccount(exported);
    expect(restored.ethWalletDerivation).toBe("hkdf-v1");
    expect((await chain.getAccountEthWallet(restored))?.address).toBe(hkdfAddress);
  });

  test("clock skew must not permanently change a proven Bitbones tipping wallet", async () => {
    const backup = JSON.parse(await v7Backup(new Uint8Array(32).fill(2)));
    const ahead = Math.floor(Date.now() / 1000) + 600;
    backup.account.author.wallets.evm = JSON.parse(
      await v7Backup(undefined, ahead),
    ).account.author.wallets.eth;
    const account = await importAccount(JSON.stringify(backup));
    expect((await chain.getAccountEthWallet(account))?.address).toBe(legacyAddress);
  });

  test("an unproven evm entry cannot select the legacy wallet", async () => {
    const backup = JSON.parse(await v7Backup(new Uint8Array(32).fill(2)));
    const { wallets } = backup.account.author;
    wallets.evm = { ...wallets.eth, address: legacyAddress };
    const account = await importAccount(JSON.stringify(backup));
    expect(account.ethWalletDerivation).toBe("hkdf-v1");
  });

  test.each(["legacy", "hkdf-v1"])(
    "renaming a %s author keeps the public-key proof",
    async (derivation) => {
      const account =
        derivation === "legacy"
          ? await importAccount(await v7Backup())
          : await createFreshAccount();
      const proof = structuredClone(account.author.wallets.eth);
      const sign = vi.spyOn(chain, "getAccountEthWallet");
      await setAccount({ ...account, author: { ...account.author, name: "alice.bso" } });
      const saved = JSON.parse(await exportAccount(account.name)).account;
      expect(saved.author.address).toBe("alice.bso");
      expect(saved.author.publicKey).toBe(signer.address);
      expect(saved.ethWalletDerivation).toBe(derivation);
      expect(saved.author.wallets.eth).toEqual(proof);
      expect(verifyAuthorWallet(saved.author.wallets.eth, saved.author.publicKey).outcome).toBe(
        "valid",
      );
      expect(sign).not.toHaveBeenCalled();
    },
  );

  test("an old profile cannot restore a rotated wallet but a fresh external wallet can be saved", async () => {
    const legacy = await importAccount(await v7Backup());
    const proof = await rotateAccountEthWallet(legacy.name);
    await expect(
      setAccount({ ...legacy, author: { ...legacy.author, displayName: "stale" } }),
    ).rejects.toThrow(/wallet/i);
    const rotated = accountsStore.getState().accounts[legacy.id];
    expect(rotated.author.wallets.eth).toEqual(proof);
    await expect(setAccount({ ...rotated, author: legacy.author })).rejects.toThrow(/wallet/i);
    expect(JSON.parse(await exportAccount(legacy.name)).account.author.wallets.eth).toEqual(proof);
    const external = JSON.parse(await v7Backup(new Uint8Array(32).fill(2))).account.author.wallets
      .eth;
    await setAccount({
      ...rotated,
      author: { ...rotated.author, wallets: { ...rotated.author.wallets, eth: external } },
    });
    const saved = JSON.parse(await exportAccount(legacy.name)).account;
    expect(saved.author.wallets.eth).toEqual(external);
    expect(saved.ethWalletDerivation).toBe("hkdf-v1");
  });

  test("explicit rotation changes only the built-in wallet and survives a backup round trip", async () => {
    const backup = await v7Backup();
    const account = await importAccount(backup);
    const previousActive = accountsStore.getState().activeAccountId;
    const returned = await rotateAccountEthWallet(account.name);
    expect(accountsStore.getState().activeAccountId).toBe(previousActive);
    const rotated = accountsStore.getState().accounts[account.id];
    expect(rotated).toMatchObject({
      signer,
      ethWalletDerivation: "hkdf-v1",
      signerSeedExposed: true,
      author: { wallets: { eth: { address: hkdfAddress }, sol: { address: "sol" } } },
    });
    const proof = rotated.author.wallets.eth;
    expect(returned).toEqual(proof);
    expect(verifyAuthorWallet(proof, signer.address).outcome).toBe("valid");
    await expect(rotateAccountEthWallet(account.name)).rejects.toThrow(/legacy/i);
    const exported = await exportAccount(account.name);
    await testUtils.resetDatabasesAndStores();
    const restored = await importAccount(exported);
    expect(restored.author.wallets.eth).toEqual(proof);
    expect(restored.ethWalletDerivation).toBe("hkdf-v1");
    expect(restored.signerSeedExposed).toBe(true);

    const merged = await importAccount(backup);
    expect(merged.id).toBe(restored.id);
    expect(merged.author.wallets.eth).toEqual(proof);
    expect(merged.ethWalletDerivation).toBe("hkdf-v1");
    expect(merged.signerSeedExposed).toBe(true);
  });

  test("merging a v7 backup into a fresh account records exposure without changing its wallet", async () => {
    const fresh = await createFreshAccount();
    expect(fresh.ethWalletDerivation).toBe("hkdf-v1");
    expect(fresh.signerSeedExposed).toBe(false);
    expect(fresh.author.wallets.eth.address).toBe(hkdfAddress);
    const cleanBackup = await exportAccount(fresh.name);
    const merged = await importAccount(await v7Backup());
    expect(merged.id).toBe(fresh.id);
    expect(merged.signerSeedExposed).toBe(true);
    expect(merged.author.wallets.eth).toEqual(fresh.author.wallets.eth);
    await importAccount(cleanBackup);
    await setAccount({ ...merged, signerSeedExposed: false });
    const saved = JSON.parse(await exportAccount(fresh.name)).account;
    expect(saved.signerSeedExposed).toBe(true);
    expect(saved.ethWalletDerivation).toBe("hkdf-v1");
    expect(saved.author.wallets.eth).toEqual(fresh.author.wallets.eth);
  });

  test("padded and unpadded backups of the same seed share the exposure flag", async () => {
    const fresh = await createFreshAccount();
    const backup = JSON.parse(await v7Backup());
    backup.account.signer.privateKey += "=";
    const merged = await importAccount(JSON.stringify(backup));
    expect(merged.id).toBe(fresh.id);
    expect(merged.signerSeedExposed).toBe(true);
    const saved = JSON.parse(await exportAccount(fresh.name)).account;
    expect(saved.signerSeedExposed).toBe(true);
    expect(saved.author.wallets.eth.address).toBe(hkdfAddress);
  });

  test("rotation refuses to overwrite a wallet saved by another tab", async () => {
    const legacy = await importAccount(await v7Backup());
    const external = JSON.parse(await v7Backup(new Uint8Array(32).fill(2))).account.author.wallets
      .eth;
    const db = accountsDatabase.accountsDatabase;
    const stored = await db.getItem<any>(legacy.id);
    stored.author.wallets.eth = external;
    await db.setItem(legacy.id, stored);
    await expect(rotateAccountEthWallet(legacy.name)).rejects.toThrow(
      /changed during wallet rotation/,
    );
    expect(await db.getItem(legacy.id)).toEqual(stored);
  });

  test("rotation refuses to overwrite an external wallet on the active account", async () => {
    const legacy = await importAccount(await v7Backup());
    const external = JSON.parse(await v7Backup(new Uint8Array(32).fill(2))).account.author.wallets
      .eth;
    await setAccount({
      ...legacy,
      author: { ...legacy.author, wallets: { ...legacy.author.wallets, eth: external } },
    });
    await setActiveAccount(legacy.name);
    await expect(rotateAccountEthWallet()).rejects.toThrow(/external/i);
    expect(accountsStore.getState().accounts[legacy.id].author.wallets.eth).toEqual(external);
    const saved = JSON.parse(await exportAccount()).account;
    expect(saved.author.wallets.eth).toEqual(external);
    expect(saved.signerSeedExposed).toBe(true);
  });

  test("rotation aborts if the account changes while the new proof is being signed", async () => {
    const account = await importAccount(await v7Backup());
    const derive = chain.getEthWalletFromPkcPrivateKey;
    vi.spyOn(chain, "getEthWalletFromPkcPrivateKey").mockImplementationOnce(async (key) => {
      await setAccount({ ...account, author: { ...account.author, name: "alice.bso" } });
      return derive(key);
    });
    await expect(rotateAccountEthWallet(account.name)).rejects.toThrow(/account changed/i);
    const saved = JSON.parse(await exportAccount(account.name)).account;
    expect(saved.author.name).toBe("alice.bso");
    expect(saved.author.wallets.eth.address).toBe(legacyAddress);
    expect(saved.ethWalletDerivation).toBe("legacy");
  });
});
