import type { Account } from "../../types";
import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode } from "../../lib/log-tags";

const log = Logger({ namespace: "bitsocial-react-hooks:accounts:stores" });
type Handoff = (replacement?: Account) => void;
type Lifetime = {
  users: number;
  retired: boolean;
  destroying: boolean;
  replacement?: Account;
  handoffs: Set<Handoff>;
};

const clients = new WeakMap<object, Lifetime>();

function lifetime(client: object) {
  let state = clients.get(client);
  if (!state) {
    state = { users: 0, retired: false, destroying: false, handoffs: new Set() };
    clients.set(client, state);
  }
  return state;
}

function destroyIfIdle(client: any, state: Lifetime) {
  if (!state.retired || state.users || state.destroying) return;
  state.destroying = true;
  void (async () => {
    try {
      await client.destroy?.();
    } catch (error) {
      log.error("pkc client shutdown failed", { errorCode: getLogErrorCode(error) });
    }
  })();
}

// A client can outlive its account while an update, page read or publish is finishing.
export function retainClient(client: any) {
  if (!client) return () => {};
  const state = lifetime(client);
  state.users++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    state.users--;
    destroyIfIdle(client, state);
  };
}

export async function withClient<T>(client: any, work: () => Promise<T>): Promise<T> {
  const release = retainClient(client);
  try {
    return await work();
  } finally {
    release();
  }
}

export const isClientRetired = (client: any) => !!clients.get(client)?.retired;

export function getCurrentAccount(account: Account): Account | undefined {
  let current: Account | undefined = account;
  while (current) {
    const state = clients.get(current.pkc);
    if (!state?.retired) break;
    current = state.replacement;
  }
  return current;
}

export function onClientRetired(client: any, handler: Handoff) {
  if (!client) return () => {};
  const state = lifetime(client);
  if (state.retired) {
    handler(state.replacement && getCurrentAccount(state.replacement));
    return () => {};
  }
  state.handoffs.add(handler);
  return () => {
    state.handoffs.delete(handler);
  };
}

// Hand off public watches before shutdown. Private account work must check the account ID.
export function retireClient(client: any, replacement?: Account) {
  if (!client || client === replacement?.pkc) return;
  const state = lifetime(client);
  if (state.retired) return;
  const release = retainClient(client);
  state.retired = true;
  state.replacement = replacement && getCurrentAccount(replacement);
  for (const handoff of state.handoffs) {
    try {
      handoff(state.replacement);
    } catch (error) {
      log.error("pkc client handoff failed", { errorCode: getLogErrorCode(error) });
    }
  }
  state.handoffs.clear();
  release();
}
