import type { Logger } from "@pkcprotocol/pkc-logger";
interface LogIdentifiers {
    publicKey?: unknown;
    cid?: unknown;
    parentCid?: unknown;
}
export declare function withLogTags(logger: Logger, identifiers: LogIdentifiers): Logger;
export declare function getLogErrorCode(error: unknown): string | undefined;
export {};
//# sourceMappingURL=log-tags.d.ts.map