#### Migrating to 0.13.0

`exportCommunity()` from [`useExportCommunity`](reference.md#desktop-only-export-communities) now waits until the export has finished, and resolves to the finished exports. Each one has the `url` to download the file from. Before, the hook reported `succeeded` as soon as the node had started the export, without a link. `state` now stays `exporting` until the file is ready, and `communityExports` is filled at that point.

An export that fails after it started, or that is cancelled through `signal`, now sets `failed` and `error` and calls `onError`. The function then resolves to `undefined`.

The return type changed from `Promise<void>` to `Promise<CommunityExport[] | undefined>`. Calls work unchanged. Update code that stores the function as `() => Promise<void>`, and return the exports from any full `UseExportCommunityResult` implementation, including test doubles. If your app followed the export itself after `succeeded`, remove that step. A node reached over RPC deletes the file after one download, so use each `url` once.

#### Migrating to 0.12.0

`createCommunity()` from [`useCreateCommunity`](reference.md#desktop-only-create-a-community) now resolves to the new community, also when the component has unmounted before the node answers. Use that value to start the community or open its page, instead of waiting for `createdCommunity` to appear in the hook. It resolves to `undefined` when creation fails, and `error` and `onError` report the reason as before.

The return type changed from `Promise<void>` to `Promise<Community | undefined>`. Calls work unchanged. Update code that stores the function as `() => Promise<void>`, and return the community from any full `UseCreateCommunityResult` implementation, including test doubles.

#### Updating to 0.11.1

Hooks now stop a reply if a community rule or a retry would change its destination. Keep the selected `parentCid` and any supplied `postCid` when refreshing a proof in `onBeforeRepublish`.

If your app signs a proof over filtered media, use [`validatePreparedComment`](reference.md#approve-a-prepared-comment) to check the final values and community key before publishing. Return a new check with each refreshed proof if the approved fields change. This callback is optional.

#### Migrating to 0.11.0

Existing publish callbacks and feed options still work. If you show a failure alert in `onChallengeVerification`, check the optional third argument first. When `info?.isRetrying` is true, wait for the [next challenge or verdict](reference.md#show-an-automatic-challenge-retry). To show activity over other periods, pass [`timeWindows` to `useFeed`](reference.md#feeds-hooks) and check each count’s `complete` flag.

When a user cancels a [failed comment retry](reference.md#retry-a-failed-comment), wait for the account row to show a saved failure before offering Retry. If both local writes fail, the hook reports a save error. Keep the challenge’s abandon callback if you want to offer another save attempt without sending the comment again.

Review community BSIP-25 wordfilters before upgrading. Rules can now rewrite nested strings and array entries, including links and quoted CIDs, before signing. Limit rules to fields people write. If a filter rewrites a vote target, keep using the original CID to cancel. The same account cannot submit a second vote for the rewritten target while the first is pending.

#### Migrating to 0.10.0

Existing calls to `publishComment()` work unchanged. If you implement the full `UsePublishCommentResult` type, including in test doubles, add `retryFailedComment(failed: AccountComment): Promise<void>`.

For a user-requested retry, pass the original account row to [`retryFailedComment`](reference.md#retry-a-failed-comment) with the original publish options on the hook. Remove the separate delete and publish steps. A row index can change after deletion. The hook uses the stored attempt ID to replace only the selected failed draft. Shared browser storage requires Web Locks. If the outcome is unconfirmed, check for acceptance before posting again.

#### Migrating to 0.9.0

Upgrade Node before installing. This package requires `^22.23.5 || ^24.22.3 || >=26.15.1`; direct pkc-js 0.0.194 installations support `^22.23.5 || ^24.22.3 || >=26.13.1`. The pkc-js RPC server listens on loopback by default; configure `listenAddress` explicitly only when a board host must accept remote RPC connections.

#### Migrating to 0.8.0

Upgrade Node before installing. pkc-js 0.0.187 requires `^22.23.5 || ^24.22.3 || >=26.13.1`. Update direct pins and package manager overrides together, including bso-resolver 0.3.2 where applicable.

**Desktop board hosts should stop the host and back up the full community data directory before the first launch.** The upgrade to database version 53 removes invalid edits and duplicate signatures. When upgrading from before pkc-js 0.0.177, the irreversible [database version 52 migration](https://github.com/pkcprotocol/pkc-js/releases/tag/v0.0.177) removes old-format signed records, replies beneath removed comments and some orphaned moderation records. It deletes the automatic backup on success. For databases older than version 37, keep the backup untouched and upgrade the working directory with pkc-js 0.0.171 before opening that same directory with 0.0.187.

New accounts derive a separate ETH key. A seed alone can now return a different address. For existing accounts, use `await isAccountEthWallet(account)` to detect the built-in wallet and `await getAccountEthWallet(account)` to get its proof after an external login. If the proof exists, replace `account.author.wallets.eth` with it and save the updated account with `await setAccount(account)`. Keep any legacy address tied to a Pass until the owner chooses to rotate it. When a pre-v8 backup has an external login under `eth`, a valid Bitbones `evm` proof for the original tipping address preserves that built-in wallet as well. See the [wallet helpers](reference.md#built-in-ethereum-wallets) for signing and rotation.

Account history sync is opt-in. Treat `karma` and `karmaByCommunity` as calculated values and omit them from account editors and saves. Use `getCommentMedia(comment)` or `useCommentMedia({ comment })` to classify a primary link from its metadata without fetching it.

#### Migrating to 0.7.0

5chan, Seedit and Bitsocial App can continue reading `account.author.address` for display. Use `author.publicKey` for signer identity, `author.name` for a claimed domain, and `useIsAccountComment` to recognize an account's own comment. Existing accounts and backups acquire these fields on load. A public record with `author.nameResolved === false` has a rejected name. Show its signing key and clear any verification or pending indicator.

Name inputs for communities, authors, roles, challenge excludes and whitelist/blacklist entries use these error codes.

| Input | Code |
| --- | --- |
| Community name | `ERR_COMMUNITY_NAME_NOT_NORMALIZED` |
| Author name | `ERR_AUTHOR_NAME_NOT_NORMALIZED` |
| Role name | `ERR_ROLE_ADDRESS_NAME_NOT_NORMALIZED` |
| Challenge exclude name | `ERR_CHALLENGE_EXCLUDE_NAME_NOT_NORMALIZED` |
| Whitelist or blacklist address | `ERR_CHALLENGE_ADDRESS_LIST_NAME_NOT_NORMALIZED` |

Replace handlers for the old `*_HAS_CAPITAL_LETTER` codes. Show `error.details?.normalizedName` as a suggestion when available and let the user confirm the spelling. Hooks form-validation messages include the suggestion. Keep the original signed record intact. When using pkc-js over RPC, creation can succeed and the spelling error can arrive at `publish()`. Handle final publish errors as well as form-validation errors. Local communities previously stored under an invalid spelling cannot be loaded by this pkc-js version.

A publish in the `unconfirmed` state may already have reached the community. Keep the current attempt visible while hooks replay its signed record. See [publication recovery](reference.md#recover-a-publication-after-a-timeout).

#### Upgrading to 0.5.0

Use the current `.bso` names from the BSIP-13 registry or community public keys for links, subscriptions, and feed configuration. Update any app code that relied on the old `.eth` aliases or the internal helpers that merged those identities. The `eth` chain settings still configure the Ethereum RPCs used for `.bso` resolution.

Upgrade and verify the boards before shipping updated clients. Check that their public pages load under the current names, and verify how users can open archived threads and replies that no longer belong to those pages.

#### useStateString example

```js
import { useMemo } from "react";
import { useClientsStates } from "@bitsocial/bitsocial-react-hooks";

const clientHosts = {};
const getClientHost = (clientUrl) => {
  if (!clientHosts[clientUrl]) {
    try {
      clientHosts[clientUrl] = new URL(clientUrl).hostname || clientUrl;
    } catch (e) {
      clientHosts[clientUrl] = clientUrl;
    }
  }
  return clientHosts[clientUrl];
};

const useStateString = (commentOrCommunity) => {
  const { states } = useClientsStates({ comment: commentOrCommunity });
  return useMemo(() => {
    let stateString = "";
    for (const state in states) {
      const clientUrls = states[state];
      const clientHosts = clientUrls.map((clientUrl) => getClientHost(clientUrl));

      // if there are no valid hosts, skip this state
      if (clientHosts.length === 0) {
        continue;
      }

      // separate 2 different states using ' '
      if (stateString) {
        stateString += ", ";
      }

      // e.g. 'fetching IPFS from cloudflare-ipfs.com, ipfs.io'
      const formattedState = state
        .replaceAll("-", " ")
        .replace("ipfs", "IPFS")
        .replace("ipns", "IPNS");
      stateString += `${formattedState} from ${clientHosts.join(", ")}`;
    }

    // fallback to comment or community state when possible
    if (!stateString && commentOrCommunity?.state !== "succeeded") {
      if (
        commentOrCommunity?.publishingState &&
        commentOrCommunity?.publishingState !== "stopped" &&
        commentOrCommunity?.publishingState !== "succeeded"
      ) {
        stateString = commentOrCommunity.publishingState;
      } else if (
        commentOrCommunity?.updatingState !== "stopped" &&
        commentOrCommunity?.updatingState !== "succeeded"
      ) {
        stateString = commentOrCommunity.updatingState;
      }
      if (stateString) {
        stateString = stateString
          .replaceAll("-", " ")
          .replace("ipfs", "IPFS")
          .replace("ipns", "IPNS");
      }
    }

    // capitalize first letter
    if (stateString) {
      stateString = stateString.charAt(0).toUpperCase() + stateString.slice(1);
    }

    // if string is empty, return undefined instead
    return stateString === "" ? undefined : stateString;
  }, [states, commentOrCommunity]);
};

export default useStateString;
```

#### Get community with state string

```js
const community = useCommunity({ communityAddress });
const stateString = useStateString(community);
const errorString = useMemo(() => {
  if (community?.state === "failed") {
    let errorString = "Failed fetching community";
    if (community.error) {
      errorString += `: ${community.error.toString().slice(0, 300)}`;
    }
    return errorString;
  }
}, [community?.state]);

if (stateString) {
  console.log(stateString);
}
if (errorString) {
  console.log(errorString);
}
```

#### Publish comment with state string

```js
const { index } = usePublishComment(publishCommentOptions);
const accountComment = useAccountComment({ commentIndex: index });
const { publishingState, error } = accountComment;
const stateString = useStateString(accountComment);
const errorString = useMemo(() => {
  if (publishingState === "failed") {
    let errorString = "Failed publishing comment";
    if (error) {
      errorString += `: ${error.toString().slice(0, 300)}`;
    }
    return errorString;
  }
}, [publishingState]);

if (stateString) {
  console.log(stateString);
}
if (errorString) {
  console.log(errorString);
}
```

#### useFeedStateString example

```js
import { useMemo } from "react";
import { useCommunity, useCommunitiesStates } from "@bitsocial/bitsocial-react-hooks";

const clientHosts = {};
const getClientHost = (clientUrl) => {
  if (!clientHosts[clientUrl]) {
    try {
      clientHosts[clientUrl] = new URL(clientUrl).hostname || clientUrl;
    } catch (e) {
      clientHosts[clientUrl] = clientUrl;
    }
  }
  return clientHosts[clientUrl];
};

const useFeedStateString = (communityAddresses) => {
  // single community feed state string
  const communityAddress = communityAddresses?.length === 1 ? communityAddresses[0] : undefined;
  const community = useCommunity({ communityAddress });
  const singleCommunityFeedStateString = useStateString(community);

  // multiple community feed state string
  const { states } = useCommunitiesStates({ communityAddresses });

  const multipleCommunitiesFeedStateString = useMemo(() => {
    if (communityAddress) {
      return;
    }

    // e.g. Resolving 2 addresses from infura.io, fetching 2 IPNS, 1 IPFS from cloudflare-ipfs.com, ipfs.io
    let stateString = "";

    if (states["resolving-address"]) {
      const { communityAddresses, clientUrls } = states["resolving-address"];
      if (communityAddresses.length && clientUrls.length) {
        stateString += `resolving ${communityAddresses.length} ${communityAddresses.length === 1 ? "address" : "addresses"} from ${clientUrls
          .map(getClientHost)
          .join(", ")}`;
      }
    }

    // find all page client and sub addresses
    const pagesStatesClientHosts = new Set();
    const pagesStatesCommunityAddresses = new Set();
    for (const state in states) {
      if (state.match("page")) {
        states[state].clientUrls.forEach((clientUrl) =>
          pagesStatesClientHosts.add(getClientHost(clientUrl)),
        );
        states[state].communityAddresses.forEach((communityAddress) =>
          pagesStatesCommunityAddresses.add(communityAddress),
        );
      }
    }

    if (states["fetching-ipns"] || states["fetching-ipfs"] || pagesStatesCommunityAddresses.size) {
      // separate 2 different states using ', '
      if (stateString) {
        stateString += ", ";
      }

      // find all client urls
      const clientHosts = new Set([...pagesStatesClientHosts]);
      states["fetching-ipns"]?.clientUrls.forEach((clientUrl) =>
        clientHosts.add(getClientHost(clientUrl)),
      );
      states["fetching-ipfs"]?.clientUrls.forEach((clientUrl) =>
        clientHosts.add(getClientHost(clientUrl)),
      );

      if (clientHosts.size) {
        stateString += "fetching ";
        if (states["fetching-ipns"]) {
          stateString += `${states["fetching-ipns"].communityAddresses.length} IPNS`;
        }
        if (states["fetching-ipfs"]) {
          if (states["fetching-ipns"]) {
            stateString += ", ";
          }
          stateString += `${states["fetching-ipfs"].communityAddresses.length} IPFS`;
        }
        if (pagesStatesCommunityAddresses.size) {
          if (states["fetching-ipns"] || states["fetching-ipfs"]) {
            stateString += ", ";
          }
          stateString += `${pagesStatesCommunityAddresses.size} ${pagesStatesCommunityAddresses.size === 1 ? "page" : "pages"}`;
        }
        stateString += ` from ${[...clientHosts].join(", ")}`;
      }
    }

    // capitalize first letter
    stateString = stateString.charAt(0).toUpperCase() + stateString.slice(1);

    // if string is empty, return undefined instead
    return stateString === "" ? undefined : stateString;
  }, [states, communityAddress]);

  if (singleCommunityFeedStateString) {
    return singleCommunityFeedStateString;
  }
  return multipleCommunitiesFeedStateString;
};

export default useFeedStateString;
```

#### Get feed with single sub with state string

```js
const communityAddress = "memes.bso";
const { feed, hasMore, loadMore } = useFeed({
  communityAddresses: [communityAddress],
  sortType: "topAll",
});
const community = useCommunity({ communityAddress });
const stateString = useFeedStateString([communityAddress]);
const errorString = useMemo(() => {
  if (community?.state === "failed") {
    let errorString = "Failed fetching community";
    if (community.error) {
      errorString += `: ${community.error.toString().slice(0, 300)}`;
    }
    return errorString;
  }
}, [community?.state]);

if (stateString) {
  console.log(stateString);
}
if (errorString) {
  console.log(errorString);
}
```

#### Get feed with multiple subs with state string

```js
const communityAddresses = ["memes.bso", "12D3KooW...", "12D3KooW..."];
const { feed, hasMore, loadMore } = useFeed({ communityAddresses, sortType: "topAll" });
const { communities } = useCommunities({ communityAddresses });
const stateString = useFeedStateString(communityAddresses);

const errorString = useMemo(() => {
  // only show error string if all communities updating state are failed
  for (const community of communities) {
    if (community.updatingState !== "failed") {
      return;
    }
  }
  // only show the first error found because not possible to show all of them
  for (const community of communities) {
    if (community.error) {
      return `Failed fetching community: ${community.error.toString().slice(0, 300)}`;
    }
  }
}, [communities]);

if (stateString) {
  console.log(stateString);
}
if (errorString) {
  console.log(errorString);
}
```

#### Get a comment clients states

```js
const comment = useComment({ commentCid });

// fetching from gateways
for (const ipfsGatewayUrl in comment.clients.ipfsGateways) {
  const ipfsGateway = comment.clients.ipfsGateways[ipfsGatewayUrl];
  if (ipfsGateway.state === "fetching-ipfs") {
    console.log(`Fetching IPFS from ${ipfsGatewayUrl}`);
  }
  if (ipfsGateway.state === "fetching-ipns-update") {
    console.log(`Fetching IPNS from ${ipfsGatewayUrl}`);
  }
  if (ipfsGateway.state === "succeeded") {
    console.log(`Fetched comment from ${ipfsGatewayUrl}`);
  }
}

// fetching from ipfs clients
for (const ipfsClientUrl in comment.clients.ipfsClients) {
  const ipfsClient = comment.clients.ipfsClients[ipfsClientUrl];
  if (ipfsClient.state === "fetching-ipfs") {
    console.log(`Fetching IPFS from ${ipfsClient.peers.length} peers`);
  }
  if (ipfsClient.state === "fetching-ipns-update") {
    console.log(`Fetching IPNS from ${ipfsClient.peers.length} peers`);
  }
  if (ipfsClient.state === "succeeded") {
    console.log(`Fetched comment from ${ipfsClient.peers.length} peers`);
  }
}
```

#### Get a community clients states

```js
const community = useCommunity({ communityAddress });

// resolving community address from chain providers
for (const chainProviderUrl in community.clients.chainProviders) {
  const chainProvider = community.clients.chainProviders[chainProviderUrl];
  if (chainProvider.state === "resolving-address") {
    console.log(`Resolving community address from ${chainProviderUrl}`);
  }
}

// fetching from gateways
for (const ipfsGatewayUrl in community.clients.ipfsGateways) {
  const ipfsGateway = community.clients.ipfsGateways[ipfsGatewayUrl];
  if (ipfsGateway.state === "fetching-ipns") {
    console.log(`Fetching IPNS from ${ipfsGatewayUrl}`);
  }
  if (ipfsGateway.state === "fetching-page-ipfs") {
    console.log(`Fetching page IPFS from ${ipfsGatewayUrl}`);
  }
  if (ipfsGateway.state === "succeeded") {
    console.log(`Fetched community from ${ipfsGatewayUrl}`);
  }
}

// fetching from ipfs clients
for (const ipfsClientUrl in community.clients.ipfsClients) {
  const ipfsClient = community.clients.ipfsClients[ipfsClientUrl];
  if (ipfsClient.state === "fetching-ipns") {
    console.log(`Fetching IPNS from ${ipfsClient.peers.length} peers`);
  }
  if (ipfsClient.state === "fetching-ipfs") {
    console.log(`Fetching IPFS from ${ipfsClient.peers.length} peers`);
  }
  if (ipfsClient.state === "fetching-page-ipfs") {
    console.log(`Fetching page IPFS from ${ipfsClient.peers.length} peers`);
  }
  if (ipfsClient.state === "succeeded") {
    console.log(`Fetched community from ${ipfsClient.peers.length} peers`);
  }
}
```

#### Publish a comment with clients states

```js
const publishCommentOptions = {
  content: "hello",
  title: "hello",
  communityAddress: "12D3KooW...",
  onChallenge,
  onChallengeVerification,
  onError,
};

const { clients, publishComment } = usePublishComment(publishCommentOptions);

// start publishing
await publishComment();

// resolving community address from chain providers
for (const chainProviderUrl in clients.chainProviders) {
  const chainProvider = clients.chainProviders[chainProviderUrl];
  if (chainProvider.state === "resolving-address") {
    console.log(`Resolving community address from ${chainProviderUrl}`);
  }
}

// fetching from gateways
for (const ipfsGatewayUrl in clients.ipfsGateways) {
  const ipfsGateway = clients.ipfsGateways[ipfsGatewayUrl];
  if (ipfsGateway.state === "fetching-community-ipns") {
    console.log(`Fetching community IPNS from ${ipfsGatewayUrl}`);
  }
}

// publishing from pubsub client
for (const pubsubClientUrl in clients.pubsubClients) {
  const pubsubClient = clients.pubsubClients[pubsubClientUrl];
  if (pubsubClient.state === "publishing-challenge-request") {
    console.log(`Publishing challenge request using ${pubsubClientUrl}`);
  }
  if (pubsubClient.state === "waiting-challenge") {
    console.log(`Waiting for challenge from ${pubsubClientUrl}`);
  }
  if (pubsubClient.state === "publishing-challenge-answer") {
    console.log(`Publishing challenge answer using ${pubsubClientUrl}`);
  }
  if (pubsubClient.state === "waiting-challenge-verification") {
    console.log(`Waiting for challenge verification from ${pubsubClientUrl}`);
  }
  if (pubsubClient.state === "succeeded") {
    console.log(`Published comment using ${pubsubClientUrl}`);
  }
}

// fetching and publishing from ipfs client
for (const ipfsClientUrl in clients.ipfsClients) {
  const ipfsClient = clients.ipfsClients[ipfsClientUrl];
  if (ipfsClient.state === "fetching-community-ipns") {
    console.log(`Fetching community IPNS from ${ipfsClient.peers.length} peers`);
  }
  if (ipfsClient.state === "fetching-community-ipfs") {
    console.log(`Fetching community IPFS from ${ipfsClient.peers.length} peers`);
  }
  if (ipfsClient.state === "publishing-challenge-request") {
    console.log(`Publishing challenge request to ${ipfsClient.peers.length} peers`);
  }
  if (ipfsClient.state === "waiting-challenge") {
    console.log(`Waiting for challenge from ${ipfsClient.peers.length} peers`);
  }
  if (ipfsClient.state === "publishing-challenge-answer") {
    console.log(`Publishing challenge answer to ${ipfsClient.peers.length} peers`);
  }
  if (ipfsClient.state === "waiting-challenge-verification") {
    console.log(`Waiting for challenge verification from ${ipfsClient.peers.length} peers`);
  }
  if (ipfsClient.state === "succeeded") {
    console.log(`Published comment to ${ipfsClient.peers.length} peers`);
  }
}
```

#### Get IPFS and other clients stats

```js
const { ipfsGateways, ipfsClients, pubsubClients, chainProviders } = useClientsStats();

for (const ipfsGatewayUrl in ipfsGateways) {
  const ipfsGateway = ipfsGateways[ipfsGatewayUrl];
  console.log("IPFS gateway URL:", ipfsGatewayUrl);

  console.log("Total downloaded:", ipfsGateway.totalIn);
  console.log("Total uploaded:", ipfsGateway.totalOut);
  console.log("Session downloaded:", ipfsGateway.sessionTotalIn);
  console.log("Session uploaded:", ipfsGateway.sessionTotalOut);

  console.log("Succeeded IPFS:", ipfsGateway.succeededIpfsCount);
  console.log("Failed IPFS:", ipfsGateway.failedIpfsCount);
  console.log("Succeeded IPFS averate time:", ipfsGateway.succeededIpfsAverageTime);
  console.log("Succeeded IPFS median time:", ipfsGateway.succeededIpfsMedianTime);

  console.log("Session succeeded IPFS:", ipfsGateway.sessionSucceededIpfsCount);
  console.log("Session failed IPFS:", ipfsGateway.sessionFailedIpfsCount);
  console.log("Session succeeded IPFS averate time:", ipfsGateway.sessionSucceededIpfsAverageTime);
  console.log("Session succeeded IPFS median time:", ipfsGateway.sessionSucceededIpfsMedianTime);

  console.log("Succeeded IPNS:", ipfsGateway.succeededIpnsCount);
  console.log("Failed IPNS:", ipfsGateway.failedIpnsCount);
  console.log("Succeeded IPNS averate time:", ipfsGateway.succeededIpnsAverageTime);
  console.log("Succeeded IPNS median time:", ipfsGateway.succeededIpnsMedianTime);

  console.log("Session succeeded IPNS:", ipfsGateway.sessionSucceededIpnsCount);
  console.log("Session failed IPNS:", ipfsGateway.sessionFailedIpnsCount);
  console.log("Session succeeded IPNS averate time:", ipfsGateway.sessionSucceededIpnsAverageTime);
  console.log("Session succeeded IPNS median time:", ipfsGateway.sessionSucceededIpnsMedianTime);

  for (const communityAddress in ipfsGateway.communities) {
    const community = ipfsGateway.communities[communityAddress];
    console.log("Community:", communityAddress);

    console.log("Succeeded community updates:", community.succeededCommunityUpdateCount);
    console.log("Failed community updates:", community.failedCommunityUpdateCount);
    console.log(
      "Succeeded community updates average time:",
      community.succeededCommunityUpdateAverageTime,
    );
    console.log(
      "Succeeded community updates median time:",
      community.succeededCommunityUpdateMedianTime,
    );

    console.log(
      "Session succeeded community updates:",
      community.sessionSucceededCommunityUpdateCount,
    );
    console.log("Session failed community updates:", community.sessionFailedCommunityUpdateCount);
    console.log(
      "Session succeeded community updates average time:",
      community.sessionSucceededCommunityUpdateAverageTime,
    );
    console.log(
      "Session succeeded community updates median time:",
      community.sessionSucceededCommunityUpdateMedianTime,
    );

    console.log("Succeeded community pages:", community.succeededCommunityPageCount);
    console.log("Failed community pages:", community.failedCommunityPageCount);
    console.log(
      "Succeeded community pages average time:",
      community.succeededCommunityPageAverageTime,
    );
    console.log(
      "Succeeded community pages median time:",
      community.succeededCommunityPageMedianTime,
    );

    console.log("Session succeeded community pages:", community.sessionSucceededCommunityPageCount);
    console.log("Session failed community pages:", community.sessionFailedCommunityPageCount);
    console.log(
      "Session succeeded community pages average time:",
      community.sessionSucceededCommunityPageAverageTime,
    );
    console.log(
      "Session succeeded community pages median time:",
      community.sessionSucceededCommunityPageMedianTime,
    );

    console.log("Succeeded comments:", community.succeededCommentCount);
    console.log("Failed comments:", community.failedCommentCount);
    console.log("Succeeded comments average time:", community.succeededCommentAverageTime);
    console.log("Succeeded comments median time:", community.succeededCommentMedianTime);

    console.log("Session succeeded comments:", community.sessionSucceededCommentCount);
    console.log("Session failed comments:", community.sessionFailedCommentCount);
    console.log(
      "Session succeeded comments average time:",
      community.sessionSucceededCommentAverageTime,
    );
    console.log(
      "Session succeeded comments median time:",
      community.sessionSucceededCommentMedianTime,
    );

    console.log("Succeeded comment updates:", community.succeededCommentUpdateCount);
    console.log("Failed comment updates:", community.failedCommentUpdateCount);
    console.log(
      "Succeeded comment updates average time:",
      community.succeededCommentUpdateAverageTime,
    );
    console.log(
      "Succeeded comment updates median time:",
      community.succeededCommentUpdateMedianTime,
    );

    console.log("Session succeeded comment updates:", community.sessionSucceededCommentUpdateCount);
    console.log("Session failed comment updates:", community.sessionFailedCommentUpdateCount);
    console.log(
      "Session succeeded comment updates average time:",
      community.sessionSucceededCommentUpdateAverageTime,
    );
    console.log(
      "Session succeeded comment updates median time:",
      community.sessionSucceededCommentUpdateMedianTime,
    );
  }
}

for (const ipfsClientUrl in ipfsClients) {
  const ipfsClient = ipfsClients[ipfsClientUrl];
  console.log("IPFS Client URL:", ipfsClientUrl);
  console.log("Connected peers:", ipfsClient.peers.length); // IPFS peers https://docs.ipfs.tech/reference/kubo/rpc/#api-v0-swarm-peers

  console.log("Total downloaded:", ipfsClient.totalIn); // IPFS stats https://docs.ipfs.tech/reference/kubo/rpc/#api-v0-stats-bw
  console.log("Total uploaded:", ipfsClient.totalOut);
  console.log("Download rate:", ipfsClient.rateIn);
  console.log("Upload rate:", ipfsClient.rateOut);

  console.log("Session downloaded:", ipfsClient.sessionTotalIn);
  console.log("Session uploaded:", ipfsClient.sessionTotalOut);
  console.log("Session download rate:", ipfsClient.sessionRateIn);
  console.log("Session upload rate:", ipfsClient.sessionRateOut);

  console.log("Succeeded IPFS:", ipfsClient.succeededIpfsCount);
  console.log("Failed IPFS:", ipfsClient.failedIpfsCount);
  console.log("Succeeded IPFS averate time:", ipfsClient.succeededIpfsAverageTime);
  console.log("Succeeded IPFS median time:", ipfsClient.succeededIpfsMedianTime);

  console.log("Session succeeded IPFS:", ipfsClient.sessionSucceededIpfsCount);
  console.log("Session failed IPFS:", ipfsClient.sessionFailedIpfsCount);
  console.log("Session succeeded IPFS averate time:", ipfsClient.sessionSucceededIpfsAverageTime);
  console.log("Session succeeded IPFS median time:", ipfsClient.sessionSucceededIpfsMedianTime);

  console.log("Succeeded IPNS:", ipfsClient.succeededIpnsCount);
  console.log("Failed IPNS:", ipfsClient.failedIpnsCount);
  console.log("Succeeded IPNS averate time:", ipfsClient.succeededIpnsAverageTime);
  console.log("Succeeded IPNS median time:", ipfsClient.succeededIpnsMedianTime);

  console.log("Session succeeded IPNS:", ipfsClient.sessionSucceededIpnsCount);
  console.log("Session failed IPNS:", ipfsClient.sessionFailedIpnsCount);
  console.log("Session succeeded IPNS averate time:", ipfsClient.sessionSucceededIpnsAverageTime);
  console.log("Session succeeded IPNS median time:", ipfsClient.sessionSucceededIpnsMedianTime);

  for (const communityAddress in ipfsClient.communities) {
    const community = ipfsClient.communities[communityAddress];
    console.log("Community:", communityAddress);

    console.log("Succeeded community updates:", community.succeededCommunityUpdateCount);
    console.log("Failed community updates:", community.failedCommunityUpdateCount);
    console.log(
      "Succeeded community updates average time:",
      community.succeededCommunityUpdateAverageTime,
    );
    console.log(
      "Succeeded community updates median time:",
      community.succeededCommunityUpdateMedianTime,
    );

    console.log(
      "Session succeeded community updates:",
      community.sessionSucceededCommunityUpdateCount,
    );
    console.log("Session failed community updates:", community.sessionFailedCommunityUpdateCount);
    console.log(
      "Session succeeded community updates average time:",
      community.sessionSucceededCommunityUpdateAverageTime,
    );
    console.log(
      "Session succeeded community updates median time:",
      community.sessionSucceededCommunityUpdateMedianTime,
    );

    console.log("Succeeded community pages:", community.succeededCommunityPageCount);
    console.log("Failed community pages:", community.failedCommunityPageCount);
    console.log(
      "Succeeded community pages average time:",
      community.succeededCommunityPageAverageTime,
    );
    console.log(
      "Succeeded community pages median time:",
      community.succeededCommunityPageMedianTime,
    );

    console.log("Session succeeded community pages:", community.sessionSucceededCommunityPageCount);
    console.log("Session failed community pages:", community.sessionFailedCommunityPageCount);
    console.log(
      "Session succeeded community pages average time:",
      community.sessionSucceededCommunityPageAverageTime,
    );
    console.log(
      "Session succeeded community pages median time:",
      community.sessionSucceededCommunityPageMedianTime,
    );

    console.log("Succeeded comments:", community.succeededCommentCount);
    console.log("Failed comments:", community.failedCommentCount);
    console.log("Succeeded comments average time:", community.succeededCommentAverageTime);
    console.log("Succeeded comments median time:", community.succeededCommentMedianTime);

    console.log("Session succeeded comments:", community.sessionSucceededCommentCount);
    console.log("Session failed comments:", community.sessionFailedCommentCount);
    console.log(
      "Session succeeded comments average time:",
      community.sessionSucceededCommentAverageTime,
    );
    console.log(
      "Session succeeded comments median time:",
      community.sessionSucceededCommentMedianTime,
    );

    console.log("Succeeded comment updates:", community.succeededCommentUpdateCount);
    console.log("Failed comment updates:", community.failedCommentUpdateCount);
    console.log(
      "Succeeded comment updates average time:",
      community.succeededCommentUpdateAverageTime,
    );
    console.log(
      "Succeeded comment updates median time:",
      community.succeededCommentUpdateMedianTime,
    );

    console.log("Session succeeded comment updates:", community.sessionSucceededCommentUpdateCount);
    console.log("Session failed comment updates:", community.sessionFailedCommentUpdateCount);
    console.log(
      "Session succeeded comment updates average time:",
      community.sessionSucceededCommentUpdateAverageTime,
    );
    console.log(
      "Session succeeded comment updates median time:",
      community.sessionSucceededCommentUpdateMedianTime,
    );
  }
}

for (const pubsubClientUrl in pubsubClients) {
  const pubsubClient = pubsubClients[pubsubClientUrl];
  console.log("Pubsub Client URL:", pubsubClientUrl);
  console.log("Connected peers:", pubsubClient.peers.length);

  console.log("Total downloaded:", pubsubClient.totalIn);
  console.log("Total uploaded:", pubsubClient.totalOut);
  console.log("Download rate:", pubsubClient.rateIn);
  console.log("Upload rate:", pubsubClient.rateOut);

  console.log("Session downloaded:", pubsubClient.sessionTotalIn);
  console.log("Session uploaded:", pubsubClient.sessionTotalOut);
  console.log("Session download rate:", pubsubClient.sessionRateIn);
  console.log("Session upload rate:", pubsubClient.sessionRateOut);

  console.log(
    "Succeeded challenge request messages:",
    pubsubClient.succeededChallengeRequestMessageCount,
  );
  console.log(
    "Failed challenge request messages:",
    pubsubClient.failedChallengeRequestMessageCount,
  );
  console.log(
    "Succeeded challenge request messages average time:",
    pubsubClient.succeededChallengeRequestMessageAverageTime,
  );
  console.log(
    "Succeeded challenge request messages median time:",
    pubsubClient.succeededChallengeRequestMessageMedianTime,
  );

  console.log(
    "Succeeded challenge answer messages:",
    pubsubClient.succeededChallengeAnswerMessageCount,
  );
  console.log("Failed challenge answer messages:", pubsubClient.failedChallengeAnswerMessageCount);
  console.log(
    "Succeeded challenge answer messages average time:",
    pubsubClient.succeededChallengeAnswerMessageAverageTime,
  );
  console.log(
    "Succeeded challenge answer messages median time:",
    pubsubClient.succeededChallengeAnswerMessageMedianTime,
  );

  console.log(
    "Session succeeded challenge request messages:",
    pubsubClient.sessionSucceededChallengeRequestMessageCount,
  );
  console.log(
    "Session failed challenge request messages:",
    pubsubClient.sessionFailedChallengeRequestMessageCount,
  );
  console.log(
    "Session succeeded challenge request messages average time:",
    pubsubClient.sessionSucceededChallengeRequestMessageAverageTime,
  );
  console.log(
    "Session succeeded challenge request messages median time:",
    pubsubClient.sessionSucceededChallengeRequestMessageMedianTime,
  );

  console.log(
    "Session succeeded challenge answer messages:",
    pubsubClient.sessionSucceededChallengeAnswerMessageCount,
  );
  console.log(
    "Session failed challenge answer messages:",
    pubsubClient.sessionFailedChallengeAnswerMessageCount,
  );
  console.log(
    "Session succeeded challenge answer messages average time:",
    pubsubClient.sessionSucceededChallengeAnswerMessageAverageTime,
  );
  console.log(
    "Session succeeded challenge answer messages median time:",
    pubsubClient.sessionSucceededChallengeAnswerMessageMedianTime,
  );

  for (const communityAddress in pubsubClient.communities) {
    const community = pubsubClient.communities[communityAddress];
    console.log("Community:", communityAddress);

    console.log(
      "Succeeded challenge request messages:",
      community.succeededChallengeRequestMessageCount,
    );
    console.log("Failed challenge request messages:", community.failedChallengeRequestMessageCount);
    console.log(
      "Succeeded challenge request messages average time:",
      community.succeededChallengeRequestMessageAverageTime,
    );
    console.log(
      "Succeeded challenge request messages median time:",
      community.succeededChallengeRequestMessageMedianTime,
    );

    console.log(
      "Succeeded challenge answer messages:",
      community.succeededChallengeAnswerMessageCount,
    );
    console.log("Failed challenge answer messages:", community.failedChallengeAnswerMessageCount);
    console.log(
      "Succeeded challenge answer messages average time:",
      community.succeededChallengeAnswerMessageAverageTime,
    );
    console.log(
      "Succeeded challenge answer messages median time:",
      community.succeededChallengeAnswerMessageMedianTime,
    );

    console.log(
      "Session succeeded challenge request messages:",
      community.sessionSucceededChallengeRequestMessageCount,
    );
    console.log(
      "Session failed challenge request messages:",
      community.sessionFailedChallengeRequestMessageCount,
    );
    console.log(
      "Session succeeded challenge request messages average time:",
      community.sessionSucceededChallengeRequestMessageAverageTime,
    );
    console.log(
      "Session succeeded challenge request messages median time:",
      community.sessionSucceededChallengeRequestMessageMedianTime,
    );

    console.log(
      "Session succeeded challenge answer messages:",
      community.sessionSucceededChallengeAnswerMessageCount,
    );
    console.log(
      "Session failed challenge answer messages:",
      community.sessionFailedChallengeAnswerMessageCount,
    );
    console.log(
      "Session succeeded challenge answer messages average time:",
      community.sessionSucceededChallengeAnswerMessageAverageTime,
    );
    console.log(
      "Session succeeded challenge answer messages median time:",
      community.sessionSucceededChallengeAnswerMessageMedianTime,
    );
  }
}

for (const chainProviderUrl in chainProviders) {
  const chainProvider = chainProviders[chainProviderUrl];
  console.log("Chain provider URL:", chainProviderUrl);
}
```
