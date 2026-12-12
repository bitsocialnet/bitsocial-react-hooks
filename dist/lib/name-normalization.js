var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { isBsoName } from "./community-address.js";
export const assertNormalizedName = (name, code, details, resolvers) => __awaiter(void 0, void 0, void 0, function* () {
    if (typeof name !== "string" || !name.includes("."))
        return;
    const input = { name };
    const matching = (resolvers === null || resolvers === void 0 ? void 0 : resolvers.filter((resolver) => resolver.canResolve(input))) || [];
    // RPC clients have no local resolvers. Hooks can still suggest the standard .bso spelling
    // to someone editing a form, without changing their input or doing a network lookup.
    if (!matching.length && isBsoName(name)) {
        const { normalizeBsoName } = yield import("@bitsocial/bso-resolver");
        matching.push({ normalize: normalizeBsoName });
    }
    for (const resolver of matching) {
        let normalizedName;
        try {
            normalizedName = resolver.normalize(input);
        }
        catch (_a) {
            // Some names have no valid spelling.
        }
        if (normalizedName === name)
            continue;
        const suggestion = normalizedName ? ` Use '${normalizedName}'.` : "";
        throw Object.assign(new Error(`'${name}' is not in normalized form.${suggestion}`), {
            code,
            details: normalizedName ? Object.assign(Object.assign({}, details), { normalizedName }) : details,
        });
    }
});
//# sourceMappingURL=name-normalization.js.map