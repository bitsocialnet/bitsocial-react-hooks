var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import localForage from "localforage";
// the database made active by the last rotation holds the highest generation under this key, so a
// reload finds the active database even after removeItem changed how many items each one holds
const activeGenerationKey = "__localForageLruActiveGeneration";
function createLocalForageInstance(localForageLruOptions) {
    if (typeof (localForageLruOptions === null || localForageLruOptions === void 0 ? void 0 : localForageLruOptions.size) !== "number") {
        throw Error(`LocalForageLru.createInstance localForageLruOptions.size '${localForageLruOptions === null || localForageLruOptions === void 0 ? void 0 : localForageLruOptions.size}' not a number`);
    }
    const localForageOptions = Object.assign({}, localForageLruOptions);
    delete localForageOptions.size;
    let database1, database2, databaseSize, activeGeneration, initialized = false;
    const localForage1 = localForage.createInstance(Object.assign(Object.assign({}, localForageOptions), { name: localForageLruOptions.name }));
    const localForage2 = localForage.createInstance(Object.assign(Object.assign({}, localForageOptions), { name: localForageLruOptions.name + "2" }));
    function loadGeneration() {
        return __awaiter(this, void 0, void 0, function* () {
            const [localForage1Size, localForage2Size, localForage1Generation, localForage2Generation] = yield Promise.all([
                localForage1.length(),
                localForage2.length(),
                localForage1.getItem(activeGenerationKey),
                localForage2.getItem(activeGenerationKey),
            ]);
            const generation1 = typeof localForage1Generation === "number" ? localForage1Generation : -1;
            const generation2 = typeof localForage2Generation === "number" ? localForage2Generation : -1;
            let localForage1IsActive;
            if (generation1 !== -1 || generation2 !== -1) {
                localForage1IsActive = generation1 > generation2;
            }
            else {
                // databases that never rotated with the generation key:
                // largest db is always active db, unless is max size, because max sized db is always inactive
                localForage1IsActive =
                    (localForage1Size >= localForage2Size && localForage1Size !== localForageLruOptions.size) ||
                        localForage2Size === localForageLruOptions.size;
            }
            if (localForage1IsActive) {
                database2 = localForage2;
                database1 = localForage1;
                databaseSize = localForage1Size - (generation1 !== -1 ? 1 : 0);
            }
            else {
                database2 = localForage1;
                database1 = localForage2;
                databaseSize = localForage2Size - (generation2 !== -1 ? 1 : 0);
            }
            activeGeneration = Math.max(generation1, generation2, 0);
            initialized = true;
        });
    }
    const initializationPromise = loadGeneration();
    return {
        getItem: function (key) {
            return __awaiter(this, void 0, void 0, function* () {
                yield initialization();
                const [value, value2] = yield Promise.all([database1.getItem(key), database2.getItem(key)]);
                let returnValue = value;
                if (returnValue !== null && returnValue !== undefined)
                    return returnValue;
                if ((returnValue = value2) !== null && (returnValue = value2) !== undefined) {
                    yield updateDatabases(key, returnValue);
                    return returnValue;
                }
            });
        },
        // The caller serializes writers across tabs. Reload the generation under that lock:
        // another tab can rotate the cache while this instance is idle. Reading via getItem
        // would promote an old row before the merged value is ready.
        updateItem: function (key, update) {
            return __awaiter(this, void 0, void 0, function* () {
                yield initialization();
                const [, first, second] = yield Promise.all([
                    loadGeneration(),
                    localForage1.getItem(key),
                    localForage2.getItem(key),
                ]);
                const [active, previous] = database1 === localForage1 ? [first, second] : [second, first];
                const next = update(active !== null && active !== void 0 ? active : previous);
                yield database1.setItem(key, next);
                if (active == null)
                    yield rotateIfFull();
                return next;
            });
        },
        setItem: function (key, value) {
            return __awaiter(this, void 0, void 0, function* () {
                yield initialization();
                const databaseValue = yield database1.getItem(key);
                if (databaseValue !== null && databaseValue !== undefined) {
                    try {
                        yield database1.setItem(key, value);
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
                }
                else {
                    yield updateDatabases(key, value);
                }
            });
        },
        removeItem: function (key) {
            return __awaiter(this, void 0, void 0, function* () {
                yield initialization();
                yield Promise.all([database1.removeItem(key), database2.removeItem(key)]);
            });
        },
        clear: function () {
            return __awaiter(this, void 0, void 0, function* () {
                yield initialization();
                yield Promise.all([database1.clear(), database2.clear()]);
            });
        },
        key: function (keyIndex) {
            return __awaiter(this, void 0, void 0, function* () {
                throw Error("not implemented");
            });
        },
        // don't use for init react state, use entries() instead
        keys: function () {
            return __awaiter(this, void 0, void 0, function* () {
                yield initialization();
                const [keys1, keys2] = yield Promise.all([database1.keys(), database2.keys()]);
                return [...new Set([...keys1, ...keys2])].filter((key) => key !== activeGenerationKey);
            });
        },
        // useful to init a react state on load
        entries: function () {
            return __awaiter(this, void 0, void 0, function* () {
                yield initialization();
                const [keys1, keys2] = yield Promise.all([database1.keys(), database2.keys()]);
                const keys = [...new Set([...keys1, ...keys2])].filter((key) => key !== activeGenerationKey);
                const entries = [];
                const getItem = (key) => __awaiter(this, void 0, void 0, function* () {
                    const [value, value2] = yield Promise.all([database1.getItem(key), database2.getItem(key)]);
                    if (value !== null && value !== undefined) {
                        return value;
                    }
                    return value2;
                });
                yield Promise.all(keys.map((key, i) => getItem(key).then((value) => {
                    entries[i] = [key, value];
                })));
                return entries;
            });
        },
        length: function () {
            return __awaiter(this, void 0, void 0, function* () {
                throw Error("not implemented");
            });
        },
    };
    function updateDatabases(key, value) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            try {
                yield database1.setItem(key, value);
            }
            catch (error) {
                console.error("localforageLru updateDatabases setItem error", {
                    error,
                    errorMessage: error === null || error === void 0 ? void 0 : error.message,
                    key,
                    value,
                });
                // ignore this error, don't know why it happens
                if ((_b = (_a = error === null || error === void 0 ? void 0 : error.message) === null || _a === void 0 ? void 0 : _a.includes) === null || _b === void 0 ? void 0 : _b.call(_a, "unit storage quota has been exceeded")) {
                    return;
                }
                throw error;
            }
            yield rotateIfFull();
        });
    }
    function rotateIfFull() {
        return __awaiter(this, void 0, void 0, function* () {
            databaseSize++;
            if (databaseSize >= localForageLruOptions.size) {
                databaseSize = 0;
                const database1Temp = database1;
                const database2Temp = database2;
                database2 = database1Temp;
                database1 = database2Temp;
                yield database1.clear();
                try {
                    yield database1.setItem(activeGenerationKey, ++activeGeneration);
                }
                catch (error) {
                    console.error("localforageLru updateDatabases setItem active generation error", {
                        error,
                        errorMessage: error === null || error === void 0 ? void 0 : error.message,
                    });
                }
            }
        });
    }
    function initialization() {
        return __awaiter(this, void 0, void 0, function* () {
            if (initialized) {
                return;
            }
            return initializationPromise;
        });
    }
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
    yield Promise.all([
        localForage.createInstance({ name }).clear(),
        localForage.createInstance({ name: name + "2" }).clear(),
    ]);
});
export default { createInstance, clearInstance };
//# sourceMappingURL=localforage-lru.js.map