import type { Account, Author } from "../types";

const nameFromAddress = (address?: string) =>
  typeof address === "string" && address.includes(".") ? address : undefined;

// Older clients write the display address when they edit a name. An explicit change to
// name (including clearing it) takes precedence over a stale address from a spread.
export const getAccountAuthor = (account: Account, previousAuthor?: Author): Author => {
  const author = account.author ?? {};
  let name = author.name;
  if (
    previousAuthor
      ? name === previousAuthor.name && author.address !== previousAuthor.address
      : !name
  ) {
    name = nameFromAddress(author.address);
  }
  const publicKey = account.signer?.address;
  const result = { ...author, publicKey, address: name || publicKey };
  if (name) result.name = name;
  else delete result.name;
  delete result.nameResolved;
  return result;
};

// The runtime fields belong to the local UI. pkc-js derives them from the signed name
// and the actual signer, including for publications using an alternate signer.
export const getPublicationAuthor = (author: Author): Author => {
  const {
    address,
    publicKey: _publicKey,
    shortAddress: _shortAddress,
    community: _community,
    nameResolved: _nameResolved,
    ...wire
  } = author;
  const name = "name" in wire ? wire.name : nameFromAddress(address);
  if (name) wire.name = name;
  else delete wire.name;
  return wire;
};

export const matchesAuthorIdentifier = (author: Author | undefined, identifier: string) =>
  !!identifier &&
  (author?.publicKey === identifier ||
    (author?.nameResolved === true && author.name === identifier));

// Legacy local history predates author.publicKey. A stored key address is unambiguous.
// A saved domain alone needs the original comment to establish which key signed it.
export const getStoredAuthorKey = (author?: Author): string | undefined =>
  author?.publicKey ||
  (author?.address && !nameFromAddress(author.address) ? author.address : undefined);

export const getStoredAuthorName = (author?: Author): string | undefined =>
  author?.name ?? nameFromAddress(author?.address);

// A local visibility preference can mute any signed name, including unresolved or rejected claims.
// A blocked signer stays hidden when using a different name.
export const authorIsBlocked = (
  author: Author | undefined,
  contains: (value: string) => boolean,
) => {
  if (!author) return false;
  if (author.publicKey || author.name)
    return (
      (!!author.publicKey && contains(author.publicKey)) || (!!author.name && contains(author.name))
    );
  // Older cached feed and notification rows only have the display address.
  return !!author.address && contains(author.address);
};
