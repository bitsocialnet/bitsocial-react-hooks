var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode } from "../../lib/log-tags.js";
const log = Logger({ namespace: "bitsocial-react-hooks:accounts:stores" });
const pending = new Map();
export const hasFailedRollbacks = (accountId) => pending.has(accountId);
// Keep the shared history guard without retaining the protocol client.
export function onRollbacksSettled(accountId, callback) {
    const recovery = pending.get(accountId);
    if (recovery)
        recovery.settled.add(callback);
    else
        callback();
}
export function clearFailedRollbacks(accountId) {
    const recovery = pending.get(accountId);
    if (!recovery)
        return;
    pending.delete(accountId);
    for (const callback of recovery.settled)
        callback();
}
// Concurrent exports share the same retry. A storage error rejects the export
// and leaves the failed operation queued for the next attempt.
export function retryFailedRollbacks(accountId) {
    return __awaiter(this, void 0, void 0, function* () {
        const recovery = pending.get(accountId);
        if (!recovery)
            return;
        for (const retry of recovery.retries)
            yield retry();
    });
}
export function persistRollback(accountId, write) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a;
        try {
            yield write();
            return;
        }
        catch (_b) {
            // Retry a transient write failure once while the publication is ending.
        }
        const recovery = (_a = pending.get(accountId)) !== null && _a !== void 0 ? _a : { retries: new Set(), settled: new Set() };
        pending.set(accountId, recovery);
        let running;
        const retry = () => {
            running !== null && running !== void 0 ? running : (running = Promise.resolve()
                .then(write)
                .then(() => {
                recovery.retries.delete(retry);
                if (!recovery.retries.size && pending.get(accountId) === recovery)
                    clearFailedRollbacks(accountId);
            })
                .finally(() => {
                running = undefined;
            }));
            return running;
        };
        recovery.retries.add(retry);
        try {
            yield retry();
        }
        catch (error) {
            log.error("publication rollback pending", { accountId, errorCode: getLogErrorCode(error) });
        }
    });
}
//# sourceMappingURL=publication-rollbacks.js.map