var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { withClient } from "../../stores/accounts/client-lifecycle.js";
import { getLogErrorCode } from "../../lib/log-tags.js";
import { matchesAuthorIdentifier } from "../../lib/author-identity.js";
import isEqual from "../../lib/is-equal.js";
import { useEffect, useState, useMemo, useRef } from "react";
import useInterval from "../utils/use-interval.js";
import { useAccount } from "../accounts/index.js";
import { useStoredAccount } from "../accounts/utils.js";
import Logger from "@pkcprotocol/pkc-logger";
const log = Logger({ namespace: "bitsocial-react-hooks:authors:hooks" });
import assert from "../../lib/assert.js";
import { useNftMetadataUrl, useNftImageUrl, useVerifiedAuthorAvatarSignature, useAuthorAvatarIsWhitelisted, } from "./author-avatars.js";
import { useComment } from "../comments.js";
import { useAuthorCommentsName, usePkcAddress } from "./utils.js";
import useAuthorsCommentsStore from "../../stores/authors-comments/index.js";
import useCommunitiesStore from "../../stores/communities/index.js";
import PkcJs from "../../lib/pkc-js/index.js";
import { getChainProviders, getMatchingNameResolvers, getProtocolClient, getProtocolNameResolverClients, resolveAuthorNameWithProtocol, } from "../../lib/pkc-compat.js";
import QuickLRU from "quick-lru";
export { setAuthorAvatarsWhitelistedTokenAddresses } from "./author-avatars.js";
const cacheResolveAuthorAddressPromise = (address, promise) => {
    resolveAuthorAddressPromises[address] = promise;
    const clearCachedPromise = () => {
        if (resolveAuthorAddressPromises[address] === promise) {
            delete resolveAuthorAddressPromises[address];
        }
    };
    void promise.then(clearCachedPromise, clearCachedPromise);
    return promise;
};
const removeStateChangeListener = (client, listener) => {
    var _a;
    if (typeof (client === null || client === void 0 ? void 0 : client.off) === "function") {
        client.off("statechange", listener);
        return;
    }
    (_a = client === null || client === void 0 ? void 0 : client.removeListener) === null || _a === void 0 ? void 0 : _a.call(client, "statechange", listener);
};
/**
 * @param authorAddress - The address of the author
 * @param commentCid - The last known comment cid of the author (not possible to get an author without providing at least 1 comment cid)
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export function useAuthorComments(options) {
    var _a, _b, _c;
    assert(!options || typeof options === "object", `useAuthorComments options argument '${options}' not an object`);
    const { authorAddress, commentCid, accountName, filter } = options || {};
    const account = useAccount({ accountName });
    const authorResult = useAuthor({ commentCid, authorAddress, accountName });
    // A domain can move between signers. Keep each verified chain separate, and bind every
    // linked comment to both the requested name and the signer established at its first cid.
    const isName = !!(authorAddress === null || authorAddress === void 0 ? void 0 : authorAddress.includes("."));
    const verifiedKey = authorAddress && authorAddress === ((_a = authorResult.author) === null || _a === void 0 ? void 0 : _a.name)
        ? (_b = authorResult.author) === null || _b === void 0 ? void 0 : _b.publicKey
        : undefined;
    const knownKeys = useRef(new WeakMap());
    const client = getProtocolClient(account);
    useEffect(() => {
        if (!verifiedKey || !client || !authorAddress)
            return;
        let names = knownKeys.current.get(client);
        if (!names)
            knownKeys.current.set(client, (names = new Map()));
        names.set(authorAddress, verifiedKey);
    }, [client, authorAddress, verifiedKey]);
    // A new seed cid does not discard previously verified pages for the same profile.
    const profileKey = verifiedKey ||
        (authorResult.state !== "failed" &&
            client &&
            authorAddress &&
            ((_c = knownKeys.current.get(client)) === null || _c === void 0 ? void 0 : _c.get(authorAddress)));
    const chainKey = profileKey ? JSON.stringify([authorAddress, profileKey]) : authorAddress;
    const identityReady = !isName || !!authorResult.author;
    const authorCommentsName = useAuthorCommentsName(account === null || account === void 0 ? void 0 : account.id, chainKey, filter);
    const incrementPageNumber = useAuthorsCommentsStore((state) => state.incrementPageNumber);
    const addAuthorCommentsToStore = useAuthorsCommentsStore((state) => state.addAuthorCommentsToStore);
    const hasMoreBufferedComments = useAuthorsCommentsStore((state) => state.hasMoreBufferedComments[authorCommentsName || ""]);
    const hasNextCommentCidToFetch = useAuthorsCommentsStore((state) => Boolean(state.nextCommentCidsToFetch[chainKey || ""]));
    const authorComments = useAuthorsCommentsStore((state) => state.loadedComments[authorCommentsName || ""]);
    const lastCommentCid = useAuthorsCommentsStore((state) => state.lastCommentCids[chainKey || ""]);
    // add authors comments to store
    useEffect(() => {
        if (!chainKey || !commentCid || !account || !identityReady) {
            return;
        }
        try {
            addAuthorCommentsToStore(authorCommentsName, chainKey, commentCid, filter, account, profileKey ? { name: authorAddress, publicKey: profileKey } : undefined);
        }
        catch (error) {
            log.error("useAuthorComments addAuthorCommentsToStore error", {
                authorCommentsName,
                errorCode: getLogErrorCode(error),
            });
        }
    }, [authorCommentsName, commentCid, identityReady]);
    const loadMore = () => __awaiter(this, void 0, void 0, function* () {
        try {
            if (!authorAddress || !account) {
                throw Error("useAuthorComments cannot load more authorComments not initalized yet");
            }
            incrementPageNumber(authorCommentsName);
        }
        catch (e) {
            // wait 100 ms so infinite scroll doesn't spam this function
            yield new Promise((r) => setTimeout(r, 50));
            // TODO: maybe add these errors to errors array
        }
    });
    const hasMore = hasMoreBufferedComments ||
        hasNextCommentCidToFetch ||
        (isName &&
            !!commentCid &&
            !identityReady &&
            !authorComments &&
            authorResult.state !== "failed");
    const state = authorResult.state;
    const errors = authorResult.errors;
    if (authorResult.author) {
        log("useAuthorComments", {
            authorAddress,
            commentCid,
            // authorComments,
            authorCommentsSize: (authorComments === null || authorComments === void 0 ? void 0 : authorComments.length) || 0,
            lastCommentCid,
            hasMoreBufferedComments,
            hasNextCommentCidToFetch,
            hasMore,
            state,
            accountName,
        });
    }
    return useMemo(() => ({
        authorComments: authorComments || [],
        lastCommentCid,
        hasMore,
        loadMore,
        state,
        error: errors[errors.length - 1],
        errors,
    }), [authorComments, lastCommentCid, hasMore, errors, state]);
}
const roleRank = ["moderator", "admin", "owner"];
function roleAt(community, identifier) {
    const { roles } = community;
    if (!identifier || !roles || !Object.prototype.hasOwnProperty.call(roles, identifier))
        return;
    const entry = roles[identifier];
    if (!entry || !Object.prototype.hasOwnProperty.call(entry, "role"))
        return;
    const role = entry.role;
    return roleRank.includes(role) ? role : undefined;
}
function getKnownCommunityRoles(communities, publicKey, verifiedName) {
    var _a, _b;
    if (!publicKey)
        return [];
    // A name and a key can cache the same community. Choose its newest record before
    // checking roles so a stale alias cannot undo a revocation.
    const latest = new Map();
    for (const community of Object.values(communities)) {
        const key = (community === null || community === void 0 ? void 0 : community.publicKey) || (community === null || community === void 0 ? void 0 : community.address);
        if (typeof key !== "string" || !key)
            continue;
        const previous = latest.get(key);
        if (!previous || ((_a = community.updatedAt) !== null && _a !== void 0 ? _a : 0) > ((_b = previous.updatedAt) !== null && _b !== void 0 ? _b : 0)) {
            latest.set(key, community);
        }
    }
    const known = [];
    for (const key of [...latest.keys()].sort()) {
        const community = latest.get(key);
        const byKey = roleAt(community, publicKey);
        const byName = roleAt(community, verifiedName);
        const role = byName && (!byKey || roleRank.indexOf(byName) > roleRank.indexOf(byKey)) ? byName : byKey;
        if (!role)
            continue;
        const address = community.nameResolved === true ? community.name : community.address;
        known.push(Object.assign(Object.assign({ communityAddress: community.nameResolved !== false && typeof address === "string" && address ? address : key }, (community.publicKey ? { communityPublicKey: community.publicKey } : {})), { role }));
    }
    return known;
}
/**
 * @param authorAddress - The address of the author
 * @param commentCid - The last known comment cid of the author (not possible to get an author without providing at least 1 comment cid)
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export function useAuthor(options) {
    var _a, _b, _c;
    assert(!options || typeof options === "object", `useAuthor options argument '${options}' not an object`);
    const { authorAddress, commentCid, accountName } = options || {};
    const comment = useComment({ commentCid, accountName });
    const account = useAccount({ accountName });
    const client = getProtocolClient(account);
    const candidateKey = (_a = comment === null || comment === void 0 ? void 0 : comment.author) === null || _a === void 0 ? void 0 : _a.publicKey;
    const unresolvedName = authorAddress &&
        authorAddress === ((_b = comment === null || comment === void 0 ? void 0 : comment.author) === null || _b === void 0 ? void 0 : _b.name) &&
        ((_c = comment === null || comment === void 0 ? void 0 : comment.author) === null || _c === void 0 ? void 0 : _c.nameResolved) === undefined
        ? authorAddress
        : undefined;
    const subscribeToProfileName = useAuthorsCommentsStore((state) => state.subscribeToProfileName);
    const currentResolution = useAuthorsCommentsStore((state) => {
        var _a;
        if (!client || !unresolvedName || !candidateKey)
            return;
        const entry = (_a = state.profileResolutions.get(client)) === null || _a === void 0 ? void 0 : _a.get(unresolvedName);
        return (entry === null || entry === void 0 ? void 0 : entry.subscribers.has(candidateKey)) ? entry.result : undefined;
    });
    useEffect(() => {
        if (client && unresolvedName && candidateKey) {
            return subscribeToProfileName(client, unresolvedName, candidateKey);
        }
    }, [client, unresolvedName, candidateKey, subscribeToProfileName]);
    const waitingForName = !!(unresolvedName && candidateKey && !currentResolution);
    const verifiedHere = !!candidateKey && (currentResolution === null || currentResolution === void 0 ? void 0 : currentResolution.key) === candidateKey;
    // the commentCid doesnt have the same author address as authorAddress
    const useAuthorError = useMemo(() => {
        // if comment is loaded and author address is different from authorAddress
        if ((comment === null || comment === void 0 ? void 0 : comment.timestamp) &&
            authorAddress &&
            !waitingForName &&
            !verifiedHere &&
            !matchesAuthorIdentifier(comment.author, authorAddress)) {
            return ((currentResolution === null || currentResolution === void 0 ? void 0 : currentResolution.error) ||
                Error("commentCid author.address is different from authorAddress"));
        }
        if (commentCid && !authorAddress) {
            return Error("missing UseAuthorOptions.authorAddress");
        }
        if (!commentCid && authorAddress) {
            return Error("missing UseAuthorOptions.commentCid");
        }
    }, [
        commentCid,
        comment === null || comment === void 0 ? void 0 : comment.timestamp,
        comment === null || comment === void 0 ? void 0 : comment.author,
        authorAddress,
        waitingForName,
        verifiedHere,
        currentResolution,
    ]);
    // if has author error, don't return the autor
    let author;
    if (!useAuthorError && !waitingForName) {
        author = comment === null || comment === void 0 ? void 0 : comment.author;
    }
    // The display address alone proves neither a signer nor ownership of a name.
    // Reuse the profile's existing verification, never initiate a lookup for a role.
    const verifiedKey = author &&
        authorAddress &&
        (verifiedHere || matchesAuthorIdentifier(author, authorAddress)) &&
        typeof author.publicKey === "string" &&
        !author.publicKey.includes(".")
        ? author.publicKey
        : undefined;
    const verifiedName = (verifiedHere || (author === null || author === void 0 ? void 0 : author.nameResolved) === true) &&
        typeof (author === null || author === void 0 ? void 0 : author.name) === "string" &&
        author.name.includes(".")
        ? author.name
        : undefined;
    const knownCommunityRoles = useCommunitiesStore(({ communities }) => getKnownCommunityRoles(communities, verifiedKey, verifiedName), isEqual);
    // merge comment.errors with useAuthorError
    const errors = useMemo(() => {
        if (useAuthorError) {
            return [...comment.errors, useAuthorError];
        }
        return comment.errors;
    }, [comment.errors, useAuthorError]);
    // if has author error, state failed
    let state = waitingForName
        ? "initializing"
        : author
            ? "succeeded"
            : (comment === null || comment === void 0 ? void 0 : comment.state) || "initializing";
    if (useAuthorError) {
        state = "failed";
    }
    if (comment === null || comment === void 0 ? void 0 : comment.timestamp) {
        log("useAuthor", { authorAddress, commentCid, state, accountName });
    }
    return useMemo(() => ({
        author,
        knownCommunityRoles,
        state,
        error: errors[errors.length - 1],
        errors,
    }), [author, knownCommunityRoles, errors, state]);
}
/**
 * @deprecated Use suggested.avatarUrl from the verified BSIP-14 author community at the author's signer key.
 * Load profiles on demand and reuse cached profiles for inline avatars.
 * @see https://github.com/bitsocialnet/BSIPs/blob/master/BSIPS/bsip-14.md#finding-a-profile
 * @param author - The Author object to resolve the avatar image URL of.
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
// NOTE: useAuthorAvatar tests are skipped, if changes are made they must be tested manually
export function useAuthorAvatar(options) {
    var _a, _b;
    assert(!options || typeof options === "object", `useAuthorAvatar options argument '${options}' not an object`);
    const { author, accountName } = options || {};
    const account = useAccount({ accountName });
    // TODO: resolve crypto domain and check if one of the record is a profile pic
    const { verified, error: signatureError } = useVerifiedAuthorAvatarSignature(author, accountName);
    const verifiedError = verified === false && Error(`nft ownership signature proof invalid`);
    const isWhitelisted = useAuthorAvatarIsWhitelisted(author === null || author === void 0 ? void 0 : author.avatar);
    const whitelistedError = isWhitelisted === false && Error(`nft collection '${(_a = author === null || author === void 0 ? void 0 : author.avatar) === null || _a === void 0 ? void 0 : _a.address}' not whitelisted`);
    // don't try to get avatar image url at all if signature isn't verified and whitelisted
    const avatar = verified && isWhitelisted ? author === null || author === void 0 ? void 0 : author.avatar : undefined;
    const { metadataUrl, error: nftMetadataError } = useNftMetadataUrl(avatar, accountName);
    const { imageUrl, error: nftImageUrlError } = useNftImageUrl(metadataUrl, accountName);
    const chainProvider = (_b = getChainProviders(account)) === null || _b === void 0 ? void 0 : _b[avatar === null || avatar === void 0 ? void 0 : avatar.chainTicker];
    const error = whitelistedError ||
        verifiedError ||
        signatureError ||
        nftMetadataError ||
        nftImageUrlError ||
        undefined;
    const errors = useMemo(() => (error ? [error] : []), [error]);
    let state = "initializing";
    if (!(author === null || author === void 0 ? void 0 : author.avatar)) {
        // do nothing, is initializing
    }
    else if (error) {
        state = "failed";
    }
    else if (imageUrl !== undefined) {
        state = "succeeded";
    }
    else if (metadataUrl !== undefined) {
        state = "fetching-metadata";
    }
    else if (verified !== undefined) {
        state = "fetching-uri";
    }
    else if (author === null || author === void 0 ? void 0 : author.avatar) {
        state = "fetching-owner";
    }
    if (author === null || author === void 0 ? void 0 : author.avatar) {
        log("useAuthorAvatar", { authorAddress: author === null || author === void 0 ? void 0 : author.address, state, verified, isWhitelisted });
    }
    return useMemo(() => ({
        imageUrl,
        metadataUrl,
        chainProvider,
        state,
        error,
        errors,
    }), [imageUrl, metadataUrl, chainProvider, state, error]);
}
/**
 * @param author - The Author object to resolve the address of.
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export function useAuthorAddress(options) {
    var _a, _b, _c, _d, _e, _f, _g;
    assert(!options || typeof options === "object", `useAuthorAddress options argument '${options}' not an object`);
    const { comment, accountName } = options || {};
    const account = useStoredAccount(accountName);
    const protocolClient = getProtocolClient(account);
    const displayAddress = ((_a = comment === null || comment === void 0 ? void 0 : comment.author) === null || _a === void 0 ? void 0 : _a.name) || ((_b = comment === null || comment === void 0 ? void 0 : comment.author) === null || _b === void 0 ? void 0 : _b.address) || ((_c = comment === null || comment === void 0 ? void 0 : comment.author) === null || _c === void 0 ? void 0 : _c.publicKey);
    const rejectedName = ((_d = comment === null || comment === void 0 ? void 0 : comment.author) === null || _d === void 0 ? void 0 : _d.nameResolved) === false;
    const isCryptoName = !!((_e = displayAddress === null || displayAddress === void 0 ? void 0 : displayAddress.includes) === null || _e === void 0 ? void 0 : _e.call(displayAddress, "."));
    // keep the name with its resolved address, a resolution only verifies the name it was made for
    const [resolved, setResolved] = useState();
    let resolvedAddress;
    if (isCryptoName && !rejectedName) {
        resolvedAddress =
            (resolved === null || resolved === void 0 ? void 0 : resolved.name) === displayAddress
                ? resolved === null || resolved === void 0 ? void 0 : resolved.address
                : resolvedAuthorAddressCache.get(displayAddress);
    }
    const signerAddress = usePkcAddress(isCryptoName ? (_f = comment === null || comment === void 0 ? void 0 : comment.signature) === null || _f === void 0 ? void 0 : _f.publicKey : undefined);
    // useful for triggering css animation when the address changes from unverified to verified
    const [authorAddressChanged, setAuthorAddressChanged] = useState(false);
    useEffect(() => {
        if (!protocolClient || !displayAddress || !isCryptoName || rejectedName) {
            return;
        }
        const addr = displayAddress;
        const resolveAuthorAddressNoCache = () => {
            const existing = resolveAuthorAddressPromises[addr];
            if (existing)
                return existing;
            log("useAuthorAddress protocol.resolveAuthorName", { name: addr });
            return cacheResolveAuthorAddressPromise(addr, withClient(protocolClient, () => resolveAuthorNameWithProtocol(protocolClient, { name: addr })));
        };
        const resolveAuthorAddress = () => __awaiter(this, void 0, void 0, function* () {
            const cached = resolvedAuthorAddressCache.get(addr);
            if (cached)
                return cached;
            const res = yield resolveAuthorAddressNoCache();
            resolvedAuthorAddressCache.set(addr, res);
            return res;
        });
        let cancelled = false;
        resolveAuthorAddress()
            .then((_resolvedAddress) => {
            if (cancelled) {
                return;
            }
            setResolved((previous) => previous && previous.name === addr && previous.address === _resolvedAddress
                ? previous
                : { name: addr, address: _resolvedAddress });
            if (_resolvedAddress !== resolvedAddress) {
                setAuthorAddressChanged(true);
            }
        })
            .catch((error) => log.error("useAuthorAddress error", {
            commentCid: comment === null || comment === void 0 ? void 0 : comment.cid,
            errorCode: getLogErrorCode(error),
        }));
        return () => {
            cancelled = true;
        };
    }, [protocolClient, displayAddress, isCryptoName, rejectedName]);
    // use signer address by default
    let authorAddress = signerAddress;
    // if author address was resolved successfully, use author address
    if (resolvedAddress && signerAddress === resolvedAddress) {
        authorAddress = displayAddress;
    }
    // if isn't crypto name, always use author address
    if (!isCryptoName) {
        authorAddress = displayAddress;
    }
    // if comment has no signature, it's a pending account comment, no need to verify it
    // TODO: eventually account comments will have a signature immediately
    if (comment && !(comment === null || comment === void 0 ? void 0 : comment.signature)) {
        authorAddress = displayAddress;
    }
    if (rejectedName) {
        authorAddress = ((_g = comment === null || comment === void 0 ? void 0 : comment.author) === null || _g === void 0 ? void 0 : _g.publicKey) || signerAddress;
    }
    let shortAuthorAddress = authorAddress && PkcJs.PKC.getShortAddress({ address: authorAddress });
    // if shortAddress is smaller than crypto name, give a longer
    // shortAddress to cause the least UI displacement as possible
    // -4 chars because most fonts will make the address larger
    if (isCryptoName && authorAddress && shortAuthorAddress.length < (displayAddress === null || displayAddress === void 0 ? void 0 : displayAddress.length) - 4) {
        const restOfAuthorAddress = authorAddress.split(shortAuthorAddress).pop();
        shortAuthorAddress = (shortAuthorAddress + restOfAuthorAddress).substring(0, (displayAddress === null || displayAddress === void 0 ? void 0 : displayAddress.length) - 4);
    }
    return useMemo(() => ({
        authorAddress,
        shortAuthorAddress,
        authorAddressChanged: !rejectedName && authorAddressChanged,
        state: rejectedName ? "failed" : "initializing",
        error: rejectedName ? rejectedNameError : undefined,
        errors: rejectedName ? [rejectedNameError] : [],
    }), [authorAddress, shortAuthorAddress, authorAddressChanged, rejectedName]);
}
// TODO: figure out how to upgrade to quick-lru 6+ to use maxAge
const resolvedAuthorAddressCache = new QuickLRU({ maxSize: 1000 });
const resolveAuthorAddressPromises = {};
const emptyErrors = [];
const rejectedNameError = new Error("Author name does not resolve to the signing key");
/** For tests: reset caches to make resolution paths deterministic. */
export function resetAuthorAddressCacheForTesting() {
    resolvedAuthorAddressCache.clear();
    for (const k of Object.keys(resolveAuthorAddressPromises)) {
        delete resolveAuthorAddressPromises[k];
    }
}
/**
 * @param author - The author with author.address to resolve to a public key, e.g. 'john.bso' resolves to '12D3KooW...'.
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
// NOTE: useResolvedAuthorAddress tests are skipped, if changes are made they must be tested manually
export function useResolvedAuthorAddress(options) {
    var _a;
    assert(!options || typeof options === "object", `useResolvedAuthorAddress options argument '${options}' not an object`);
    let { author, accountName, cache } = options || {};
    const rejectedName = (author === null || author === void 0 ? void 0 : author.nameResolved) === false;
    // Settings forms may spread the saved author and override address with the text being checked.
    const nameToResolve = rejectedName || !author ? undefined : "address" in author ? author.address : author.name;
    // cache by default
    if (typeof cache !== "boolean") {
        cache = true;
    }
    // poll every 15 seconds, about the duration of an eth block
    let interval = 15000;
    // no point in polling often if caching is on
    if (cache) {
        interval = 1000 * 60 * 60 * 25;
    }
    const account = useAccount({ accountName });
    const protocolClient = getProtocolClient(account);
    const chainProviders = getChainProviders(account);
    const configuredNameResolvers = useMemo(() => getMatchingNameResolvers(account, nameToResolve), [account, nameToResolve]);
    const [resolvedAddress, setResolvedAddress] = useState();
    const [errors, setErrors] = useState([]);
    const [state, setState] = useState();
    const [activeNameResolverKey, setActiveNameResolverKey] = useState();
    // the name that resolvedAddress, state and errors belong to: the ref for completions that land
    // later, the state for rendering because it updates in the same render as the result
    const resultName = useRef(undefined);
    const [renderedResultName, setRenderedResultName] = useState();
    let initialState = "initializing";
    // before those defined, nothing can happen
    if (options && account && nameToResolve) {
        initialState = "ready";
    }
    const isCryptoName = (_a = nameToResolve === null || nameToResolve === void 0 ? void 0 : nameToResolve.includes) === null || _a === void 0 ? void 0 : _a.call(nameToResolve, ".");
    const resolveAuthorAddressNoCache = () => {
        if (Boolean(resolveAuthorAddressPromises[nameToResolve])) {
            return resolveAuthorAddressPromises[nameToResolve];
        }
        log("useResolvedAuthorAddress protocol.resolveAuthorName", { name: nameToResolve });
        return cacheResolveAuthorAddressPromise(nameToResolve, withClient(protocolClient, () => resolveAuthorNameWithProtocol(protocolClient, { name: nameToResolve })));
    };
    const resolveAuthorAddress = () => __awaiter(this, void 0, void 0, function* () {
        const cached = resolvedAuthorAddressCache.get(nameToResolve);
        if (cached) {
            return cached;
        }
        const res = yield resolveAuthorAddressNoCache();
        resolvedAuthorAddressCache.set(nameToResolve, res);
        return res;
    });
    useEffect(() => {
        if (!protocolClient || !nameToResolve) {
            setActiveNameResolverKey(undefined);
            return;
        }
        const nameResolverClients = getProtocolNameResolverClients(protocolClient);
        const entries = Object.entries(nameResolverClients);
        if (!entries.length) {
            setActiveNameResolverKey(undefined);
            return;
        }
        const syncFromCurrentClients = () => {
            var _a;
            const nextActiveKey = (_a = entries.find(([, client]) => (client === null || client === void 0 ? void 0 : client.state) && client.state !== "stopped")) === null || _a === void 0 ? void 0 : _a[0];
            if (nextActiveKey) {
                setActiveNameResolverKey(nextActiveKey);
            }
        };
        syncFromCurrentClients();
        const disposers = entries.map(([resolverKey, client]) => {
            if (typeof (client === null || client === void 0 ? void 0 : client.on) !== "function") {
                return undefined;
            }
            const onStateChange = (resolverState) => {
                setActiveNameResolverKey((previousResolverKey) => {
                    var _a;
                    if (resolverState !== "stopped") {
                        return resolverKey;
                    }
                    if (previousResolverKey !== resolverKey) {
                        return previousResolverKey;
                    }
                    return (((_a = entries.find(([candidateResolverKey, candidateClient]) => candidateResolverKey !== resolverKey &&
                        (candidateClient === null || candidateClient === void 0 ? void 0 : candidateClient.state) &&
                        candidateClient.state !== "stopped")) === null || _a === void 0 ? void 0 : _a[0]) || previousResolverKey);
                });
            };
            client.on("statechange", onStateChange);
            return () => removeStateChangeListener(client, onStateChange);
        });
        return () => {
            for (const dispose of disposers) {
                dispose === null || dispose === void 0 ? void 0 : dispose();
            }
        };
    }, [nameToResolve, protocolClient]);
    useInterval(() => {
        // no options, do nothing or reset
        if (!account || !nameToResolve) {
            resultName.current = undefined;
            setRenderedResultName(undefined);
            if (resolvedAddress !== undefined) {
                setResolvedAddress(undefined);
            }
            if (state !== undefined) {
                setState(undefined);
            }
            if (errors.length) {
                setErrors([]);
            }
            if (activeNameResolverKey !== undefined) {
                setActiveNameResolverKey(undefined);
            }
            return;
        }
        // a new name starts without the result of the previous name
        const name = nameToResolve;
        let currentState = state;
        if (resultName.current !== name) {
            resultName.current = name;
            setRenderedResultName(name);
            currentState = undefined;
            setResolvedAddress(undefined);
            setErrors((previousErrors) => (previousErrors.length ? [] : previousErrors));
            setState(undefined);
        }
        // address isn't a crypto domain, can't be resolved
        if (!isCryptoName) {
            if (currentState !== "failed") {
                setErrors([Error("not a crypto domain")]);
                setState("failed");
                setResolvedAddress(undefined);
                setActiveNameResolverKey(undefined);
            }
            return;
        }
        if (!configuredNameResolvers.length) {
            if (currentState !== "failed") {
                setErrors([Error("crypto domain type unsupported")]);
                setState("failed");
                setResolvedAddress(undefined);
                setActiveNameResolverKey(undefined);
            }
            return;
        }
        (() => __awaiter(this, void 0, void 0, function* () {
            try {
                setActiveNameResolverKey((previousResolverKey) => { var _a; return previousResolverKey || ((_a = configuredNameResolvers[0]) === null || _a === void 0 ? void 0 : _a.key); });
                // later polls keep reporting the current result instead of going back to resolving
                if (!currentState) {
                    setState("resolving");
                }
                let res;
                if (cache) {
                    res = yield resolveAuthorAddress();
                }
                else {
                    res = yield resolveAuthorAddressNoCache();
                }
                // the name changed while resolving
                if (resultName.current !== name) {
                    return;
                }
                setState("succeeded");
                setErrors((previousErrors) => (previousErrors.length ? [] : previousErrors));
                // TODO: check if resolved address is the same as author.signer.publicKey
                setResolvedAddress(res);
            }
            catch (error) {
                if (resultName.current !== name) {
                    return;
                }
                setErrors((previousErrors) => [...previousErrors, error]);
                setState("failed");
                setResolvedAddress(undefined);
                log.error("useResolvedAuthorAddress resolveAuthorAddress error", {
                    authorAddress: author === null || author === void 0 ? void 0 : author.address,
                    errorCode: getLogErrorCode(error),
                });
            }
        }))();
    }, interval, true, [nameToResolve, configuredNameResolvers, protocolClient]);
    const nameResolver = configuredNameResolvers.find(({ key }) => key === activeNameResolverKey) ||
        configuredNameResolvers[0];
    const chainProvider = (nameResolver === null || nameResolver === void 0 ? void 0 : nameResolver.chainTicker)
        ? chainProviders === null || chainProviders === void 0 ? void 0 : chainProviders[nameResolver.chainTicker]
        : undefined;
    log("useResolvedAuthorAddress", {
        authorAddress: author === null || author === void 0 ? void 0 : author.address,
        state,
        resolvedAddress,
        nameResolverKey: nameResolver === null || nameResolver === void 0 ? void 0 : nameResolver.key,
    });
    // until the interval has run for a new name, the stored result is the previous name's
    const isCurrentResult = renderedResultName === nameToResolve;
    return useMemo(() => ({
        resolvedAddress: isCurrentResult ? resolvedAddress : undefined,
        chainProvider,
        nameResolver,
        state: rejectedName ? "failed" : (isCurrentResult && state) || initialState,
        error: rejectedName
            ? rejectedNameError
            : isCurrentResult
                ? errors[errors.length - 1]
                : undefined,
        errors: rejectedName ? [rejectedNameError] : isCurrentResult ? errors : emptyErrors,
    }), [isCurrentResult, resolvedAddress, chainProvider, nameResolver, state, errors, rejectedName]);
}
//# sourceMappingURL=authors.js.map