import localForage from "localforage";
import isEqual from "../../lib/is-equal";
import type { Account } from "../../types";

// setAccount replaces fields the caller edited (including explicit removals). Fields unchanged
// from this tab's snapshot belong to the latest stored record, which another tab may have edited.
export const applyAccountChanges = (current: Account, previous: Account, next: Account) => {
  const updated = { ...current };
  for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    if (!Object.prototype.hasOwnProperty.call(next, key)) {
      delete updated[key];
    } else if (
      !Object.prototype.hasOwnProperty.call(previous, key) ||
      !isEqual(previous[key], next[key])
    ) {
      updated[key] = next[key];
    }
  }
  return updated;
};

type AccountMutation = (account: Account | null) => Account | undefined;

// Callers serialize non-IndexedDB driver writes in the accounts metadata queue. Web Locks also
// coordinate those fallback drivers across tabs when the browser provides them.
export const updateStoredAccount = async (
  database: LocalForage,
  accountId: string,
  mutate: AccountMutation,
): Promise<Account | null> => {
  await database.ready();
  if (database.driver() !== localForage.INDEXEDDB) {
    const update = async () => {
      const account = await database.getItem<Account>(accountId);
      const updated = mutate(account);
      if (updated === undefined) return account;
      await database.setItem(accountId, updated);
      return updated;
    };
    if (typeof navigator !== "undefined" && navigator.locks?.request) {
      return navigator.locks.request(`${database.config("name")}:account:${accountId}`, update);
    }
    return update();
  }

  // A getItem followed by setItem loses a simultaneous write in another tab, even when this tab
  // uses a promise queue. IndexedDB's readwrite transaction keeps the read and transform atomic
  // on HTTP origins too, where Web Locks aren't available. Use only localForage's public config.
  const { name, storeName } = database.config();
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(name!);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      db.onversionchange = () => db.close();
      let result: Account | null = null;
      let mutationError: unknown;
      let transaction: IDBTransaction;
      try {
        transaction = db.transaction(storeName!, "readwrite");
        const store = transaction.objectStore(storeName!);
        const reading = store.get(accountId);
        reading.onsuccess = () => {
          try {
            result = reading.result || null;
            const updated = mutate(result);
            if (updated !== undefined) {
              result = updated;
              store.put(updated, accountId);
            }
          } catch (error) {
            mutationError = error;
            transaction.abort();
          }
        };
      } catch (error) {
        db.close();
        reject(error);
        return;
      }
      transaction.oncomplete = () => {
        db.close();
        resolve(result);
      };
      transaction.onabort = () => {
        db.close();
        reject(mutationError || transaction.error || Error("account write aborted"));
      };
    };
  });
};
