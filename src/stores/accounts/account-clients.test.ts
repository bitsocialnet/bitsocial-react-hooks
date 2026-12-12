import { setPkcJs } from "../../lib/pkc-js";
import PkcJsMock from "../../lib/pkc-js/pkc-js-mock";
import testUtils from "../../lib/test-utils";
import { createAccount, deleteAccount, setAccount } from "./accounts-actions";
import accountsDatabase from "./accounts-database";
import accountsStore from "./accounts-store";
import {
  getCurrentAccount,
  onClientRetired,
  retainClient,
  retireClient,
  withClient,
} from "./client-lifecycle";

const active = () => {
  const { accounts, activeAccountId } = accountsStore.getState();
  return accounts[activeAccountId!];
};
const changeClient = () =>
  setAccount({
    ...active(),
    pkcOptions: { ...active().pkcOptions, ipfsGatewayUrls: ["https://gateway.example"] },
  });

describe("account client ownership", () => {
  beforeAll(() => setPkcJs(PkcJsMock));
  beforeEach(async () => testUtils.resetDatabasesAndStores());
  afterEach(() => vi.restoreAllMocks());

  test("settings keep the same client until effective protocol options change", async () => {
    const original = active();
    const destroy = (original.pkc.destroy = vi.fn());
    await setAccount({ ...original, mediaIpfsGatewayUrl: "https://media.example" });
    expect(active().pkc).toBe(original.pkc);
    expect(destroy).not.toHaveBeenCalled();
    await changeClient();
    expect(active().pkc).not.toBe(original.pkc);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(getCurrentAccount(original)?.pkc).toBe(active().pkc);
  });

  test("deletion hands off public watches before destroying the old client", async () => {
    const original = active();
    const destroy = (original.pkc.destroy = vi.fn());
    await createAccount("remaining");
    const handoff = vi.fn(() => expect(destroy).not.toHaveBeenCalled());
    onClientRetired(original.pkc, handoff);
    await deleteAccount(original.name);
    expect(handoff).toHaveBeenCalledWith(active());
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(active().name).toBe("remaining");
  });

  test("a failed delete keeps the account client alive", async () => {
    const original = active();
    const destroy = (original.pkc.destroy = vi.fn());
    await createAccount("other");
    vi.spyOn(accountsDatabase, "removeAccount").mockRejectedValueOnce(Error("disk full"));
    await expect(deleteAccount(original.name)).rejects.toThrow("disk full");
    expect(destroy).not.toHaveBeenCalled();
    expect(getCurrentAccount(original)).toBe(original);
  });

  test("a failed change keeps the current client alive", async () => {
    const original = active();
    const destroy = (original.pkc.destroy = vi.fn());
    vi.spyOn(accountsDatabase, "addAccount").mockRejectedValueOnce(Error("disk full"));
    await expect(changeClient()).rejects.toThrow("disk full");
    expect(destroy).not.toHaveBeenCalled();
    expect(active().pkc).toBe(original.pkc);
  });

  test("in-flight requests hold the client through replacement, including failures", async () => {
    const original = active();
    const destroy = (original.pkc.destroy = vi.fn());
    const release = retainClient(original.pkc);
    await expect(
      withClient(original.pkc, async () => {
        await changeClient();
        release();
        release();
        expect(destroy).not.toHaveBeenCalled();
        throw Error("request failed");
      }),
    ).rejects.toThrow("request failed");
    expect(destroy).toHaveBeenCalledTimes(1);
    retireClient(original.pkc);
    expect(destroy).toHaveBeenCalledTimes(1);
  });
});
