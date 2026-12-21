import { applyWordfilters, DEFAULT_FIELD_NAMES, isWellFormed, MAX_RULES, WORDFILTER_V1_FIELD_NAMES_OPTION as FIELD_NAMES_KEY, WORDFILTER_V1_RULES_OPTION as RULES_KEY, } from "@bitsocial/wordfilter-challenge";
// pkc-js omits these creation options from the signed publication. Never apply community
// rules to local keys, challenge answers or the address used to load the community.
const nonPublicationOptions = new Set(["signer", "challengeRequest", "communityAddress"]);
const unsafePathParts = new Set(["__proto__", "constructor", "prototype"]);
const parseStringArray = (value) => {
    if (typeof value !== "string")
        return;
    try {
        const parsed = JSON.parse(value);
        if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string"))
            return;
        return parsed;
    }
    catch (_a) {
        return;
    }
};
const parseRules = (value) => {
    if (typeof value !== "string")
        return;
    try {
        const parsed = JSON.parse(value);
        if (!Array.isArray(parsed) ||
            parsed.some((rule) => !rule ||
                typeof rule !== "object" ||
                Array.isArray(rule) ||
                typeof rule.src !== "string" ||
                !rule.src ||
                !isWellFormed(rule.src) ||
                typeof rule.dst !== "string" ||
                !isWellFormed(rule.dst))) {
            return;
        }
        return parsed;
    }
    catch (_a) {
        return;
    }
};
const getOwnStringAtPath = (value, path) => {
    const parts = path.split(".");
    if (nonPublicationOptions.has(parts[1]) ||
        parts.some((part) => !part || unsafePathParts.has(part))) {
        return;
    }
    let current = value;
    for (const part of parts) {
        if (!current ||
            typeof current !== "object" ||
            (Array.isArray(current) &&
                (!/^(0|[1-9]\d*)$/.test(part) || Number(part) >= current.length)) ||
            !Object.prototype.propertyIsEnumerable.call(current, part)) {
            return;
        }
        current = current[part];
    }
    return typeof current === "string" ? current : undefined;
};
const setOwnPath = (value, path, replacement) => {
    const parts = path.split(".");
    const output = Object.assign({}, value);
    let source = value;
    let target = output;
    for (let index = 0; index < parts.length - 1; index++) {
        const part = parts[index];
        source = source[part];
        target[part] = Array.isArray(source) ? [...source] : Object.assign({}, source);
        target = target[part];
    }
    target[parts[parts.length - 1]] = replacement;
    return output;
};
export const applyCommunityWordfilters = (publicationType, publication, challenges) => {
    var _a, _b;
    let output = { [publicationType]: publication };
    const rulesByField = new Map();
    let ruleCount = 0;
    for (const challenge of challenges || []) {
        const rules = parseRules((_a = challenge === null || challenge === void 0 ? void 0 : challenge.publicOptions) === null || _a === void 0 ? void 0 : _a[RULES_KEY]);
        if (!(rules === null || rules === void 0 ? void 0 : rules.length))
            continue;
        const configuredFieldNames = (_b = challenge.publicOptions) === null || _b === void 0 ? void 0 : _b[FIELD_NAMES_KEY];
        const fieldNames = configuredFieldNames === undefined
            ? DEFAULT_FIELD_NAMES
            : parseStringArray(configuredFieldNames);
        if (!fieldNames)
            continue;
        // Count each valid challenge once, even if none of its fields are present.
        ruleCount += rules.length;
        if (ruleCount > MAX_RULES)
            return publication;
        for (const fieldName of new Set(fieldNames)) {
            // Combine each challenge once per published string, in challenge order.
            const field = rulesByField.get(fieldName);
            if (field) {
                field.rules.push(...rules);
            }
            else {
                const value = getOwnStringAtPath(output, fieldName);
                if (value !== undefined)
                    rulesByField.set(fieldName, { value, rules: [...rules] });
            }
        }
    }
    for (const [fieldName, { value, rules }] of rulesByField) {
        const replacement = applyWordfilters(value, rules);
        if (replacement !== value)
            output = setOwnPath(output, fieldName, replacement);
    }
    return output[publicationType];
};
//# sourceMappingURL=wordfilters.js.map