import { isBsoName } from "./community-address";

export type NameResolver = {
  canResolve(input: { name: string }): boolean;
  normalize(input: { name: string }): string;
};

export const assertNormalizedName = async (
  name: unknown,
  code: string,
  details: Record<string, unknown>,
  resolvers?: NameResolver[],
) => {
  if (typeof name !== "string" || !name.includes(".")) return;
  const input = { name };
  const matching: Pick<NameResolver, "normalize">[] =
    resolvers?.filter((resolver) => resolver.canResolve(input)) || [];
  // RPC clients have no local resolvers. Hooks can still suggest the standard .bso spelling
  // to someone editing a form, without changing their input or doing a network lookup.
  if (!matching.length && isBsoName(name)) {
    const { normalizeBsoName } = await import("@bitsocial/bso-resolver");
    matching.push({ normalize: normalizeBsoName });
  }
  for (const resolver of matching) {
    let normalizedName: string | undefined;
    try {
      normalizedName = resolver.normalize(input);
    } catch {
      // Some names have no valid spelling.
    }
    if (normalizedName === name) continue;
    const suggestion = normalizedName ? ` Use '${normalizedName}'.` : "";
    throw Object.assign(new Error(`'${name}' is not in normalized form.${suggestion}`), {
      code,
      details: normalizedName ? { ...details, normalizedName } : details,
    });
  }
};
