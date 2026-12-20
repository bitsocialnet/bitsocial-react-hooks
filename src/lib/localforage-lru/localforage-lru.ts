import localForage from "localforage";

// the database made active by the last rotation holds the highest generation under this key, so a
// reload finds the active database even after removeItem changed how many items each one holds
const activeGenerationKey = "__localForageLruActiveGeneration";

// A promotion or rotation can touch either database. Use the same lock as older
// notification writers, including for clears of an instance that isn't open here.
// Without Web Locks only calls within this module can be serialized.
const pending = new Map<string, Promise<unknown>>();
async function withCacheLock<T>(name: string, work: () => Promise<T>, shared = false): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return shared
      ? navigator.locks.request(name, { mode: "shared" }, work)
      : navigator.locks.request(name, work);
  }
  const previous = pending.get(name);
  const next = (previous ?? Promise.resolve()).then(work, work);
  pending.set(name, next);
  try {
    return await next;
  } finally {
    if (pending.get(name) === next) pending.delete(name);
  }
}

function createLocalForageInstance(localForageLruOptions: any): any {
  if (typeof localForageLruOptions?.size !== "number") {
    throw Error(
      `LocalForageLru.createInstance localForageLruOptions.size '${localForageLruOptions?.size}' not a number`,
    );
  }
  const { size, ...options } = localForageLruOptions;
  const { name } = options;
  const first = localForage.createInstance(options);
  const second = localForage.createInstance({ ...options, name: name + "2" });

  // Counts and generation belong to the operation holding the lock. A different
  // tab can fill, rotate or clear the cache between any two operations here.
  async function loadGeneration() {
    const [firstSize, secondSize, firstMarker, secondMarker] = await Promise.all([
      first.length(),
      second.length(),
      first.getItem(activeGenerationKey),
      second.getItem(activeGenerationKey),
    ]);
    const a = typeof firstMarker === "number" ? firstMarker : -1;
    const b = typeof secondMarker === "number" ? secondMarker : -1;
    // Legacy caches have no marker. The full database is the previous one.
    const useFirst =
      a !== -1 || b !== -1
        ? a > b
        : (firstSize >= secondSize && firstSize !== size) || secondSize === size;
    return {
      active: useFirst ? first : second,
      previous: useFirst ? second : first,
      count: useFirst ? firstSize - Number(a !== -1) : secondSize - Number(b !== -1),
      generation: Math.max(a, b, 0),
      unmarkedPrevious: a === -1 && b === -1 && (useFirst ? secondSize : firstSize) > 0,
    };
  }
  type Generation = Awaited<ReturnType<typeof loadGeneration>>;

  async function loadWritableGeneration() {
    const cache = await loadGeneration();
    if (cache.count < size) return cache;
    // The last write filled its database but clearing or marking the next
    // one failed. Finish that rotation before admitting any more rows.
    await rotateIfFull(cache, true);
    return loadGeneration();
  }

  async function readRow<T>(key: string) {
    const cache = await loadWritableGeneration();
    const [active, previous] = await Promise.all([
      cache.active.getItem<T>(key),
      cache.previous.getItem<T>(key),
    ]);
    return { cache, active, previous };
  }

  async function rotateIfFull(cache: Generation, recovering = false) {
    if (cache.count + 1 < size) return;
    await cache.previous.clear();
    try {
      await cache.previous.setItem(activeGenerationKey, cache.generation + 1);
    } catch (error: any) {
      if (recovering) throw error;
      console.error("localforageLru updateDatabases setItem active generation error", {
        error,
        errorMessage: error?.message,
      });
    }
  }

  async function insert(cache: Generation, key: string, value: any) {
    try {
      await cache.active.setItem(key, value);
    } catch (error: any) {
      console.error("localforageLru updateDatabases setItem error", {
        error,
        errorMessage: error?.message,
        key,
        value,
      });
      if (error?.message?.includes?.("unit storage quota has been exceeded")) return;
      throw error;
    }
    await rotateIfFull(cache);
  }

  async function listKeys() {
    const [cache, a, b] = await Promise.all([loadGeneration(), first.keys(), second.keys()]);
    const keys = new Set(cache.active === first ? [...a, ...b] : [...b, ...a]);
    keys.delete(activeGenerationKey);
    return { cache, keys: [...keys] };
  }

  return {
    getItem: async function (key: string) {
      // Allow parallel cache hits and misses. Only a previous-generation hit writes.
      const row = await withCacheLock(
        name,
        async () => {
          const [a, b] = await Promise.all([first.getItem(key), second.getItem(key)]);
          if (a == null && b == null) return;
          const cache = await loadGeneration();
          if (cache.count >= size) return null; // finish the rotation under an exclusive lock
          return cache.active === first ? a : b;
        },
        true,
      );
      if (row !== null) return row;

      // Another writer can win between the shared read and this exclusive lock.
      return withCacheLock(name, async () => {
        const { cache, active, previous } = await readRow(key);
        if (active != null) return active;
        if (previous != null) {
          await insert(cache, key, previous);
          return previous;
        }
      });
    },
    updateItem: function <T>(key: string, update: (current: T | null) => T) {
      return withCacheLock(name, async () => {
        const { cache, active, previous } = await readRow<T>(key);
        const next = update(active ?? previous);
        // Unlike best-effort cache inserts, a caller merging a row needs write failures.
        await cache.active.setItem(key, next);
        if (active == null) await rotateIfFull(cache);
        return next;
      });
    },
    setItem: function (key: string, value: any) {
      return withCacheLock(name, async () => {
        const cache = await loadWritableGeneration();
        if ((await cache.active.getItem(key)) == null) return insert(cache, key, value);
        try {
          await cache.active.setItem(key, value);
        } catch (error: any) {
          console.error("localforageLru.setItem setItem error", {
            error,
            errorMessage: error?.message,
            key,
            value,
          });
          throw error;
        }
      });
    },
    removeItem: function (key: string) {
      return withCacheLock(name, async () => {
        const cache = await loadGeneration();
        try {
          await cleanBoth(first.removeItem(key), second.removeItem(key));
        } finally {
          // Pin the generation inferred before deletion changed the counts, but
          // let both removals free space before allocating a missing marker.
          if (cache.count >= size) await rotateIfFull(cache, true);
          else if (cache.unmarkedPrevious) await cache.active.setItem(activeGenerationKey, 1);
        }
      });
    },
    clear: function () {
      return clearDatabases(name, first, second);
    },
    key: async function (keyIndex: number) {
      throw Error("not implemented");
    },
    keys: function () {
      return withCacheLock(name, async () => (await listKeys()).keys, true);
    },
    entries: function () {
      return withCacheLock(
        name,
        async () => {
          const { cache, keys } = await listKeys();
          return Promise.all(
            keys.map(async (key) => {
              const [active, previous] = await Promise.all([
                cache.active.getItem(key),
                cache.previous.getItem(key),
              ]);
              return [key, active ?? previous];
            }),
          );
        },
        true,
      );
    },
    length: async function () {
      throw Error("not implemented");
    },
  };
}

// Keep the lock until both stores settle, even when one operation rejects.
async function cleanBoth(first: Promise<void>, second: Promise<void>) {
  const results = await Promise.allSettled([first, second]);
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
}

function clearDatabases(name: string, first: LocalForage, second: LocalForage) {
  return withCacheLock(name, () => cleanBoth(first.clear(), second.clear()));
}

export const instances: any = {};

const createInstance = (localForageLruOptions: any) => {
  if (typeof localForageLruOptions?.name !== "string") {
    throw Error(
      `LocalForageLru.createInstance localForageLruOptions.name '${localForageLruOptions?.name}' not a string`,
    );
  }
  if (instances[localForageLruOptions.name]) {
    if (localForageLruOptions.size) {
      throw Error(
        `LocalForageLru.createInstance with name '${localForageLruOptions.name}' already created, remove localForageLruOptions.size, size cannot be changed`,
      );
    }
    return instances[localForageLruOptions.name];
  }
  instances[localForageLruOptions.name] = createLocalForageInstance(localForageLruOptions);
  return instances[localForageLruOptions.name];
};

// clear an instance's databases, also when this session hasn't created the instance, e.g. the
// databases of an account that wasn't loaded
const clearInstance = async (name: string) => {
  if (instances[name]) {
    await instances[name].clear();
    return;
  }
  await clearDatabases(
    name,
    localForage.createInstance({ name }),
    localForage.createInstance({ name: name + "2" }),
  );
};

export default { createInstance, clearInstance };
