var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __rest = (this && this.__rest) || function (s, e) {
    var t = {};
    for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
        t[p] = s[p];
    if (s != null && typeof Object.getOwnPropertySymbols === "function")
        for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) {
            if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
                t[p[i]] = s[p[i]];
        }
    return t;
};
import localForage from "localforage";
// the database made active by the last rotation holds the highest generation under this key, so a
// reload finds the active database even after removeItem changed how many items each one holds
const activeGenerationKey = "__localForageLruActiveGeneration";
// A promotion or rotation can touch either database. Use the same lock as older
// notification writers, including for clears of an instance that isn't open here.
// Without Web Locks only calls within this module can be serialized.
const pending = new Map();
function withCacheLock(name_1, work_1) {
    return __awaiter(this, arguments, void 0, function* (name, work, shared = false) {
        var _a;
        if (typeof navigator !== "undefined" && ((_a = navigator.locks) === null || _a === void 0 ? void 0 : _a.request)) {
            return shared
                ? navigator.locks.request(name, { mode: "shared" }, work)
                : navigator.locks.request(name, work);
        }
        const previous = pending.get(name);
        const next = (previous !== null && previous !== void 0 ? previous : Promise.resolve()).then(work, work);
        pending.set(name, next);
        try {
            return yield next;
        }
        finally {
            if (pending.get(name) === next)
                pending.delete(name);
        }
    });
}
function createLocalForageInstance(localForageLruOptions) {
    if (typeof (localForageLruOptions === null || localForageLruOptions === void 0 ? void 0 : localForageLruOptions.size) !== "number") {
        throw Error(`LocalForageLru.createInstance localForageLruOptions.size '${localForageLruOptions === null || localForageLruOptions === void 0 ? void 0 : localForageLruOptions.size}' not a number`);
    }
    const { size } = localForageLruOptions, options = __rest(localForageLruOptions, ["size"]);
    const { name } = options;
    const first = localForage.createInstance(options);
    const second = localForage.createInstance(Object.assign(Object.assign({}, options), { name: name + "2" }));
    // Counts and generation belong to the operation holding the lock. A different
    // tab can fill, rotate or clear the cache between any two operations here.
    function loadGeneration() {
        return __awaiter(this, void 0, void 0, function* () {
            const [firstSize, secondSize, firstMarker, secondMarker] = yield Promise.all([
                first.length(),
                second.length(),
                first.getItem(activeGenerationKey),
                second.getItem(activeGenerationKey),
            ]);
            const a = typeof firstMarker === "number" ? firstMarker : -1;
            const b = typeof secondMarker === "number" ? secondMarker : -1;
            // Legacy caches have no marker. The full database is the previous one.
            const useFirst = a !== -1 || b !== -1
                ? a > b
                : (firstSize >= secondSize && firstSize !== size) || secondSize === size;
            return {
                active: useFirst ? first : second,
                previous: useFirst ? second : first,
                count: useFirst ? firstSize - Number(a !== -1) : secondSize - Number(b !== -1),
                generation: Math.max(a, b, 0),
                unmarkedPrevious: a === -1 && b === -1 && (useFirst ? secondSize : firstSize) > 0,
            };
        });
    }
    function loadWritableGeneration() {
        return __awaiter(this, void 0, void 0, function* () {
            const cache = yield loadGeneration();
            if (cache.count < size)
                return cache;
            // The last write filled its database but clearing or marking the next
            // one failed. Finish that rotation before admitting any more rows.
            yield rotateIfFull(cache, true);
            return loadGeneration();
        });
    }
    function readRow(key) {
        return __awaiter(this, void 0, void 0, function* () {
            const cache = yield loadWritableGeneration();
            const [active, previous] = yield Promise.all([
                cache.active.getItem(key),
                cache.previous.getItem(key),
            ]);
            return { cache, active, previous };
        });
    }
    function rotateIfFull(cache_1) {
        return __awaiter(this, arguments, void 0, function* (cache, recovering = false) {
            if (cache.count + 1 < size)
                return;
            yield cache.previous.clear();
            try {
                yield cache.previous.setItem(activeGenerationKey, cache.generation + 1);
            }
            catch (error) {
                if (recovering)
                    throw error;
                console.error("localforageLru updateDatabases setItem active generation error", {
                    error,
                    errorMessage: error === null || error === void 0 ? void 0 : error.message,
                });
            }
        });
    }
    function insert(cache, key, value) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            try {
                yield cache.active.setItem(key, value);
            }
            catch (error) {
                console.error("localforageLru updateDatabases setItem error", {
                    error,
                    errorMessage: error === null || error === void 0 ? void 0 : error.message,
                    key,
                    value,
                });
                if ((_b = (_a = error === null || error === void 0 ? void 0 : error.message) === null || _a === void 0 ? void 0 : _a.includes) === null || _b === void 0 ? void 0 : _b.call(_a, "unit storage quota has been exceeded"))
                    return;
                throw error;
            }
            yield rotateIfFull(cache);
        });
    }
    function listKeys() {
        return __awaiter(this, void 0, void 0, function* () {
            const [cache, a, b] = yield Promise.all([loadGeneration(), first.keys(), second.keys()]);
            const keys = new Set(cache.active === first ? [...a, ...b] : [...b, ...a]);
            keys.delete(activeGenerationKey);
            return { cache, keys: [...keys] };
        });
    }
    return {
        getItem: function (key) {
            return __awaiter(this, void 0, void 0, function* () {
                // Allow parallel cache hits and misses. Only a previous-generation hit writes.
                const row = yield withCacheLock(name, () => __awaiter(this, void 0, void 0, function* () {
                    const [a, b] = yield Promise.all([first.getItem(key), second.getItem(key)]);
                    if (a == null && b == null)
                        return;
                    const cache = yield loadGeneration();
                    if (cache.count >= size)
                        return null; // finish the rotation under an exclusive lock
                    return cache.active === first ? a : b;
                }), true);
                if (row !== null)
                    return row;
                // Another writer can win between the shared read and this exclusive lock.
                return withCacheLock(name, () => __awaiter(this, void 0, void 0, function* () {
                    const { cache, active, previous } = yield readRow(key);
                    if (active != null)
                        return active;
                    if (previous != null) {
                        yield insert(cache, key, previous);
                        return previous;
                    }
                }));
            });
        },
        updateItem: function (key, update) {
            return withCacheLock(name, () => __awaiter(this, void 0, void 0, function* () {
                const { cache, active, previous } = yield readRow(key);
                const next = update(active !== null && active !== void 0 ? active : previous);
                // Unlike best-effort cache inserts, a caller merging a row needs write failures.
                yield cache.active.setItem(key, next);
                if (active == null)
                    yield rotateIfFull(cache);
                return next;
            }));
        },
        setItem: function (key, value) {
            return withCacheLock(name, () => __awaiter(this, void 0, void 0, function* () {
                const cache = yield loadWritableGeneration();
                if ((yield cache.active.getItem(key)) == null)
                    return insert(cache, key, value);
                try {
                    yield cache.active.setItem(key, value);
                }
                catch (error) {
                    console.error("localforageLru.setItem setItem error", {
                        error,
                        errorMessage: error === null || error === void 0 ? void 0 : error.message,
                        key,
                        value,
                    });
                    throw error;
                }
            }));
        },
        removeItem: function (key) {
            return withCacheLock(name, () => __awaiter(this, void 0, void 0, function* () {
                const cache = yield loadGeneration();
                try {
                    yield cleanBoth(first.removeItem(key), second.removeItem(key));
                }
                finally {
                    // Pin the generation inferred before deletion changed the counts, but
                    // let both removals free space before allocating a missing marker.
                    if (cache.count >= size)
                        yield rotateIfFull(cache, true);
                    else if (cache.unmarkedPrevious)
                        yield cache.active.setItem(activeGenerationKey, 1);
                }
            }));
        },
        clear: function () {
            return clearDatabases(name, first, second);
        },
        key: function (keyIndex) {
            return __awaiter(this, void 0, void 0, function* () {
                throw Error("not implemented");
            });
        },
        keys: function () {
            return withCacheLock(name, () => __awaiter(this, void 0, void 0, function* () { return (yield listKeys()).keys; }), true);
        },
        entries: function () {
            return withCacheLock(name, () => __awaiter(this, void 0, void 0, function* () {
                const { cache, keys } = yield listKeys();
                return Promise.all(keys.map((key) => __awaiter(this, void 0, void 0, function* () {
                    const [active, previous] = yield Promise.all([
                        cache.active.getItem(key),
                        cache.previous.getItem(key),
                    ]);
                    return [key, active !== null && active !== void 0 ? active : previous];
                })));
            }), true);
        },
        length: function () {
            return __awaiter(this, void 0, void 0, function* () {
                throw Error("not implemented");
            });
        },
    };
}
// Keep the lock until both stores settle, even when one operation rejects.
function cleanBoth(first, second) {
    return __awaiter(this, void 0, void 0, function* () {
        const results = yield Promise.allSettled([first, second]);
        const failure = results.find((result) => result.status === "rejected");
        if (failure)
            throw failure.reason;
    });
}
function clearDatabases(name, first, second) {
    return withCacheLock(name, () => cleanBoth(first.clear(), second.clear()));
}
export const instances = {};
const createInstance = (localForageLruOptions) => {
    if (typeof (localForageLruOptions === null || localForageLruOptions === void 0 ? void 0 : localForageLruOptions.name) !== "string") {
        throw Error(`LocalForageLru.createInstance localForageLruOptions.name '${localForageLruOptions === null || localForageLruOptions === void 0 ? void 0 : localForageLruOptions.name}' not a string`);
    }
    if (instances[localForageLruOptions.name]) {
        if (localForageLruOptions.size) {
            throw Error(`LocalForageLru.createInstance with name '${localForageLruOptions.name}' already created, remove localForageLruOptions.size, size cannot be changed`);
        }
        return instances[localForageLruOptions.name];
    }
    instances[localForageLruOptions.name] = createLocalForageInstance(localForageLruOptions);
    return instances[localForageLruOptions.name];
};
// clear an instance's databases, also when this session hasn't created the instance, e.g. the
// databases of an account that wasn't loaded
const clearInstance = (name) => __awaiter(void 0, void 0, void 0, function* () {
    if (instances[name]) {
        yield instances[name].clear();
        return;
    }
    yield clearDatabases(name, localForage.createInstance({ name }), localForage.createInstance({ name: name + "2" }));
});
export default { createInstance, clearInstance };
//# sourceMappingURL=localforage-lru.js.map