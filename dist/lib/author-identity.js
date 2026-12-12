var __rest = (this && this.__rest) || function (s, e) {
    var t = {};
    for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
        t[p] = s[p];
    if (s != null && typeof Object.getOwnPropertySymbols === "function")
        for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) {
            if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
                t[p[i]] = s[p[i]];
        }
    return t;
};
const nameFromAddress = (address) => typeof address === "string" && address.includes(".") ? address : undefined;
// Older clients write the display address when they edit a name. An explicit change to
// name (including clearing it) takes precedence over a stale address from a spread.
export const getAccountAuthor = (account, previousAuthor) => {
    var _a, _b;
    const author = (_a = account.author) !== null && _a !== void 0 ? _a : {};
    let name = author.name;
    if (previousAuthor
        ? name === previousAuthor.name && author.address !== previousAuthor.address
        : !name) {
        name = nameFromAddress(author.address);
    }
    const publicKey = (_b = account.signer) === null || _b === void 0 ? void 0 : _b.address;
    const result = Object.assign(Object.assign({}, author), { publicKey, address: name || publicKey });
    if (name)
        result.name = name;
    else
        delete result.name;
    delete result.nameResolved;
    return result;
};
// The runtime fields belong to the local UI. pkc-js derives them from the signed name
// and the actual signer, including for publications using an alternate signer.
export const getPublicationAuthor = (author) => {
    const { address, publicKey: _publicKey, shortAddress: _shortAddress, community: _community, nameResolved: _nameResolved } = author, wire = __rest(author, ["address", "publicKey", "shortAddress", "community", "nameResolved"]);
    const name = "name" in wire ? wire.name : nameFromAddress(address);
    if (name)
        wire.name = name;
    else
        delete wire.name;
    return wire;
};
export const matchesAuthorIdentifier = (author, identifier) => !!identifier &&
    ((author === null || author === void 0 ? void 0 : author.publicKey) === identifier ||
        ((author === null || author === void 0 ? void 0 : author.nameResolved) === true && author.name === identifier));
// Legacy local history predates author.publicKey. A stored key address is unambiguous.
// A saved domain alone needs the original comment to establish which key signed it.
export const getStoredAuthorKey = (author) => (author === null || author === void 0 ? void 0 : author.publicKey) ||
    ((author === null || author === void 0 ? void 0 : author.address) && !nameFromAddress(author.address) ? author.address : undefined);
export const getStoredAuthorName = (author) => { var _a; return (_a = author === null || author === void 0 ? void 0 : author.name) !== null && _a !== void 0 ? _a : nameFromAddress(author === null || author === void 0 ? void 0 : author.address); };
// A local visibility preference can mute any signed name, including unresolved or rejected claims.
// A blocked signer stays hidden when using a different name.
export const authorIsBlocked = (author, contains) => {
    if (!author)
        return false;
    if (author.publicKey || author.name)
        return ((!!author.publicKey && contains(author.publicKey)) || (!!author.name && contains(author.name)));
    // Older cached feed and notification rows only have the display address.
    return !!author.address && contains(author.address);
};
//# sourceMappingURL=author-identity.js.map