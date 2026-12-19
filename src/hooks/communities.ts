import { useEffect, useState, useMemo, useRef } from "react";
import { useAccount } from "./accounts";
import { useStoredAccount } from "./accounts/utils";
import validator from "../lib/validator";
import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode, withLogTags } from "../lib/log-tags";
const log = Logger({ namespace: "bitsocial-react-hooks:communities:hooks" });
import assert from "../lib/assert";
import {
  Community,
  CommunityLoadStatus,
  CommunityStats,
  ChainProviders,
  CommunitySyncState,
  UseResolvedCommunityAddressOptions,
  UseResolvedCommunityAddressResult,
  UseCommunityOptions,
  UseCommunityResult,
  UseCommunitiesOptions,
  UseCommunitiesResult,
  UseCommunityStatsOptions,
  UseCommunityStatsResult,
} from "../types";
import useInterval from "./utils/use-interval";
import createStore from "zustand";
import { resolveBsoPublicKey } from "../lib/chain";
import { isBsoName } from "../lib/community-address";
import useCommunitiesStore, {
  CommunitiesState,
  getCommunityFirstLoadFailure,
} from "../stores/communities";
import useAccountsStore from "../stores/accounts";
// the deprecated default export warns on every call outside production
import { shallow } from "zustand/shallow";
import {
  getChainProviders,
  getMatchingNameResolvers,
  getNameResolversChainProviders,
  getPkcCommunityAddresses,
} from "../lib/pkc-compat";
import { getCommunityRefKey, getUniqueSortedCommunityRefs } from "../lib/community-ref";

let communityAutoUpdateSubscriptionCount = 0;
const emptyErrors: Error[] = [];
const emptyCommunityLoadStatuses: CommunityLoadStatus[] = [];

type CommunitySyncStatus = CommunitiesState["syncStatuses"][string];

// The load status of a community, shared by useCommunity and useCommunities so they can't disagree
// about the same community. `restartsStoppedCommunity`: the hook keeps the community updating, so it
// restarts one the store stopped because nothing used it.
const getCommunityLoadStatus = (
  community: Community | undefined,
  syncStatus: CommunitySyncStatus | undefined,
  errors: Error[] | undefined,
  onlyIfCached: boolean | undefined,
  restartsStoppedCommunity: boolean,
): CommunityLoadStatus => {
  const firstLoadFailure = getCommunityFirstLoadFailure(syncStatus, community);
  let state = community?.updatingState || "initializing";
  // the first load failed non-retriably: it threw before the community reached the store,
  // update() rejected, which ends in "stopped", or pkc-js reported failed. Kept through the next
  // attempts, instead of going back to loading on each one, until a record loads.
  if (firstLoadFailure === "non-retriable") {
    state = "failed";
  }
  // force succeeded even if the community is fetching a new update
  if (community?.updatedAt) {
    state = "succeeded";
  }

  let syncState: CommunitySyncState =
    syncStatus?.syncState || (onlyIfCached ? "stopped" : "initializing");
  // the store stops a community once nothing uses it and the hook's effect restarts it, so the
  // render before the effect does not report a terminal state for a community about to load
  if (syncStatus?.stoppedUntilUsed && restartsStoppedCommunity) {
    syncState = "loading";
  }

  return {
    state,
    syncState,
    hasCachedData: typeof community?.updatedAt === "number",
    firstLoadFailed: firstLoadFailure !== undefined,
    lastFetchAttemptAt: syncStatus?.lastFetchAttemptAt,
    lastSuccessfulFetchAt: syncStatus?.lastSuccessfulFetchAt,
    lastRetriableError: syncStatus?.lastRetriableError,
    error: errors?.[errors.length - 1],
    errors: errors || emptyErrors,
  };
};

const parseMaybeJson = (value: unknown) => (typeof value === "string" ? JSON.parse(value) : value);

const tryParseMaybeJson = (value: unknown) => {
  try {
    return parseMaybeJson(value);
  } catch {
    return value;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object";

const isCommunityStatsPayload = (value: unknown): value is CommunityStats =>
  isRecord(value) &&
  ("hourActiveUserCount" in value || "weekActiveUserCount" in value || "allPostCount" in value);

const parseFetchedCommunityStats = (fetchedCid: unknown): CommunityStats => {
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
  return parsedCid as CommunityStats;
};

/**
 * @param community - The community identifier, e.g. {name: 'memes.bso'} or {publicKey: '12D3KooW...'}
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export function useCommunity(options?: UseCommunityOptions): UseCommunityResult {
  assert(
    !options || typeof options === "object",
    `useCommunity options argument '${options}' not an object`,
  );
  const opts = options ?? {};
  const { community: communityInput, accountName, onlyIfCached, autoUpdate = true } = opts;
  const account = useStoredAccount(accountName);
  const accountId = account?.id || "";
  validator.validateUseCommunityArguments({
    community: communityInput,
    communityAddress: (opts as any).communityAddress,
    account,
  });
  const communityKey = communityInput ? getCommunityRefKey(communityInput) : "";
  const storedCommunity = useCommunitiesStore((state: any) => state.communities[communityKey]);
  const addCommunityToStore = useCommunitiesStore((state: any) => state.addCommunityToStore);
  const startCommunityAutoUpdate = useCommunitiesStore(
    (state: any) => state.startCommunityAutoUpdate,
  );
  const stopCommunityAutoUpdate = useCommunitiesStore(
    (state: any) => state.stopCommunityAutoUpdate,
  );
  const publicKey = storedCommunity?.publicKey ?? communityInput?.publicKey;
  const communityLog = useMemo(() => withLogTags(log, { publicKey }), [publicKey]);
  const autoUpdateSubscriptionId = useRef(`useCommunity-${++communityAutoUpdateSubscriptionCount}`);
  const errors = useCommunitiesStore((state: any) => state.errors[communityKey]);
  const syncStatus = useCommunitiesStore((state: any) => state.syncStatuses[communityKey]);
  const communityEditSummary = useAccountsStore((state: any) => {
    const accountEditsSummaries = state.accountsEditsSummaries[accountId] || {};
    const candidateCommunityKeys = [
      storedCommunity?.address,
      storedCommunity?.name,
      storedCommunity?.publicKey,
      communityInput?.name,
      communityInput?.publicKey,
    ];
    for (const candidateCommunityKey of candidateCommunityKeys) {
      if (
        typeof candidateCommunityKey === "string" &&
        accountEditsSummaries[candidateCommunityKey]
      ) {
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
        addCommunityToStore(communityInput, account).catch((error: unknown) =>
          communityLog.error("useCommunity addCommunityToStore error", {
            communityKey,
            errorCode: getLogErrorCode(error),
          }),
        );
      }
      return;
    }
    // keep the community updating while mounted, it stops a grace period after the last
    // subscriber unmounts
    const subscriberId = autoUpdateSubscriptionId.current;
    startCommunityAutoUpdate(communityInput, subscriberId, account).catch((error: unknown) =>
      communityLog.error("useCommunity startCommunityAutoUpdate error", {
        communityKey,
        errorCode: getLogErrorCode(error),
      }),
    );
    return () => {
      stopCommunityAutoUpdate(communityInput, subscriberId).catch((error: unknown) =>
        communityLog.error("useCommunity stopCommunityAutoUpdate error", {
          communityKey,
          errorCode: getLogErrorCode(error),
        }),
      );
    };
  }, [communityKey, account?.id, onlyIfCached, autoUpdate]);

  if (account && communityInput) {
    communityLog("useCommunity", { communityKey, updatingState: storedCommunity?.updatingState });
  }

  const mergedCommunity = useMemo(() => {
    if (!communityEditSummary) {
      return storedCommunity;
    }
    const localCommunityAddresses = getPkcCommunityAddresses(account?.pkc);
    const editedCommunityAddress = communityEditSummary.address?.value;
    const inputCommunityIdentifiers = [communityInput?.name, communityInput?.publicKey].filter(
      (communityIdentifier): communityIdentifier is string =>
        typeof communityIdentifier === "string",
    );
    if (
      !storedCommunity &&
      editedCommunityAddress &&
      !inputCommunityIdentifiers.some((communityIdentifier) =>
        localCommunityAddresses.includes(communityIdentifier),
      ) &&
      !localCommunityAddresses.includes(editedCommunityAddress)
    ) {
      return storedCommunity;
    }
    if (
      storedCommunity?.address &&
      editedCommunityAddress &&
      storedCommunity.address !== editedCommunityAddress
    ) {
      return storedCommunity;
    }
    const summaryValues = Object.fromEntries(
      Object.entries(communityEditSummary).map(([propertyName, propertySummary]: [string, any]) => [
        propertyName,
        propertySummary?.value,
      ]),
    );
    return {
      ...(storedCommunity || { address: communityInput?.name || communityInput?.publicKey }),
      ...summaryValues,
    };
  }, [account?.pkc, storedCommunity, communityInput, communityEditSummary]);

  const restartsStoppedCommunity = Boolean(
    !onlyIfCached && autoUpdate && communityInput && account,
  );
  return useMemo(
    () => ({
      ...mergedCommunity,
      ...getCommunityLoadStatus(
        mergedCommunity,
        syncStatus,
        errors,
        onlyIfCached,
        restartsStoppedCommunity,
      ),
    }),
    [mergedCommunity, communityKey, errors, syncStatus, onlyIfCached, restartsStoppedCommunity],
  );
}

/**
 * @param community - The community identifier, e.g. {name: 'memes.bso'} or {publicKey: '12D3KooW...'}
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export function useCommunityStats(options?: UseCommunityStatsOptions): UseCommunityStatsResult {
  assert(
    !options || typeof options === "object",
    `useCommunityStats options argument '${options}' not an object`,
  );
  const opts = options ?? {};
  const { community, accountName, onlyIfCached } = opts;
  validator.validateUseCommunityStatsArguments({
    community,
    communityAddress: (opts as any).communityAddress,
  });
  const account = useAccount({ accountName });
  const communityKey = community ? getCommunityRefKey(community) : "";
  const fetchedCommunity = useCommunity({ community, onlyIfCached });
  const communityStatsCid = fetchedCommunity?.statsCid;
  const publicKey = fetchedCommunity?.publicKey ?? community?.publicKey;
  const statsLog = useMemo(() => withLogTags(log, { publicKey }), [publicKey]);
  const communityStats = useCommunitiesStatsStore(
    (state: CommunitiesStatsState) => state.communitiesStats[communityKey],
  );
  const setCommunityStats = useCommunitiesStatsStore(
    (state: CommunitiesStatsState) => state.setCommunityStats,
  );
  const [fetchError, setFetchError] = useState<Error | undefined>();

  useEffect(() => {
    setFetchError(undefined);
    if (!communityKey || !communityStatsCid || !account) {
      return;
    }
    let cancelled = false;
    (async () => {
      let fetchedCid;
      try {
        fetchedCid = await account.pkc.fetchCid({ cid: communityStatsCid });
        fetchedCid = parseFetchedCommunityStats(fetchedCid);
        if (cancelled) {
          return;
        }
        setCommunityStats(communityKey, fetchedCid);
      } catch (error) {
        const normalizedError =
          error instanceof Error ? error : new Error(typeof error === "string" ? error : "error");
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
    })();
    return () => {
      cancelled = true;
    };
  }, [communityStatsCid, account?.id, communityKey, setCommunityStats]);

  if (account && communityStatsCid) {
    statsLog("useCommunityStats", {
      communityKey,
      communityStatsCid,
      fetched: Boolean(communityStats),
    });
  }

  const state =
    !communityKey || !account || !communityStatsCid
      ? "uninitialized"
      : fetchError
        ? "failed"
        : communityStats
          ? "succeeded"
          : "fetching-ipfs";

  return useMemo(
    () => ({
      ...communityStats,
      state,
      error: fetchError,
      errors: fetchError ? [fetchError] : [],
    }),
    [communityStats, state, fetchError],
  );
}

type CommunitiesStatsState = {
  communitiesStats: { [communityAddress: string]: CommunityStats };
  setCommunityStats: Function;
};

const useCommunitiesStatsStore = createStore<CommunitiesStatsState>((setState: Function) => ({
  communitiesStats: {},
  setCommunityStats: (communityAddress: string, communityStats: CommunityStats) =>
    setState((state: CommunitiesStatsState) => ({
      communitiesStats: { ...state.communitiesStats, [communityAddress]: communityStats },
    })),
}));

/**
 * @param communities - The communities to fetch, e.g. [{name: 'memes.bso'}, {publicKey: '12D3KooW...'}]
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export function useCommunities(options?: UseCommunitiesOptions): UseCommunitiesResult {
  assert(
    !options || typeof options === "object",
    `useCommunities options argument '${options}' not an object`,
  );
  const opts = options ?? {};
  const { communities: communitiesInput, accountName, onlyIfCached, autoUpdate = true } = opts;
  const account = useAccount({ accountName });
  validator.validateUseCommunitiesArguments({
    communities: communitiesInput,
    communityRefs: (opts as any).communityRefs,
    communityAddresses: (opts as any).communityAddresses,
    account,
  });
  const normalizedCommunityRefs = useMemo(() => communitiesInput || [], [communitiesInput]);
  const communityKeys = useMemo(
    () => normalizedCommunityRefs.map(getCommunityRefKey),
    [normalizedCommunityRefs],
  );
  const communities: (Community | undefined)[] = useCommunitiesStore(
    (state: any) => communityKeys.map((communityKey) => state.communities[communityKey || ""]),
    shallow,
  );
  const communitiesErrors: (Error[] | undefined)[] = useCommunitiesStore(
    (state: any) => communityKeys.map((communityKey) => state.errors[communityKey || ""]),
    shallow,
  );
  const communitiesSyncStatuses: (CommunitySyncStatus | undefined)[] = useCommunitiesStore(
    (state: CommunitiesState) =>
      communityKeys.map((communityKey) => state.syncStatuses[communityKey || ""]),
    shallow,
  );
  const addCommunityToStore = useCommunitiesStore((state: any) => state.addCommunityToStore);
  const startCommunityAutoUpdate = useCommunitiesStore(
    (state: any) => state.startCommunityAutoUpdate,
  );
  const stopCommunityAutoUpdate = useCommunitiesStore(
    (state: any) => state.stopCommunityAutoUpdate,
  );
  const autoUpdateSubscriptionId = useRef(
    `useCommunities-${++communityAutoUpdateSubscriptionCount}`,
  );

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
        addCommunityToStore(communityRef, account).catch((error: unknown) =>
          withLogTags(log, { publicKey: communityRef.publicKey }).error(
            "useCommunities addCommunityToStore error",
            { communityKey: getCommunityRefKey(communityRef), errorCode: getLogErrorCode(error) },
          ),
        );
      }
      return;
    }
    const subscriberId = autoUpdateSubscriptionId.current;
    for (const communityRef of uniqueCommunityRefs) {
      startCommunityAutoUpdate(communityRef, subscriberId, account).catch((error: unknown) =>
        withLogTags(log, { publicKey: communityRef.publicKey }).error(
          "useCommunities startCommunityAutoUpdate error",
          { communityKey: getCommunityRefKey(communityRef), errorCode: getLogErrorCode(error) },
        ),
      );
    }
    return () => {
      for (const communityRef of uniqueCommunityRefs) {
        stopCommunityAutoUpdate(communityRef, subscriberId).catch((error: unknown) =>
          withLogTags(log, { publicKey: communityRef.publicKey }).error(
            "useCommunities stopCommunityAutoUpdate error",
            { communityKey: getCommunityRefKey(communityRef), errorCode: getLogErrorCode(error) },
          ),
        );
      }
    };
  }, [account?.id, communityKeys.toString(), onlyIfCached, autoUpdate]);

  if (account && normalizedCommunityRefs.length) {
    log("useCommunities", { communityKeys });
  }

  const errors = useMemo(
    () => communitiesErrors.flatMap((communityErrors) => communityErrors || []),
    [communitiesErrors],
  );
  const hasFailedCommunity = communities.some(
    (community, index) => !community && Boolean(communitiesErrors[index]?.length),
  );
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
    communityKeys: [] as string[],
    statuses: emptyCommunityLoadStatuses,
  });
  const communityLoadStatuses = useMemo(() => {
    const previous = previousCommunityLoadStatuses.current;
    const previousStatusesByKey = new Map<string, CommunityLoadStatus>();
    previous.communityKeys.forEach((communityKey, index) =>
      previousStatusesByKey.set(communityKey, previous.statuses[index]),
    );
    const statuses = communities.map((community, index) => {
      const status = getCommunityLoadStatus(
        community,
        communitiesSyncStatuses[index],
        communitiesErrors[index],
        onlyIfCached,
        restartsStoppedCommunities,
      );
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

  return useMemo(
    () => ({
      communities,
      communityLoadStatuses,
      state,
      error: errors[errors.length - 1],
      errors,
    }),
    [communities, communityLoadStatuses, state, errors, communityKeys.toString()],
  );
}

// TODO: pkc.listCommunities() has been removed, rename this and use event communitieschanged instead of polling
/**
 * Returns all the owner communities created by pkc-js by calling pkc.listCommunities()
 */
export function useListCommunities(accountName?: string) {
  const account = useAccount({ accountName });
  const [communityAddresses, setCommunityAddresses] = useState<string[]>([]);

  const delay = 1000;
  const immediate = true;
  useInterval(
    () => {
      const pkc = account?.pkc;
      if (!pkc) return;
      const newAddrs = getPkcCommunityAddresses(pkc);
      if (newAddrs.toString() !== communityAddresses.toString()) {
        log("useListCommunities", { communityAddresses });
        setCommunityAddresses(newAddrs);
      }
    },
    delay,
    immediate,
  );

  return communityAddresses;
}

/**
 * @param communityAddress - The community address to resolve to a public key, e.g. 'news.bso' resolves to '12D3KooW...'.
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
// NOTE: useResolvedCommunityAddress tests are skipped, if changes are made they must be tested manually
export function useResolvedCommunityAddress(
  options?: UseResolvedCommunityAddressOptions,
): UseResolvedCommunityAddressResult {
  assert(
    !options || typeof options === "object",
    `useResolvedCommunityAddress options argument '${options}' not an object`,
  );
  let { communityAddress, accountName, cache } = options ?? {};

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
  const accountId = account?.id;
  const lookup = useMemo(
    () => ({ communityAddress, accountId, chainProviders, nameResolversChainProviders }),
    [communityAddress, accountId, chainProviders, nameResolversChainProviders],
  );
  const [resolvedAddress, setResolvedAddress] = useState<string>();
  const [errors, setErrors] = useState<Error[]>([]);
  const [state, setState] = useState<string>();
  const resultLookup = useRef<typeof lookup | undefined>(undefined);
  const pendingLookup = useRef<typeof lookup | undefined>(undefined);
  const [renderedLookup, setRenderedLookup] = useState<typeof lookup>();

  let initialState = "initializing";
  // before those defined, nothing can happen
  if (options && account && communityAddress) {
    initialState = "ready";
  }

  useInterval(
    () => {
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
      if (!communityAddress?.includes(".")) {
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
      if (pendingLookup.current === lookup) return;
      pendingLookup.current = lookup;
      (async () => {
        try {
          // later polls keep reporting the current result instead of going back to resolving
          if (!currentState) {
            setState("resolving");
          }
          const res = await resolveCommunityAddress(
            address,
            chainProviders,
            nameResolversChainProviders,
          );
          if (pendingLookup.current !== lookup) {
            return;
          }
          setState("succeeded");
          setErrors((prevErrors) => (prevErrors.length ? [] : prevErrors));
          setResolvedAddress(res);
        } catch (error: any) {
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
        } finally {
          if (pendingLookup.current === lookup) {
            pendingLookup.current = undefined;
          }
        }
      })();
    },
    interval,
    true,
    [lookup],
  );

  const chainProvider = nameResolversChainProviders?.eth?.urls?.length
    ? nameResolversChainProviders.eth
    : chainProviders?.eth;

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

export const resolveCommunityAddress = async (
  communityAddress: string,
  chainProviders: ChainProviders,
  nameResolversChainProviders?: ChainProviders,
) => {
  if (!isBsoName(communityAddress)) {
    throw Error(`resolveCommunityAddress invalid communityAddress '${communityAddress}'`);
  }
  const [resolver] = getMatchingNameResolvers(
    { chainProviders, nameResolversChainProviders },
    communityAddress,
  );
  return resolveBsoPublicKey(communityAddress, resolver?.provider);
};
