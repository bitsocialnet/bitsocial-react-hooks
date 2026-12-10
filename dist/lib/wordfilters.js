// the wordfilter/v1 contract's own loop and limits (Unicode simple case folding, 32 passes, 250,000
// replacements, 80,000 output length), imported rather than copied so the hooks cannot drift from it
import { applyWordfilters, MAX_RULES } from "@bitsocial/wordfilter-challenge";
const RULES_KEY = "wordfilter/v1/rules";
const FIELD_NAMES_KEY = "wordfilter/v1/fieldNames";
// every wordfilter/v1 path starts with the publication type and is resolved against
// {[publicationType]: publication}, so a path for another type is simply absent and skipped
const DEFAULT_FIELD_NAMES = [
    "comment.content",
    "comment.title",
    "comment.author.displayName",
    "commentEdit.content",
    "commentEdit.reason",
    "commentEdit.author.displayName",
    "vote.author.displayName",
];
// user-authored text only: never let community configuration rewrite structural or
// signing fields (addresses, CIDs, signer material), whatever paths it publishes
const SUPPORTED_FIELD_NAMES = new Set([
    ...DEFAULT_FIELD_NAMES,
    "commentModeration.commentModeration.reason",
    "communityEdit.communityEdit.title",
    "communityEdit.communityEdit.description",
]);
const unsafePathParts = new Set(["__proto__", "constructor", "prototype"]);
const parseStringArray = (value) => {
    if (typeof value !== "string")
        return;
    try {
        const parsed = JSON.parse(value);
        if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string" || !item))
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
                typeof rule.dst !== "string")) {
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
    if (!parts.length || parts.some((part) => !part || unsafePathParts.has(part)))
        return;
    let current = value;
    for (const part of parts) {
        if (!current ||
            typeof current !== "object" ||
            !Object.prototype.hasOwnProperty.call(current, part)) {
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
    const configs = [];
    for (const challenge of challenges || []) {
        const rules = parseRules((_a = challenge === null || challenge === void 0 ? void 0 : challenge.publicOptions) === null || _a === void 0 ? void 0 : _a[RULES_KEY]);
        if (!rules)
            continue;
        const configuredFieldNames = (_b = challenge.publicOptions) === null || _b === void 0 ? void 0 : _b[FIELD_NAMES_KEY];
        const fieldNames = configuredFieldNames === undefined
            ? DEFAULT_FIELD_NAMES
            : parseStringArray(configuredFieldNames);
        if (!fieldNames)
            continue;
        configs.push({ rules, fieldNames });
    }
    // wordfilter/v1 caps the rules across all of a community's challenges, since they are merged here.
    // Over the cap the whole configuration is malformed: skip all of it and let the community reject
    // the publication with its own error
    if (configs.reduce((total, { rules }) => total + rules.length, 0) > MAX_RULES)
        return publication;
    const rulesByField = new Map();
    for (const { rules, fieldNames } of configs) {
        for (const fieldName of fieldNames) {
            if (!SUPPORTED_FIELD_NAMES.has(fieldName))
                continue;
            // merge every challenge's rules per field so one apply call sees their interactions
            rulesByField.set(fieldName, [...(rulesByField.get(fieldName) || []), ...rules]);
        }
    }
    let output = { [publicationType]: publication };
    for (const [fieldName, rules] of rulesByField) {
        const value = getOwnStringAtPath(output, fieldName);
        if (value === undefined)
            continue;
        const replacement = applyWordfilters(value, rules);
        if (replacement !== value)
            output = setOwnPath(output, fieldName, replacement);
    }
    return output[publicationType];
};
//# sourceMappingURL=wordfilters.js.map