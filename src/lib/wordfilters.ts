import {
  applyWordfilters,
  DEFAULT_FIELD_NAMES,
  isWellFormed,
  MAX_RULES,
  WORDFILTER_V1_FIELD_NAMES_OPTION as FIELD_NAMES_KEY,
  WORDFILTER_V1_RULES_OPTION as RULES_KEY,
  type WordfilterRule,
} from "@bitsocial/wordfilter-challenge";

// pkc-js omits these creation options from the signed publication. Never apply community
// rules to local keys, challenge answers or the address used to load the community.
const nonPublicationOptions = new Set(["signer", "challengeRequest", "communityAddress"]);
const unsafePathParts = new Set(["__proto__", "constructor", "prototype"]);

type Challenge = { publicOptions?: Record<string, unknown> };

const parseStringArray = (value: unknown): string[] | undefined => {
  if (typeof value !== "string") return;
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) return;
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
          !isWellFormed(rule.src) ||
          typeof rule.dst !== "string" ||
          !isWellFormed(rule.dst),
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
  if (
    nonPublicationOptions.has(parts[1]) ||
    parts.some((part) => !part || unsafePathParts.has(part))
  ) {
    return;
  }
  let current: any = value;
  for (const part of parts) {
    if (
      !current ||
      typeof current !== "object" ||
      (Array.isArray(current) &&
        (!/^(0|[1-9]\d*)$/.test(part) || Number(part) >= current.length)) ||
      !Object.prototype.propertyIsEnumerable.call(current, part)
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
  let output: Record<string, any> = { [publicationType]: publication };
  const rulesByField = new Map<string, { value: string; rules: WordfilterRule[] }>();
  let ruleCount = 0;
  for (const challenge of challenges || []) {
    const rules = parseRules(challenge?.publicOptions?.[RULES_KEY]);
    if (!rules?.length) continue;
    const configuredFieldNames = challenge.publicOptions?.[FIELD_NAMES_KEY];
    const fieldNames =
      configuredFieldNames === undefined
        ? DEFAULT_FIELD_NAMES
        : parseStringArray(configuredFieldNames);
    if (!fieldNames) continue;

    // Count each valid challenge once, even if none of its fields are present.
    ruleCount += rules.length;
    if (ruleCount > MAX_RULES) return publication;

    for (const fieldName of new Set(fieldNames)) {
      // Combine each challenge once per published string, in challenge order.
      const field = rulesByField.get(fieldName);
      if (field) {
        field.rules.push(...rules);
      } else {
        const value = getOwnStringAtPath(output, fieldName);
        if (value !== undefined) rulesByField.set(fieldName, { value, rules: [...rules] });
      }
    }
  }

  for (const [fieldName, { value, rules }] of rulesByField) {
    const replacement = applyWordfilters(value, rules);
    if (replacement !== value) output = setOwnPath(output, fieldName, replacement);
  }
  return output[publicationType] as T;
};
