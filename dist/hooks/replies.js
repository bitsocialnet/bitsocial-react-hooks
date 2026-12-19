var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { useEffect, useState, useMemo } from "react";
import { useStoredAccount } from "./accounts/utils.js";
import validator from "../lib/validator.js";
import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode, withLogTags } from "../lib/log-tags.js";
const log = Logger({ namespace: "bitsocial-react-hooks:replies:hooks" });
import assert from "../lib/assert.js";
import { addCommentModerationToComments } from "../lib/utils/comment-moderation.js";
import useRepliesStore, { feedOptionsToFeedName, getRepliesFirstPageSkipValidation, } from "../stores/replies/index.js";
import useAccountsStore from "../stores/accounts/index.js";
import { addOptimisticVoteCountsToComments } from "../lib/utils/optimistic-vote-counts.js";
import { isReplySortTypeUnavailable } from "../lib/page-sorts.js";
/** Pure helper to append an error to the errors array; used for deterministic coverage of reset/loadMore catch paths. */
export function appendErrorToErrors(prevErrors, e) {
    return [...prevErrors, e];
}
export function useReplies(options) {
    var _a;
    assert(!options || typeof options === "object", `useReplies options argument '${options}' not an object`);
    const opts = options !== null && options !== void 0 ? options : {};
    let { comment, sortType, accountName, onlyIfCached, flat, flatDepth, accountComments, repliesPerPage, filter, validateOptimistically, streamPage, } = opts;
    flatDepth = typeof flatDepth === "number" ? flatDepth : 0;
    validateOptimistically = validateOptimistically !== false;
    const invalidFlatDepth = flat && typeof (comment === null || comment === void 0 ? void 0 : comment.depth) === "number" && flatDepth !== comment.depth;
    validator.validateUseRepliesArguments(comment, sortType, accountName, onlyIfCached, flat, accountComments, repliesPerPage, filter);
    const parentCid = comment === null || comment === void 0 ? void 0 : comment.cid;
    const publicKey = comment === null || comment === void 0 ? void 0 : comment.communityPublicKey;
    const repliesLog = useMemo(() => withLogTags(log, { parentCid, publicKey }), [parentCid, publicKey]);
    // add replies to store
    const account = useStoredAccount(accountName);
    const accountVotes = useAccountsStore((state) => (account === null || account === void 0 ? void 0 : account.id) ? state.accountsVotes[account.id] : undefined);
    const feedOptions = {
        commentCid: comment === null || comment === void 0 ? void 0 : comment.cid,
        commentDepth: comment === null || comment === void 0 ? void 0 : comment.depth,
        postCid: comment === null || comment === void 0 ? void 0 : comment.postCid,
        sortType,
        accountId: account === null || account === void 0 ? void 0 : account.id,
        onlyIfCached,
        repliesPerPage,
        flat,
        accountComments,
        filter,
        streamPage,
    };
    const repliesFeedName = feedOptionsToFeedName(feedOptions);
    // errors belong to the replies feed they happened in, another feed starts without them. Drop them
    // when the feed changes (or when one lands after it changed) so they don't return with the old
    // feed. The comment's postCid only fills in once it loads, that doesn't make it another feed
    const errorsFeedName = feedOptionsToFeedName(Object.assign(Object.assign({}, feedOptions), { postCid: undefined }));
    const [feedErrors, setFeedErrors] = useState();
    if (feedErrors && feedErrors.feedName !== errorsFeedName) {
        setFeedErrors(undefined);
    }
    const errors = (feedErrors === null || feedErrors === void 0 ? void 0 : feedErrors.feedName) === errorsFeedName ? feedErrors.errors : emptyArray;
    const addError = (error) => setFeedErrors((previous) => ({
        feedName: errorsFeedName,
        errors: appendErrorToErrors((previous === null || previous === void 0 ? void 0 : previous.feedName) === errorsFeedName ? previous.errors : emptyArray, error),
    }));
    const addFeedToStoreOrUpdateComment = useRepliesStore((state) => state.addFeedToStoreOrUpdateComment);
    useEffect(() => {
        if (!(comment === null || comment === void 0 ? void 0 : comment.cid) || !account || invalidFlatDepth) {
            return;
        }
        addFeedToStoreOrUpdateComment(comment, feedOptions).catch((error) => repliesLog.error("useReplies addFeedToStoreOrUpdateComment error", {
            repliesFeedName,
            errorCode: getLogErrorCode(error),
        }));
    }, [repliesFeedName, comment]);
    let replies = useRepliesStore((state) => state.loadedFeeds[repliesFeedName || ""]);
    let bufferedReplies = useRepliesStore((state) => state.bufferedFeeds[repliesFeedName || ""]);
    let updatedReplies = useRepliesStore((state) => state.updatedFeeds[repliesFeedName || ""]);
    let hasMore = useRepliesStore((state) => state.feedsHaveMore[repliesFeedName || ""]);
    hasMore = comment
        ? repliesFeedName && typeof hasMore === "boolean"
            ? hasMore
            : !onlyIfCached
        : false;
    const incrementFeedPageNumber = useRepliesStore((state) => state.incrementFeedPageNumber);
    let loadMore = () => __awaiter(this, void 0, void 0, function* () {
        try {
            if (!(comment === null || comment === void 0 ? void 0 : comment.cid) || !account) {
                throw Error("useReplies cannot load more replies not initalized yet");
            }
            try {
                incrementFeedPageNumber(repliesFeedName);
            }
            catch (error) {
                // infinite scroll calls loadMore before the replies feed or its current page has loaded,
                // the store refuses the page increment and that isn't a replies error
                repliesLog("useReplies loadMore before the replies page loaded", {
                    repliesFeedName,
                    errorCode: getLogErrorCode(error),
                });
                yield new Promise((r) => setTimeout(r, 50));
            }
        }
        catch (e) {
            yield new Promise((r) => setTimeout(r, 50));
            addError(e);
        }
    });
    const resetFeed = useRepliesStore((state) => state.resetFeed);
    let reset = () => __awaiter(this, void 0, void 0, function* () {
        try {
            if (!(comment === null || comment === void 0 ? void 0 : comment.cid) || !account) {
                throw Error("useReplies cannot reset replies not initalized yet");
            }
            resetFeed(repliesFeedName);
        }
        catch (e) {
            yield new Promise((r) => setTimeout(r, 50));
            addError(e);
        }
    });
    // optimistically avoid the initial validation delay by using skipped validation until validated feed is loaded
    const skipValidation = useMemo(() => {
        if (validateOptimistically && !replies && (comment === null || comment === void 0 ? void 0 : comment.cid) && (account === null || account === void 0 ? void 0 : account.id)) {
            return getRepliesFirstPageSkipValidation(comment, feedOptions);
        }
    }, [validateOptimistically, replies, comment === null || comment === void 0 ? void 0 : comment.cid, account === null || account === void 0 ? void 0 : account.id, comment, repliesFeedName]);
    if (validateOptimistically && !replies && ((_a = skipValidation === null || skipValidation === void 0 ? void 0 : skipValidation.replies) === null || _a === void 0 ? void 0 : _a.length)) {
        replies = skipValidation.replies;
        hasMore = skipValidation.hasMore;
    }
    // don't display nested replies when flat
    // to start flat replies at a depth other than 0, e.g. a twitter reply thread, change flatDepth
    if (invalidFlatDepth) {
        replies = emptyArray;
        bufferedReplies = emptyArray;
        updatedReplies = emptyArray;
        hasMore = false;
        loadMore = emptyFunction;
        reset = emptyFunction;
    }
    if (account && (comment === null || comment === void 0 ? void 0 : comment.cid)) {
        repliesLog("useReplies", {
            repliesLength: (replies === null || replies === void 0 ? void 0 : replies.length) || 0,
            hasMore,
            sortType,
            onlyIfCached,
            flat,
            flatDepth,
            invalidFlatDepth,
        });
    }
    const state = !hasMore ? "succeeded" : "fetching";
    // an empty result because the comment does not publish the requested sort, rather than because
    // its replies are still loading or it has none
    const sortTypeUnavailable = isReplySortTypeUnavailable(comment, sortType);
    const normalizedReplies = useMemo(() => addOptimisticVoteCountsToComments(addCommentModerationToComments(replies), accountVotes), [replies, accountVotes]);
    const normalizedBufferedReplies = useMemo(() => addOptimisticVoteCountsToComments(addCommentModerationToComments(bufferedReplies), accountVotes), [bufferedReplies, accountVotes]);
    const normalizedUpdatedReplies = useMemo(() => addOptimisticVoteCountsToComments(addCommentModerationToComments(updatedReplies), accountVotes), [updatedReplies, accountVotes]);
    return useMemo(() => ({
        replies: normalizedReplies,
        bufferedReplies: normalizedBufferedReplies,
        updatedReplies: normalizedUpdatedReplies,
        hasMore,
        sortTypeUnavailable,
        loadMore,
        reset,
        state,
        error: errors[errors.length - 1],
        errors,
    }), [
        normalizedReplies,
        normalizedBufferedReplies,
        normalizedUpdatedReplies,
        repliesFeedName,
        hasMore,
        sortTypeUnavailable,
        errors,
    ]);
}
const emptyArray = [];
const emptyFunction = () => __awaiter(void 0, void 0, void 0, function* () { });
//# sourceMappingURL=replies.js.map