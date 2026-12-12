const nonEmpty = (value) => typeof value === "string" && value.length ? value : undefined;
export function withLogTags(logger, identifiers) {
    const publicKey = nonEmpty(identifiers.publicKey);
    const cid = nonEmpty(identifiers.cid);
    const parentCid = nonEmpty(identifiers.parentCid);
    return publicKey || cid || parentCid
        ? logger.child({ tags: { publicKey, cid, parentCid } })
        : logger;
}
// A protocol or provider error can contain credentials in its message, cause or options.
export function getLogErrorCode(error) {
    if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
        return error.code;
    }
    return error instanceof Error ? error.name : undefined;
}
//# sourceMappingURL=log-tags.js.map