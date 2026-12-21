import { Feeds, FeedTimeWindowCount, FeedsOptions, FeedsCommunitiesPostCounts } from "../../types.js";
export declare const defaultPostsPerPage = 25;
type TimeWindowRequest = {
    feedName: string;
    windows: readonly number[];
    counts?: FeedTimeWindowCount[];
};
type FeedsState = {
    feedsOptions: FeedsOptions;
    bufferedFeeds: Feeds;
    loadedFeeds: Feeds;
    updatedFeeds: Feeds;
    bufferedFeedsCommunitiesPostCounts: FeedsCommunitiesPostCounts;
    feedsHaveMore: {
        [feedName: string]: boolean;
    };
    feedsCommunityKeysWithNewerPosts: {
        [feedName: string]: string[];
    };
    feedsCommunityKeysWithMore: {
        [feedName: string]: string[];
    };
    feedsCommunityKeysWithUnavailableSort: {
        [feedName: string]: string[];
    };
    timeWindowRequests: Record<string, TimeWindowRequest>;
    watchTimeWindows: (id: string, feedName: string, windows: readonly number[]) => () => void;
    addFeedToStore: Function;
    startFeedAutoUpdate: Function;
    stopFeedAutoUpdate: Function;
    incrementFeedPageNumber: Function;
    expandFeedTimeWindow: Function;
    resetFeed: Function;
    updateFeeds: Function;
};
declare const feedsStore: import("zustand").UseBoundStore<import("zustand").StoreApi<FeedsState>>;
export declare const resetFeedsStore: () => Promise<void>;
export declare const resetFeedsDatabaseAndStore: () => Promise<void>;
export default feedsStore;
//# sourceMappingURL=feeds-store.d.ts.map