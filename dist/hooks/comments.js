var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAccount } from "./accounts/index.js";
import validator from "../lib/validator.js";
import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode, withLogTags } from "../lib/log-tags.js";
const log = Logger({ namespace: "bitsocial-react-hooks:comments:hooks" });
import assert from "../lib/assert.js";
import useCommentsStore from "../stores/comments/index.js";
import useAccountsStore from "../stores/accounts/index.js";
import utils, { commentIsValid } from "../lib/utils/index.js";
import { getOfflinePkc, validateCommentWithPkc } from "../lib/validate-comment.js";
import { getEmbeddedCommentRuntimeFields } from "../lib/crosspost.js";
import { addCommentModeration, addCommentModerationToComments, } from "../lib/utils/comment-moderation.js";
import useCommunitiesPagesStore from "../stores/communities-pages/index.js";
import useRepliesPagesStore from "../stores/replies-pages/index.js";
import shallow from "zustand/shallow";
import { assertCommunityRef } from "../lib/community-ref.js";
import { addOptimisticVoteCounts, addOptimisticVoteCountsToComments, } from "../lib/utils/optimistic-vote-counts.js";
export function getCommentFreshness(comment) {
    var _a, _b;
    if (!comment)
        return 0;
    return Math.max((_a = comment.updatedAt) !== null && _a !== void 0 ? _a : 0, (_b = comment.timestamp) !== null && _b !== void 0 ? _b : 0, 0);
}
export function preferFresher(current, candidate) {
    if (!candidate)
        return current;
    if (!current)
        return candidate;
    return getCommentFreshness(candidate) > getCommentFreshness(current) ? candidate : current;
}
// loadFailed: the store's last load of the comment failed and none succeeded since, see
// CommentsState.loadFailed
const getCommentStateAndReplyCount = (comment, loadFailed) => {
    let state = (comment === null || comment === void 0 ? void 0 : comment.updatingState) || "initializing";
    // force 'fetching-ipns' even if could be something else, so the frontend can use
    // the correct loading skeleton
    if (comment === null || comment === void 0 ? void 0 : comment.timestamp) {
        state = "fetching-update-ipns";
    }
    // nothing is loading: pkc-js stops a comment whose CommentIpfs failed, and only retries a failed
    // CommentUpdate at the community's next update
    if (loadFailed) {
        state = "failed";
    }
    // force succeeded even if the comment is fecthing a new update, or failed to, its CommentUpdate
    // is still usable
    if (comment === null || comment === void 0 ? void 0 : comment.updatedAt) {
        state = "succeeded";
    }
    // force succeeded if the comment is newer than 5 minutes, no need to display loading skeleton if comment was just created
    let replyCount = comment === null || comment === void 0 ? void 0 : comment.replyCount;
    if ((comment === null || comment === void 0 ? void 0 : comment.replyCount) === undefined &&
        (comment === null || comment === void 0 ? void 0 : comment.timestamp) &&
        (comment === null || comment === void 0 ? void 0 : comment.timestamp) > Date.now() / 1000 - 5 * 60) {
        // its first CommentUpdate isn't on its way when the load failed
        if (!loadFailed) {
            state = "succeeded";
        }
        // set replyCount because some frontend are likely to check if replyCount === undefined to show a loading skeleton
        replyCount = 0;
    }
    return { state, replyCount };
};
// failed once no comment is still loading and at least one failed
const getCommentsState = (states) => {
    if (states.every((state) => state === "succeeded")) {
        return "succeeded";
    }
    if (states.every((state) => state === "succeeded" || state === "failed")) {
        return "failed";
    }
    return "fetching-ipfs";
};
const emptyErrors = [];
let commentAutoUpdateSubscriptionCount = 0;
let commentsAutoUpdateSubscriptionCount = 0;
const getCommentCreateCommentData = (commentCid, community, initialComment, ...comments) => {
    if (!commentCid) {
        return undefined;
    }
    const createCommentData = initialComment
        ? Object.assign(Object.assign({}, utils.clone(initialComment)), { cid: commentCid }) : { cid: commentCid };
    let hasCreateCommentData = Boolean(initialComment);
    for (const comment of comments) {
        if (!comment) {
            continue;
        }
        if (!createCommentData.communityPublicKey && comment.communityPublicKey) {
            createCommentData.communityPublicKey = comment.communityPublicKey;
            hasCreateCommentData = true;
        }
        if (!createCommentData.communityName && comment.communityName) {
            createCommentData.communityName = comment.communityName;
            hasCreateCommentData = true;
        }
    }
    if (community === null || community === void 0 ? void 0 : community.publicKey) {
        createCommentData.communityPublicKey = community.publicKey;
        hasCreateCommentData = true;
    }
    if (community === null || community === void 0 ? void 0 : community.name) {
        createCommentData.communityName = community.name;
        hasCreateCommentData = true;
    }
    return hasCreateCommentData ? createCommentData : undefined;
};
/**
 * @param commentCid - The IPFS CID of the comment to get
 * @param community - The community identifier, e.g. {name: 'memes.bso', publicKey: '12D3KooW...'}.
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export function useComment(options) {
    var _a, _b, _c, _d;
    assert(!options || typeof options === "object", `useComment options argument '${options}' not an object`);
    const { commentCid, community, initialComment, accountName, onlyIfCached, autoUpdate = true, } = options !== null && options !== void 0 ? options : {};
    if (community !== undefined) {
        assertCommunityRef(community, "useComment community");
    }
    const account = useAccount({ accountName });
    const commentFromStore = useCommentsStore((state) => state.comments[commentCid || ""]);
    const addCommentToStore = useCommentsStore((state) => state.addCommentToStore);
    const startCommentAutoUpdate = useCommentsStore((state) => state.startCommentAutoUpdate);
    const stopCommentAutoUpdate = useCommentsStore((state) => state.stopCommentAutoUpdate);
    const addOpeningUpdateWaiter = useCommentsStore((state) => state.addOpeningUpdateWaiter);
    const removeOpeningUpdateWaiter = useCommentsStore((state) => state.removeOpeningUpdateWaiter);
    const refreshCommentInStore = useCommentsStore((state) => state.refreshComment);
    const communitiesPagesComment = useCommunitiesPagesStore((state) => state.comments[commentCid || ""]);
    const repliesPagesComment = useRepliesPagesStore((state) => state.comments[commentCid || ""]);
    const errors = useCommentsStore((state) => state.errors[commentCid || ""]);
    const openingUpdatePending = useCommentsStore((state) => Boolean(state.openingUpdatesPending[commentCid || ""]));
    const loadFailed = useCommentsStore((state) => Boolean(state.loadFailed[commentCid || ""]));
    // get account comment of the cid if any
    const accountCommentInfo = useAccountsStore((state) => state.commentCidsToAccountsComments[commentCid || ""]);
    const accountComment = useAccountsStore((state) => {
        var _a;
        return (_a = state.accountsComments[(accountCommentInfo === null || accountCommentInfo === void 0 ? void 0 : accountCommentInfo.accountId) || ""]) === null || _a === void 0 ? void 0 : _a[Number(accountCommentInfo === null || accountCommentInfo === void 0 ? void 0 : accountCommentInfo.accountCommentIndex)];
    });
    const accountVote = useAccountsStore((state) => { var _a; return (account === null || account === void 0 ? void 0 : account.id) && commentCid ? (_a = state.accountsVotes[account.id]) === null || _a === void 0 ? void 0 : _a[commentCid] : undefined; });
    const createCommentData = useMemo(() => getCommentCreateCommentData(commentCid, community, initialComment, communitiesPagesComment, repliesPagesComment), [
        commentCid,
        community === null || community === void 0 ? void 0 : community.name,
        community === null || community === void 0 ? void 0 : community.publicKey,
        initialComment,
        communitiesPagesComment === null || communitiesPagesComment === void 0 ? void 0 : communitiesPagesComment.communityName,
        communitiesPagesComment === null || communitiesPagesComment === void 0 ? void 0 : communitiesPagesComment.communityPublicKey,
        repliesPagesComment === null || repliesPagesComment === void 0 ? void 0 : repliesPagesComment.communityName,
        repliesPagesComment === null || repliesPagesComment === void 0 ? void 0 : repliesPagesComment.communityPublicKey,
    ]);
    const publicKey = (_a = commentFromStore === null || commentFromStore === void 0 ? void 0 : commentFromStore.communityPublicKey) !== null && _a !== void 0 ? _a : createCommentData === null || createCommentData === void 0 ? void 0 : createCommentData.communityPublicKey;
    const commentLog = useMemo(() => withLogTags(log, { cid: commentCid, publicKey }), [commentCid, publicKey]);
    const autoUpdateSubscriptionId = useRef(`useComment-${++commentAutoUpdateSubscriptionCount}`);
    const currentCommentCidRef = useRef(commentCid);
    currentCommentCidRef.current = commentCid;
    const [frozenComment, setFrozenComment] = useState();
    const [freezeSettledCid, setFreezeSettledCid] = useState();
    useEffect(() => {
        if (!commentCid || !account) {
            return;
        }
        validator.validateUseCommentArguments(commentCid, account);
        if (!commentFromStore && !onlyIfCached) {
            // if comment isn't already in store, add it
            const addCommentPromise = createCommentData
                ? addCommentToStore(commentCid, account, createCommentData)
                : addCommentToStore(commentCid, account);
            addCommentPromise.catch((error) => commentLog.error("useComment addCommentToStore error", {
                commentCid,
                errorCode: getLogErrorCode(error),
            }));
        }
    }, [commentCid, account === null || account === void 0 ? void 0 : account.id, onlyIfCached, createCommentData]);
    useEffect(() => {
        if (!commentCid || !account || onlyIfCached || !autoUpdate) {
            return;
        }
        const startAutoUpdatePromise = createCommentData
            ? startCommentAutoUpdate(commentCid, autoUpdateSubscriptionId.current, account, createCommentData)
            : startCommentAutoUpdate(commentCid, autoUpdateSubscriptionId.current, account);
        startAutoUpdatePromise.catch((error) => commentLog.error("useComment startCommentAutoUpdate error", {
            commentCid,
            errorCode: getLogErrorCode(error),
        }));
        return () => {
            stopCommentAutoUpdate(commentCid, autoUpdateSubscriptionId.current).catch((error) => commentLog.error("useComment stopCommentAutoUpdate error", {
                commentCid,
                errorCode: getLogErrorCode(error),
            }));
        };
    }, [commentCid, account === null || account === void 0 ? void 0 : account.id, onlyIfCached, autoUpdate, createCommentData]);
    let selectedComment = commentFromStore;
    if (commentCid && communitiesPagesComment) {
        selectedComment = preferFresher(selectedComment, communitiesPagesComment);
    }
    if (commentCid && repliesPagesComment) {
        selectedComment = preferFresher(selectedComment, repliesPagesComment);
    }
    // if comment is still not defined, but account comment is, use account comment
    // check `comment.timestamp` instead of `comment` in case comment exists but in a loading state
    const commentFromStoreNotLoaded = !(selectedComment === null || selectedComment === void 0 ? void 0 : selectedComment.timestamp);
    if (commentCid && commentFromStoreNotLoaded && accountComment) {
        selectedComment = accountComment;
    }
    const selectedCommentWithFallback = useMemo(() => {
        var _a;
        if (!commentCid || !commentFromStoreNotLoaded || !initialComment) {
            return selectedComment;
        }
        const commentWithFallback = utils.merge(((_a = initialComment.raw) === null || _a === void 0 ? void 0 : _a.comment) || {}, initialComment, { cid: commentCid }, selectedComment || {});
        commentWithFallback.raw = utils.merge(initialComment.raw || {}, (selectedComment === null || selectedComment === void 0 ? void 0 : selectedComment.raw) || {});
        return commentWithFallback;
    }, [commentCid, commentFromStoreNotLoaded, initialComment, selectedComment]);
    selectedComment = selectedCommentWithFallback;
    const selectedCommentShortAddress = (_b = selectedComment === null || selectedComment === void 0 ? void 0 : selectedComment.author) === null || _b === void 0 ? void 0 : _b.shortAddress;
    const initialCommentUpdatePending = Boolean(((_c = initialComment === null || initialComment === void 0 ? void 0 : initialComment.raw) === null || _c === void 0 ? void 0 : _c.comment) && !((_d = selectedComment === null || selectedComment === void 0 ? void 0 : selectedComment.raw) === null || _d === void 0 ? void 0 : _d.commentUpdate));
    // A copy cached on an earlier visit loads before the network. Freeze only once the update this
    // load requested has ended, so a returning visitor sees the current comment.
    const openingUpdateEnded = onlyIfCached || (Boolean(commentFromStore) && !openingUpdatePending);
    const freezeSettledForCurrentCid = freezeSettledCid === commentCid;
    // the update requested on open keeps retrying until the frozen comment settles
    useEffect(() => {
        if (!commentCid || onlyIfCached || autoUpdate || freezeSettledForCurrentCid) {
            return;
        }
        const waiterId = autoUpdateSubscriptionId.current;
        addOpeningUpdateWaiter(commentCid, waiterId);
        return () => removeOpeningUpdateWaiter(commentCid, waiterId);
    }, [commentCid, onlyIfCached, autoUpdate, freezeSettledForCurrentCid]);
    useEffect(() => {
        if (autoUpdate) {
            setFrozenComment(undefined);
            setFreezeSettledCid(undefined);
            return;
        }
        setFrozenComment(undefined);
        setFreezeSettledCid(undefined);
    }, [commentCid, autoUpdate]);
    useEffect(() => {
        var _a;
        if (autoUpdate) {
            return;
        }
        if (!commentCid) {
            setFrozenComment(undefined);
            setFreezeSettledCid(undefined);
            return;
        }
        if (!selectedComment) {
            return;
        }
        if (freezeSettledForCurrentCid) {
            // Canonical number and author identity can arrive after the first community
            // update. Absorb only that immutable metadata while keeping later updates frozen.
            const frozenCommentForCurrentCid = (frozenComment === null || frozenComment === void 0 ? void 0 : frozenComment.cid) === commentCid ? frozenComment : undefined;
            const frozenCommentShortAddress = (_a = frozenCommentForCurrentCid === null || frozenCommentForCurrentCid === void 0 ? void 0 : frozenCommentForCurrentCid.author) === null || _a === void 0 ? void 0 : _a.shortAddress;
            const hasReconciledPublicationMetadata = (selectedComment.number !== undefined &&
                selectedComment.number !== (frozenCommentForCurrentCid === null || frozenCommentForCurrentCid === void 0 ? void 0 : frozenCommentForCurrentCid.number)) ||
                (selectedComment.postNumber !== undefined &&
                    selectedComment.postNumber !== (frozenCommentForCurrentCid === null || frozenCommentForCurrentCid === void 0 ? void 0 : frozenCommentForCurrentCid.postNumber)) ||
                (selectedCommentShortAddress && selectedCommentShortAddress !== frozenCommentShortAddress);
            if (hasReconciledPublicationMetadata && frozenCommentForCurrentCid) {
                setFrozenComment(Object.assign(Object.assign(Object.assign(Object.assign({}, frozenCommentForCurrentCid), (selectedComment.number !== undefined ? { number: selectedComment.number } : {})), (selectedComment.postNumber !== undefined
                    ? { postNumber: selectedComment.postNumber }
                    : {})), (selectedCommentShortAddress
                    ? {
                        author: Object.assign(Object.assign({}, frozenCommentForCurrentCid.author), { shortAddress: selectedCommentShortAddress }),
                    }
                    : {})));
            }
            return;
        }
        setFrozenComment(selectedComment);
        // Recent immutable payloads report "succeeded" before moderation is available.
        if (typeof selectedComment.updatedAt === "number" &&
            !initialCommentUpdatePending &&
            openingUpdateEnded) {
            setFreezeSettledCid(commentCid);
        }
    }, [
        autoUpdate,
        commentCid,
        selectedComment,
        initialCommentUpdatePending,
        openingUpdateEnded,
        freezeSettledForCurrentCid,
        frozenComment,
        selectedCommentShortAddress,
    ]);
    const frozenCommentForCurrentCid = (frozenComment === null || frozenComment === void 0 ? void 0 : frozenComment.cid) === commentCid ? frozenComment : undefined;
    let comment = autoUpdate
        ? selectedComment
        : freezeSettledForCurrentCid
            ? frozenCommentForCurrentCid
            : frozenCommentForCurrentCid || selectedComment;
    comment = addCommentModeration(comment);
    comment = addOptimisticVoteCounts(comment, accountVote);
    // the account's own comment carries its index, and "failed" with an index means its publication
    // failed, so a failed load of a comment the account published doesn't make it failed
    const isAccountComment = typeof (comment === null || comment === void 0 ? void 0 : comment.index) === "number";
    const { state, replyCount } = getCommentStateAndReplyCount(comment, loadFailed && !isAccountComment);
    if (account && commentCid) {
        commentLog("useComment", { commentCid, replyCount, state, onlyIfCached, autoUpdate });
    }
    const refresh = useCallback(() => __awaiter(this, void 0, void 0, function* () {
        if (!commentCid || !account) {
            throw Error("useComment cannot refresh comment not initialized yet");
        }
        const refreshCommentCid = commentCid;
        const refreshedComment = createCommentData
            ? yield refreshCommentInStore(refreshCommentCid, account, createCommentData)
            : yield refreshCommentInStore(refreshCommentCid, account);
        if (!autoUpdate && refreshedComment && currentCommentCidRef.current === refreshCommentCid) {
            setFrozenComment(refreshedComment);
            setFreezeSettledCid(refreshCommentCid);
        }
    }), [account, autoUpdate, commentCid, createCommentData, refreshCommentInStore]);
    return useMemo(() => (Object.assign(Object.assign({}, comment), { replyCount,
        state,
        refresh, error: errors === null || errors === void 0 ? void 0 : errors[errors.length - 1], errors: errors || [] })), [comment, commentCid, errors, refresh, state, replyCount]);
}
/**
 * Read a crosspost from its embedded signed record immediately, then use the normal comment store
 * to load the referenced community's current CommentUpdate when it is available.
 */
export function useCrosspost(options) {
    assert(!options || typeof options === "object", `useCrosspost options argument '${options}' not an object`);
    const { crosspost, accountName, autoUpdate = true } = options !== null && options !== void 0 ? options : {};
    const initialComment = useMemo(() => crosspost
        ? {
            cid: crosspost.cid,
            raw: { comment: crosspost.comment },
        }
        : undefined, [crosspost]);
    const comment = useComment({
        accountName,
        autoUpdate,
        commentCid: crosspost === null || crosspost === void 0 ? void 0 : crosspost.cid,
        initialComment,
    });
    const embeddedRuntimeFields = useMemo(() => getEmbeddedCommentRuntimeFields(crosspost === null || crosspost === void 0 ? void 0 : crosspost.comment), [crosspost]);
    return useMemo(() => {
        var _a, _b;
        const result = Object.assign(Object.assign({}, comment), { isCommunityVerified: Boolean((_a = comment.raw) === null || _a === void 0 ? void 0 : _a.commentUpdate) });
        // Until the comment store loads the comment, it is the embedded signed record, which has no
        // author address or community address: add the ones pkc-js would derive from it.
        if ((embeddedRuntimeFields === null || embeddedRuntimeFields === void 0 ? void 0 : embeddedRuntimeFields.author) && !((_b = comment.author) === null || _b === void 0 ? void 0 : _b.publicKey)) {
            result.author = Object.assign(Object.assign({}, comment.author), embeddedRuntimeFields.author);
        }
        if ((embeddedRuntimeFields === null || embeddedRuntimeFields === void 0 ? void 0 : embeddedRuntimeFields.communityAddress) && !comment.communityAddress) {
            result.communityAddress = embeddedRuntimeFields.communityAddress;
            result.shortCommunityAddress = embeddedRuntimeFields.shortCommunityAddress;
        }
        return result;
    }, [comment, embeddedRuntimeFields]);
}
/**
 * @param commentCids - The IPFS CIDs of the comments to get
 * @param acountName - The nickname of the account, e.g. 'Account KoXpxTwfnjA5'. If no accountName is provided, use
 * the active account.
 */
export function useComments(options) {
    assert(!options || typeof options === "object", `useComments options argument '${options}' not an object`);
    const { commentCids = [], accountName, onlyIfCached, autoUpdate = true } = options !== null && options !== void 0 ? options : {};
    const account = useAccount({ accountName });
    const accountVotes = useAccountsStore((state) => (account === null || account === void 0 ? void 0 : account.id) ? state.accountsVotes[account.id] : undefined);
    const commentsStoreComments = useCommentsStore((state) => commentCids.map((commentCid) => state.comments[commentCid || ""]), shallow);
    const communitiesPagesComments = useCommunitiesPagesStore((state) => commentCids.map((commentCid) => state.comments[commentCid || ""]), shallow);
    const openingUpdatesPending = useCommentsStore((state) => commentCids.map((commentCid) => Boolean(state.openingUpdatesPending[commentCid || ""])), shallow);
    const loadsFailed = useCommentsStore((state) => commentCids.map((commentCid) => Boolean(state.loadFailed[commentCid || ""])), shallow);
    const commentsErrors = useCommentsStore((state) => commentCids.map((commentCid) => state.errors[commentCid || ""]), shallow);
    const addCommentToStore = useCommentsStore((state) => state.addCommentToStore);
    const startCommentAutoUpdate = useCommentsStore((state) => state.startCommentAutoUpdate);
    const stopCommentAutoUpdate = useCommentsStore((state) => state.stopCommentAutoUpdate);
    const addOpeningUpdateWaiter = useCommentsStore((state) => state.addOpeningUpdateWaiter);
    const removeOpeningUpdateWaiter = useCommentsStore((state) => state.removeOpeningUpdateWaiter);
    const refreshCommentInStore = useCommentsStore((state) => state.refreshComment);
    const autoUpdateSubscriptionId = useRef(`useComments-${++commentsAutoUpdateSubscriptionCount}`);
    const commentCidsKey = JSON.stringify(commentCids);
    const commentsKey = `${(account === null || account === void 0 ? void 0 : account.id) || ""}:${commentCidsKey}`;
    const currentCommentsKeyRef = useRef(commentsKey);
    currentCommentsKeyRef.current = commentsKey;
    const [frozenComments, setFrozenComments] = useState([]);
    const [frozenCommentsKey, setFrozenCommentsKey] = useState();
    const [freezeSettledKey, setFreezeSettledKey] = useState();
    useEffect(() => {
        if (!commentCids || !account) {
            return;
        }
        validator.validateUseCommentsArguments(commentCids, account);
        if (onlyIfCached) {
            return;
        }
        const uniqueCommentCids = new Set(commentCids);
        for (const commentCid of uniqueCommentCids) {
            addCommentToStore(commentCid, account).catch((error) => withLogTags(log, { cid: commentCid }).error("useComments addCommentToStore error", {
                commentCid,
                errorCode: getLogErrorCode(error),
            }));
        }
    }, [commentCidsKey, account === null || account === void 0 ? void 0 : account.id, onlyIfCached]);
    useEffect(() => {
        if (!commentCids || !account || onlyIfCached || !autoUpdate) {
            return;
        }
        const uniqueCommentCids = [...new Set(commentCids)];
        for (const commentCid of uniqueCommentCids) {
            startCommentAutoUpdate(commentCid, autoUpdateSubscriptionId.current, account).catch((error) => withLogTags(log, { cid: commentCid }).error("useComments startCommentAutoUpdate error", {
                commentCid,
                errorCode: getLogErrorCode(error),
            }));
        }
        return () => {
            for (const commentCid of uniqueCommentCids) {
                stopCommentAutoUpdate(commentCid, autoUpdateSubscriptionId.current).catch((error) => withLogTags(log, { cid: commentCid }).error("useComments stopCommentAutoUpdate error", {
                    commentCid,
                    errorCode: getLogErrorCode(error),
                }));
            }
        };
    }, [commentCidsKey, account === null || account === void 0 ? void 0 : account.id, onlyIfCached, autoUpdate]);
    if (account && (commentCids === null || commentCids === void 0 ? void 0 : commentCids.length)) {
        log("useComments", { commentCids });
    }
    // if comment from community pages exists and is fresher (or current missing), use it instead
    const liveComments = useMemo(() => {
        const result = [...commentsStoreComments];
        for (const i in result) {
            const candidate = communitiesPagesComments[i];
            if (candidate)
                result[i] = preferFresher(result[i], candidate);
        }
        return result;
    }, [commentsStoreComments, communitiesPagesComments]);
    // like useComment, wait for each update requested on load before freezing over cached copies
    const liveCommentsSettled = liveComments.every((comment) => typeof (comment === null || comment === void 0 ? void 0 : comment.updatedAt) === "number") &&
        (Boolean(onlyIfCached) ||
            commentsStoreComments.every((comment, index) => comment && !openingUpdatesPending[index]));
    const freezeSettledForCurrentKey = freezeSettledKey === commentsKey;
    // the updates requested on open keep retrying until the frozen comments settle
    useEffect(() => {
        if (!commentCids || onlyIfCached || autoUpdate || freezeSettledForCurrentKey) {
            return;
        }
        const waiterId = autoUpdateSubscriptionId.current;
        const uniqueCommentCids = [...new Set(commentCids)];
        for (const commentCid of uniqueCommentCids) {
            addOpeningUpdateWaiter(commentCid, waiterId);
        }
        return () => {
            for (const commentCid of uniqueCommentCids) {
                removeOpeningUpdateWaiter(commentCid, waiterId);
            }
        };
    }, [commentCidsKey, onlyIfCached, autoUpdate, freezeSettledForCurrentKey]);
    useEffect(() => {
        if (autoUpdate) {
            setFrozenComments([]);
            setFrozenCommentsKey(undefined);
            setFreezeSettledKey(undefined);
            return;
        }
        setFrozenComments([]);
        setFrozenCommentsKey(undefined);
        setFreezeSettledKey(undefined);
    }, [commentsKey, autoUpdate]);
    useEffect(() => {
        if (autoUpdate || freezeSettledForCurrentKey) {
            return;
        }
        setFrozenComments(liveComments);
        setFrozenCommentsKey(commentsKey);
        if (liveCommentsSettled) {
            setFreezeSettledKey(commentsKey);
        }
    }, [autoUpdate, commentsKey, freezeSettledForCurrentKey, liveComments, liveCommentsSettled]);
    const frozenCommentsForCurrentSelection = frozenCommentsKey === commentsKey ? frozenComments : undefined;
    const comments = autoUpdate ? liveComments : frozenCommentsForCurrentSelection || liveComments;
    const normalizedComments = useMemo(() => addOptimisticVoteCountsToComments(addCommentModerationToComments(comments), accountVotes), [comments, accountVotes]);
    const commentsStates = normalizedComments.map((comment, index) => getCommentStateAndReplyCount(comment, loadsFailed[index]).state);
    // succeed if no comments are undefined
    const state = getCommentsState(commentsStates);
    // the reasons of a failed result, from the comments that failed, not one with a CommentUpdate
    // whose later update failed
    const failedCommentCids = commentCids.filter((_, index) => commentsStates[index] === "failed");
    const failedCommentCidsKey = JSON.stringify(failedCommentCids);
    const errors = useMemo(() => {
        if (state !== "failed") {
            return emptyErrors;
        }
        return [...new Set(failedCommentCids)].flatMap((commentCid) => commentsErrors[commentCids.indexOf(commentCid)] || []);
    }, [state, commentsKey, failedCommentCidsKey, commentsErrors]);
    const refresh = useCallback(() => __awaiter(this, void 0, void 0, function* () {
        if (!account) {
            throw Error("useComments cannot refresh comments not initialized yet");
        }
        const uniqueCommentCids = [...new Set(commentCids)];
        const refreshedComments = yield Promise.all(uniqueCommentCids.map((commentCid) => refreshCommentInStore(commentCid, account)));
        if (!autoUpdate && currentCommentsKeyRef.current === commentsKey) {
            const latestCommunitiesPagesComments = useCommunitiesPagesStore.getState().comments;
            const refreshedCommentsByCid = uniqueCommentCids.reduce((refreshedCommentsMap, commentCid, index) => {
                refreshedCommentsMap[commentCid] = refreshedComments[index];
                return refreshedCommentsMap;
            }, {});
            setFrozenComments(commentCids.map((commentCid) => preferFresher(refreshedCommentsByCid[commentCid || ""], latestCommunitiesPagesComments[commentCid || ""])));
            setFrozenCommentsKey(commentsKey);
            setFreezeSettledKey(commentsKey);
        }
    }), [account, autoUpdate, commentCids, commentsKey, refreshCommentInStore]);
    return useMemo(() => ({
        comments: normalizedComments,
        state,
        refresh,
        error: errors[errors.length - 1],
        errors,
    }), [normalizedComments, commentsKey, refresh, state, errors]);
}
/**
 * Validate a comment from an untrusted source outside React, e.g. `{ cid, raw: { comment,
 * commentUpdate } }` from a third-party provider: the author's signature, the community's
 * signature of the commentUpdate for this cid, and that raw.comment hashes to cid. It needs no
 * network or account, so it doesn't wait for accounts to initialize.
 */
export function validateComment(comment, options) {
    return __awaiter(this, void 0, void 0, function* () {
        assert(!options || typeof options === "object", `validateComment options argument '${options}' not an object`);
        return validateCommentWithPkc(comment, options !== null && options !== void 0 ? options : {}, yield getOfflinePkc());
    });
}
export function useValidateComment(options) {
    assert(!options || typeof options === "object", `useValidateComment options argument '${options}' not an object`);
    let { comment, validateReplies, accountName } = options !== null && options !== void 0 ? options : {};
    validateReplies = validateReplies !== null && validateReplies !== void 0 ? validateReplies : true;
    const [validation, setValidation] = useState();
    const [errors] = useState([]);
    const account = useAccount({ accountName });
    useEffect(() => {
        if (!comment || !(account === null || account === void 0 ? void 0 : account.pkc)) {
            setValidation(undefined);
            return;
        }
        // don't automatically block community because what community it comes from
        // a malicious community could try to block other communities, etc
        const blockCommunity = false;
        const cid = comment.cid;
        let cancelled = false;
        commentIsValid(comment, { validateReplies, blockCommunity }, account.pkc).then((validated) => {
            if (cancelled) {
                return;
            }
            setValidation((previous) => previous &&
                previous.cid === cid &&
                previous.validateReplies === validateReplies &&
                previous.validated === validated
                ? previous
                : { cid, validateReplies, validated });
        });
        return () => {
            cancelled = true;
        };
    }, [comment, validateReplies, account === null || account === void 0 ? void 0 : account.pkc]);
    // a verdict only applies to the comment it was made for, another comment starts unvalidated
    const validated = comment &&
        validation &&
        validation.cid === comment.cid &&
        validation.validateReplies === validateReplies
        ? validation.validated
        : undefined;
    let state = "initializing";
    if (validated === true) {
        state = "succeeded";
    }
    if (validated === false) {
        state = "failed";
    }
    // start valid at true always because most of the time the value will be true and we dont want to cause a rerender
    let valid = true;
    if (validated == false) {
        valid = false;
    }
    // if comment isn't defined, it would be confusing for valid to be true
    if (!comment) {
        valid = false;
    }
    return useMemo(() => ({
        valid,
        state,
        error: errors[errors.length - 1],
        errors,
    }), [valid, state]);
}
//# sourceMappingURL=comments.js.map