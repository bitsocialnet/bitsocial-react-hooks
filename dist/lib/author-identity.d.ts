import type { Account, Author } from "../types.js";
export declare const getAccountAuthor: (account: Account, previousAuthor?: Author) => Author;
export declare const getPublicationAuthor: (author: Author) => Author;
export declare const matchesAuthorIdentifier: (author: Author | undefined, identifier: string) => boolean;
export declare const getStoredAuthorKey: (author?: Author) => string | undefined;
export declare const getStoredAuthorName: (author?: Author) => string | undefined;
export declare const authorIsBlocked: (author: Author | undefined, contains: (value: string) => boolean) => boolean;
//# sourceMappingURL=author-identity.d.ts.map