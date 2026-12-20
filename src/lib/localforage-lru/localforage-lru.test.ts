import localForage from "localforage";
import localForageLru, { instances } from "./localforage-lru";

let dbCount = 0;
const getNewTestDbName = () => `testDb${++dbCount}-`;

describe("localForageLru", () => {
  test("get last recently used", async () => {
    const name = getNewTestDbName();
    const testDatabase = localForageLru.createInstance({ name, size: 4 });

    await testDatabase.setItem("one", 1);
    await testDatabase.setItem("two", 2);
    await testDatabase.setItem("three", 3);
    await testDatabase.setItem("four", 4);

    // access 1 and 2 last to make them last recently used
    await testDatabase.getItem("three");
    await testDatabase.getItem("four");
    await testDatabase.getItem("one");
    await testDatabase.getItem("two");

    // erase 3 and 4 by adding 2 more items over than size limit 4
    await testDatabase.setItem("five", 5);
    await testDatabase.setItem("six", 6);
    expect(await testDatabase.getItem("one")).toBe(1);
    expect(await testDatabase.getItem("two")).toBe(2);
    expect(await testDatabase.getItem("three")).toBe(undefined);
    expect(await testDatabase.getItem("four")).toBe(undefined);
    expect(await testDatabase.getItem("five")).toBe(5);
    expect(await testDatabase.getItem("six")).toBe(6);

    // .keys() is implemented
    expect(await testDatabase.keys()).toEqual(["five", "six", "one", "two"]);

    // .entries() is implemented
    expect(await testDatabase.entries()).toEqual([
      ["five", 5],
      ["six", 6],
      ["one", 1],
      ["two", 2],
    ]);

    // .clear() is implemented
    await testDatabase.clear();
    expect(await testDatabase.entries()).toEqual([]);
    expect(await testDatabase.keys()).toEqual([]);
    expect(await testDatabase.getItem("one")).toBe(undefined);
    expect(await testDatabase.getItem("two")).toBe(undefined);
  });

  test("reinstantiate", async () => {
    const name = getNewTestDbName();
    let testDatabase = localForageLru.createInstance({ name, size: 4 });

    await testDatabase.setItem("one", 1);
    await testDatabase.setItem("two", 2);

    // reinstantiate
    delete instances[name];
    testDatabase = localForageLru.createInstance({ name, size: 4 });

    await testDatabase.setItem("three", 3);
    await testDatabase.setItem("four", 4);
    expect(await testDatabase.getItem("one")).toBe(1);
    expect(await testDatabase.getItem("two")).toBe(2);
  });

  test("reinstantiate and overfill", async () => {
    const name = getNewTestDbName();
    let testDatabase = localForageLru.createInstance({ name, size: 4 });

    await testDatabase.setItem("one", 1);
    await testDatabase.setItem("two", 2);

    // reinstantiate
    delete instances[name];
    testDatabase = localForageLru.createInstance({ name, size: 4 });

    await testDatabase.setItem("three", 3);
    await testDatabase.setItem("four", 4);
    await testDatabase.setItem("five", 5);
    // need to add 2 more, because the max size is actually not just 4, it can be up to 4*2-1
    await testDatabase.setItem("six", 6);
    await testDatabase.setItem("seven", 7);
    expect(await testDatabase.getItem("one")).toBe(1); // since the 1 is gotten first, the 2 gets deleted, even if the 2 was set last
    expect(await testDatabase.getItem("two")).toBe(undefined);
  });

  test("reinstantiate twice", async () => {
    const name = getNewTestDbName();
    let testDatabase = localForageLru.createInstance({ name, size: 100 });

    await testDatabase.setItem("a", 1);

    // reinstantiate
    delete instances[name];
    testDatabase = localForageLru.createInstance({ name, size: 100 });

    await testDatabase.setItem("a", 2);
    await testDatabase.setItem("b", 2);

    // reinstantiate
    delete instances[name];
    testDatabase = localForageLru.createInstance({ name, size: 100 });

    expect(await testDatabase.getItem("a")).toBe(2);
    expect(await testDatabase.getItem("b")).toBe(2);
  });

  test("reinstantiate twice and overfill", async () => {
    const name = getNewTestDbName();
    let testDatabase = localForageLru.createInstance({ name, size: 4 });

    await testDatabase.setItem("a", 1);
    await testDatabase.setItem("b", 1);
    await testDatabase.setItem("c", 1);
    await testDatabase.setItem("d", 1);

    // reinstantiate
    delete instances[name];
    testDatabase = localForageLru.createInstance({ name, size: 4 });

    await testDatabase.setItem("a", 2);
    await testDatabase.setItem("b", 2);
    await testDatabase.setItem("e", 2);

    // reinstantiate
    delete instances[name];
    testDatabase = localForageLru.createInstance({ name, size: 4 });

    expect(await testDatabase.getItem("a")).toBe(2);
    expect(await testDatabase.getItem("b")).toBe(2);
    expect(await testDatabase.getItem("d")).toBe(1);

    // reinstantiate
    delete instances[name];
    testDatabase = localForageLru.createInstance({ name, size: 4 });
  });

  test("reinstantiate after removing an item from the full database keeps the newest items", async () => {
    const name = getNewTestDbName();
    let testDatabase = localForageLru.createInstance({ name, size: 4 });

    // fill the first database, which makes it the full inactive database
    await testDatabase.setItem("one", 1);
    await testDatabase.setItem("two", 2);
    await testDatabase.setItem("three", 3);
    await testDatabase.setItem("four", 4);
    // the active database holds the newest item
    await testDatabase.setItem("five", 5);
    // the full database is no longer full
    await testDatabase.removeItem("one");

    // reinstantiate
    delete instances[name];
    testDatabase = localForageLru.createInstance({ name, size: 4 });

    await testDatabase.setItem("six", 6);
    expect(await testDatabase.getItem("five")).toBe(5);
    expect(await testDatabase.getItem("six")).toBe(6);
    expect(await testDatabase.getItem("one")).toBe(undefined);
    expect((await testDatabase.keys()).sort()).toEqual(["five", "four", "six", "three", "two"]);
  });

  // Simulate a tab with a separate cache instance over the same two databases.
  const reopen = (name: string, size: number) => {
    delete instances[name];
    return localForageLru.createInstance({ name, size });
  };

  const openWithStores = (name: string, size: number) => {
    const first = localForage.createInstance({ name });
    const second = localForage.createInstance({ name: name + "2" });
    const create = vi
      .spyOn(localForage, "createInstance")
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second);
    try {
      return { db: reopen(name, size), first, second };
    } finally {
      create.mockRestore();
    }
  };

  test.each([2, 1000])(
    "a stale writer preserves a just-rotated generation at size %i",
    async (size) => {
      const name = getNewTestDbName();
      const raw = localForage.createInstance({ name });
      await Promise.all(Array.from({ length: size - 1 }, (_, i) => raw.setItem(String(i), true)));
      const a = reopen(name, size);
      const b = reopen(name, size);
      await Promise.all([a.getItem("missing"), b.getItem("missing")]);

      await a.setItem("fills first", true);
      await a.setItem("target", true);
      await b.setItem("other", true);

      const fresh = reopen(name, size);
      expect(await fresh.getItem("target")).toBe(true);
      expect(await fresh.getItem("other")).toBe(true);
    },
  );

  test.each(["entries", "getItem", "setItem"])(
    "%s uses the newest copy after another tab rotates",
    async (method) => {
      const name = getNewTestDbName();
      const a = reopen(name, 3);
      await a.setItem("key", "old");
      const b = reopen(name, 3);
      await b.getItem("missing");
      await a.setItem("filler", true);
      await a.setItem("rotate", true);
      await a.setItem("key", "new");
      if (method === "entries") expect(await b.entries()).toContainEqual(["key", "new"]);
      if (method === "getItem") expect(await b.getItem("key")).toBe("new");
      if (method === "setItem") {
        await b.setItem("key", "newest");
        expect(await reopen(name, 3).getItem("key")).toBe("newest");
      }
    },
  );

  test("reading a newly active item cannot promote it into a stale full database", async () => {
    const name = getNewTestDbName();
    const a = reopen(name, 3);
    await a.setItem("one", 1);
    await a.setItem("two", 2);
    const b = reopen(name, 3);
    await b.getItem("missing");
    await a.setItem("rotate", true);
    await a.setItem("target", true);
    await a.setItem("sibling", true);

    expect(await b.getItem("target")).toBe(true);
    expect(await reopen(name, 3).getItem("sibling")).toBe(true);
  });

  test("removing a legacy row preserves the active database before and after reload", async () => {
    const name = getNewTestDbName();
    const { db, first, second } = openWithStores(name, 3);
    await first.setItem("key", "old");
    await first.setItem("one", true);
    await first.setItem("two", true);
    await second.setItem("key", "new");

    // A full legacy cache cannot allocate a generation marker until deletion frees space.
    const save = second.setItem.bind(second);
    vi.spyOn(second, "setItem").mockImplementationOnce(async (key, value) => {
      if (await first.getItem("one")) throw Error("quota exceeded");
      return save(key, value);
    });
    expect(await db.getItem("key")).toBe("new");
    await db.removeItem("one");
    expect(await db.getItem("key")).toBe("new");
    expect(await reopen(name, 3).getItem("key")).toBe("new");
  });

  test.each(["clear", "removeItem"])(
    "%s frees space for new rows before rotation",
    async (method) => {
      const db = reopen(getNewTestDbName(), 2);
      await db.setItem("old", true);
      if (method === "clear") await db.clear();
      else await db.removeItem("old");
      for (const key of ["a", "b", "c"]) await db.setItem(key, true);
      expect((await db.keys()).sort()).toEqual(["a", "b", "c"]);
      await db.setItem("d", true);
      expect((await db.keys()).sort()).toEqual(["c", "d"]);
    },
  );

  test.each(["clear", "removeItem"] as const)(
    "%s still cleans the second database when the first rejects",
    async (method) => {
      const { db, first, second } = openWithStores(getNewTestDbName(), 2);
      await first.setItem("key", true);
      await second.setItem("key", true);
      const failure = Error("first store unavailable");
      vi.spyOn(first, method).mockRejectedValueOnce(failure);
      await expect(method === "clear" ? db.clear() : db.removeItem("key")).rejects.toBe(failure);
      expect(await second.getItem("key")).toBeNull();
    },
  );

  test.each(["setItem", "updateItem", "getItem", "removeItem"])(
    "%s recovers a missed rotation before writing to the next generation",
    async (method) => {
      const name = getNewTestDbName();
      const { db, second } = openWithStores(name, 2);
      for (const key of "abcde") await db.setItem(key, true);
      vi.spyOn(second, "setItem").mockRejectedValueOnce(Error("failed marker"));
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await db.setItem("f", true);
      } finally {
        log.mockRestore();
      }

      const next = reopen(name, 2);
      if (method === "removeItem") await next.removeItem("e");
      if (method === "setItem" || method === "removeItem") await next.setItem("g", true);
      if (method === "updateItem") await next.updateItem("g", () => true);
      if (method === "getItem") expect(await next.getItem("e")).toBe(true);
      await next.setItem("h", true);
      expect((await next.keys()).sort()).toEqual([method === "getItem" ? "e" : "g", "h"]);
    },
  );

  test("a failed rotation recovery cannot write another row into the full generation", async () => {
    const { db, first, second } = openWithStores(getNewTestDbName(), 2);
    await first.setItem("__localForageLruActiveGeneration", 2);
    await first.setItem("e", true);
    await first.setItem("f", true);
    await second.ready();
    const failure = Error("marker unavailable");
    vi.spyOn(second, "setItem").mockRejectedValueOnce(failure);
    await expect(db.updateItem("g", () => true)).rejects.toBe(failure);
    expect((await db.keys()).sort()).toEqual(["e", "f"]);
    await db.setItem("g", true);
    expect((await db.keys()).sort()).toEqual(["e", "f", "g"]);
  });

  test("overlapping inserts do not overfill one generation or evict a new entry", async () => {
    const name = getNewTestDbName();
    const db = reopen(name, 2);
    await db.setItem("a", true);
    await Promise.all([db.setItem("b", true), db.setItem("c", true), db.setItem("d", true)]);
    expect((await reopen(name, 2).keys()).sort()).toEqual(["c", "d"]);
  });

  test("a failed mutation does not block later writers", async () => {
    const db = reopen(getNewTestDbName(), 2);
    const fail = Error("cannot merge");
    await expect(
      db.updateItem("item", () => {
        throw fail;
      }),
    ).rejects.toBe(fail);
    await db.setItem("item", true);
    expect(await db.getItem("item")).toBe(true);
  });

  test("a delayed promotion cannot overwrite another tab's update", async () => {
    const name = getNewTestDbName();
    const { db: a, second } = openWithStores(name, 2);
    await a.setItem("key", 1);
    await a.setItem("rotate", true);
    const b = reopen(name, 2);
    await b.getItem("missing");

    const paused = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const queued = Promise.withResolvers<void>();
    const setItem = second.setItem.bind(second);
    let holding = false;
    const save = vi.spyOn(second, "setItem").mockImplementationOnce(async (key, value) => {
      holding = true;
      paused.resolve();
      await resume.promise;
      return setItem(key, value);
    });
    let tail = Promise.resolve<unknown>(undefined);
    type Work = () => Promise<unknown>;
    const request = vi.fn((key: string, options: Work | LockOptions, run?: Work) => {
      expect(key).toBe(name);
      if (holding) queued.resolve();
      tail = tail.then(typeof options === "function" ? options : run);
      return tail;
    });
    vi.stubGlobal("navigator", { locks: { request } });
    try {
      const reading = a.getItem("key");
      await paused.promise;
      const writing = b.updateItem("key", (current: number) => current + 1);
      await Promise.race([writing, queued.promise]);
      resume.resolve();
      expect(await reading).toBe(1);
      expect(await writing).toBe(2);
      expect(await a.getItem("key")).toBe(2);
    } finally {
      resume.resolve();
      save.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
