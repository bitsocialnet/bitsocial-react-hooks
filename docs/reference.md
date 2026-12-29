[![CI](https://github.com/bitsocialnet/bitsocial-react-hooks/actions/workflows/CI.yml/badge.svg?branch=master)](https://github.com/bitsocialnet/bitsocial-react-hooks/actions/workflows/CI.yml)
[![Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/bitsocialnet/bitsocial-react-hooks/master/badges/coverage.json)](https://github.com/bitsocialnet/bitsocial-react-hooks/blob/master/scripts/write-coverage-badge.mjs)
[![License](https://img.shields.io/badge/license-GPL--3.0--or--later-red.svg)](https://github.com/bitsocialnet/bitsocial-react-hooks/blob/master/LICENSE)
[![Commitizen friendly](https://img.shields.io/badge/commitizen-friendly-brightgreen.svg)](http://commitizen.github.io/cz-cli/)

<p align="left">
  <img src="./assets/readme/react-hooks-banner.jpg" alt="React Hooks banner" width="340" />
</p>

# Full API and recipe reference

React hooks for the Bitsocial protocol. Build decentralized, serverless social apps with React using a familiar hooks API — fetch feeds, comments, author profiles, manage accounts, publish content, and more, all without a central server.

This package is published as [`@bitsocial/bitsocial-react-hooks`](https://www.npmjs.com/package/@bitsocial/bitsocial-react-hooks) and is used by [5chan](https://github.com/bitsocialnet/5chan) and other Bitsocial clients.

## Installation

```bash
yarn add @bitsocial/bitsocial-react-hooks
```

The published build is self-contained ESM, so consumers should not need postinstall import-rewrite patches.

## Development Setup

```bash
nvm install
nvm use
corepack enable
yarn install
```

Run `corepack enable` once per machine so plain `yarn` resolves to the pinned Yarn 4 release.

AI contributor guidance starts in [AGENTS.md](../AGENTS.md). Edit shared skills and roles in `.agents/`, then run `yarn ai-workflow:sync`, `yarn ai-workflow:check`, and `yarn ai-workflow:test`; commit generated native app files with their sources. See [skills and tools](agent-playbooks/skills-and-tools.md) for discovery paths and [verification](agent-playbooks/verification.md) for checks appropriate to each change.

---

## Table of Contents

- [Installation](#installation)
- [Documentation Links](#documentation-links)
- [API Reference](#api-reference)
  - [Hooks](#hooks)
  - [Accounts Hooks](#accounts-hooks)
  - [Comments Hooks](#comments-hooks)
  - [Communities Hooks](#communities-hooks)
  - [Authors Hooks](#authors-hooks)
  - [Legacy NFT avatar APIs](#legacy-nft-avatar-apis)
  - [Feeds Hooks](#feeds-hooks)
  - [Actions Hooks](#actions-hooks)
  - [States Hooks](#states-hooks)
  - [RPC Hooks](#rpc-hooks)
  - [Actions with no hooks implementations yet](#actions-with-no-hooks-implementations-yet)
  - [Utility functions](#utility-functions)
- [Recipes](#recipes)
  - [Getting started](#getting-started)
  - [Get the active account, if none exist in browser database, a default account is generated](#get-the-active-account-if-none-exist-in-browser-database-a-default-account-is-generated)
  - [Create accounts and change active account](#create-accounts-and-change-active-account)
  - [Get a post](#get-a-post)
  - [Get a comment](#get-a-comment)
  - [Get author avatar](#get-author-avatar)
  - [Get author profile page](#get-author-profile-page)
  - [Get a community](#get-a-community)
  - [Create a post or comment using callbacks](#create-a-post-or-comment-using-callbacks)
  - [Create a post or comment using hooks](#create-a-post-or-comment-using-hooks)
  - [Create a post or comment anonymously (without account.signer or account.author)](#create-a-post-or-comment-anonymously-without-accountsigner-or-accountauthor)
  - [Create a vote](#create-a-vote)
  - [Create a comment edit](#create-a-comment-edit)
  - [Create a comment moderation](#create-a-comment-moderation)
  - [Delete a comment](#delete-a-comment)
  - [Subscribe to a community](#subscribe-to-a-community)
  - [Get feed](#get-feed)
  - [Get mod queue (pending approval)](#get-mod-queue-pending-approval)
  - [Approve a pending approval comment](#approve-a-pending-approval-comment)
  - [Edit an account](#edit-an-account)
  - [Delete account](#delete-account)
  - [Get your own comments and votes](#get-your-own-comments-and-votes)
  - [Determine if a comment is your own](#determine-if-a-comment-is-your-own)
  - [Get account notifications](#get-account-notifications)
  - [Block an address (author, community or multisub)](#block-an-address-author-community-or-multisub)
  - [Block a cid (hide a comment)](#block-a-cid-hide-a-comment)
  - [(Desktop only) Create a community](#desktop-only-create-a-community)
  - [(Desktop only) List the communities you created](#desktop-only-list-the-communities-you-created)
  - [(Desktop only) Edit your community settings](#desktop-only-edit-your-community-settings)
  - [Export and import account](#export-and-import-account)
  - [View the status of a comment edit](#view-the-status-of-a-comment-edit)
  - [View the status of a specific comment edit property](#view-the-status-of-a-specific-comment-edit-property)
  - [List all comment and community edits the account has performed](#list-all-comment-and-community-edits-the-account-has-performed)
  - [Get replies to a post (nested or flat)](#get-replies-to-a-post-nested-or-flat)
  - [Format short CIDs and addresses](#format-short-cids-and-addresses)
  - [useBufferedFeeds with concurrency](#usebufferedfeeds-with-concurrency)

## Documentation Links

- [Hooks API](#hooks)
- [Getting started](#getting-started)
- Install, testing and building: https://github.com/bitsocialnet/bitsocial-react-hooks/blob/master/docs/testing.md
- Mock content (for UI development): https://github.com/bitsocialnet/bitsocial-react-hooks/blob/master/docs/mock-content.md
- Algorithms: https://github.com/bitsocialnet/bitsocial-react-hooks/blob/master/docs/algorithms.md
- Schema (Types, IndexedDb and state management): https://github.com/bitsocialnet/bitsocial-react-hooks/blob/master/docs/schema.md
- Types: https://github.com/bitsocialnet/bitsocial-react-hooks/blob/master/src/types.ts

## API Reference

### Hooks

#### Accounts Hooks

```
useAccount(): Account | undefined
useAccountComment({commentIndex?: number, commentCid?: string}): Comment // get one own comment by index or cid
useIsAccountComment({comment: Comment, accountName?: string}): boolean // whether the account published a loaded comment, including on pseudonymous boards and from another device, e.g. to show "(You)"
useAccountComments({filter?: AccountPublicationsFilter, commentCid?: string, commentIndices?: number[], communityAddress?: string, parentCid?: string, newerThan?: number, page?: number, pageSize?: number, sortType?: "new" | "old"}): {accountComments: Comment[]} // export or display list of own comments
useAccountVotes({filter?: AccountPublicationsFilter, vote?: number, commentCid?: string, communityAddress?: string, newerThan?: number, page?: number, pageSize?: number, sortType?: "new" | "old"}): {accountVotes: Vote[]}  // export or display list of own votes
useAccountVote({commentCid: string}): Vote // know if you already voted on some comment
useAccountEdits({filer: AccountPublicationsFilter}):  {accountEdits: AccountEdit[]}
useAccountCommunities(): {accountCommunities: {[communityAddress: string]: AccountCommunity}, onlyIfCached?: boolean}
useAccounts(): {accounts: Account[]}
useNotifications(): {notifications: Notification[], markAsRead: (notification?: Notification | string) => Promise<void>, markAsUnread: (notification: Notification | string) => Promise<void>, deleteNotification: (notification: Notification | string) => Promise<void>, deleteAllNotifications: () => Promise<void>}
```

For the active account or any entry in `useAccounts().accounts`, `account.karmaByCommunity?.[communityAddress]` has the same counts and scores as `account.karma`. Each `AccountKarma` includes `upvoteCount`, `downvoteCount`, and `score` (upvotes minus downvotes), plus the corresponding post and reply fields such as `postUpvoteCount` and `replyScore`.

Both calculations use the latest local vote counts for each account comment, including replies identified by `parentCid`. Missing counts contribute zero. A comment without a recorded address contributes only to the total. Different recorded addresses stay separate even if they refer to the same community. Omit the derived breakdown from editable account settings. A missing entry means there is no local history for that address.

#### Comments Hooks

```
useComment({commentCid: string, community?: CommunityIdentifier, initialComment?: Comment, onlyIfCached?: boolean, autoUpdate?: boolean}): Comment & {refresh: Function}
useCrosspost({crosspost: Crosspost, autoUpdate?: boolean}): Comment & {isCommunityVerified: boolean, refresh: Function}
useReplies({comment: Comment, onlyIfCached?: boolean, streamPage?: boolean, sortType?: string, flat?: boolean, repliesPerPage?: number, filter?: CommentsFilter, accountComments?: {newerThan: number, append?: boolean, limit?: number}}): {replies: Comment[], hasMore: boolean, loadMore: function, reset: function, updatedReplies: Comment[], bufferedReplies: Comment[], sortTypeUnavailable: boolean}
useComments({commentCids: string[], onlyIfCached?: boolean, autoUpdate?: boolean}): {comments: Comment[], refresh: Function}
useEditedComment({comment: Comment}): {state: string, editedComment: Comment | undefined}
useCommentMedia({comment?: Comment}): CommentMedia
getCommentMedia(comment?: Comment): CommentMedia
useValidateComment({comment: Comment, validateReplies?: boolean}): {valid: boolean}
```

Use `useCommentMedia({ comment })` in a component or `getCommentMedia(comment)` in a formatter. Both return `{ mediaType, mediaUrl, thumbnailUrl }` for the primary link. The hook reuses the result while the link, HTML tag hint and thumbnail are unchanged. Neither API fetches a URL or creates a provider thumbnail.

- HTTP, HTTPS and IPFS links with a valid CID host for IPFS are supported. Missing, malformed or unsupported links leave both `mediaType` and `mediaUrl` undefined. A valid `thumbnailUrl` can still be present.
- The tag hint and file path identify `image`, `gif`, `video` or `audio`. Other valid links, including SVG files, are classified as `webpage`. SVG thumbnails are omitted. Apply your own display and embed policies before loading any URL.

`useReplies` includes validated replies known to the selected account through notifications, even before the community page arrives. When that page loads, its copy replaces the inbox copy by CID. Dismissing a notification removes the inbox copy. A page can still contain the reply. On a nested list, omitting `streamPage` allows the first replies to fill an empty list. Once replies are visible, show `bufferedReplies.length` and call `loadMore()` for later arrivals. Pass `false` to keep an initially empty nested list stable or `true` to keep filling the page. Top-level and flat lists keep streaming.

`useEditedComment` combines pending property values across edits. `editedComment.edit` describes the latest applicable author publication, with the last submitted edit winning a timestamp tie. The optimistic metadata carries no signature. Moderation alone does not create an author edit. `editedComment.original` preserves the supplied original, falls back to the raw published comment, or snapshots the unedited fields. If an already edited comment lacks either source, the original stays unknown. An unconfirmed field stops overriding the comment 20 minutes after the edit timestamp, even if no update arrives. A later matching update can still confirm it.

`useComment().state` is `failed` when the comment's last load failed and nothing loaded since: `pkc-js` reported `failed` for a non-retriable error such as an invalid signature, `comment.update()` rejected, or the comment could not be created, for example because `pkc.createComment` threw. It stays `failed` through the `stopped` that follows when the failed comment is stopped, and while `pkc-js` retries a failed CommentUpdate at the community's next update, until a load succeeds. A comment that already has a CommentUpdate (`updatedAt`) stays `succeeded` when a later update fails, and a comment published less than 5 minutes ago is `failed` instead of `succeeded` when its load failed. The account's own published comment, shown from the account (it has an `index`), never becomes `failed` from a failed load, because `failed` with an `index` means its publication failed. Retriable errors, such as a gateway timeout, keep the loading state and only add to `errors`. `useComments().state` is `failed` once none of its comments is still loading and at least one failed; `error` and `errors` then hold the errors of the comments that failed, and stay empty otherwise.

#### Communities Hooks

```
useCommunity({community: {name?: string, publicKey?: string}, onlyIfCached?: boolean, autoUpdate?: boolean}): Community & {syncState: "initializing" | "loading" | "retrying" | "succeeded" | "failed" | "stopped", hasCachedData: boolean, firstLoadFailed: boolean, lastFetchAttemptAt: number | undefined, lastSuccessfulFetchAt: number | undefined, lastRetriableError: Error | undefined}
useCommunities({communities?: CommunityIdentifier[], onlyIfCached?: boolean, autoUpdate?: boolean}): {communities: (Community | undefined)[], communityLoadStatuses: CommunityLoadStatus[]}
// CommunityLoadStatus: {state: string, syncState: CommunitySyncState, hasCachedData: boolean, firstLoadFailed: boolean, lastFetchAttemptAt: number | undefined, lastSuccessfulFetchAt: number | undefined, lastRetriableError: Error | undefined, error: Error | undefined, errors: Error[]}
useCommunityStats({community: {name?: string, publicKey?: string}, onlyIfCached?: boolean}): CommunityStats
useResolvedCommunityAddress({communityAddress: string, cache: boolean}): {resolvedAddress: string | undefined} // use {cache: false} when checking the user's own community address
```

Pass `{ publicKey, name }` when you have both so `pkc-js` can fetch through the public key and resolve the name in the background. `communityAddress`, `communityAddresses`, and `communityRefs` are no longer accepted by these hooks.

`useCommunity` only exposes community error events that are not superseded by a later `update` event. Transient fetch errors are delayed briefly before surfacing through `error` or `errors`.

`useCommunity().state` remains `succeeded` when cached community data is available, even
while a refresh is running. Use `syncState` for the current refresh lifecycle:
`loading` covers active name, IPNS, and IPFS work, while `retrying` means a transient
failure is being retried. `lastFetchAttemptAt` and `lastSuccessfulFetchAt` are Unix
timestamps in seconds. Transient failures stay out of `error` and `errors`;
`lastRetriableError` holds the latest one until the community updates, so a community
that never loads can show why. A successful fetch only proves that a valid community record was
reachable; it does not prove that the community operator is currently online.

`firstLoadFailed` is `true` while the community has no record (`hasCachedData` is `false`) and
a load of it has failed: the load threw, `community.update()` rejected, `pkc-js` reported
`failed`, or it is retrying after an error. `pkc-js` retries an unreachable community forever, so
`syncState` alternates between `loading` and `retrying` and never settles on `failed`;
`firstLoadFailed` stays `true` through those retries and becomes `false` once a record loads.
`state` is `failed` while the community has no record and its load failed non-retriably: it threw
before the community reached the store (instead of staying `initializing`), `community.update()`
rejected (instead of ending in `stopped`), or `pkc-js` reported `failed`. It stays `failed`
through the next attempts until a record loads. A community that is only retrying keeps its
loading `state`, and a community the hooks stopped because nothing used it is not `failed`.

`useCommunities().communities` has an entry only for a community that reached the store, and its
aggregate `state` is `failed` only while a community missing from the store has errors, and
`succeeded` once every community reached the store, with or without a record, so neither tells
which community failed or whether it is retrying. `communityLoadStatuses` reports the
`useCommunity` load fields (`state`, `syncState`, `hasCachedData`, `firstLoadFailed`,
`lastFetchAttemptAt`, `lastSuccessfulFetchAt`, `lastRetriableError`, `error`, `errors`) for each
requested community, at the same index as in the `communities` option, with an entry for every
community, and the same values `useCommunity` returns for it. A status object keeps its reference
until that community's status changes, and the array keeps its reference until one of them does.

A community keeps updating while a `useCommunity`, `useCommunities`, `useCommunityStats`,
`useCommunitiesStates`, `useAccountCommunities`, `useFeed`, or `useBufferedFeeds` that uses it is
mounted, and stops updating 2 minutes after the last one unmounts.
Mounting one again restarts its updates: the store keeps the last record, and `useCommunity`
reports `syncState` `loading` until the next fetch, with `lastSuccessfulFetchAt` still the time of
the last one. Every restart downloads the whole community record again, which the 2 minute delay
avoids during quick back-and-forth navigation. `autoUpdate: false` loads communities once
without keeping them updating, and `onlyIfCached: true` reads only communities already loaded.
A community read with `onlyIfCached` while nothing keeps it updating has `syncState` `stopped`.
Code that reads the stores directly gets the last stored record of a stopped community; it
restarts only when one of these hooks mounts, and `useFeed().reset()` fetches a fresh record.

#### Authors Hooks

```
useAuthor({authorAddress: string, commentCid: string}): {author: Author | undefined, knownCommunityRoles: KnownCommunityRole[]}
useAuthorAddress({comment: Comment}): {authorAddress: string | undefined, shortAuthorAddress: string | undefined, authorAddressChanged: boolean}
useAuthorComments({authorAddress: string, commentCid: string, filter?: CommentsFilter}): {authorComments: Comment[], hasMore: boolean, loadMore: Promise<void>}
useResolvedAuthorAddress({author?: Author, cache?: boolean}): {resolvedAddress: string | undefined, nameResolver: NameResolverInfo | undefined} // supports .bso names; use {cache: false} when checking the user's own author address
```

`knownCommunityRoles` lists `{ communityAddress, communityPublicKey?, role }` for cached communities matching the verified author key or name. A role is `owner`, `admin` or `moderator`. The newest cached record for a community wins. The role lookup starts no requests. An empty list means no roles are known here. Never use this partial list to grant permissions.

##### Legacy NFT avatar APIs

NFT avatar support is deprecated. `useAuthorAvatar` and `setAuthorAvatarsWhitelistedTokenAddresses` remain available as named exports and on the default export for compatibility, with their existing behavior.

For profile avatars, read `suggested.avatarUrl` from a verified [BSIP-14 author community](https://github.com/bitsocialnet/BSIPs/blob/master/BSIPS/bsip-14.md#finding-a-profile) whose `suggested.uiType` is `"author"`. A profile lives at the author's signer key: from a comment, use its signer key; from an author name, resolve the name through the author-name resolver first, then load the community by the resulting key. Do not load an author name as a community name.

Look up profiles on demand, for example when an author page opens, and cache verdicts per author key. For a comment-based route, check `pseudonymityMode` before deriving or resolving the author key and skip profile discovery when the field is present: that signer is a community-held alias. Reuse known cached profiles for inline avatars instead of probing every author in a feed. Follow BSIP-14's [Finding a profile](https://github.com/bitsocialnet/BSIPs/blob/master/BSIPS/bsip-14.md#finding-a-profile) rules for negative caching and pseudonymous comments. Clients choose how to render the avatar URL; this package adds no replacement avatar hook.

```
useAuthorAvatar({author?: Author}): {imageUrl: string | undefined} // deprecated
setAuthorAvatarsWhitelistedTokenAddresses(tokenAddresses: string[]) // deprecated
```

The helpers exposed through the existing `@bitsocial/bitsocial-react-hooks/dist/hooks/authors/author-avatars.js` compatibility deep import (`useNftMetadataUrl`, `useNftImageUrl`, `useVerifiedAuthorAvatarSignature`, `useAuthorAvatarIsWhitelisted`, `getNftMessageToSign`, and `verifyAuthorAvatarSignature`) are also deprecated. `UseAuthorAvatarOptions` and `UseAuthorAvatarResult` remain exported as deprecated types. Existing NFT ownership verification, token allowlisting, metadata/image fetching, loading states, and errors are unchanged.

#### Feeds Hooks

```
useFeed({communities?: CommunityIdentifier[], sortType?: string, postsPerPage?: number, filter?: CommentsFilter, newerThan?: number, timeWindows?: readonly number[], accountComments?: {newerThan: number, append?: boolean, limit?: number}, modQueue: ['pendingApproval'], includeBlockedCids?: boolean}): {feed: Comment[], loadMore: function, expandTimeWindow: function, hasMore: boolean, reset: function, updatedFeed: Comment[], bufferedFeed: Comment[], timeWindowCounts?: FeedTimeWindowCount[], communityKeysWithNewerPosts: string[], communityKeysWithMore: string[], communityKeysWithUnavailableSort: string[]}
useBufferedFeeds({feedsOptions: Omit<UseFeedOptions, "includeBlockedCids" | "timeWindows">[]}) // preload or buffer feeds in the background, so they load faster when you call `useFeed`
```

`useFeed()` and `useBufferedFeeds()` keep their communities updating while mounted. A feed keeps its loaded posts after it unmounts, and stops fetching more pages 2 minutes later, until it is mounted again.
`useFeed().reset()` clears the current feed and refreshes the latest community snapshots before rebuilding it.
`useFeed().expandTimeWindow(newerThan)` broadens `newerThan` in place without constructing a different sort name, so older posts can be appended without replacing the feed instance.
`useFeed({timeWindows})` accepts positive durations in seconds (`Infinity` for all time). Each entry in `timeWindowCounts` corresponds to a requested window in order and contains `{newerThan, postCount, communityCount, complete}`. Omitting `timeWindows` or passing `[]` leaves out the result. Different windows share the same feed and pagination. Requesting counts does not fetch additional pages.

Counts cover distinct post CIDs and their distinct source communities on the pages available when the feed was last calculated. They respect the selected sort (including its own timeframe), pins, blocks and custom filter, and apply each window in place of the feed's `newerThan`. An `active` feed uses the last reply time when available. When `sortType` is omitted, each community uses its own default sort for both the counts and the feed cutoff. Counts include buffered candidates and older candidates outside the current window. They exclude local-only account comments and precede validation on load, so rejected posts can still appear in the counts.

`complete` means every unblocked source has a fresh record, all pages for its sort have been fetched and the sort covers the requested duration. For example, a fully loaded `topDay` feed can report a complete one-day count while the seven-day count stays partial. Use a sort that covers at least seven days to obtain a complete weekly count. A fresh, empty community or moderation queue is complete even when it has no pages. It can be true while more posts are buffered. While a source is missing, stale, unavailable for this sort or still loading, treat the counts as partial. In particular, a partial zero does not rule out older posts.

`useFeed().communityKeysWithMore` lists the feed's communities that still have posts to load: not loaded yet, a stale posts cache, a page not fetched yet, or posts buffered beyond the loaded pages. It holds every community until the feed is first calculated, and again right after `reset()` or `expandTimeWindow()`, so a client that needs a feed's complete set (to sort it locally, say) can wait until it is empty or only lists communities that failed to load.
`useFeed().state` is `failed` when the feed has no posts and every community of the feed that isn't blocked failed to load a record non-retriably, the case where `useCommunity().state` is `failed`: its load threw, `community.update()` rejected, or `pkc-js` reported `failed`. A community that is only retrying, for example an unreachable one (`useCommunity().firstLoadFailed`), is still loading, and so is the feed. It goes back to `fetching-ipns` when one of its communities loads. A feed with posts, or with a community that is still loading, retrying or has loaded a record, even one without posts, is not `failed`. `error` and `errors` stay the feed's own errors from `loadMore()`, `reset()` and `expandTimeWindow()`; read a community's load errors from `useCommunity`, or from `useCommunities().communityLoadStatuses` for several communities. A feed only knows the communities passed to it, so an app that passes only the communities that already loaded a record gets its failed state from `communityLoadStatuses` instead.

Feed and reply sort names are defined by each community record, not by a fixed hooks allowlist. Omit `sortType` to use the first preloaded sort of the record, or discover the requestable names with `getAvailablePostSortTypes(community)` and `getAvailableReplySortTypes(comment)`. A community can preload several sorts, or none: `getPreloadedPostSortTypes(community)` and `getPreloadedReplySortTypes(comment)` return every sort whose first page is embedded in the record (`posts.pages` / `replies.pages`), in the record's key order, and the singular `getPreloadedPostSortType(community)` and `getPreloadedReplySortType(comment)` return the first of them, or `undefined` when nothing is preloaded. That order is not guaranteed to be the community's configured preference: pkc-js publishes records with sorted keys, so a remote reader can see the preloaded sorts alphabetically, and an app that preloads several sorts should pick from the list rather than treat the first as the community's default. A record that preloads nothing still loads when `sortType` is omitted: `resolvePostSortType(community)` and `resolveReplySortType(comment)` then fall back to the first sort published in `pageCids`. pkc-js only publishes `pageCids` once a preloaded page overflows, so when every post or reply fits in the preloaded page the standard sorts (`hot`, `new`, `active` and `top*` for posts; `best`, `new`, `old`, `newFlat` and `oldFlat` for replies) are also requestable and are sorted client-side from that page, including the time window of `top*` timeframe sorts. `getPostPageSortType(community, sortType)` and `getReplyPageSortType(comment, sortType)` return the page that serves a sort. A requested sort that is neither published nor computable client-side is not silently replaced with another sort: the result stays empty, and `useFeed().communityKeysWithUnavailableSort` lists the loaded communities that do not serve the requested `sortType`, while `useReplies().sortTypeUnavailable` is `true` when the comment publishes replies but not under the requested `sortType`. Neither reports a community or comment that has not loaded yet or has no posts or replies at all, so an unavailable sort can be told apart from a feed that is still loading (`hasMore`, `communityKeysWithMore`) and from an empty one. Hooks preserve protocol page order for unknown custom sorts because their scoring algorithm is not available to the client. The same applies to a sort file that a community publishes under a built-in name (for example a keyword no-bump `active`), which `community.pageSorts.posts[sortType]` reveals through a different `name` or options of its own: a feed reading that sort's pages keeps the community's page order. A feed merging several communities never reorders such a community's posts: it interleaves the communities by the built-in sorter's rank of each one's next post, and the others' posts get the built-in sort as before. `newerThan` on an `active` feed filters by `lastReplyTimestamp` (the post's `timestamp` when it has no replies), even when the community publishes a no-bump `active`, so a saged reply keeps its thread in the window.

Where pinned posts and replies go is the community's decision, not a consequence of the sort name. A community publishes each sort's `pinnedFirst` option in `community.pageSorts.posts[sortType].publicOptions` and `community.pageSorts.replies[sortType].publicOptions` (pkc-js defaults it to `"true"`, and a community that publishes no `pageSorts` puts pinned comments first). A sort the hooks cannot score keeps the order the community published, pinned comments included. A sort the hooks re-sort client-side puts pinned comments first unless the community published `pinnedFirst: "false"`, in which case they are ranked like any other comment, and a `top*` window computed client-side applies to them too. A feed over several communities leaves out the pinned posts of communities that put them first, and keeps the ones a community ranks like any other post. `useReplies` reads the option from the community record in the communities store (loaded by `useCommunity` or a feed) each time it builds reply pages, without subscribing to that store: the option applies to reply pages built after the community record is in the store, and replies loaded earlier keep the pinned-first order until the replies feed is reset (`useReplies().reset()`).

Do not assume a comment is unmoderated because of the feed it arrived in. A posts feed hides removed, deleted, pending-approval and disapproved posts only by default: each exclusion is a per-sort community option (`excludeRemovedComments`, `excludeDeletedComments`, `excludeCommentPendingApproval`, `excludeCommentWithApprovedFalse`, published in `community.pageSorts.posts[sortType].publicOptions`), so a community can publish a posts sort that includes them, for example an archive or mod-review sort, and reply pages include removed and deleted replies by default so threads can render tombstones. The hooks do not filter on these fields. Check `comment.removed` and `comment.deleted` (also mirrored as `comment.commentModeration.removed`) on every comment from `useFeed`, `useReplies`, `useComment` and `useComments` before rendering its content, or pass a `filter` to leave such comments out.

#### Actions Hooks

```
useSubscribe({communityAddress: string}): {subscribed: boolean | undefined, subscribe: Function, unsubscribe: Function}
useBlock({address?: string, cid?: string}): {blocked: boolean | undefined, block: Function, unblock: Function}
useSaveComment({commentCid: string}): {saved: boolean | undefined, saveComment: Function, unsaveComment: Function}
usePublishComment(options: UsePublishCommentOptions): {index: number, abandonPublish: () => Promise<void>, ...UsePublishCommentResult}
usePublishVote(options: UsePublishVoteOptions): {abandonPublish: () => Promise<void>, ...UsePublishVoteResult}
usePublishCommentEdit(options: UsePublishCommentEditOptions): UsePublishCommentEditResult
usePublishCommentModeration(options: UsePublishCommentModerationOptions): UsePublishCommentModerationResult
usePublishCommunityEdit(options: UsePublishCommunityEditOptions): UsePublishCommunityEditResult
useCreateCommunity(options: CreateCommunityOptions): {createdCommunity: Community | undefined, createCommunity: () => Promise<Community | undefined>}
useExportCommunity(options?: UseExportCommunityOptions): {
  communityExports: {communityAddress: string, exportId: string, url: string, size: number, sha256: string}[],
  exportCommunity: () => Promise<CommunityExport[] | undefined>,
  state: string,
  error: Error | undefined,
  errors: Error[]
}
```

Each `publishComment()`, `publishVote()`, `publishCommentEdit()`, `publishCommentModeration()` or `publishCommunityEdit()` call starts a new result: the previous publication's `challenge`, `challengeVerification`, `publishChallengeAnswers`, `state`, `error` and `errors` are cleared, and `state` becomes `"failed"` if the call rejects before anything is published, for example because the community's challenge settings don't load. When a failed challenge answer makes the publication publish again automatically, its new `challenge` clears the failed `challengeVerification`. If `usePublishComment` or `usePublishVote` publishes again before its previous publication finished, only the newest publication updates the result and `abandonPublish()` abandons the newest one; `usePublishComment` also passes `onChallenge` a third argument that abandons the publication the challenge belongs to, so code that spreads `onChallenge`'s arguments into an array and appends its own value now finds that value at index 3 instead of 2. `usePublishCommentEdit`, `usePublishCommentModeration` and `usePublishCommunityEdit` also update the result only from the newest publication; an earlier one that is still running keeps calling the app's `onChallenge`, `onChallengeVerification` and `onError` with its own publication, so a late failure of an earlier edit reaches `onError` but does not change the newer edit's `state`, `error` or `errors`. `abandonPublish()` resets `state` and the challenge fields and stops the publication if it is still in progress, deleting the pending comment or restoring the previous vote in the account that published it. It leaves a comment alone once its publication succeeded or failed, and a vote once it was verified (use `deleteComment` to remove the comment). While a comment publishes, `index` follows it when deleting an earlier comment of the account shifts it. `exportCommunity()` likewise clears the previous `communityExports` and errors, and only the latest call's result is shown.

If a challenge has no verdict 20 minutes after it arrives, the hooks stop the exchange and report a final error. Account sync resumes after any optimistic vote or edit has rolled back. Stop or abandon a dismissed challenge promptly so the account need not wait for expiry.

**Final and recoverable publish errors.** The publish hooks and the store's `accountsActions.publish*` actions call `onError(error, publication, info)`, where `info` is a `PublishErrorInfo`, `{final: boolean}`. `final` is `true` when the error ended the publish: pkc-js stopped the publication with it (for example the replay also timed out, every pubsub provider failed, or the RPC server failed the publish), `publish()` rejected (for example signing or the RPC publish call failed), or a hook's publish action rejected, for example while loading the community's challenge settings, in which case `publication` is `undefined` (the store actions reject instead of calling `onError` then). `final` is `false` for any other error: one pkc-js recovers from, for example a challenge it could not decrypt or parse, after which the publication keeps publishing and can still get a challenge and succeed, one a stopped publication emits while it is torn down, for example a failed pubsub unsubscribe before the error that ended the publish, or one emitted after the challenge verification arrived, which decided the outcome. At most one error per publication is final. Run terminal side effects, such as counting a failed post, forgetting a kept password, deleting a temporary account or showing a "failed" alert, only for a final error. A recoverable error is still added to the hook's `error` and `errors`, and to a pending account comment's `error` and `errors`, but leaves the comment `pending`, keeps a pending comment edit, moderation or community edit, and does not change the hook's `state`: pkc-js reports `publishingState` `"failed"` for it too, and the hook keeps its previous `state` until the publication ends. A final error sets the hook's `state` to `"failed"`, also when `publish()` rejected before pkc-js reported any publishing state, and a publishing state pkc-js reports after it, such as an RPC server's `"stopped"`, does not replace it. Each error is reported once, also when pkc-js both emits it and rejects `publish()` with it. A challenge answer that could not be published is not an `onError` call: `publishChallengeAnswers()` rejects, pkc-js keeps the publication waiting so the answers can be published again, and the hook's `state` stays on its last value. `onError(error)` and `onError(error, publication)` keep working. In TypeScript, the second and third parameters are declared optional so the publish options stay assignable to `Options`; annotate `info` as `PublishErrorInfo` or read `info?.final`.

```jsx
const onError = (error, publication, info) => {
  if (!info.final) return console.warn("pkc-js recovered from", error); // still publishing
  alert(`Publishing failed: ${error.message}`);
};
const { publishComment, state, error } = usePublishComment({ ...publishCommentOptions, onError });
```

Challenges are keyed by challenge index: the position of the challenge in `community.challenges`, as a decimal string. `challenge.challenges` is the record pkc-js sends, unchanged, for example `{"0": {challenge, type, caseInsensitive}, "3": {...}}`. It holds only the challenges still pending, so its keys can be sparse; build the list to show from `Object.entries(challenge.challenges)` sorted by numeric key, and keep each key as that challenge's index. `publishChallengeAnswers(challengeAnswers)`, on the hook result and on the publication passed to `onChallenge`, takes a `ChallengeAnswersByIndex` record with one answer per key of that challenge message, for example `{"0": "4", "3": "blue"}`, or the same record wrapped as `{challengeAnswers: {...}}`. A key the answers leave out fails that challenge with `"No answer."`, and keys the challenge message did not ask for are ignored. Missing or empty answers (`undefined`, `[]`, `{}`) reject with an error instead of being published. An array of answers is deprecated: it is mapped by position onto the ascending keys of the latest challenge message the publication received. Pre-answers passed as `challengeRequest: {challengeAnswers}` in the publish options are forwarded to pkc-js unchanged, so they use the same record, keyed by the index in `community.challenges` and holding only the challenges being pre-answered; when there are none, leave out `challengeAnswers` (and `challengeRequest` if it carries nothing else, such as `challengeCommentCids`), because pkc-js rejects an empty record or an array.

**Migrating to 0.3.0.** pkc-js 0.0.152 changed the challenge messages from arrays to records keyed by challenge index, with no compatibility path: a client on 0.3.0 cannot complete challenges with a community on an older pkc-js, and an older client cannot complete them with a community on pkc-js 0.0.152 or later. To migrate, read `challenge.challenges` as a record instead of an array (no more `challenges.length`, `challenges.map` or positional indexes), answer with `publishChallengeAnswers({[challengeIndex]: answer})` with one key per entry (a challenge your interface completes without input, such as an iframe that verifies on its own, answers `""` under its own key), and key any `challengeRequest.challengeAnswers` pre-answers by challenge index, leaving out `challengeAnswers` when there are none. `publishChallengeAnswers()` called without answers now rejects instead of publishing an empty list. Existing array answers keep working through the deprecated positional mapping, which TypeScript marks as deprecated.

Before signing a comment, edit, vote, moderation or community edit, hooks apply the community’s [BSIP-25 wordfilters](https://github.com/bitsocialnet/BSIPs/blob/master/BSIPS/bsip-25.md). Each challenge publishes a JSON array of `{src, dst}` rules in `publicOptions["wordfilter/v1/rules"]`. Its optional `wordfilter/v1/fieldNames` option holds a JSON array of paths. Without it, the defaults are `comment.content`, `comment.title`, `comment.author.displayName`, `commentEdit.content`, `commentEdit.reason`, `commentEdit.author.displayName` and `vote.author.displayName`.

Hooks filter every configured string in the publication, including nested fields such as `comment.flairs.0.text` and `commentModeration.commentModeration.reason`. They skip missing fields, non-strings, other publication types and paths containing `__proto__`, `constructor` or `prototype`. The local `signer`, `challengeRequest` and routing address `communityAddress` are outside the signed publication.

**Community rules can change links and CIDs.** Hooks reject a change to the selected reply destination, including `parentCid` and any caller-supplied `postCid`. Other fields still follow the rules. A rule on `comment.quotedCids.0` can change which comment the author quotes. Community owners should configure only fields people write. Hooks skip automatic preview requests when a rule changes a link. The filtered values are what the client signs, publishes and stores.

If a rule changes `vote.commentCid`, cancel the pending vote with the original CID. If two different CIDs resolve to the same vote target for one account, `publishVote` rejects the second request until the first vote settles or is cancelled.

Hooks combine rules for each path in challenge order. Matching is literal and uses Unicode simple case folding. The client skips a malformed challenge, including one with a lone surrogate in a rule, and skips all wordfilters if the remaining challenges total more than 256 rules. The community can still reject the publication. Filtering stops publication if the text contains a lone surrogate, if the 32nd pass still makes a replacement, if a field needs over 250,000 replacements or if any replacement takes the field past 80,000 UTF-8 bytes.

#### States Hooks

```
useClientsStates({comment?: Comment, community?: Community}): {states, peers}
useCommunitiesStates({communities?: CommunityIdentifier[]}): {states, peers}
```

#### RPC Hooks

```
usePkcRpcSettings(): {pkcRpcSettings: {pkcOptions, challenges}, setPkcRpcSettings: Function}
```

Community edits preserve challenge `publicOptions` arrays, remote community records expose their published option values, and `usePkcRpcSettings` exposes each installed challenge's `optionInputs` metadata so clients can build challenge-specific configuration without hooks knowing each challenge schema.

#### Actions with no hooks implementations yet

```
createAccount(account: Account)
deleteAccount(accountName: string)
setAccount(account: Account)
setActiveAccount(accountName: string)
setAccountsOrder(accountNames: string[])
importAccount(serializedAccount: string): Promise<Account> // a backup of an account already on this device (same signing key) merges its comments, votes and edits into that account instead of adding a copy; returns the added or updated account
exportAccount(accountName: string): string // don't allow undefined to prevent catastrophic bugs
deleteCommunity(communityAddress: string, accountName?: string) // also removes the community from that account's `account.communities`, so `useAccountCommunities` stops listing it
deleteComment(commentCidOrAccountCommentIndex: string | number, accountName?: string): Promise<void>
```

#### Utility functions

```
setPkcJs(PKC) // swap the underlying protocol client implementation, e.g. for mocks or Electron
setOnlineStatus(online: boolean | undefined) // report network status where navigator.onLine is missing (React Native, e.g. from NetInfo); undefined goes back to navigator.onLine. Feeds skip a community's expired posts cache while online and may use it while offline; a change recomputes feeds
deleteDatabases() // delete all databases, including all caches and accounts data, then reload the app because the stores keep their state in memory
deleteCaches() // delete the cached comments, cached communities and cached pages only, no accounts data
createCrosspost(comment: Comment): Crosspost // build the immutable payload accepted by pkc-js
isAccountComment(comment: Comment, options?: {accountName?: string}): boolean // useIsAccountComment outside React, e.g. to check every reply of a thread
validateComment(comment: Comment, options?: {validateReplies?: boolean, community?: Community}): Promise<{valid: true} | {valid: false, reason: string}> // validate a comment from an untrusted source outside React
validateEthWallet(wallet: Wallet, authorPublicKey: string): Promise<void> // resolves only for a valid BSIP-22 proof, throws otherwise

// from '@bitsocial/bitsocial-react-hooks/author-wallet-proof', a separate entry point so the curve code
// (about 55 KB) loads only in apps or views that import it
verifyAuthorWallet(wallet: Wallet, authorPublicKey: string, options?: {nowSeconds?: number}): {outcome: "valid"} | {outcome: "unknown"} | {outcome: "invalid", reason: string} // BSIP-22 check of an author.wallets entry; authorPublicKey is the key address (12D3KooW...) of the record's signing key, never author.address, and a valid outcome counts only if the record's own signature also verifies under that key
getWalletMessageToSign(authorPublicKey: string, walletAddress: string, timestamp: number): string // the exact BSIP-22 message a wallet signs to prove it belongs to the author
getAvailablePostSortTypes(community: Community): string[]
getAvailableReplySortTypes(comment: Comment): string[]
getPreloadedPostSortTypes(community: Community): string[] // every sort preloaded in community.posts.pages, in the record's key order (not guaranteed to be the community's configured order)
getPreloadedReplySortTypes(comment: Comment): string[]
getPreloadedPostSortType(community: Community): string | undefined // first preloaded sort in the record's key order, undefined when none is preloaded
getPreloadedReplySortType(comment: Comment): string | undefined
resolvePostSortType(community: Community, requestedSortType?: string): string | undefined // without a requested sort: the first preloaded sort, else the first sort with a page cid
resolveReplySortType(comment: Comment, requestedSortType?: string): string | undefined
getPostPageSortType(community: Community, requestedSortType?: string): string | undefined // page sort serving the request, e.g. the preloaded page a single-page community re-sorts client-side
getReplyPageSortType(comment: Comment, requestedSortType?: string): string | undefined
getSortTimeframeSeconds(sortType?: string): number | undefined // time window of top*/controversial* timeframe sorts
isFlatSortType(sortType?: string): boolean
```

Publish multiple media attachments through `usePublishComment({ communityAddress, gallery })`.
`gallery` is an array of `CommentGalleryItem`: `{ url, htmlTagName: "img" | "video" | "audio", width?, height?, alt? }`.
A gallery can accompany `link` or stand alone, including in a reply with `parentCid` and `postCid`.
The existing comment/feed/account hooks expose it as `comment.gallery`; no separate gallery hook
is needed. Pending callbacks and local account history retain the attachments.

Galleries require the community to set `features.maxPostGalleryItems` or
`features.maxReplyGalleryItems` to a positive limit; absent or zero disables them. The protocol
client validates item structure, and the community checks HTTPS media URLs, matching media tags,
limits and media restrictions. Hooks do not upload media, infer gallery dimensions, or render it.

`createCrosspost` requires a fully loaded comment with `comment.cid` and
`comment.raw.comment`. Publish the returned payload through the existing action hook:

```jsx
const crosspost = createCrosspost(sourceComment);
const { publishComment } = usePublishComment({
  communityAddress: targetCommunityAddress,
  title: sourceComment.title,
  crosspost,
});
await publishComment();
```

Render the author-signed embedded record immediately with `useCrosspost`. Until the referenced
comment loads, the result carries the fields pkc-js derives from that record: `author.address`,
`author.publicKey` and `author.shortAddress` from the signing key (or the author's signed name),
and `communityAddress` and `shortCommunityAddress` from the community it names. The referenced
community is only confirmed after its signed `CommentUpdate` has loaded, exposed as
`isCommunityVerified`:

```jsx
const original = useCrosspost({ crosspost: post.crosspost });

return <CrosspostCard comment={original} verified={original.isCommunityVerified} />;
```

`validateComment` checks a comment received from an untrusted source, such as a third-party
server, in the shape `{cid, raw: {comment, commentUpdate}}` used by preloaded page comments. It
verifies the author's signature, that `raw.comment` hashes to `cid`, and that the community signed
`raw.commentUpdate` for that `cid`, including its preloaded replies unless `validateReplies` is
`false`. It runs locally, without an account or network, so it doesn't wait for accounts to
initialize. Pass the community loaded with `useCommunity` as `community` to check the update
against its current signing key; the comment must then name that community, or carry its public key when
either side has no name. Without it, the update must be signed by the `communityPublicKey` in the
author-signed comment, which fails for communities whose signing key changed. Pre-rename records
containing `subplebbitAddress` are invalid with or without a loaded community. Without
`community` it does not check which community you expected, so compare `raw.comment.communityPublicKey`
with the public key of the community you are displaying; `raw.comment.communityName` alone is only
the author's claim.

```js
const results = await Promise.all(
  untrustedComments.map((comment) => validateComment(comment, { community })),
);
const validComments = untrustedComments.filter((_, index) => results[index].valid);
```

`useIsAccountComment` and `isAccountComment` tell whether the account published a loaded comment.
The check matches local history, including pending comments, or the account’s signing public key.
Use comments loaded through the hooks or validate them first. For older backups without a stored
public key, the hook rerenders once the key has been derived. Community-supplied author tags are
ignored, including on older boards. On pseudonymous boards, a second device needs the first device’s
history through [account sync](#encrypted-account-sync) or a manual backup. A post lost before
either operation cannot be recovered from the public feed by account key alone.

```js
const isYou = useIsAccountComment({ comment: quotedReply });
const repliesToYou = replies.filter((reply) => isAccountComment(parentCommentsByCid[reply.parentCid]));
```

## Recipes

#### Getting started

```jsx
import { useComment, useAccount } from "@bitsocial/bitsocial-react-hooks";

const account = useAccount();
const comment = useComment({ commentCid });
```

#### Get the active account, if none exist in browser database, a default account is generated

```jsx
const account = useAccount();
```

#### Create accounts and change active account

```jsx
import {
  useAccount,
  useAccounts,
  createAccount,
  setActiveAccount,
} from "@bitsocial/bitsocial-react-hooks";

const account = useAccount();
const { accounts } = useAccounts();

// on first render
console.log(accounts.length); // 1
console.log(account.name); // e.g. 'Account KoXpxTwfnjA5'
console.log(account.name === `Account ${account.author.shortAddress}`); // true
// unix timestamp in seconds of when the account was generated, like community.createdAt.
// Kept by exportAccount/importAccount, never published. undefined for accounts created
// before the field existed
console.log(account.createdAt); // e.g. 1731369600

await createAccount(); // creates another uniquely named account
await createAccount();
const thirdAccountName = accounts[2].name;
await setActiveAccount(thirdAccountName);

// on render after updates
console.log(accounts.length); // 3
console.log(account.name); // thirdAccountName

// you are now publishing from the third account because it is active
const { publishComment } = usePublishComment(publishCommentOptions);
await publishComment();
```

#### Get a post

```jsx
const post = useComment({ commentCid, community: { name: communityAddress, publicKey: communityPublicKey } });

// manual refresh is always available
await post.refresh();

// post.author.address should not be used directly, it needs to be verified asynchronously using useAuthorAddress
const { authorAddress, shortAuthorAddress } = useAuthorAddress({ comment: post });
// exception: when linking to an author profile page, /u/${comment.author.address}/c/${comment.cid} should be used, not useAuthorAddress({comment}).authorAddress

// use many times in a page without affecting performance
const post = useComment({ commentCid, onlyIfCached: true });

// disable background polling and refresh on demand
const post = useComment({ commentCid, autoUpdate: false });
// the initial load includes the first community update (including moderation)
// before freezing; a recent creation timestamp alone does not settle the snapshot.
// a copy cached on an earlier visit shows right away, then that update replaces it
// resolves after one update cycle, also when no newer CommentUpdate exists, and right
// away when another instance (e.g. your own reply) already keeps the comment updating
await post.refresh();
// newly published comments still absorb canonical number, postNumber, and
// author shortAddress metadata as it arrives; later live updates stay frozen

// post.replies are not validated, to show replies
const { replies, hasMore, loadMore } = useReplies({ comment: post });

// use preloaded and cached pages alongside locally known replies
// won't fetch missing reply pages; hasMore only reflects cached replies still available to load
const cachedReplies = useReplies({ comment: post, onlyIfCached: true });

// to show a preloaded reply without rerenders, validate manually
const { valid } = useValidateComment({ comment: post.replies.pages.best.comments[0] });
if (valid === false) {
  // don't show this reply, it's malicious
}
// won't cause any rerenders if true
```

#### Get a comment

```jsx
const comment = useComment({ commentCid, community: { name: communityAddress, publicKey: communityPublicKey } });
const { comments, refresh } = useComments({ commentCids: [commentCid1, commentCid2, commentCid3] });
await refresh();

// content
console.log(comment.content || comment.link || comment.title);

// comment.author.address should not be used directly, it needs to be verified asynchronously using useAuthorAddress
const { authorAddress, shortAuthorAddress } = useAuthorAddress({ comment });
// exception: when linking to an author profile page, /u/${comment.author.address}/c/${comment.cid} should be used, not useAuthorAddress({comment}).authorAddress

// use without affecting performance
const { comments } = useComments({ commentCids, onlyIfCached: true });

// disable background polling and refresh this list on demand
const frozenComments = useComments({ commentCids, autoUpdate: false });
await frozenComments.refresh();
```

#### Get author avatar

On an author page, load the [BSIP-14 profile](#legacy-nft-avatar-apis) by the author's signer key and read its suggested avatar URL:

```jsx
// comment is the verified comment, or undefined on a name-only author route.
const canFindProfile = comment?.pseudonymityMode === undefined;
// Only when canFindProfile is true, derive authorSignerKey from the comment's
// signature or resolve the author name through the author-name resolver.
const profile = useCommunity({
  community:
    canFindProfile && authorSignerKey ? { publicKey: authorSignerKey } : undefined,
});
// Top-level suggested can include optimistic edits; raw holds the verified record.
const suggested = profile.raw?.communityIpfs?.suggested;
const imageUrl = suggested?.uiType === "author" ? suggested.avatarUrl : undefined;
```

Keep discovery on demand and reuse a known cached profile for avatars in feeds. The legacy NFT recipe below is retained for existing clients of the [deprecated APIs](#legacy-nft-avatar-apis):

```jsx
const comment = useComment({ commentCid });

// get the nft avatar image url of the comment author
const { imageUrl, state, error, chainProvider, metadataUrl } = useAuthorAvatar({
  author: comment.author,
});

// result
if (state === "succeeded") {
  console.log("Succeeded getting avatar image URL", imageUrl);
}
if (state === "failed") {
  console.log("Failed getting avatar image URL", error.message);
}

// pending
if (state === "fetching-owner") {
  console.log("Fetching NFT owner address from chain provider", chainProvider.urls);
}
if (state === "fetching-uri") {
  console.log("Fetching NFT URI from chain provider URL", chainProvider.urls);
}
if (state === "fetching-metadata") {
  console.log("Fetching NFT URI from", metadataUrl);
}
```

#### Get author profile page

```jsx
// NOTE: you must have a comment cid from the author to load his profile page
// e.g. the page url would be /#/u/<authorAddress>/c/<commentCid>
const authorResult = useAuthor({ commentCid, authorAddress });
const { authorComments, lastCommentCid, hasMore, loadMore } = useAuthorComments({
  commentCid,
  authorAddress,
});

// result
if (authorResult.state === "succeeded") {
  console.log("Succeeded getting author", authorResult.author);
}
if (state === "failed") {
  console.log("Failed getting author", authorResult.error.message);
}

// listing the author comments with infinite scroll
import { Virtuoso } from "react-virtuoso";

<Virtuoso
  data={authorComments}
  itemContent={(index, comment) => <Comment index={index} comment={comment} />}
  useWindowScroll={true}
  components={{ Footer: hasMore ? () => <Loading /> : undefined }}
  endReached={loadMore}
  increaseViewportBy={{ bottom: 600, top: 600 }}
/>;

// it is recommended to always redirect the user to the last known comment cid
// in case they want to share the url with someone, the author's comments
// will load faster when using the last comment cid
import { useParams } from "react-router-dom";
const params = useParams();

useEffect(() => {
  if (lastCommentCid && params.comentCid !== lastCommentCid) {
    history.push(`/u/${params.authorAddress}/c/${lastCommentCid}`);
  }
}, [lastCommentCid]);

// search an author's comments
const createSearchFilter = (searchTerm) => ({
  filter: (comment) => comment.title?.includes(searchTerm) || comment.content?.includes(searchTerm),
  key: `includes-${searchTerm}`, // required key to cache the filter
});
const filter = createSearchFilter("bitcoin");
const { authorComments, lastCommentCid, hasMore, loadMore } = useAuthorComments({
  commentCid,
  authorAddress,
  filter,
});
```

#### Get a community

From 0.5.0, `.bso` lookups use the BSIP-13 registry and its resolver normalization. Use the current recorded name or the community public key in app state and routes. Community names are compared exactly, including case and suffix. A comment signed for `board.eth` does not belong to the `board.bso` feed, even if the names have used the same community key. For standalone reply pages, the exact comparison uses the name signed by the parent comment.

```jsx
const community = useCommunity({ community: { name: communityAddress, publicKey: communityPublicKey } });
const {
  syncState,
  hasCachedData,
  firstLoadFailed,
  lastFetchAttemptAt,
  lastSuccessfulFetchAt,
  lastRetriableError,
} = community;
const communityStats = useCommunityStats({
  community: { name: communityAddress, publicKey: communityPublicKey },
});
const { communities } = useCommunities({
  communities: [
    { name: communityAddress, publicKey: communityPublicKey },
    { name: communityAddress2, publicKey: communityPublicKey2 },
    { name: communityAddress3, publicKey: communityPublicKey3 },
  ],
});

// mounted communities keep following community IPNS updates, and stop
// updating 2 minutes after the last hook using them unmounts

// how each community of a multi-community feed is loading, at the index of its identifier
const { communityLoadStatuses } = useCommunities({ communities: feedCommunities });
const loadedCommunities = feedCommunities.filter(
  (_, index) => communityLoadStatuses[index].hasCachedData,
);
// no community has a record and every one failed to load non-retriably
const feedFailed =
  communityLoadStatuses.length > 0 &&
  communityLoadStatuses.every(({ state }) => state === "failed");
// the communities without a record whose load failed, terminally or while retrying, and why
const failedLoadErrors = communityLoadStatuses
  .filter(({ firstLoadFailed }) => firstLoadFailed)
  .map(({ error, lastRetriableError }) => error || lastRetriableError);

// load communities once, e.g. to read their roles, without keeping them updating
const { communities: loadedOnceCommunities } = useCommunities({
  communities: [{ name: communityAddress, publicKey: communityPublicKey }],
  autoUpdate: false,
});

// use without affecting performance
const { communities: cachedCommunities } = useCommunities({
  communities: [
    { name: communityAddress, publicKey: communityPublicKey },
    { name: communityAddress2, publicKey: communityPublicKey2 },
    { name: communityAddress3, publicKey: communityPublicKey3 },
  ],
  onlyIfCached: true,
});

// community.posts are not validated, to show posts
const { feed, hasMore, loadMore } = useFeed({
  communities: [{ name: communityAddress, publicKey: communityPublicKey }],
});

// to show a preloaded post without rerenders, validate manually
const { valid } = useValidateComment({ comment: community.posts.pages.topAll.comments[0] });
if (valid === false) {
  // don't show this post, it's malicious
}
// won't cause any rerenders if true
```

#### Create a post or comment using callbacks

```jsx
// abandonPublish abandons the publication of this challenge, even if publishComment() was called again since
const onChallenge = async (challenge, comment, abandonPublish) => {
  let challengeAnswers
  try {
    // ask the user to complete the challenges in a modal window. challenge.challenges is keyed by
    // challenge index, e.g. {"0": {challenge, type}, "2": {...}}: answer with the same keys,
    // e.g. {"0": "4", "2": "blue"}
    challengeAnswers = await getChallengeAnswersFromUser(challenge.challenges)
  }
  catch (e) {
    // the modal rejects when the user declines
    await abandonPublish()
    return
  }
  if (challengeAnswers) {
    await comment.publishChallengeAnswers(challengeAnswers)
  }
}

const onChallengeVerification = (challengeVerification, comment, info) => {
  if (info?.isRetrying) return // wait for the next challenge or verification
  // A failed verification with a reason or nonempty challengeErrors is terminal.
  // Other failures retry automatically only if a challenge was received.
  // Call abandonPublish() when the user cancels the challenge flow.
  if (challengeVerification.challengeSuccess === true) {
    console.log('challenge success', {publishedCid: challengeVerification.commentUpdate?.cid})
  }
  else if (challengeVerification.challengeSuccess === false) {
    console.error('challenge failed', {reason: challengeVerification.reason, challengeErrors: challengeVerification.challengeErrors})
  }
}

// info.final is false for an error pkc-js recovers from: the comment keeps publishing
const onError = (error, comment, info) => {
  console.error(error)
  if (info.final) alert(`Publishing failed: ${error.message}`)
}

const onPendingComment = (accountCommentIndex, pendingComment) => {
  // render or navigate to the pending comment immediately, before local persistence finishes
  // this runs again with the corrected index if another local deletion shifts the comment while saving
  history.push(`/profile/c/${accountCommentIndex}`, {pendingComment})
}

const publishCommentOptions = {
  content: 'hello',
  title: 'hello',
  communityAddress: '12D3KooW...',
  // partial author overrides keep the active account's author identity
  author: {displayName: 'Alice'},
  onPendingComment,
  onChallenge,
  onChallengeVerification,
  onError
}

const {index, state, publishComment, abandonPublish} = usePublishComment(publishCommentOptions)

// create post
await publishComment()
// pending comment index
console.log(index)
// pending comment state
console.log(state)

// onPendingComment is called as soon as the provisional comment and index exist,
// and again with a corrected index if another local deletion shifts it while saving.
// Use it to immediately redirect the user to a page displaying the comment
// with a "pending" label. The index result is also defined after the pending
// comment has been stored locally.
if (index !== undefined) {
  // on the "pending" comment page, you can get the pending comment by doing
  // const accountComment = useAccountComment({commentIndex: index})
  // after accountComment.cid gets defined, it means the comment was published successfully
  // it is recommended to immediately redirect to `/p/${accountComment.communityAddress}/c/${useAccountComment.cid}`
}

// if the user closes the challenge modal and wants to cancel publishing:
await abandonPublish()
// the pending local account comment is removed from accountComments
// this works even if called immediately from onChallenge before publishComment() resolves

// reply to a post or comment
const publishReplyOptions = {
  content: 'hello',
  parentCid: 'Qm...', // the cid of the comment to reply to
  communityAddress: '12D3KooW...',
  onChallenge,
  onChallengeVerification,
  onError
}
const {publishComment} = usePublishComment(publishReplyOptions)
await publishComment()

// when displaying replies, it is recommended to include the user's pending replies
// See "Get replies to a post (nested or flat)" below for both layouts.
```

#### Create a post or comment using hooks

```jsx
const publishCommentOptions = {
  content: "hello",
  title: "hello",
  communityAddress: "12D3KooW...",
};

const {
  index,
  state,
  publishComment,
  challenge,
  challengeVerification,
  isRetrying,
  publishChallengeAnswers,
  abandonPublish,
  error,
} = usePublishComment(publishCommentOptions);

if (isRetrying) {
  // show a retry indicator while waiting for the next challenge or verification
} else if (challenge) {
  // display Object.entries(challenge.challenges) sorted by numeric key, then call
  // publishChallengeAnswers({[challengeIndex]: answer}) with one key per entry
}

if (challengeVerification && !isRetrying) {
  // display challengeVerification.challengeSuccess to user
  // on success, redirect once challengeVerification.commentUpdate?.cid is defined
}

if (error) {
  // display error to user
}

// if the user closes your challenge modal:
if (challenge && challengeModalClosedByUser) {
  await abandonPublish();
}

// after publishComment is called, the account comment index gets defined
// it is recommended to immediately redirect the user to a page displaying
// the user's comment with a "pending" label
if (index !== undefined) {
  history.push(`/profile/c/${index}`);
  // on the "pending" comment page, you can get the pending comment by doing
  // const accountComment = useAccountComment({commentIndex: index})
  // after accountComment.cid gets defined, it means the comment was published successfully
  // it is recommended to immediately redirect to `/p/${accountComment.communityAddress}/c/${useAccountComment.cid}`
}

// create post
await publishComment();
```

#### Create a post or comment anonymously (without account.signer or account.author)

```jsx
const account = useAccount();
const signer = await account.pkc.createSigner();

const publishCommentOptions = {
  content: "hello",
  title: "hello",
  communityAddress: "12D3KooW...",
  // use a newly generated author address (optional)
  signer,
  // use a different display name (optional)
  author: {
    displayName: "Esteban",
    address: signer.address,
  },
};

const { publishComment } = usePublishComment(publishCommentOptions);
await publishComment();
```

A publication signed by another signer doesn't carry the account's `author.wallets`: their proofs name the account's signing key, and pkc-js refuses to publish them under another one. To publish a wallet with it, pass `author.wallets` signed for that signer's address.

#### Recover a publication after a timeout

When a challenge request reached pubsub and the community did not answer in time, the publish hook reports `unconfirmed`. It replays the original signed comment, vote, edit or moderation once, including its challenge-request data. The replay can prompt for a challenge. A successful verification saves the returned CID. A second timeout is final. If a replay receives an explicit duplicate response, the hook reports success with `alreadyPublished: true` and the original `duplicateEvidence`. A comment can therefore be accepted before its CID is known. The timeout replay preserves the original timestamp and signature and skips `onBeforeRepublish`.

#### Approve a prepared comment

Use `validatePreparedComment` when a user has approved specific filtered values or you have signed a proof over them. Keep passing the original input to the hook. Compare against a separate snapshot of the values the user approved. For example, to check a board key, a link and the ordered gallery URLs, use the following check.

```jsx
const { publishComment } = usePublishComment({
  ...originalOptions,
  validatePreparedComment(prepared, communityPublicKey) {
    const urls = (prepared.gallery ?? []).map((item) => item.url);
    return (
      communityPublicKey === expectedKey &&
      prepared.link === expectedLink &&
      urls.length === expectedUrls.length &&
      urls.every((url, i) => url === expectedUrls[i])
    );
  },
});
```

The callback receives a copy of the filtered options and the public key, if available, from the community record used for filtering. This checks the local preparation only. It excludes the signer, challenge request, locally inferred thread ID and later link preview metadata. For a proof, check every field it covers, including the timestamp and author display name. Reject a missing key if the proof requires one.

Return `true` or a promise resolving to `true` to proceed. Return `false` or throw to veto. Do not await `abandonPublish()` inside the check because cancellation can wait for preparation to finish. A veto reports a final error through `onError` before PKC creation or a new history entry. A manual retry leaves the failed draft unclaimed.

Automatic challenge retries run the check again, even for a timestamp-only change. A veto ends the pending attempt as failed. When [re-signing](#re-sign-a-comment-before-an-automatic-republish), return a new `validatePreparedComment` alongside the new proof in `onBeforeRepublish`, or the previous check still applies. Replaying an already signed request after a timeout uses the same approved publication.

#### Retry a failed comment

Use `retryFailedComment` after the user chooses to retry a failed post or reply. Keep the row returned by `useAccountComment` or `useAccountComments` and supply the original publish options, including any alternate signer and refreshed proofs. For a simple text post with the account’s usual signer:

```jsx
function RetryPost({ failed, onError, onChallenge }) {
  const { retryFailedComment } = usePublishComment({
    communityAddress: failed.communityAddress,
    content: failed.content,
    onError,
    onChallenge,
  });
  if (failed.state !== "failed" || !failed.publishAttemptId) return null;
  return <button onClick={() => retryFailedComment(failed)}>Retry</button>;
}
```

The hook pins the original account and looks up the local `publishAttemptId`. Supplying `accountName` requires it to identify that account when the call starts. A retry can claim only a stored, stopped and failed row without a CID. Expiry alone can look failed in the UI and does not qualify. A different signer, changed post body, stale attempt, unavailable account or failed claim reaches `onError` without dispatch. Shared browser storage requires Web Locks. Legacy failed rows receive IDs on load where supported.

For replies, keep the same `parentCid`. Supply `postCid` only if the original publish options included it. A thread link inferred from a cached parent stays local, even when that parent is no longer loaded.

A successful claim replaces the row in place with a fresh attempt before dispatch. Do not also call `deleteComment` or `publishComment`. For retries, `onPendingComment` runs after the claim. The promise and callbacks follow the ordinary publish lifecycle. The index is local to the current view and can change on reload after another tab deletes an earlier row. Never persist it as a retry identity.

When you abandon a retry before dispatch or leave a received challenge unanswered, the draft becomes retryable once the cancellation is saved. If no challenge has arrived or answer submission has started, abandoning or timing out leaves the draft unconfirmed and does not automatically replay it.

Until a retryable cancellation is saved, the account hooks keep the draft pending with `publishingState` set to `"cancellation-pending"`. Earlier recoverable errors remain available. If saving the cancellation fails, the hook retries the local write once. A second failure reaches `onError` with `final: true` and the latest hook result’s `error`. To try saving again, retain and call the same challenge’s abandon callback, or use `abandonPublish()` while this is still the latest request. Neither path resends the comment.

A crash or a failed final write can leave a pending row on disk. Reload never sends it. Check for acceptance before making another post. This protects one local history across cooperating tabs. It cannot establish peer delivery or deduplicate older backups, synced copies or older clients.

#### Show an automatic challenge retry

`usePublishComment`, `usePublishVote`, `usePublishCommentEdit`, `usePublishCommentModeration` and `usePublishCommunityEdit` expose `isRetrying`. Check the third argument of `onChallengeVerification(verification, publication, info)` for the same decision immediately, before React renders. The first two arguments and the hook's `state` and `challengeVerification` retain their usual meaning. Code that collects callback arguments with `...args` now receives the extra argument.

`isRetrying` starts false. It becomes true when the hooks automatically republish after a failed verification following a challenge. A reason, nonempty `challengeErrors` or a rejection without a challenge prevents this retry. The next challenge clears the flag and the previous verification. A new verification reports its own decision. A final error, confirmation, abandonment or new submission also clears the flag. Recoverable errors leave it unchanged. Calling `retryFailedComment` or replaying a request after a timeout does not by itself set the flag.

#### Re-sign a comment before an automatic republish

After a wrong challenge answer, the comment is republished automatically with `timestamp` set to the current time, which is the same as the last timestamp if the republish happens within the same second. A client that signs over its publish options, such as a proof in `author.displayName`, re-signs them in `onBeforeRepublish`.

```jsx
const timestamp = Math.floor(Date.now() / 1000);
const publishCommentOptions = {
  content: "hello",
  communityAddress: "12D3KooW...",
  timestamp,
  author: { displayName: await signDisplayName({ content: "hello", timestamp }) },
  onChallenge,
  onChallengeVerification,
  onError,
  // receives the options about to be republished, without callbacks and with timestamp set to the
  // current time, and resolves to the options to publish instead
  onBeforeRepublish: async (options) => ({
    ...options,
    author: { ...options.author, displayName: await signDisplayName(options) },
  }),
};

const { publishComment } = usePublishComment(publishCommentOptions);
await publishComment();
// the returned options go through the same validation and wordfilters as the first publish.
// if onBeforeRepublish rejects, nothing is republished: the pending comment ends as failed
// and the error is reported through onError
```

#### Create a vote

```jsx
const commentCid = "QmZVYzLChjKrYDVty6e5JokKffGDZivmEJz9318EYfp2ui";
const publishVoteOptions = {
  commentCid,
  vote: 1,
  communityAddress: "news.bso",
  onChallenge,
  onChallengeVerification,
  onError,
};
const { state, error, publishVote, abandonPublish } = usePublishVote(publishVoteOptions);

await publishVote();
console.log(state);
console.log(error);

// if the user closes the challenge modal and wants to cancel voting:
await abandonPublish();
// the vote publication is stopped and the account vote goes back to what it was
// before publishVote(), so the optimistic vote does not survive a cancelled challenge
// the account vote also goes back when the community rejects the vote or publishing it fails
// if the comment had no account vote before, it goes back to vote 0, not undefined

// display the user's vote
const { vote } = useAccountVote({ commentCid });

if (vote === 1) console.log("user voted 1");
if (vote === -1) console.log("user voted -1");
if (vote === 0) console.log("user voted 0");
if (vote === undefined) console.log(`user didn't vote yet`);
```

`useComment`, `useComments`, `useReplies`, and `useFeed` apply the selected account's pending vote
to `upvoteCount` and `downvoteCount` immediately, so a score updates the same way whether the vote
was cast from a feed or from a comment page. The optimistic adjustment is replaced by the next
canonical comment update.

#### Create a comment edit

```jsx
const publishCommentEditOptions = {
  commentCid: "QmZVYzLChjKrYDVty6e5JokKffGDZivmEJz9318EYfp2ui",
  content: "edited content",
  communityAddress: "news.bso",
  onChallenge,
  onChallengeVerification,
  onError,
};
const { state, error, publishCommentEdit } = usePublishCommentEdit(publishCommentEditOptions);

await publishCommentEdit();
console.log(state);
console.log(error);

// view the status of a comment edit instantly
let comment = useComment({ commentCid: publishCommentEditOptions.commentCid });
const { state: editedCommentState, editedComment } = useEditedComment({ comment });

// if the comment has a succeeded, failed or pending edit, use the edited comment
if (editedComment) {
  comment = editedComment;
}

let editLabel;
if (editedCommentState === "succeeded") {
  editLabel = { text: "EDITED", color: "green" };
}
if (editedCommentState === "pending") {
  editLabel = { text: "PENDING EDIT", color: "orange" };
}
if (editedCommentState === "failed") {
  editLabel = { text: "FAILED EDIT", color: "red" };
}
```

#### Create a comment moderation

```jsx
const publishCommentModerationOptions = {
  commentCid: "QmZVYzLChjKrYDVty6e5JokKffGDZivmEJz9318EYfp2ui",
  communityAddress: "news.bso",
  commentModeration: { locked: true },
  onChallenge,
  onChallengeVerification,
  onError,
};
const { state, error, publishCommentModeration } = usePublishCommentModeration(
  publishCommentModerationOptions,
);

await publishCommentModeration();
console.log(state);
console.log(error);

// view the status of a comment moderation instantly
let comment = useComment({ commentCid: publishCommentModerationOptions.commentCid });
const { state: editedCommentState, editedComment } = useEditedComment({ comment });

// if the comment has a succeeded, failed or pending edit, use the edited comment
if (editedComment) {
  comment = editedComment;
}

let editLabel;
if (editedCommentState === "succeeded") {
  editLabel = { text: "EDITED", color: "green" };
}
if (editedCommentState === "pending") {
  editLabel = { text: "PENDING EDIT", color: "orange" };
}
if (editedCommentState === "failed") {
  editLabel = { text: "FAILED EDIT", color: "red" };
}
```

#### Delete a comment

You can remove comments from your local account database (local JSON export / IndexedDB state) in two ways.
This only removes local account history entries; it does not delete already-published network comments.

**1. Abandon a pending publish** — if you just published and want to cancel before it propagates:

```jsx
const { publishComment, abandonPublish } = usePublishComment(publishCommentOptions);

await publishComment();
// User changes mind — abandon the pending comment
await abandonPublish();
// Hook state returns to ready; the comment is removed from accountComments
```

**2. Delete by index or CID** — remove any of your comments (pending or published):

```jsx
import { deleteComment, useAccountComments } from "@bitsocial/bitsocial-react-hooks";

// By account comment index (from usePublishComment or useAccountComment)
const { index, publishComment } = usePublishComment(publishCommentOptions);
await publishComment();
await deleteComment(index);

// By comment CID (from useAccountComments or useAccountComment)
const { accountComments } = useAccountComments();
const accountComment = accountComments[0];
await deleteComment(accountComment.cid);
```

> **Note:** `accountComment.index` can change after deletions. If you delete a comment, indices of comments after it may shift. Prefer using `commentCid` when you need a stable identifier, or re-fetch `accountComments` after deletions.

**Common cleanup pattern (remove failed UI clutter):**

```jsx
import { deleteComment, useAccountComments } from "@bitsocial/bitsocial-react-hooks";

const { accountComments } = useAccountComments();
const failedComments = accountComments.filter((comment) => comment.state === "failed");

for (const failedComment of failedComments) {
  // failed pending comments may not have a cid yet, so fallback to index
  await deleteComment(failedComment.cid || failedComment.index);
}
```

#### Subscribe to a community

```jsx
let communityAddress = "news.bso";
communityAddress = "12D3KooWANwdyPERMQaCgiMnTT1t3Lr4XLFbK1z4ptFVhW2ozg1z";
communityAddress = "tech.bso";
const { subscribed, subscribe, unsubscribe } = useSubscribe({ communityAddress });
await subscribe();
console.log(subscribed); // true

// view subscriptions
const account = useAccount();
console.log(account.subscriptions); // ['news.bso', '12D3KooWANwdyPERMQaCgiMnTT1t3Lr4XLFbK1z4ptFVhW2ozg1z', 'tech.bso']

// unsubscribe
await unsubscribe();

// get a feed of subscriptions
const communities = account.subscriptions.map((communityAddress) => ({ name: communityAddress }));
const { feed, hasMore, loadMore } = useFeed({
  communities,
  sortType: "topAll",
});
console.log(feed);
```

#### Get feed

```jsx
import {Virtuoso} from 'react-virtuoso'
const topAllCommunities = [
  {name: 'memes.bso', publicKey: '12D3KooWMemes...'},
  {publicKey: '12D3KooWNews...'},
  {publicKey: '12D3KooWTech...'},
]
const {feed, hasMore, loadMore} = useFeed({communities: topAllCommunities, sortType: 'topAll'})

<Virtuoso
  data={feed}
  itemContent={(index, post) => <Post index={index} post={post}/>}
  useWindowScroll={true}
  components={{Footer: hasMore ? () => <Loading/> : undefined}}
  endReached={loadMore}
  increaseViewportBy={{bottom: 600, top: 600}}
/>

// you probably will want to buffer some feeds in the background so they are already loaded
// when you need them
useBufferedFeeds({
  feedsOptions: [
    {communities: [{name: 'news.bso'}, {name: 'crypto.bso'}], sortType: 'new'},
    {communities: [{name: 'memes.bso', publicKey: '12D3KooWMemes...'}], sortType: 'topWeek'},
    {communities: [{publicKey: '12D3KooW...'}, {publicKey: '12D3KooW...'}, {publicKey: '12D3KooW...'}, {publicKey: '12D3KooW...'}], sortType: 'hot'}
  ]
})

// search a feed
const createSearchFilter = (searchTerm) => ({
  filter: (comment) => comment.title?.includes(searchTerm) || comment.content?.includes(searchTerm),
  key: `includes-${searchTerm}` // required key to cache the filter
})
const searchFilter = createSearchFilter('bitcoin')
const searchedCommunities = communityAddresses.map((communityAddress) => ({ name: communityAddress }))
const {feed, hasMore, loadMore} = useFeed({communities: searchedCommunities, filter: searchFilter})

// image only feed
const imageOnlyFilter = {
  filter: (comment) => getCommentLinkMediaType(comment?.link) === 'image',
  key: 'image-only' // required key to cache the filter
}
const {feed, hasMore, loadMore} = useFeed({
  communities: searchedCommunities,
  filter: imageOnlyFilter,
})

// Offer a wider window when a quiet day has older posts.
const day = 86400
const {feed, timeWindowCounts, expandTimeWindow} = useFeed({
  communities: [{name: 'news.bso'}],
  sortType: 'active',
  newerThan: day,
  timeWindows: [7 * day],
})

const week = timeWindowCounts?.[0]
if (!feed.length && week?.postCount) {
  const label = week.complete ? 'posts' : 'posts so far'
  return <button onClick={() => expandTimeWindow(week.newerThan)}>
    Last week ({week.postCount} {label} in {week.communityCount} communities)
  </button>
}
```

#### Get mod queue (pending approval)

```jsx
import {Virtuoso} from 'react-virtuoso'
const {feed, hasMore, loadMore} = useFeed({
  communities: [{name: 'memes.bso'}, {publicKey: '12D3KooW...'}, {publicKey: '12D3KooW...'}],
  modQueue: ['pendingApproval']
})

<Virtuoso
  data={feed}
  itemContent={(index, post) => <Post index={index} post={post}/>}
  useWindowScroll={true}
  components={{Footer: hasMore ? () => <Loading/> : undefined}}
  endReached={loadMore}
  increaseViewportBy={{bottom: 600, top: 600}}
/>
```

Comments automatically drop out of this feed once they are no longer returned by the pending-approval mod-queue pages.

#### Approve a pending approval comment

```jsx
const publishCommentModerationOptions = {
  commentCid: "QmZVYzLChjKrYDVty6e5JokKffGDZivmEJz9318EYfp2ui",
  communityAddress: "news.bso",
  commentModeration: { approved: true },
  onChallenge,
  onChallengeVerification,
  onError,
};
const { state, error, publishCommentModeration } = usePublishCommentModeration(
  publishCommentModerationOptions,
);

await publishCommentModeration();
console.log(state);
console.log(error);
```

#### Edit an account

```jsx
import {useAccount, setAccount, useResolvedAuthorAddress} from '@bitsocial/bitsocial-react-hooks'
const account = useAccount() // or useAccount({ accountName: 'Account KoXpxTwfnjA5' }) to use an account by name

// `account.author.wallets` only auto-generates an `eth` wallet by default, derived from the account's
// key, with a BSIP-22 proof over the key address (account.signer.address), so it stays valid when
// author.address changes to a name. When accounts load, including the reload setAccount does after
// saving, an eth wallet whose proof is invalid (e.g. signed before BSIP-22) is replaced by the
// built-in wallet, freshly signed, so publishing keeps working; a wallet the user signed elsewhere
// (e.g. 5chan Pass) has to be signed again to get it back. A proof dated ahead of the device's clock
// is kept. The repair is best effort: if it fails (a malformed key, or the proof code failing to
// load), the wallet stays as it is and publishing can fail until a later load repairs it.
// Validate a wallet with validateEthWallet before saving it.
// `account.chainProviders` is the canonical chain config for wallets, NFT lookups, and other chain reads.
// Defaults use multiple explicit Ethereum RPCs for `.bso` author-name resolution.
// Web defaults run a browser libp2p client and use multiple HTTP routers to discover peers.
// IPFS gateways and HTTP pubsub providers remain available as explicit account or app overrides.
// `account.nameResolversChainProviders` optionally overrides only the RPCs used for that resolution.
console.log(account.author.wallets.eth)

const ethResolverRpcUrls = [
  'https://ethereum-rpc.publicnode.com',
  'https://eth.drpc.org',
  'https://ethereum.publicnode.com',
  'https://rpc.mevblocker.io',
  'https://1rpc.io/eth',
  'https://eth-pokt.nodies.app',
]

const httpRoutersOptions = [
  'https://peers.pleb.bot',
  'https://routing.lol',
  'https://routerofbitsocial.xyz',
  'https://bsotracker.online',
]

const author: {...account.author, displayName: 'John'}
const editedAccount = {
  ...account,
  author,
  chainProviders: {
    ...account.chainProviders,
    eth: { urls: [...ethResolverRpcUrls, 'ethers.js'], chainId: 1 },
  },
  pkcOptions: {
    ...account.pkcOptions,
    httpRoutersOptions,
  },
  nameResolversChainProviders: {
    eth: { urls: ethResolverRpcUrls, chainId: 1 },
  },
}

await setAccount(editedAccount)

// A named account has author.name and author.publicKey. Its display address is name || publicKey.
// setAccount validates a changed name. A spelling error carries ERR_AUTHOR_NAME_NOT_NORMALIZED
// and may include error.details.normalizedName. Display that suggestion for the user to enter.
// check if the user has set their .bso author name properly, use {cache: false} or it won't update
const author = {...account.author, address: 'username.bso'}
// authorAddress should equal to account.signer.address
const {resolvedAddress, state, error, chainProvider, nameResolver} = useResolvedAuthorAddress({author, cache: false})

// result
if (state === 'succeeded') {
  console.log('Succeeded resolving address', resolvedAddress)
}
if (state === 'failed') {
  console.log('Failed resolving address', error.message)
}

// pending, only until the name has a result: later polls with {cache: false} keep the last result
if (state === 'resolving' && nameResolver) {
  console.log(`Resolving ${nameResolver.nameSystem} address from ${nameResolver.providerLabel}`)
  console.log('Matching chain provider URLs', chainProvider?.urls)
}
```

**Migrating to 0.4.0.** Communities on pkc-js 0.0.155 or later reject a publication carrying an `author.wallets` proof that doesn't follow [BSIP-22](https://github.com/bitsocialnet/BSIPs/blob/master/BSIPS/bsip-22.md), and 0.4.0 signs and checks proofs that way. `validateEthWallet(wallet, authorPublicKey)` now takes the key address of the account's signing key (`account.signer.address`, `12D3KooW...`) instead of `author.address`, and rejects a proof in the old format. To sign an external wallet in, have it sign `getWalletMessageToSign(account.signer.address, walletAddress, timestamp)`, imported from `@bitsocial/bitsocial-react-hooks/author-wallet-proof`. When accounts load, an `eth` wallet whose proof is invalid is replaced by the built-in wallet, so a user signed in to an external wallet in the old format is signed out of it and signs again.

From 0.4.3, which runs pkc-js 0.0.163, a publish whose `author.wallets` has an entry BSIP-22 finds invalid also fails on the device, before anything is sent: `publish()` rejects with the code `ERR_AUTHOR_WALLET_PROOF_IS_INVALID`, so `onError` gets it as a final error and the publish ends `failed`. Only the `eth` entry is repaired when accounts load; sign any other wallet an account publishes, under any other key, with `getWalletMessageToSign`.

#### Delete account

> Note: deleting account is unrecoverable, warn the user to export/backup his account before deleting

```jsx
import { deleteAccount } from "@bitsocial/bitsocial-react-hooks";

// delete active account
await deleteAccount();

// delete account by name
await deleteAccount("Account KoXpxTwfnjA5");
```

#### Get your own comments and votes

```jsx
// all my own comments
const { accountComments } = useAccountComments();
for (const accountComment of accountComments) {
  // it is recommended to show a label in the UI if accountComment.state is 'pending' or 'failed'
  console.log("comment", accountComment.index, "is status", accountComment.state);
}
// `state` becomes `failed` as soon as a pending local publish records terminal failure (`publishingState === "failed"` and `state === "stopped"`) or a final publish error, instead of waiting for the 20-minute fallback. An error pkc-js recovers from is in the comment's `error` and `errors` but leaves it `pending` (see "Final and recoverable publish errors" under Actions Hooks).
// local account comments returned by useAccountComment and useAccountComments include the account author's address and shortAddress when an older cached account comment is missing author identity fields.
// comments published in a pseudonymous community (comment.pseudonymityMode is set) keep their community-assigned author instead, because the account identity was never published.
// a pending reply published without `postCid` gets it from its parent when the parent is already loaded (the parent's `postCid`, or the parent's `cid` when the parent is a post), so it can link to its thread before it has a cid; it stays undefined when the parent isn't loaded. This is local metadata: the published reply contains only the `postCid` passed to `publishComment`.
// note: accountComment.index can change after deletions; prefer commentCid for stable identifiers

// all my own votes
const { accountVotes } = useAccountVotes();
// account votes and account edits (useAccountVotes, useAccountVote, useAccountEdits and their filters) include `shortCommunityAddress` next to `communityAddress`, also for history stored by earlier versions. It is derived when read, not stored or exported. They are stored without their author, so they have no `author.shortAddress`.

// my own comments in memes.bso
const communityAddress = "memes.bso";
const myCommentsInMemesEth = useAccountComments({ communityAddress });

// my own posts in memes.bso
const filter = useCallback(
  (comment) => comment.communityAddress === communityAddress && !comment.parentCid,
  [communityAddress],
);
const myPostsInMemesEth = useAccountComments({ filter });

// my own replies in a post with cid 'Qm...'
const postCid = "Qm...";
const filter = useCallback((comment) => comment.postCid === postCid, [postCid]);
const myCommentsInSomePost = useAccountComments({ filter });

// my own replies to a comment with cid 'Qm...'
const parentCommentCid = "Qm...";
const myRepliesToSomeComment = useAccountComments({ parentCid: parentCommentCid });

// recent own comments in memes.bso, newest first, one page at a time
const recentMyCommentsInMemesEth = useAccountComments({
  communityAddress,
  newerThan: 60 * 60 * 24 * 30,
  sortType: "new",
  page: 0,
  pageSize: 20,
});

// get one own comment directly by cid
const accountComment = useAccountComment({ commentCid: "Qm..." });

// get a specific set of own comments by account comment index
const replacementReplies = useAccountComments({ commentIndices: [5, 7, 9] });

// voted profile tab helpers
const recentUpvotes = useAccountVotes({
  vote: 1,
  newerThan: 60 * 60 * 24 * 30,
  sortType: "new",
  page: 0,
  pageSize: 20,
});

// know if you upvoted a comment already with cid 'Qm...'
const { vote } = useAccountVote({ commentCid: "Qm..." });
console.log(vote); // 1, -1 or 0

// my own pending posts in a feed
const { feed } = useFeed({
  communities: [{ name: communityAddress }],
  accountComments: { newerThan: Infinity, append: false },
});

// my own pending replies in a replies feed
const { replies } = useReplies({
  comment: post,
  accountComments: { newerThan: Infinity, append: false },
});

// only add my 3 newest posts, and my 3 newest replies to that comment. limit counts the
// account comments that match (community or parent comment, accountComments.newerThan),
// newest first by timestamp, including the ones the feed already loaded from the network
// (those are never added twice). Omit limit to add them all, a new account comment over
// the limit replaces the oldest added one. Only the added account comments are limited,
// never the posts and replies loaded from the network
const { feed: feedWithLimit } = useFeed({
  communities: [{ name: communityAddress }],
  accountComments: { newerThan: Infinity, limit: 3 },
});
const { replies: repliesWithLimit } = useReplies({
  comment: post,
  accountComments: { newerThan: Infinity, limit: 3 },
});

// pending local account comments are reconciled with their approved network version
// so the same post or reply is not shown twice after moderation approval
// published account replies stay visible and are deduplicated by cid while
// canonical replies propagate; explicitly purged replies are hidden after an
// exhausted canonical feed refreshes past their timestamp
```

#### Determine if a comment is your own

```jsx
const comment = useComment({ commentCid });
const isMyOwnComment = useIsAccountComment({ comment });
```

#### Get account notifications

`useNotifications` returns the account's notifications (newest first) along with read/unread and local removal actions. Each notification has a `type`: `reply` is a reply to one of the account's comments (the notification is the reply comment). `commentApproved` and `commentDisapproved` mean mods reviewed one of the account's comments that was pending approval, and `commentRemoved` means mods removed one; these have the account's comment in `comment`, its `cid`, `postCid`, `parentCid` and `communityAddress`, the mod's `reason` if any, and the `timestamp` of the comment update that showed it. A comment disapproved with only `approved: false` and no other moderation field is purged by the community, so its author never receives a disapproval. Call `markAsRead()` with no argument to mark every unread notification as read, or pass a notification object to `markAsRead`, `markAsUnread`, or `deleteNotification` to act on one notification. A reply notification can also be passed as its `cid`; a moderation notification must be passed as the object, because its `cid` is the account's own comment. `deleteNotification` and `deleteAllNotifications` only remove notifications locally from the account's inbox and persist durable per-account deletion markers outside the bounded reply cache so deleted notifications stay hidden across reloads, LRU rotations, and comment refreshes; they never delete protocol comments. A deleted moderation notification hides only that one: a later one of the same type for the same comment, such as a second removal after a restore, is shown.

```jsx
const {
  notifications,
  markAsRead,
  markAsUnread,
  deleteNotification,
  deleteAllNotifications,
} = useNotifications();
for (const notification of notifications) {
  if (notification.type === "reply") {
    console.log(notification.content);
  } else {
    // "commentApproved", "commentDisapproved" or "commentRemoved"
    console.log(notification.type, notification.comment.title, notification.reason);
  }
}

// mark one notification as read or unread, or delete it locally (accepts a notification object, or a reply's cid)
if (notifications[0]) {
  await markAsRead(notifications[0]);
  await markAsUnread(notifications[0]);
  await deleteNotification(notifications[0]);
}

// mark all unread notifications as read or clear all notifications locally from the inbox
await markAsRead();
await deleteAllNotifications();

const johnsNotifications = useNotifications({ accountName: "John" });
for (const notification of johnsNotifications.notifications) {
  console.log(notification);
}
await johnsNotifications.markAsRead();

// get the unread notification counts for all accounts
const { accounts } = useAccounts();
const accountsUnreadNotificationsCounts = accounts?.map(
  (account) => account.unreadNotificationCount,
);
```

#### Block an address (author, community or multisub)

```jsx
const address: 'community-address.bso' // or 'author-address.bso' or '12D3KooW...'
const {blocked, unblock, block} = useBlock({address})

if (blocked) {
  console.log(`'${address}' is blocked`)
}
else {
  console.log(`'${address}' is not blocked`)
}

// to block
block()

// to unblock
unblock()
```

#### Block a cid (hide a comment)

```jsx
const { blocked, unblock, block } = useBlock({ cid: "Qm..." });

if (blocked) {
  console.log(`'${cid}' is blocked`);
} else {
  console.log(`'${cid}' is not blocked`);
}

// to block
block();

// to unblock
unblock();
```

Feeds leave out the posts whose cid the account blocked. Use `includeBlockedCids` to keep them in a feed, for example to count the hidden posts or to offer an "unhide all" view:

```jsx
const account = useAccount();
const { feed } = useFeed({
  communities: [{ name: communityAddress }],
  includeBlockedCids: true,
});
const hiddenPosts = feed.filter((post) => account.blockedCids[post.cid]);
```

`includeBlockedCids` only opts out of the blocked cids: posts from blocked communities and blocked authors (`useBlock({address})`) and posts rejected by `filter` are still left out. It is a `useFeed` option; `useReplies` and `useBufferedFeeds` do not have it (replies are not filtered by blocked cids).

#### Save a comment

Saved comments are kept in the account's `savedComments` list and are included when the account is exported.

```jsx
const { saved, saveComment, unsaveComment } = useSaveComment({ commentCid: "Qm..." });

if (saved) {
  await unsaveComment();
} else {
  await saveComment();
}
```

#### (Desktop only) Create a community

```jsx
const createCommunityOptions = { title: "My community title" };
const { createCommunity, error } = useCreateCommunity(createCommunityOptions);

// resolves to the community even if the component has unmounted, or to undefined if it failed (see `error`)
const community = await createCommunity();

if (community) {
  // a community publishes nothing until it is started
  await community.start();
  // it is recommended to redirect to `p/${community.address}` after creation
  history.push(`/p/${community.address}`);
}

// after the community is created, fetch it using
const { accountCommunities } = useAccountCommunities();
const accountCommunityAddresses = Object.keys(accountCommunities);
const communities = useCommunities({
  communities: accountCommunityAddresses.map((communityAddress) => ({ name: communityAddress })),
});
// or
const _community = useCommunity({ community: { name: community.address } });
```

#### (Desktop only) Export communities

```jsx
// Export one community.
const { communityExports, exportCommunity, state, error } = useExportCommunity({
  communityAddress: "your-community-address.bso",
});
await exportCommunity();

// Show a link once the export has finished: a browser may block a window opened after a long wait.
// A node reached over RPC deletes the file after one download.
{communityExports[0] && <a href={communityExports[0].url}>Download</a>}

// Export several communities at the same time.
const exportMany = useExportCommunity({
  communityAddresses: ["community-1.bso", "community-2.bso"],
});
await exportMany.exportCommunity();

// Export every community listed by the active account's pkc client.
const exportAll = useExportCommunity();
await exportAll.exportCommunity();

if (state === "succeeded") {
  console.log("finished exports", communityExports);
}
if (state === "failed") {
  console.log("failed to export", error.message);
}
```

#### (Desktop only) List the communities you created

```jsx
const { accountCommunities } = useAccountCommunities();
const ownerCommunityAddresses = Object.keys(accountCommunities).filter(
  (communityAddress) => accountCommunities[communityAddress].role?.role === "owner",
);
const communities = useCommunities({
  communities: ownerCommunityAddresses.map((communityAddress) => ({ name: communityAddress })),
});
```

#### (Desktop only) Edit your community settings

If the account's pkc client hosts the community (it is listed in `pkc.communities`), the edit is applied locally. Otherwise it is published as a `CommunityEdit` over pubsub, even when the account is the owner, and the hosting node accepts it from the owner or an admin (only the owner can change `address` or `roles`).

```jsx
const onChallenge = async (challenge, communityEdit) => {
  let challengeAnswers
  try {
    // answers keyed by the keys of challenge.challenges, e.g. {"0": "4"}
    challengeAnswers = await getChallengeAnswersFromUser(challenge.challenges)
  }
  catch (e) {}
  if (challengeAnswers) {
    await communityEdit.publishChallengeAnswers(challengeAnswers)
  }
}

const onChallengeVerification = (challengeVerification, communityEdit) => {
  console.log('challenge verified', challengeVerification)
}

const onError = (error, communityEdit) => console.error(error)

// add a .bso name to your community
const editCommunityOptions = {
  communityAddress: '12D3KooWANwdyPERMQaCgiMnTT1t3Lr4XLFbK1z4ptFVhW2ozg1z', // the previous address before changing it
  address: 'your-community-address.bso', // the new address to change to
  onChallenge,
  onChallengeVerification,
  onError
}

await publishCommunityEdit()

// edit other community settings
const editCommunityOptions = {
  communityAddress: 'your-community-address.bso', // the address of the community to change
  title: 'Your title',
  description: 'Your description',
  onChallenge,
  onChallengeVerification,
  onError
}
const {publishCommunityEdit} = usePublishCommunityEdit(editCommunityOptions)
await publishCommunityEdit()

// verify that the .bso record has the correct key, use {cache: false} or it won't update
const {resolvedAddress} = useResolvedCommunityAddress({communityAddress: 'your-community-address.bso', cache: false})

// result
if (state === 'succeeded') {
  console.log('Succeeded resolving address', resolvedAddress)
  console.log('.bso record matches the community key', resolvedAddress === community.signer.address)
}
if (state === 'failed') {
  console.log('Failed resolving address', error.message)
}

// pending, only until the address has a result: later polls with {cache: false} keep the last result
if (state === 'resolving') {
  console.log('Resolving address from chain provider URL', chainProvider.urls)
}
```

#### Export and import account

```jsx
import { exportAccount, importAccount, setActiveAccount } from "@bitsocial/bitsocial-react-hooks";

// New accounts default to `Account {author short address}`, while custom and legacy names are preserved.

// export active account, tell user to copy or download this json
const activeAccountJson = await exportAccount();

// import account, e.g. on another device
const importedAccount = await importAccount(activeAccountJson);

// Importing a backup of an account that is already on this device, e.g. a newer export from
// another device, adds the comments, votes and edits it doesn't have yet to that account and
// returns it. It keeps its name and settings. A backup with another key adds an account, named
// with the next available numeric suffix if its name is taken.

// make imported account active account
await setActiveAccount(importedAccount.name);
```

#### View the status of a comment edit

```jsx
let comment = useComment({ commentCid });
const { state: editedCommentState, editedComment } = useEditedComment({ comment });

// if the comment has a succeeded, failed or pending edit, use the edited comment
if (editedComment) {
  comment = editedComment;
}

let editLabel;
if (editedCommentState === "succeeded") {
  editLabel = { text: "EDITED", color: "green" };
}
if (editedCommentState === "pending") {
  editLabel = { text: "PENDING EDIT", color: "orange" };
}
if (editedCommentState === "failed") {
  editLabel = { text: "FAILED EDIT", color: "red" };
}
```

#### View the status of a specific comment edit property

```jsx
const comment = useComment({ commentCid });
const editedComment = useEditedComment({ comment });
if (editedComment.failedEdits.removed !== undefined) {
  console.log("failed editing comment.removed property");
}
if (editedComment.succeededEdits.removed !== undefined) {
  console.log("succeeded editing comment.removed property");
}
if (editedCommentResult.pendingEdits.removed !== undefined) {
  console.log("pending editing comment.removed property");
}

// view the full comment with all edited properties (both succeeded and pending)
console.log(editedComment.editedComment);
console.log(editedComment.editedComment.commentModeration?.removed);

// view the state of all edits of the comment
console.log(editedComment.state); // 'unedited' | 'succeeded' | 'pending' | 'failed'
```

Moderation fields are mirrored on both the top-level keys like `comment.removed` and the nested `comment.commentModeration.removed` shape.

A pending or succeeded ban, `commentModeration.author.banExpiresAt`, shows on the edited comment as the author's ban, `author.community.banExpiresAt`, and as the mark pkc-js 0.0.158+ puts on the comment a ban was published on, `authorBanExpiresAt`. A ban of `0` removes that comment's `authorBanExpiresAt` and leaves the author's ban as it is.

#### List all comment and community edits the account has performed

```jsx
const { accountEdits } = useAccountEdits();
for (const accountEdit of accountEdits) {
  console.log(accountEdit);
}
console.log(`there's ${accountEdits.length} account edits`);

// get only the account edits of a specific comment
const commentCid = "Qm...";
const filter = useCallback((edit) => edit.commentCid === commentCid, [commentCid]); // important to use useMemo or the same function or will cause rerenders
const { accountEdits } = useAccountEdits({ filter });

// only get account edits in a specific community
const communityAddress = "news.bso";
const filter = useCallback(
  (edit) => edit.communityAddress === communityAddress,
  [communityAddress],
);
const { accountEdits } = useAccountEdits({ filter });
```

#### Get replies to a post (nested or flat)

```jsx
import { useReplies, useComment, useAccountComment } from "@bitsocial/bitsocial-react-hooks";

// NOTE: recommended to use the same replies options for all depths, or will load slower
const useRepliesOptions = {
  sortType: "best",
  flat: false,
  repliesPerPage: 20,
  onlyIfCached: false,
  accountComments: { newerThan: Infinity, append: false },
};

// accountComments keeps pending and published local replies visible while
// canonical replies propagate and deduplicates them by cid; explicitly purged
// replies are hidden after an exhausted feed refreshes past their timestamp

const Reply = ({ reply, updatedReply }) => {
  const { replies, updatedReplies, bufferedReplies, hasMore, loadMore } = useReplies({
    ...useRepliesOptions,
    comment: reply,
  });

  // updatedReply updates values in real time, reply does not
  const score = (updatedReply?.upvoteCount || 0) - (updatedReply?.downvoteCount || 0);

  // bufferedReplies updates in real time, can show new replies count in real time
  const moreReplies =
    hasMore && bufferedReplies?.length !== 0 ? `(${bufferedReplies.length} more replies)` : "";

  // publishing states exist only on account comment
  const accountReply = useAccountComment({ commentIndex: reply.index });
  const state = accountReply?.state;
  const publishingStateString = useStateString(accountReply);

  return (
    <div>
      <div>
        {score} {reply.author.address} {reply.timestamp} {moreReplies}
      </div>
      {state === "pending" && <div>PENDING ({publishingStateString})</div>}
      {state === "failed" && <div>FAILED</div>}
      <div>{reply.content}</div>
      <div style={{ marginLeft: 4 }}>
        {replies.map((reply, index) => (
          <Reply
            key={reply?.index || reply?.cid}
            reply={reply}
            updatedReply={updatedReplies[index]}
          />
        ))}
      </div>
    </div>
  );
};

const comment = useComment({ commentCid });
const { replies, updatedReplies, hasMore, loadMore } = useReplies({
  ...useRepliesOptions,
  comment,
});
const repliesComponents = replies.map((reply, index) => (
  <Reply key={reply?.index || reply?.cid} reply={reply} updatedReply={updatedReplies[index]} />
));
```

#### Format short CIDs and addresses

```jsx
import { useComment, useAuthorAddress } from "@bitsocial/bitsocial-react-hooks";

const comment = useComment({ commentCid });
const { shortAuthorAddress } = useAuthorAddress({ comment });

// CID labels are presentation logic in your app; keep the full CID for links.
const shortParentCid = comment.parentCid
  ? `${comment.parentCid.slice(0, 8)}…${comment.parentCid.slice(-6)}`
  : undefined;
```

#### useBufferedFeeds with concurrency

Pass several feed configurations to buffer them in the background. There is no public concurrency-limit option; choose how many feeds your app preloads.

```jsx
import { useBufferedFeeds } from "@bitsocial/bitsocial-react-hooks";

// Replace these names with the communities your app uses.
const feedsOptions = [
  { communities: [{ name: "news.bso" }, { name: "crypto.bso" }], sortType: "new" },
  { communities: [{ name: "memes.bso" }], sortType: "topWeek" },
];

function FeedPreloader() {
  useBufferedFeeds({ feedsOptions });
  return null;
}
```

## Built-in Ethereum wallets

`getEthPrivateKeyFromPkcPrivateKey(seed)` and `getEthWalletFromPkcPrivateKey(seed)` always use the new derivation. Given the 32-byte base64 signer seed, the first returns a hex key and the second returns an address and BSIP-22 proof. For synchronous signing adapters, `deriveEthPrivateKey(seed)` from `@bitsocial/bitsocial-react-hooks/author-wallet-proof` returns the same new hex key. These helpers **change the address** for a seed used by older releases. The derivation uses [HKDF-SHA256](https://www.rfc-editor.org/rfc/rfc5869) with omitted salt, UTF-8 info `bitsocial-author-wallet-eth/v1` and 32 bytes of output. Invalid secp256k1 scalars retry with `/1`, `/2` and so on appended to the info.

- After an external login, `const proof = await getAccountEthWallet(account)` returns the built-in proof without saving it. If the proof exists, set `account.author.wallets = { ...account.author.wallets, eth: proof }` on a copy and persist that copy with `await setAccount(account)`. `await isAccountEthWallet(account)` checks whether the current wallet belongs to the signer. A name change leaves the signing key and proof intact.
- Check `account.ethWalletDerivation` before signing a ballot. Only use the new private-key helper for `"hkdf-v1"`. Older accounts can retain a `"legacy"` wallet for a pass bound to that address. No helper exports its raw key. External logins with valid proofs stay connected.
- After the user checks funds and pass expiry and explicitly chooses a new address, call `await rotateAccountEthWallet(account.name)` on a legacy built-in wallet. It returns the new wallet after saving it. It rejects an external wallet. Rotation does **not** transfer passes or funds.
- Old account backups are marked `signerSeedExposed` even after a wallet change. The seed may have been used outside PKC. Preserve the marker and use fresh independent material for future identity upgrades. Never log a signer seed, private key or backup.


## Encrypted account sync

This experimental client needs a store chosen by the user. No endpoint is configured by default.
Use the same signer on each device. Only accounts with a new, unexposed signer can use sync.
Rotating an old Ethereum address cannot undo earlier exposure. Use a trusted manual backup for
older accounts. Keep the endpoint, any secret in its path and every exported backup private.

```js
import { syncAccount, startAccountSync } from "@bitsocial/bitsocial-react-hooks";

// Run once after a user request.
await syncAccount({ syncUrl, accountName });

// Or keep a session for the selected account until the user disconnects.
let stop;
try {
  stop = startAccountSync({ syncUrl, accountName, onError: showSyncError });
} catch (error) {
  showSyncError(error);
}
// On disconnect or unmount
stop?.();
```

Both actions default to the active account when called and accept an optional AbortSignal.
A session runs immediately and then one minute after each completed exchange. Changing the
active account leaves the session bound to its original account. Deleting that account stops it.
`startAccountSync` throws synchronously if the account is missing or ineligible. No session or
retry starts in that case. A publication overlapping the history read defers the exchange.
`syncAccount` rejects on deferral or failure. A running session reports exchange errors to
`onError` and retries at the next interval. Local changes merged before a failed upload are retained.

The encrypted history contains comments, latest votes, edits, subscriptions and blocked addresses
and CIDs. Account names, connection settings, wallet proofs for login, signer keys, challenge answers
and the sync URL stay local. No public record points to the store. Unsubscribing and unblocking
create per-entry removal records. The latest device timestamp wins, with removal winning ties.
Clock skew can affect the result. Comment deletions win over copies in older snapshots. Removal
records have no expiry. Disconnecting or deleting an account locally does not erase a remote copy.

In browsers with Web Locks, tabs on the same origin coordinate publications and history reads.
Without Web Locks, use one tab per account while syncing. If undoing a failed vote or edit
hits a storage error, keep the tab open and retry sync or export after freeing storage. Recovery
is held in memory until the write succeeds. Closing the tab can lose that recovery work.

Each device syncs the last vote it kept after any local rollbacks. The later vote timestamp wins
across devices. If two different votes have the same timestamp, the vote already in the store wins.
For edits to the same target in the same second, sync preserves the store’s order and appends
unseen local edits in submission order. The last edit to each field wins.

### Experimental v1 store contract

- Choose HTTPS or HTTP on loopback. A URL may contain a private path. Queries, fragments, embedded username/password and redirects are rejected. The client omits credentials and referrers. Cross-origin stores must handle OPTIONS preflights, allow GET and PUT, include `Content-Type`, `If-Match` and `If-None-Match` in `Access-Control-Allow-Headers`, and expose `ETag` to the browser.
- `GET <syncUrl>/<storeId>` returns an opaque blob and a strong ETag, or 404 for an empty store. Use `PUT` with `If-Match` for updates and `If-None-Match: *` for creation. Store writes must compare and replace atomically. A 409 or 412 triggers a fresh read and merge, up to three attempts. Unchanged snapshots skip the write.
- HKDF-SHA256 derives two independent 32-byte outputs from the 32-byte signing seed with empty salt. The UTF-8 info strings are `bitsocial-account-sync/store-id/v1` for the lowercase hex path and `bitsocial-account-sync/encryption/v1` for the AES-256-GCM key. The wire record is a version byte (1), random 12-byte nonce, ciphertext and 16-byte authentication tag. Associated data is the version byte followed by the raw 32-byte store ID.
- UTF-8 JSON contains `version`, `metadata`, `accountComments`, `accountVotes` and `accountEdits`. Metadata holds `{value, updatedAt, removed}` entries per list, with milliseconds since epoch, and `deletedComments` keys by CID and a digest of the pending publication’s timestamp, community, parent, known signer and signed content fields. Space padding brings the entire record to a multiple of 64 KiB, capped at 16 MiB.
- The host can observe timing, store ID and size bucket. The design does not prevent a host from withholding or replaying an old valid blob. Anyone with the signer seed and access to the store can read the history. Use a trusted store with access controls. This format is experimental and has no interoperability guarantee with a deployed daemon or other host.
