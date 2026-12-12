export type NameResolver = {
    canResolve(input: {
        name: string;
    }): boolean;
    normalize(input: {
        name: string;
    }): string;
};
export declare const assertNormalizedName: (name: unknown, code: string, details: Record<string, unknown>, resolvers?: NameResolver[]) => Promise<void>;
//# sourceMappingURL=name-normalization.d.ts.map