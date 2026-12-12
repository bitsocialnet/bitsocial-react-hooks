import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode } from "../../lib/log-tags";

const log = Logger({ namespace: "bitsocial-react-hooks:accounts:stores" });
type Recovery = {
  retries: Set<() => Promise<void>>;
  settled: Set<() => void>;
};

const pending = new Map<string, Recovery>();
export const hasFailedRollbacks = (accountId: string) => pending.has(accountId);

// Keep the shared history guard without retaining the protocol client.
export function onRollbacksSettled(accountId: string, callback: () => void) {
  const recovery = pending.get(accountId);
  if (recovery) recovery.settled.add(callback);
  else callback();
}

export function clearFailedRollbacks(accountId: string) {
  const recovery = pending.get(accountId);
  if (!recovery) return;
  pending.delete(accountId);
  for (const callback of recovery.settled) callback();
}

// Concurrent exports share the same retry. A storage error rejects the export
// and leaves the failed operation queued for the next attempt.
export async function retryFailedRollbacks(accountId: string) {
  const recovery = pending.get(accountId);
  if (!recovery) return;
  for (const retry of recovery.retries) await retry();
}

export async function persistRollback(accountId: string, write: () => Promise<unknown>) {
  try {
    await write();
    return;
  } catch {
    // Retry a transient write failure once while the publication is ending.
  }
  const recovery: Recovery = pending.get(accountId) ?? { retries: new Set(), settled: new Set() };
  pending.set(accountId, recovery);
  let running: Promise<void> | undefined;
  const retry = () => {
    running ??= Promise.resolve()
      .then(write)
      .then(() => {
        recovery.retries.delete(retry);
        if (!recovery.retries.size && pending.get(accountId) === recovery)
          clearFailedRollbacks(accountId);
      })
      .finally(() => {
        running = undefined;
      });
    return running;
  };
  recovery.retries.add(retry);
  try {
    await retry();
  } catch (error) {
    log.error("publication rollback pending", { accountId, errorCode: getLogErrorCode(error) });
  }
}
