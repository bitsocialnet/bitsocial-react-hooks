import { Comment, Feeds, FeedsOptions, Community, Communities, Accounts, CommunitiesPages, FeedsCommunitiesPostCounts } from "../../types.js";
export type TimeWindowCounter = {
    complete: boolean;
    maxCompleteWindow: number;
    windows: Map<number, {
        postCount: number;
        communities: Set<string>;
    }>;
};
export declare const createTimeWindowCounters: (requests: {
    feedName: string;
    windows: readonly number[];
}[]) => Map<string, TimeWindowCounter>;
/**
 * Calculate the feeds from all the loaded community pages, filter and sort them
 */
export declare const getFilteredSortedFeeds: (feedsOptions: FeedsOptions, communities: Communities, communitiesPages: CommunitiesPages, accounts: Accounts, freshestComments?: {
    [commentCid: string]: Comment;
}, timeWindowCounters?: Map<string, TimeWindowCounter>) => Feeds;
export declare const getLoadedFeeds: (feedsOptions: FeedsOptions, filteredSortedFeeds: Feeds, loadedFeeds: Feeds, bufferedFeeds: Feeds, accounts: Accounts) => Promise<Feeds>;
/**
 * Keep the `limit` newest account comments (greatest timestamp, then greatest index), in their
 * original order. No limit keeps them all.
 */
export declare const getNewestAccountComments: (accountComments: Comment[], limit?: number | null) => Comment[];
export declare const addAccountsComments: (feedsOptions: FeedsOptions, loadedFeeds: Feeds) => boolean;
export declare const getBufferedFeedsWithoutLoadedFeeds: (bufferedFeeds: Feeds, loadedFeeds: Feeds) => Feeds;
export declare const getUpdatedFeeds: (feedsOptions: FeedsOptions, filteredSortedFeeds: Feeds, updatedFeeds: Feeds, loadedFeeds: Feeds, accounts: Accounts) => Promise<Feeds>;
export declare const getFeedsCommunityKeysWithNewerPosts: (feedsOptions: FeedsOptions, filteredSortedFeeds: Feeds, loadedFeeds: Feeds, previousFeedsCommunityKeysWithNewerPosts: {
    [feedName: string]: string[];
}) => {
    [feedName: string]: string[];
};
export declare const getFeedsCommunitiesPostCounts: (feedsOptions: FeedsOptions, feeds: Feeds) => FeedsCommunitiesPostCounts;
/**
 * Get which feeds have more posts, i.e. have not reached the final page of all subs
 */
export declare const getFeedsHaveMore: (feedsOptions: FeedsOptions, bufferedFeeds: Feeds, communities: Communities, communitiesPages: CommunitiesPages, accounts: Accounts) => {
    [feedName: string]: boolean;
};
/**
 * Get which communities of each feed still have more posts: buffered posts the feed has not loaded
 * yet, or pages not fetched yet. Blocked communities are left out.
 */
export declare const getFeedsCommunityKeysWithMore: (feedsOptions: FeedsOptions, bufferedFeedsCommunitiesPostCounts: FeedsCommunitiesPostCounts, communities: Communities, communitiesPages: CommunitiesPages, accounts: Accounts, previousFeedsCommunityKeysWithMore: {
    [feedName: string]: string[];
}) => {
    [feedName: string]: string[];
};
/**
 * Get which loaded communities of each feed do not serve the feed's requested sort: the community
 * publishes sorts, but not this one, and it cannot be computed from a complete preloaded page. Such
 * a community adds nothing to the feed, which is otherwise indistinguishable from one still loading
 * or one without posts. A community that has not loaded yet or has no posts is not listed.
 */
export declare const getFeedsCommunityKeysWithUnavailableSort: (feedsOptions: FeedsOptions, communities: Communities, previousFeedsCommunityKeysWithUnavailableSort: {
    [feedName: string]: string[];
}) => {
    [feedName: string]: string[];
};
export declare const getFeedsCommunities: (feedsOptions: FeedsOptions, communities: Communities) => Map<string, Community>;
export declare const feedsCommunitiesChanged: (previousFeedsCommunities: Map<string, Community>, feedsCommunities: Map<string, Community>) => boolean;
export declare const getFeedsCommunitiesFirstPageCids: (feedsCommunities: Map<string, Community>) => string[];
export declare const getFeedsCommunitiesPostsPagesFirstUpdatedAts: (feedsCommunities: Map<string, Community>) => string;
export declare const getFeedsCommunitiesLoadedCount: (feedsCommunities: Map<string, Community>) => number;
export declare const getAccountsBlockedAddresses: (accounts: Accounts) => string[];
export declare const accountsBlockedAddressesChanged: (previousAccountsBlockedAddresses: {
    [address: string]: boolean;
}[], accountsBlockedAddresses: {
    [address: string]: boolean;
}[]) => boolean;
export declare const feedsHaveChangedBlockedAddresses: (feedsOptions: FeedsOptions, bufferedFeeds: Feeds, blockedAddresses: string[], previousBlockedAddresses: string[], communities?: Communities) => boolean;
export declare const getAccountsBlockedCids: (accounts: Accounts) => string[];
export declare const accountsBlockedCidsChanged: (previousAccountsBlockedCids: {
    [address: string]: boolean;
}[], accountsBlockedCids: {
    [address: string]: boolean;
}[]) => boolean;
export declare const feedsHaveChangedBlockedCids: (feedsOptions: FeedsOptions, bufferedFeeds: Feeds, blockedCids: string[], previousBlockedCids: string[]) => boolean;
//# sourceMappingURL=utils.d.ts.map