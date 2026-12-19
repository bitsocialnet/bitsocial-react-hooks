var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { useEffect, useState, useMemo, useRef } from "react";
import { useAccount } from "./accounts/index.js";
import { useStoredAccount } from "./accounts/utils.js";
import validator from "../lib/validator.js";
import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode, withLogTags } from "../lib/log-tags.js";
const log = Logger({ namespace: "bitsocial-react-hooks:communities:hooks" });
import assert from "../lib/assert.js";
import useInterval from "./utils/use-interval.js";
import createStore from "zustand";
import { resolveBsoPublicKey } from "../lib/chain/index.js";
import { isBsoName } from "../lib/community-address.js";
import useCommunitiesStore, { getCommunityFirstLoadFailure, } from "../stores/communities/index.js";
import useAccountsStore from "../stores/accounts/index.js";
// the deprecated default export warns on every call outside production
import { shallow } from "zustand/shallow";
import { getChainProviders, getMatchingNameResolvers, getNameResolversChainProviders, getPkcCommunityAddresses, } from "../lib/pkc-compat.js";
import { getCommunityRefKey, getUniqueSortedCommunityRefs } from "../lib/community-ref.js";
let communityAutoUpdateSubscriptionCount = 0;
const emptyErrors = [];
const emptyCommunityLoadStatuses = [];
// The load status of a community, shared by useCommunity and useCommunities so they can't disagree
// about the same community. `restartsStoppedCommunity`: the hook keeps the community updating, so it
// restarts one the store stopped because nothing used it.
const getCommunityLoadStatus = (community, syncStatus, errors, onlyIfCached, restartsStoppedCommunity) => {
    const firstLoadFailure = getCommunityFirstLoadFailure(syncStatus, community);
    let state = (community === null || community === void 0 ? void 0 : community.updatingState) || "initializing";
    // the first load failed non-retriably: it threw before the community reached the store,
    // update() rejected, which ends in "stopped", or pkc-js reported failed. Kept through the next
    // attempts, instead of going back to loading on each one, until a record loads.
    if (firstLoadFailure === "non-retriable") {
        state = "failed";
    }
    // force succeeded even if the community is fetching a new update
    if (community === null || community === void 0 ? void 0 : community.updatedAt) {
        state = "succeeded";
    }
    let syncState = (syncStatus === null || syncStatus === void 0 ? void 0 : syncStatus.syncState) || (onlyIfCached ? "stopped" : "initializing");
    // the store stops a community once nothing uses it and the hook's effect restarts it, so the
    // render before the effect does not report a terminal state for a community about to load
    if ((syncStatus === null || syncStatus === void 0 ? void 0 : syncStatus.stoppedUntilUsed) && restartsStoppedCommunity) {
        syncState = "loading";
    }
    return {
        state,
        syncState,
        hasCachedData: typeof (community === null || community === void 0 ? void 0 : community.updatedAt) === "number",
        firstLoadFailed: firstLoadFailure !== undefined,
        lastFetchAttemptAt: syncStatus === null || syncStatus === void 0 ? void 0 : syncStatus.lastFetchAttemptAt,
        lastSuccessfulFetchAt: syncStatus === null || syncStatus === void 0 ? void 0 : syncStatus.lastSuccessfulFetchAt,
        lastRetriableError: syncStatus === null || syncStatus === void 0 ? void 0 : syncStatus.lastRetriableError,
        error: errors === null || errors === void 0 ? void 0 : errors[errors.length - 1],
        errors: errors || emptyErrors,
    };
};
const parseMaybeJson = (value) => (typeof value === "string" ? JSON.parse(value) : value);
const tryParseMaybeJson = (value) => {
    try {
        return parseMaybeJson(value);
    }
    catch (_a) {
        return value;
    }
};
const isRecord = (value) => !!value && typeof value === "object";
const isCommunityStatsPayload = (value) => isRecord(value) &&
    ("hourActiveUserCount" in value || "weekActiveUserCount" in value || "allPostCount" in value);
const parseFetchedCommunityStats = (fetchedCid) => {
    const parsedCid = parseMaybeJson(fetchedCid);
    if (isCommunityStatsPayload(parsedCid)) {
        return parsedCid;
    }
    if (isRecord(parsedCid) && "content" in parsedCid) {
        const parsedContent = tryParseMaybeJson(parsedCid.content);
        if (isCommunityStatsPayload(parsedContent)) {
            return parsedContent;
        }
    }
    return parsedCid;
};
/**
 * @param community - The community identifier, e.g. {name: 'memes.bso'} or {publicKey: '12D3KooW...'}
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export function useCommunity(options) {
    var _a;
    assert(!options || typeof options === "object", `useCommunity options argument '${options}' not an object`);
    const opts = options !== null && options !== void 0 ? options : {};
    const { community: communityInput, accountName, onlyIfCached, autoUpdate = true } = opts;
    const account = useStoredAccount(accountName);
    const accountId = (account === null || account === void 0 ? void 0 : account.id) || "";
    validator.validateUseCommunityArguments({
        community: communityInput,
        communityAddress: opts.communityAddress,
        account,
    });
    const communityKey = communityInput ? getCommunityRefKey(communityInput) : "";
    const storedCommunity = useCommunitiesStore((state) => state.communities[communityKey]);
    const addCommunityToStore = useCommunitiesStore((state) => state.addCommunityToStore);
    const startCommunityAutoUpdate = useCommunitiesStore((state) => state.startCommunityAutoUpdate);
    const stopCommunityAutoUpdate = useCommunitiesStore((state) => state.stopCommunityAutoUpdate);
    const publicKey = (_a = storedCommunity === null || storedCommunity === void 0 ? void 0 : storedCommunity.publicKey) !== null && _a !== void 0 ? _a : communityInput === null || communityInput === void 0 ? void 0 : communityInput.publicKey;
    const communityLog = useMemo(() => withLogTags(log, { publicKey }), [publicKey]);
    const autoUpdateSubscriptionId = useRef(`useCommunity-${++communityAutoUpdateSubscriptionCount}`);
    const errors = useCommunitiesStore((state) => state.errors[communityKey]);
    const syncStatus = useCommunitiesStore((state) => state.syncStatuses[communityKey]);
    const communityEditSummary = useAccountsStore((state) => {
        const accountEditsSummaries = state.accountsEditsSummaries[accountId] || {};
        const candidateCommunityKeys = [
            storedCommunity === null || storedCommunity === void 0 ? void 0 : storedCommunity.address,
            storedCommunity === null || storedCommunity === void 0 ? void 0 : storedCommunity.name,
            storedCommunity === null || storedCommunity === void 0 ? void 0 : storedCommunity.publicKey,
            communityInput === null || communityInput === void 0 ? void 0 : communityInput.name,
            communityInput === null || communityInput === void 0 ? void 0 : communityInput.publicKey,
        ];
        for (const candidateCommunityKey of candidateCommunityKeys) {
            if (typeof candidateCommunityKey === "string" &&
                accountEditsSummaries[candidateCommunityKey]) {
                return accountEditsSummaries[candidateCommunityKey];
            }
        }
    });
    useEffect(() => {
        if (!communityInput || !account || onlyIfCached) {
            return;
        }
        if (!autoUpdate) {
            // load the community once if it isn't already in store, without keeping it updating
            if (!storedCommunity) {
                addCommunityToStore(communityInput, account).catch((error) => communityLog.error("useCommunity addCommunityToStore error", {
                    communityKey,
                    errorCode: getLogErrorCode(error),
                }));
            }
            return;
        }
        // keep the community updating while mounted, it stops a grace period after the last
        // subscriber unmounts
        const subscriberId = autoUpdateSubscriptionId.current;
        startCommunityAutoUpdate(communityInput, subscriberId, account).catch((error) => communityLog.error("useCommunity startCommunityAutoUpdate error", {
            communityKey,
            errorCode: getLogErrorCode(error),
        }));
        return () => {
            stopCommunityAutoUpdate(communityInput, subscriberId).catch((error) => communityLog.error("useCommunity stopCommunityAutoUpdate error", {
                communityKey,
                errorCode: getLogErrorCode(error),
            }));
        };
    }, [communityKey, account === null || account === void 0 ? void 0 : account.id, onlyIfCached, autoUpdate]);
    if (account && communityInput) {
        communityLog("useCommunity", { communityKey, updatingState: storedCommunity === null || storedCommunity === void 0 ? void 0 : storedCommunity.updatingState });
    }
    const mergedCommunity = useMemo(() => {
        var _a;
        if (!communityEditSummary) {
            return storedCommunity;
        }
        const localCommunityAddresses = getPkcCommunityAddresses(account === null || account === void 0 ? void 0 : account.pkc);
        const editedCommunityAddress = (_a = communityEditSummary.address) === null || _a === void 0 ? void 0 : _a.value;
        const inputCommunityIdentifiers = [communityInput === null || communityInput === void 0 ? void 0 : communityInput.name, communityInput === null || communityInput === void 0 ? void 0 : communityInput.publicKey].filter((communityIdentifier) => typeof communityIdentifier === "string");
        if (!storedCommunity &&
            editedCommunityAddress &&
            !inputCommunityIdentifiers.some((communityIdentifier) => localCommunityAddresses.includes(communityIdentifier)) &&
            !localCommunityAddresses.includes(editedCommunityAddress)) {
            return storedCommunity;
        }
        if ((storedCommunity === null || storedCommunity === void 0 ? void 0 : storedCommunity.address) &&
            editedCommunityAddress &&
            storedCommunity.address !== editedCommunityAddress) {
            return storedCommunity;
        }
        const summaryValues = Object.fromEntries(Object.entries(communityEditSummary).map(([propertyName, propertySummary]) => [
            propertyName,
            propertySummary === null || propertySummary === void 0 ? void 0 : propertySummary.value,
        ]));
        return Object.assign(Object.assign({}, (storedCommunity || { address: (communityInput === null || communityInput === void 0 ? void 0 : communityInput.name) || (communityInput === null || communityInput === void 0 ? void 0 : communityInput.publicKey) })), summaryValues);
    }, [account === null || account === void 0 ? void 0 : account.pkc, storedCommunity, communityInput, communityEditSummary]);
    const restartsStoppedCommunity = Boolean(!onlyIfCached && autoUpdate && communityInput && account);
    return useMemo(() => (Object.assign(Object.assign({}, mergedCommunity), getCommunityLoadStatus(mergedCommunity, syncStatus, errors, onlyIfCached, restartsStoppedCommunity))), [mergedCommunity, communityKey, errors, syncStatus, onlyIfCached, restartsStoppedCommunity]);
}
/**
 * @param community - The community identifier, e.g. {name: 'memes.bso'} or {publicKey: '12D3KooW...'}
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export function useCommunityStats(options) {
    var _a;
    assert(!options || typeof options === "object", `useCommunityStats options argument '${options}' not an object`);
    const opts = options !== null && options !== void 0 ? options : {};
    const { community, accountName, onlyIfCached } = opts;
    validator.validateUseCommunityStatsArguments({
        community,
        communityAddress: opts.communityAddress,
    });
    const account = useAccount({ accountName });
    const communityKey = community ? getCommunityRefKey(community) : "";
    const fetchedCommunity = useCommunity({ community, onlyIfCached });
    const communityStatsCid = fetchedCommunity === null || fetchedCommunity === void 0 ? void 0 : fetchedCommunity.statsCid;
    const publicKey = (_a = fetchedCommunity === null || fetchedCommunity === void 0 ? void 0 : fetchedCommunity.publicKey) !== null && _a !== void 0 ? _a : community === null || community === void 0 ? void 0 : community.publicKey;
    const statsLog = useMemo(() => withLogTags(log, { publicKey }), [publicKey]);
    const communityStats = useCommunitiesStatsStore((state) => state.communitiesStats[communityKey]);
    const setCommunityStats = useCommunitiesStatsStore((state) => state.setCommunityStats);
    const [fetchError, setFetchError] = useState();
    useEffect(() => {
        setFetchError(undefined);
        if (!communityKey || !communityStatsCid || !account) {
            return;
        }
        let cancelled = false;
        (() => __awaiter(this, void 0, void 0, function* () {
            let fetchedCid;
            try {
                fetchedCid = yield account.pkc.fetchCid({ cid: communityStatsCid });
                fetchedCid = parseFetchedCommunityStats(fetchedCid);
                if (cancelled) {
                    return;
                }
                setCommunityStats(communityKey, fetchedCid);
            }
            catch (error) {
                const normalizedError = error instanceof Error ? error : new Error(typeof error === "string" ? error : "error");
                if (cancelled) {
                    return;
                }
                setFetchError(normalizedError);
                statsLog.error("useCommunityStats pkc.fetchCid error", {
                    communityKey,
                    communityStatsCid,
                    errorCode: getLogErrorCode(normalizedError),
                });
            }
        }))();
        return () => {
            cancelled = true;
        };
    }, [communityStatsCid, account === null || account === void 0 ? void 0 : account.id, communityKey, setCommunityStats]);
    if (account && communityStatsCid) {
        statsLog("useCommunityStats", {
            communityKey,
            communityStatsCid,
            fetched: Boolean(communityStats),
        });
    }
    const state = !communityKey || !account || !communityStatsCid
        ? "uninitialized"
        : fetchError
            ? "failed"
            : communityStats
                ? "succeeded"
                : "fetching-ipfs";
    return useMemo(() => (Object.assign(Object.assign({}, communityStats), { state, error: fetchError, errors: fetchError ? [fetchError] : [] })), [communityStats, state, fetchError]);
}
const useCommunitiesStatsStore = createStore((setState) => ({
    communitiesStats: {},
    setCommunityStats: (communityAddress, communityStats) => setState((state) => ({
        communitiesStats: Object.assign(Object.assign({}, state.communitiesStats), { [communityAddress]: communityStats }),
    })),
}));
/**
 * @param communities - The communities to fetch, e.g. [{name: 'memes.bso'}, {publicKey: '12D3KooW...'}]
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export function useCommunities(options) {
    assert(!options || typeof options === "object", `useCommunities options argument '${options}' not an object`);
    const opts = options !== null && options !== void 0 ? options : {};
    const { communities: communitiesInput, accountName, onlyIfCached, autoUpdate = true } = opts;
    const account = useAccount({ accountName });
    validator.validateUseCommunitiesArguments({
        communities: communitiesInput,
        communityRefs: opts.communityRefs,
        communityAddresses: opts.communityAddresses,
        account,
    });
    const normalizedCommunityRefs = useMemo(() => communitiesInput || [], [communitiesInput]);
    const communityKeys = useMemo(() => normalizedCommunityRefs.map(getCommunityRefKey), [normalizedCommunityRefs]);
    const communities = useCommunitiesStore((state) => communityKeys.map((communityKey) => state.communities[communityKey || ""]), shallow);
    const communitiesErrors = useCommunitiesStore((state) => communityKeys.map((communityKey) => state.errors[communityKey || ""]), shallow);
    const communitiesSyncStatuses = useCommunitiesStore((state) => communityKeys.map((communityKey) => state.syncStatuses[communityKey || ""]), shallow);
    const addCommunityToStore = useCommunitiesStore((state) => state.addCommunityToStore);
    const startCommunityAutoUpdate = useCommunitiesStore((state) => state.startCommunityAutoUpdate);
    const stopCommunityAutoUpdate = useCommunitiesStore((state) => state.stopCommunityAutoUpdate);
    const autoUpdateSubscriptionId = useRef(`useCommunities-${++communityAutoUpdateSubscriptionCount}`);
    // keyed by the community keys, so a new array of the same communities does not resubscribe
    useEffect(() => {
        if (!normalizedCommunityRefs.length || !account) {
            return;
        }
        if (onlyIfCached) {
            return;
        }
        const uniqueCommunityRefs = getUniqueSortedCommunityRefs(normalizedCommunityRefs);
        if (!autoUpdate) {
            // load the communities once, without keeping them updating
            for (const communityRef of uniqueCommunityRefs) {
                addCommunityToStore(communityRef, account).catch((error) => withLogTags(log, { publicKey: communityRef.publicKey }).error("useCommunities addCommunityToStore error", { communityKey: getCommunityRefKey(communityRef), errorCode: getLogErrorCode(error) }));
            }
            return;
        }
        const subscriberId = autoUpdateSubscriptionId.current;
        for (const communityRef of uniqueCommunityRefs) {
            startCommunityAutoUpdate(communityRef, subscriberId, account).catch((error) => withLogTags(log, { publicKey: communityRef.publicKey }).error("useCommunities startCommunityAutoUpdate error", { communityKey: getCommunityRefKey(communityRef), errorCode: getLogErrorCode(error) }));
        }
        return () => {
            for (const communityRef of uniqueCommunityRefs) {
                stopCommunityAutoUpdate(communityRef, subscriberId).catch((error) => withLogTags(log, { publicKey: communityRef.publicKey }).error("useCommunities stopCommunityAutoUpdate error", { communityKey: getCommunityRefKey(communityRef), errorCode: getLogErrorCode(error) }));
            }
        };
    }, [account === null || account === void 0 ? void 0 : account.id, communityKeys.toString(), onlyIfCached, autoUpdate]);
    if (account && normalizedCommunityRefs.length) {
        log("useCommunities", { communityKeys });
    }
    const errors = useMemo(() => communitiesErrors.flatMap((communityErrors) => communityErrors || []), [communitiesErrors]);
    const hasFailedCommunity = communities.some((community, index) => { var _a; return !community && Boolean((_a = communitiesErrors[index]) === null || _a === void 0 ? void 0 : _a.length); });
    const state = hasFailedCommunity
        ? "failed"
        : communities.indexOf(undefined) === -1
            ? "succeeded"
            : "fetching-ipns";
    // derived like useCommunity, which also restarts a community the store stopped
    const restartsStoppedCommunities = Boolean(!onlyIfCached && autoUpdate && account);
    // a store change to one of the communities that leaves the statuses as they were, e.g. its
    // clients, a change to one status, or reordered communities keep the previous objects of the
    // unchanged statuses, found by community key. The previous statuses are the last committed ones,
    // a render React discards doesn't replace them.
    const previousCommunityLoadStatuses = useRef({
        communityKeys: [],
        statuses: emptyCommunityLoadStatuses,
    });
    const communityLoadStatuses = useMemo(() => {
        const previous = previousCommunityLoadStatuses.current;
        const previousStatusesByKey = new Map();
        previous.communityKeys.forEach((communityKey, index) => previousStatusesByKey.set(communityKey, previous.statuses[index]));
        const statuses = communities.map((community, index) => {
            const status = getCommunityLoadStatus(community, communitiesSyncStatuses[index], communitiesErrors[index], onlyIfCached, restartsStoppedCommunities);
            const previousStatus = previousStatusesByKey.get(communityKeys[index]);
            return previousStatus && shallow(previousStatus, status) ? previousStatus : status;
        });
        return shallow(previous.statuses, statuses) ? previous.statuses : statuses;
    }, [
        communityKeys,
        communities,
        communitiesSyncStatuses,
        communitiesErrors,
        onlyIfCached,
        restartsStoppedCommunities,
    ]);
    useEffect(() => {
        previousCommunityLoadStatuses.current = { communityKeys, statuses: communityLoadStatuses };
    }, [communityKeys, communityLoadStatuses]);
    return useMemo(() => ({
        communities,
        communityLoadStatuses,
        state,
        error: errors[errors.length - 1],
        errors,
    }), [communities, communityLoadStatuses, state, errors, communityKeys.toString()]);
}
// TODO: pkc.listCommunities() has been removed, rename this and use event communitieschanged instead of polling
/**
 * Returns all the owner communities created by pkc-js by calling pkc.listCommunities()
 */
export function useListCommunities(accountName) {
    const account = useAccount({ accountName });
    const [communityAddresses, setCommunityAddresses] = useState([]);
    const delay = 1000;
    const immediate = true;
    useInterval(() => {
        const pkc = account === null || account === void 0 ? void 0 : account.pkc;
        if (!pkc)
            return;
        const newAddrs = getPkcCommunityAddresses(pkc);
        if (newAddrs.toString() !== communityAddresses.toString()) {
            log("useListCommunities", { communityAddresses });
            setCommunityAddresses(newAddrs);
        }
    }, delay, immediate);
    return communityAddresses;
}
/**
 * @param communityAddress - The community address to resolve to a public key, e.g. 'news.bso' resolves to '12D3KooW...'.
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
// NOTE: useResolvedCommunityAddress tests are skipped, if changes are made they must be tested manually
export function useResolvedCommunityAddress(options) {
    var _a, _b;
    assert(!options || typeof options === "object", `useResolvedCommunityAddress options argument '${options}' not an object`);
    let { communityAddress, accountName, cache } = options !== null && options !== void 0 ? options : {};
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
    const chainProviders = getChainProviders(account);
    const nameResolversChainProviders = getNameResolversChainProviders(account);
    const accountId = account === null || account === void 0 ? void 0 : account.id;
    const lookup = useMemo(() => ({ communityAddress, accountId, chainProviders, nameResolversChainProviders }), [communityAddress, accountId, chainProviders, nameResolversChainProviders]);
    const [resolvedAddress, setResolvedAddress] = useState();
    const [errors, setErrors] = useState([]);
    const [state, setState] = useState();
    const resultLookup = useRef(undefined);
    const pendingLookup = useRef(undefined);
    const [renderedLookup, setRenderedLookup] = useState();
    let initialState = "initializing";
    // before those defined, nothing can happen
    if (options && account && communityAddress) {
        initialState = "ready";
    }
    useInterval(() => {
        if (!account || !communityAddress) {
            pendingLookup.current = undefined;
            resultLookup.current = undefined;
            setRenderedLookup(undefined);
            setResolvedAddress(undefined);
            setState(undefined);
            setErrors((prevErrors) => (prevErrors.length ? [] : prevErrors));
            return;
        }
        // A different address or provider configuration starts with a fresh result.
        const address = communityAddress;
        let currentState = state;
        if (resultLookup.current !== lookup) {
            pendingLookup.current = undefined;
            resultLookup.current = lookup;
            setRenderedLookup(lookup);
            currentState = undefined;
            setResolvedAddress(undefined);
            setErrors((prevErrors) => (prevErrors.length ? [] : prevErrors));
            setState(undefined);
        }
        // address isn't a crypto domain, can't be resolved
        if (!(communityAddress === null || communityAddress === void 0 ? void 0 : communityAddress.includes("."))) {
            if (currentState !== "failed") {
                setErrors([Error("not a crypto domain")]);
                setState("failed");
                setResolvedAddress(undefined);
            }
            return;
        }
        if (!isBsoName(address)) {
            if (currentState !== "failed") {
                setErrors([Error("crypto domain type unsupported")]);
                setState("failed");
                setResolvedAddress(undefined);
            }
            return;
        }
        // A poll with the same configuration can reuse the pending lookup, even on slow providers.
        if (pendingLookup.current === lookup)
            return;
        pendingLookup.current = lookup;
        (() => __awaiter(this, void 0, void 0, function* () {
            try {
                // later polls keep reporting the current result instead of going back to resolving
                if (!currentState) {
                    setState("resolving");
                }
                const res = yield resolveCommunityAddress(address, chainProviders, nameResolversChainProviders);
                if (pendingLookup.current !== lookup) {
                    return;
                }
                setState("succeeded");
                setErrors((prevErrors) => (prevErrors.length ? [] : prevErrors));
                setResolvedAddress(res);
            }
            catch (error) {
                if (pendingLookup.current !== lookup) {
                    return;
                }
                setErrors((prevErrors) => [...prevErrors, error]);
                setState("failed");
                setResolvedAddress(undefined);
                log.error("useResolvedCommunityAddress resolveCommunityAddress error", {
                    communityAddress,
                    errorCode: getLogErrorCode(error),
                });
            }
            finally {
                if (pendingLookup.current === lookup) {
                    pendingLookup.current = undefined;
                }
            }
        }))();
    }, interval, true, [lookup]);
    const chainProvider = ((_b = (_a = nameResolversChainProviders === null || nameResolversChainProviders === void 0 ? void 0 : nameResolversChainProviders.eth) === null || _a === void 0 ? void 0 : _a.urls) === null || _b === void 0 ? void 0 : _b.length)
        ? nameResolversChainProviders.eth
        : chainProviders === null || chainProviders === void 0 ? void 0 : chainProviders.eth;
    // log('useResolvedCommunityAddress', {communityAddress, state, errors, resolvedAddress, chainProviders})
    const isCurrentResult = renderedLookup === lookup;
    return {
        resolvedAddress: isCurrentResult ? resolvedAddress : undefined,
        chainProvider,
        state: (isCurrentResult && state) || initialState,
        error: isCurrentResult ? errors[errors.length - 1] : undefined,
        errors: isCurrentResult ? errors : emptyErrors,
    };
}
export const resolveCommunityAddress = (communityAddress, chainProviders, nameResolversChainProviders) => __awaiter(void 0, void 0, void 0, function* () {
    if (!isBsoName(communityAddress)) {
        throw Error(`resolveCommunityAddress invalid communityAddress '${communityAddress}'`);
    }
    const [resolver] = getMatchingNameResolvers({ chainProviders, nameResolversChainProviders }, communityAddress);
    return resolveBsoPublicKey(communityAddress, resolver === null || resolver === void 0 ? void 0 : resolver.provider);
});
//# sourceMappingURL=communities.js.map