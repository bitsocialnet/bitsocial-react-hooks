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
const clients = new WeakMap();
function lifetime(client) {
    let state = clients.get(client);
    if (!state) {
        state = { users: 0, retired: false, destroying: false, handoffs: new Set() };
        clients.set(client, state);
    }
    return state;
}
function destroyIfIdle(client, state) {
    if (!state.retired || state.users || state.destroying)
        return;
    state.destroying = true;
    void (() => __awaiter(this, void 0, void 0, function* () {
        var _a;
        try {
            yield ((_a = client.destroy) === null || _a === void 0 ? void 0 : _a.call(client));
        }
        catch (error) {
            log.error("pkc client shutdown failed", { errorCode: getLogErrorCode(error) });
        }
    }))();
}
// A client can outlive its account while an update, page read or publish is finishing.
export function retainClient(client) {
    if (!client)
        return () => { };
    const state = lifetime(client);
    state.users++;
    let released = false;
    return () => {
        if (released)
            return;
        released = true;
        state.users--;
        destroyIfIdle(client, state);
    };
}
export function withClient(client, work) {
    return __awaiter(this, void 0, void 0, function* () {
        const release = retainClient(client);
        try {
            return yield work();
        }
        finally {
            release();
        }
    });
}
export const isClientRetired = (client) => { var _a; return !!((_a = clients.get(client)) === null || _a === void 0 ? void 0 : _a.retired); };
export function getCurrentAccount(account) {
    let current = account;
    while (current) {
        const state = clients.get(current.pkc);
        if (!(state === null || state === void 0 ? void 0 : state.retired))
            break;
        current = state.replacement;
    }
    return current;
}
export function onClientRetired(client, handler) {
    if (!client)
        return () => { };
    const state = lifetime(client);
    if (state.retired) {
        handler(state.replacement && getCurrentAccount(state.replacement));
        return () => { };
    }
    state.handoffs.add(handler);
    return () => {
        state.handoffs.delete(handler);
    };
}
// Hand off public watches before shutdown. Private account work must check the account ID.
export function retireClient(client, replacement) {
    if (!client || client === (replacement === null || replacement === void 0 ? void 0 : replacement.pkc))
        return;
    const state = lifetime(client);
    if (state.retired)
        return;
    const release = retainClient(client);
    state.retired = true;
    state.replacement = replacement && getCurrentAccount(replacement);
    for (const handoff of state.handoffs) {
        try {
            handoff(state.replacement);
        }
        catch (error) {
            log.error("pkc client handoff failed", { errorCode: getLogErrorCode(error) });
        }
    }
    state.handoffs.clear();
    release();
}
//# sourceMappingURL=client-lifecycle.js.map