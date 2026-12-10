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

type WordfilterRule = { src: string; dst: string };
type Challenge = { publicOptions?: Record<string, unknown> };

const parseStringArray = (value: unknown): string[] | undefined => {
  if (typeof value !== "string") return;
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string" || !item)) return;
    return parsed;
  } catch {
    return;
  }
};

const parseRules = (value: unknown): WordfilterRule[] | undefined => {
  if (typeof value !== "string") return;
  try {
    const parsed = JSON.parse(value);
    if (
      !Array.isArray(parsed) ||
      parsed.some(
        (rule) =>
          !rule ||
          typeof rule !== "object" ||
          Array.isArray(rule) ||
          typeof rule.src !== "string" ||
          !rule.src ||
          typeof rule.dst !== "string",
      )
    ) {
      return;
    }
    return parsed;
  } catch {
    return;
  }
};

const getOwnStringAtPath = (value: Record<string, any>, path: string) => {
  const parts = path.split(".");
  if (!parts.length || parts.some((part) => !part || unsafePathParts.has(part))) return;
  let current: any = value;
  for (const part of parts) {
    if (
      !current ||
      typeof current !== "object" ||
      !Object.prototype.hasOwnProperty.call(current, part)
    ) {
      return;
    }
    current = current[part];
  }
  return typeof current === "string" ? current : undefined;
};

const setOwnPath = (value: Record<string, any>, path: string, replacement: string) => {
  const parts = path.split(".");
  const output = { ...value };
  let source: any = value;
  let target: any = output;
  for (let index = 0; index < parts.length - 1; index++) {
    const part = parts[index];
    source = source[part];
    target[part] = Array.isArray(source) ? [...source] : { ...source };
    target = target[part];
  }
  target[parts[parts.length - 1]] = replacement;
  return output;
};

export const applyCommunityWordfilters = <T extends Record<string, any>>(
  publicationType: string,
  publication: T,
  challenges?: Challenge[],
): T => {
  const configs: { rules: WordfilterRule[]; fieldNames: string[] }[] = [];
  for (const challenge of challenges || []) {
    const rules = parseRules(challenge?.publicOptions?.[RULES_KEY]);
    if (!rules) continue;
    const configuredFieldNames = challenge.publicOptions?.[FIELD_NAMES_KEY];
    const fieldNames =
      configuredFieldNames === undefined
        ? DEFAULT_FIELD_NAMES
        : parseStringArray(configuredFieldNames);
    if (!fieldNames) continue;
    configs.push({ rules, fieldNames });
  }
  // wordfilter/v1 caps the rules across all of a community's challenges, since they are merged here.
  // Over the cap the whole configuration is malformed: skip all of it and let the community reject
  // the publication with its own error
  if (configs.reduce((total, { rules }) => total + rules.length, 0) > MAX_RULES) return publication;

  const rulesByField = new Map<string, WordfilterRule[]>();
  for (const { rules, fieldNames } of configs) {
    for (const fieldName of fieldNames) {
      if (!SUPPORTED_FIELD_NAMES.has(fieldName)) continue;
      // merge every challenge's rules per field so one apply call sees their interactions
      rulesByField.set(fieldName, [...(rulesByField.get(fieldName) || []), ...rules]);
    }
  }

  let output: Record<string, any> = { [publicationType]: publication };
  for (const [fieldName, rules] of rulesByField) {
    const value = getOwnStringAtPath(output, fieldName);
    if (value === undefined) continue;
    const replacement = applyWordfilters(value, rules);
    if (replacement !== value) output = setOwnPath(output, fieldName, replacement);
  }
  return output[publicationType] as T;
};
