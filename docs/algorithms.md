### Algorithms

#### Account notifications and own comment updates

On startup, and every time a comment is created, it is added to the AccountsComments store and database. On the comment challengeverification event, the comment CID is received from the community owner, and we can start listening to comment update events, and update the store and database every time. Sometimes the user closes the page and the challengeverification event is never received, so every time a comment, community or community page is fetched, we awkwardly check to see if it has one of our own comment with a missing CID, and update it if found.

AccountsCommentsReplies are found on the comment update events and are stored in a last recently used database with `markedAsRead` tracking read/unread state, while locally deleted notification CIDs are persisted separately in a durable per-account `accountDeletedNotifications` store so deleted notifications stay hidden across reloads, LRU rotations, and comment refreshes without altering protocol comments. `useNotifications` uses AccountsCommentsReplies and AccountsDeletedNotifications to compile the visible read/unread notifications and expose bulk and per-notification actions. TODO: add notifications for upvotes e.g. "Your comment has 10 upvotes".

Moderation notifications are found on the same comment update events of the account's own comments. When the stored comment has `pendingApproval: true` and the update has a boolean `approved`, a `commentApproved` or `commentDisapproved` notification is stored on the account comment's `moderationNotifications`; pkc-js also sets `removed` on a disapproved comment, which does not add a `commentRemoved`. Otherwise, when the stored comment is not removed and the update has `removed: true`, a `commentRemoved` notification is stored. Comparing with the stored comment means later updates and moderation that happened before the comment was stored this way don't notify. Their read state is kept on the account comment, set in the store before the database so a comment update written meanwhile keeps it; a comment update's database write keeps the notifications already stored on the row, since an update computed before an earlier update's write ended has no copy of them; and their deletion markers use the key `${type}:${cid}` because a reply notification can have the same cid; a later notification of the same type for the comment, such as a second removal after a restore, clears that marker so it shows. Comments pending approval are updated on startup even when they are older than the 10 newest. pkc-js purges a comment disapproved with only `approved: false`, so its author receives no update and no notification.

#### Feed pages and infinite scrolling

A "feed" is a combination of a list of communities to fetch, a sort type (hot/top/new/etc) and an account (for its IPFS settings). After using `useFeed(useFeedOptions)`, a feed with those options is added to the feedsStore. After a feed is added to store, its communities are fetched, then the first page of the community.posts `Pages` are fetched (if needed, usually the 'hot' sort is included with `pkc.getCommunity()`). Each feed has a `pageNumber` which gets incremented on `loadMore` (used by infinite scrolling). Each feed has a list of `CommunitiesPostsInfo` which keep track of `CommunityPostsInfo.bufferedPostCount` for each combination of community and sort type. When `CommunityPostsInfo.bufferedPostCount` gets below 50, the next page for the community and sort type is fetched.

When a new post page is received from IPFS, the `feedsStore.bufferedFeeds` are recalculated, but the `feedsStore.loadedFeeds` (which are displayed to the user) are not, new posts fetched will only be displayed to the user the next time he calls `loadMore`. If we detect that a `loadedFeed` is stale, we can prompt the user to load more posts, like Reddit/Facebook/Twitter do.

Post pages are cached in IndexedDb for a short time, in case the user reloads the app.

When a community updates, the buffered feeds are emptied of that community's posts, and the first page is immediately fetched to try to refill it. TODO: If an updated comment already in `loadedFeeds` is fetched by a new community page, it should replace the old comment with the new one with updated votes/replies.

#### Feeds stores

```
feedsStore {
  feedsOptions: FeedsOptions
  bufferedFeeds: Feeds
  bufferedPostsCounts: {[communityAddress+sortType: string]: number}
  loadedFeeds: Feeds
  feedsHaveMore: {[feedName: string]: boolean}
  // actions
  addFeedToStore: (feedName: string, ...feedOptions: FeedOptions) => void
  incrementFeedPageNumber: (feedName: string) => void
  // recalculate all feeds using new communities.post.pages, communitiesPagesStore and page numbers
  updateFeeds: () => void
}
communitiesStore {
  communities: Communities
  // actions
  addCommunityToStore: (communityAddress: string) => void
}
communitiesPagesStore {
  communitiesPages
  // actions
  // a community instance only knows its first page CID, so take the first page CID as an argument
  // and scroll through every community next page in the store until you find the last page, then add it
  // adding a page also drops the community's pages its records no longer link to, e.g. the previous
  // page chain after a community update
  addNextCommunityPageToStore: (communityFirstPageCid: string) => void
}
```

#### Flow of adding a new feed

1. user calls useFeed(communityAddresses, sortType) and feed gets added to feeds store
2. feed communities are added to communitiesStore

- in parallel: 3. each feed community+sortType subscribes to its community.posts.pages and firstPageCids (community.posts.pageCids[sortType]) value changing (a community update) 4. on each community.posts.pages and firstPageCids change, updateFeeds and bufferedFeedsCommunitiesPostCounts
- in parallel: 3. each feed community subscribes to its bufferedFeedsCommunitiesPostCounts value changing 4. on each bufferedFeedsCommunitiesPostCounts change, if the bufferedFeedsCommunitiesPostCounts is below threshold for the community, add the next community+sortType page to the communitiesPagesStore
- in parallel: 3. each feed subscribes to communitiesPagesStore changing
  - on each communitiesPagesStore change, if any new pages are relevant to the feed: 5. the feed's buffered feeds is rebuilt and bufferedFeedsCommunitiesPostCounts updated 6. if the loaded feeds is missing posts and buffered feeds has them, rebuild the loaded feeds
- in parallel: 3. each feed subscribes to accountsStore changing 4. on each accounts change, like a blockedAddress added for example, updateFeeds

3. update feeds to rebuild the feeds using the already preloaded communities and pages if any

#### Flow of incrementing a feed's page

1. the feeds store gets updated with the new page number and loadedFeeds, bufferedFeeds and bufferedFeedsCommunitiesPostCounts are partially recalculated and updated

#### Replies stores

Similar to feeds store, but with a some differences:

- each reply depth needs its own feed, and all the nested feeds must be added at the same time with addFeedsToStore or all depths won't render simultaneously
- because nested feeds are added in bulk, not possible to set a custom feedStoreName, must use feedOptionsToFeedName
- feeds store take a community addresses argument and add the community to communities store, adding all nested replies to comments store and subscribing to updates would not scale, so instead useReplies takes a comment argument, which is passed to addFeedToStoreOrUpdateComment
  - every time the comment changes, addFeedToStoreOrUpdateComment is called, which calls addFeedsToStore to add all new nested feeds simultaneously
- useReplies({ onlyIfCached: true }) still builds the replies feed from the passed comment, but it only uses preloaded replies and reply pages that are already cached in memory; it does not fetch missing reply pages from `nextCid`
- validating replies has a few 100ms delay, but this looks ugly in the ui, so show replies instantly with getRepliesFirstPageSkipValidation, and after validation remove invalid replies, can be turned off with validateOptimistically: false
- nested replies don't automatically stream new replies until repliesPerPage is reached, because that would displace the ui, loadMore must be called manually is feedOptions.streamPage is false

#### Accounts settings persistance, export, import and caching

All accounts settings, accounts comments and accounts votes are stored permanently in the various IndexedDb databases. Import from file and export to file are possible but not yet implemented. Ephemeral data like random communities, comments and feeds are stored in last recently used IndexedDb databases, and eventually erased.

#### Editing account.pkcOptions and replacing the account.pkc instance

Not implemented, but the easiest method would be to force a page reload, which will reset setting up all the comments and community listeners.

#### Author comments algorithm

1. Start with an author.address and a comment.cid, fetch the comment.cid and validate the comment.author.address

- in parallel: 2. Fetch the previous comment using comment.author.previousCommentCid and validate the comment.author.address 3. Continue this process until comment.author.previousCommentCid is undefined (no more comments), or until the previous comment has a different comment.author.address (it can't continue the author's comments)
- in parallel: 2. If one of the author comments receives an update with comment.author.community.lastCommentCid, fetch the lastCommentCid and validate the lastComment.author.address 3. If the lastComment is more recent than the original comment, replace the original comment with the lastComment and start fetching lastComment.author.previousCommentCid 4. Continue this process until comment.author.previousCommentCid is undefined (no more comments)

#### Flow of adding authorComments to authorsCommentsStore

1. user calls useAuthorComments(authorAddress, commentCid, filter) and authorAddress+filter gets added to author comments store
2. nextCommentCidToFetch gets set to commentCid
3. nextCommentCidToFetch gets added to commentsStore\*
4. on comments store update

- in parallel: 5. the fetched nextCommentCidToFetch comment gets added to bufferedCommentCids and filtered loadedComments
- in parallel: 5. nextCommentCidToFetch gets set to comment.author.previousCommentCid 6. go back to step 3
- in parallel: 5. if the updated comment has comment.author.community.lastCommentCid, add the lastCommentCid to commentsStore\* 6. go back to step 4
- in parallel: 5. if the updated comment was a lastCommentCid, and its comment.timestamp is newer than current lastCommentCid comment.timestamp, and newer than all bufferedCommentCids comment.timestamp, set lastCommentCid as comment.cid 6. comment gets added to bufferedCommentCids and filtered loadedComments 7. it is recommended to redirect the user to `/#/u/<authorAddress>/<lastCommentCid>` so if they share the link they share the most recent commentCid

---

\*commentsStore: any commentCid added the the commentsStore will fetch the comment (and comment updates), and emit events on comments changes

#### Replies pages and infinite scrolling

A "replies feed" is a combination of a comment update to fetch, a sort type (best/new/old/etc) and an account (for its IPFS settings). After using `useReplies(useRepliesOptions)`, a replies feed with those options is added to the repliesStore. After a replies feed is added to store, its comment is fetched, then the first page of the comment.replies `Pages` are fetched (if needed, usually the 'best' sort is included with `pkc.getComment()`). Each replies feed has a `pageNumber` which gets incremented on `loadMore` (used by infinite scrolling). Each feed has a `CommentsRepliesInfo` which keep track of `CommentRepliesInfo.bufferedPostCount` for each combination of sort type. When `CommentRepliesInfo.bufferedPostCount` gets below 50, the next page for the comment and sort type is fetched.

When a new replies page is received from IPFS, the `repliesStore.bufferedFeeds` are recalculated, but the `repliesStore.loadedFeeds` (which are displayed to the user) are not, new replies fetched will only be displayed to the user the next time he calls `loadMore`. If we detect that a `loadedFeed` is stale, we can prompt the user to load more replies, like Reddit/Facebook/Twitter do.

Replies pages are cached in IndexedDb for a short time, in case the user reloads the app.

When a comment updates, the buffered feeds are emptied of that comment's replies, and the first page is immediately fetched to try to refill it. TODO: If an updated reply already in `loadedFeeds` is fetched by a new comment replies page, it should replace the old reply with the new one with updated votes/replies.

#### Replies stores

```
repliesStore {
  feedsOptions: FeedsOptions
  bufferedFeeds: Feeds
  bufferedPostsCounts: {[communityAddress+sortType: string]: number}
  loadedFeeds: Feeds
  feedsHaveMore: {[feedName: string]: boolean}
  // actions
  addFeedToStore: (feedName: string, ...feedOptions: FeedOptions) => void
  incrementFeedPageNumber: (feedName: string) => void
  // recalculate all feeds using new communities.post.pages, communitiesPagesStore and page numbers
  updateFeeds: () => void
}
commentsStore {
  comments: Comments
  // actions
  addCommentToStore: (commentCid: string) => void
}
repliesPagesStore {
  repliesPages
  // actions
  // a comment instance only knows its first page CID, so take the first page CID as an argument
  // and scroll through every replies next page in the store until you find the last page, then add it
  addNextRepliesPageToStore: (repliesFirstPageCid: string) => void
}
```

#### Flow of adding a new replies feed

1. user calls useReplies(commentCid, sortType) and replies feed gets added to replies store
2. comment is added to commentsStore

- in parallel: 3. each feed comment+sortType subscribes to its comment.replies.pages and firstPageCids (comment.replies.pageCids[sortType]) value changing (a comment update) 4. on each comment.replies.pages and firstPageCids change, updateFeeds and bufferedFeedsCommentsRepliesCounts
- in parallel: 3. each feed subscribes to its bufferedFeedsCommentsRepliesCounts value changing 4. on each bufferedFeedsCommentsRepliesCounts change, if the bufferedFeedsCommentsRepliesCounts is below threshold for the comment, add the next comment+sortType page to the repliesPagesStore
- in parallel: 3. each feed subscribes to repliesPagesStore changing
  - on each repliesPagesStore change, if any new pages are relevant to the feed: 5. the feed's buffered feeds is rebuilt and bufferedFeedsCommentsRepliesCounts updated 6. if the loaded feeds is missing replies and buffered feeds has them, rebuild the loaded feeds
- in parallel: 3. each feed subscribes to accountsStore changing 4. on each accounts change, like a blockedAddress added for example, updateFeeds

3. update feeds to rebuild the feeds using the already preloaded comments and replies pages if any

#### Flow of incrementing a replies feed's page

1. the replies store gets updated with the new page number and loadedFeeds, bufferedFeeds and bufferedFeedsCommentsRepliesCounts are partially recalculated and updated
