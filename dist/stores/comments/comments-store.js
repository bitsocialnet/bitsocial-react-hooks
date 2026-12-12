var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import localForageLru from "../../lib/localforage-lru/index.js";
const commentsDatabase = localForageLru.createInstance({
    name: "bitsocialReactHooks-comments",
    size: 5000,
});
import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode, withLogTags } from "../../lib/log-tags.js";
export const log = Logger({ namespace: "bitsocial-react-hooks:comments:stores" });
import utils from "../../lib/utils/index.js";
import createStore from "zustand";
import accountsStore from "../accounts/index.js";
import { getCurrentAccount, isClientRetired, onClientRetired, retainClient, withClient, } from "../accounts/client-lifecycle.js";
import repliesPagesStore from "../replies-pages/index.js";
import { normalizeCommentCommunityAddress } from "../../lib/pkc-compat.js";
let pkcGetCommentPending = {};
const liveComments = {};
const commentClients = new WeakMap();
const retiredDuringRefresh = Symbol("retiredDuringRefresh");
const liveCommentPromises = {};
// settles when every comment.stop() in progress for the CID has returned
const liveCommentStops = {};
const commentAutoUpdateSubscribers = {};
// hooks and stores waiting for the update requested on open: a frozen useComment until it
// settles, and the authors-comments store, which never leaves
const openingUpdateWaiters = {};
const stopCommentAfterNextUpdate = {};
const sparseCommentFollowupRequested = {};
// set when the current update attempt emitted an error, until the next attempt starts
const commentUpdateAttemptFailed = {};
// refreshComment calls waiting for their update cycle to end
const pendingRefreshes = {};
// CIDs whose pending refreshes outlived the last auto-update subscriber, e.g. the hook that called
// refresh() unmounted
const refreshesOutlivedSubscribers = {};
// CIDs whose last hook or refresh left while their one-shot update may still be retrying
const oneShotUpdateConsumersLeft = {};
const initializedComments = new WeakSet();
const trackedListeners = new WeakSet();
// reset all event listeners in between tests
export const listeners = [];
const removeCommentListener = (comment, event, listener) => {
    if (typeof (comment === null || comment === void 0 ? void 0 : comment.off) === "function") {
        comment.off(event, listener);
        return;
    }
    if (typeof (comment === null || comment === void 0 ? void 0 : comment.removeListener) === "function") {
        comment.removeListener(event, listener);
    }
};
const getCommentAutoUpdateSubscribersCount = (commentCid) => Object.keys(commentAutoUpdateSubscribers[commentCid] || {}).length;
const hasCommentAutoUpdateSubscribers = (commentCid) => getCommentAutoUpdateSubscribersCount(commentCid) > 0;
const hasOpeningUpdateWaiters = (commentCid) => Object.keys(openingUpdateWaiters[commentCid] || {}).length > 0;
// hooks and refreshes that keep a failing one-shot update retrying
const hasOneShotUpdateConsumers = (commentCid) => hasCommentAutoUpdateSubscribers(commentCid) ||
    hasOpeningUpdateWaiters(commentCid) ||
    (Boolean(pendingRefreshes[commentCid]) && !refreshesOutlivedSubscribers[commentCid]);
const markOneShotUpdateConsumerLeft = (commentCid) => {
    if (!hasOneShotUpdateConsumers(commentCid)) {
        oneShotUpdateConsumersLeft[commentCid] = true;
    }
};
const mergeCommentData = (commentCid, ...commentDataList) => {
    const mergedCommentData = { cid: commentCid };
    for (const commentData of commentDataList) {
        if (commentData && typeof commentData === "object") {
            Object.assign(mergedCommentData, utils.clone(commentData));
        }
    }
    mergedCommentData.cid = commentCid;
    return mergedCommentData;
};
const releaseLiveComment = (commentCid, comment) => {
    var _a;
    const liveComment = comment || liveComments[commentCid];
    if (liveComment) {
        (_a = commentClients.get(liveComment)) === null || _a === void 0 ? void 0 : _a.release();
        commentClients.delete(liveComment);
        trackedListeners.delete(liveComment);
        const listenerIndex = listeners.indexOf(liveComment);
        if (listenerIndex !== -1) {
            listeners.splice(listenerIndex, 1);
        }
    }
    if (!comment || liveComments[commentCid] === liveComment) {
        delete liveComments[commentCid];
    }
};
const maybeReleaseStoppedLiveComment = (commentCid, comment) => {
    if (!comment || hasCommentAutoUpdateSubscribers(commentCid)) {
        return;
    }
    if (liveComments[commentCid] !== comment) {
        return;
    }
    releaseLiveComment(commentCid, comment);
};
// returns the same object when nothing changes, so the store doesn't notify for nothing
const getNextLoadFailed = (loadFailed, commentCid, failed) => {
    if (Boolean(loadFailed[commentCid]) === failed) {
        return loadFailed;
    }
    const nextLoadFailed = Object.assign({}, loadFailed);
    if (failed) {
        nextLoadFailed[commentCid] = true;
    }
    else {
        delete nextLoadFailed[commentCid];
    }
    return nextLoadFailed;
};
const commentsStore = createStore((setState, getState) => {
    const addCommentError = (commentCid, error) => {
        setState((state) => {
            let commentErrors = state.errors[commentCid] || [];
            commentErrors = [...commentErrors, error];
            return Object.assign(Object.assign({}, state), { errors: Object.assign(Object.assign({}, state.errors), { [commentCid]: commentErrors }) });
        });
    };
    const setLoadFailed = (commentCid) => {
        setState((state) => {
            const loadFailed = getNextLoadFailed(state.loadFailed, commentCid, true);
            return loadFailed === state.loadFailed ? state : { loadFailed };
        });
    };
    const persistComment = (commentCid, snapshot) => __awaiter(void 0, void 0, void 0, function* () {
        var _a;
        // Store the update before the database write. pkc-js emits "updatingstatechange" right after
        // "update", so waiting on the write would let "succeeded" land on a CID-only entry, and a
        // frozen useComment would settle on that empty shell.
        setState((state) => ({
            comments: Object.assign(Object.assign({}, state.comments), { [commentCid]: snapshot }),
        }));
        // The page store retains child objects by reference. Isolate only the preloaded
        // pages from the snapshot already taken at the live update boundary.
        const pages = (_a = snapshot.replies) === null || _a === void 0 ? void 0 : _a.pages;
        repliesPagesStore.getState().addRepliesPageCommentsToStore({
            cid: snapshot.cid,
            communityPublicKey: snapshot.communityPublicKey,
            replies: pages && typeof pages === "object" ? { pages: utils.clone(pages) } : undefined,
        });
        yield commentsDatabase.setItem(commentCid, snapshot);
        withLogTags(log, {
            cid: commentCid,
            publicKey: snapshot.communityPublicKey,
            parentCid: snapshot.parentCid,
        })("commentsStore comment update", { commentCid, updatedAt: snapshot.updatedAt });
    });
    const clearCommentUpdateFollowup = (commentCid) => {
        delete sparseCommentFollowupRequested[commentCid];
    };
    const endOpeningUpdate = (commentCid) => {
        if (!getState().openingUpdatesPending[commentCid]) {
            return;
        }
        setState((state) => {
            const openingUpdatesPending = Object.assign({}, state.openingUpdatesPending);
            delete openingUpdatesPending[commentCid];
            return { openingUpdatesPending };
        });
    };
    // When the last auto-update subscriber leaves during the opening update or a refresh, stopping
    // would abort it and leave a frozen useComment on a cached copy or a refresh that never
    // settles, so stop when that update ends instead.
    const deferStopUntilRequestedUpdateEnds = (commentCid) => {
        if (!getState().openingUpdatesPending[commentCid] && !pendingRefreshes[commentCid]) {
            return false;
        }
        stopCommentAfterNextUpdate[commentCid] = true;
        return true;
    };
    // ensureLiveComment waits for these before it hands the comment out again
    const trackLiveCommentStop = (commentCid, stopCall) => {
        const stopped = Promise.resolve(stopCall).then(() => { }, () => { });
        const previousStops = liveCommentStops[commentCid];
        const stops = previousStops ? Promise.all([previousStops, stopped]).then(() => { }) : stopped;
        liveCommentStops[commentCid] = stops;
        void stops.then(() => {
            if (liveCommentStops[commentCid] === stops) {
                delete liveCommentStops[commentCid];
            }
        });
    };
    const stopLiveComment = (commentCid_1, comment_1, ...args_1) => __awaiter(void 0, [commentCid_1, comment_1, ...args_1], void 0, function* (commentCid, comment, replacing = false) {
        clearCommentUpdateFollowup(commentCid);
        // a stopped comment gets no further update from this cycle
        if (!replacing)
            endOpeningUpdate(commentCid);
        const liveComment = comment || liveComments[commentCid];
        if (typeof (liveComment === null || liveComment === void 0 ? void 0 : liveComment.stop) !== "function") {
            return;
        }
        try {
            const stopCall = liveComment.stop();
            trackLiveCommentStop(commentCid, stopCall);
            yield stopCall;
        }
        catch (error) {
            withLogTags(log, { cid: commentCid, publicKey: liveComment === null || liveComment === void 0 ? void 0 : liveComment.communityPublicKey }).trace("comment.stop error", { commentCid, errorCode: getLogErrorCode(error) });
        }
    });
    const maybeStopCommentAfterOneShotUpdate = (commentCid, comment) => {
        if (!stopCommentAfterNextUpdate[commentCid]) {
            return;
        }
        delete stopCommentAfterNextUpdate[commentCid];
        delete oneShotUpdateConsumersLeft[commentCid];
        if (hasCommentAutoUpdateSubscribers(commentCid)) {
            return;
        }
        void stopLiveComment(commentCid, comment).finally(() => {
            maybeReleaseStoppedLiveComment(commentCid, comment);
        });
    };
    const toCommentUpdateError = (error) => error instanceof Error ? error : Error("comment update failed");
    const emitCommentError = (comment, error) => {
        const emit = comment === null || comment === void 0 ? void 0 : comment.emit;
        if (typeof emit !== "function") {
            return;
        }
        try {
            emit.call(comment, "error", error);
        }
        catch (emitError) {
            if (emitError !== error) {
                withLogTags(log, {
                    cid: comment === null || comment === void 0 ? void 0 : comment.cid,
                    parentCid: comment === null || comment === void 0 ? void 0 : comment.parentCid,
                    publicKey: comment === null || comment === void 0 ? void 0 : comment.communityPublicKey,
                }).trace("comment.update error event error", {
                    commentCid: comment.cid,
                    errorCode: getLogErrorCode(emitError),
                });
            }
        }
    };
    const handleCommentUpdateError = (commentCid, comment, error) => {
        var _a, _b;
        const updateError = toCommentUpdateError(error);
        clearCommentUpdateFollowup(commentCid);
        if (!((_a = getState().errors[commentCid]) === null || _a === void 0 ? void 0 : _a.includes(updateError))) {
            emitCommentError(comment, updateError);
            if (!((_b = getState().errors[commentCid]) === null || _b === void 0 ? void 0 : _b.includes(updateError))) {
                addCommentError(commentCid, updateError);
            }
        }
        setLoadFailed(commentCid);
        maybeStopCommentAfterOneShotUpdate(commentCid, comment);
        endOpeningUpdate(commentCid);
        return updateError;
    };
    const isSparseCommentUpdate = (comment) => !!(comment === null || comment === void 0 ? void 0 : comment.timestamp) && !(comment === null || comment === void 0 ? void 0 : comment.updatedAt);
    // A CID-only comment update can settle after immutable IPFS data; one follow-up
    // update gives PKC a chance to load mutable community data such as replies.
    const shouldRequestSparseCommentFollowup = (commentCid, comment) => !sparseCommentFollowupRequested[commentCid] &&
        (stopCommentAfterNextUpdate[commentCid] || hasCommentAutoUpdateSubscribers(commentCid)) &&
        isSparseCommentUpdate(comment);
    const shouldWaitForSparseCommentFollowup = (commentCid, comment) => sparseCommentFollowupRequested[commentCid] && isSparseCommentUpdate(comment);
    // pkc-js ends an update cycle that found no newer CommentUpdate with "waiting-retry". A
    // retriable failure also ends in "waiting-retry", after an error event, and must keep retrying.
    // Once the comment has a CommentUpdate, an error-free "waiting-retry" settles a one-shot update
    // or refresh; until then, keep waiting for the first one.
    const isUnchangedUpdateCycleEnd = (updatingState, commentCid, comment) => updatingState === "waiting-retry" &&
        !commentUpdateAttemptFailed[commentCid] &&
        typeof (comment === null || comment === void 0 ? void 0 : comment.updatedAt) === "number";
    // A one-shot update keeps retrying after a retriable error while anything waits for it, and for
    // callers that never register. Once the hooks and refreshes that used it have all left, e.g. a
    // frozen useComment of a comment whose community is unreachable unmounted, its next retry ends
    // it instead of retrying for the rest of the session.
    const isUnusedOneShotRetry = (updatingState, commentCid) => updatingState === "waiting-retry" &&
        Boolean(stopCommentAfterNextUpdate[commentCid]) &&
        Boolean(oneShotUpdateConsumersLeft[commentCid]) &&
        !hasOneShotUpdateConsumers(commentCid);
    const initializeComment = (commentCid, comment, client) => {
        var _a, _b, _c, _d;
        if (!trackedListeners.has(comment)) {
            trackedListeners.add(comment);
            listeners.push(comment);
        }
        if (initializedComments.has(comment)) {
            liveComments[commentCid] = comment;
            return;
        }
        initializedComments.add(comment);
        liveComments[commentCid] = comment;
        (_a = comment === null || comment === void 0 ? void 0 : comment.on) === null || _a === void 0 ? void 0 : _a.call(comment, "update", (updatedComment) => __awaiter(void 0, void 0, void 0, function* () {
            var _a, _b, _c, _d;
            // A released one-shot comment can be updated again by another caller. Keep its
            // cache current without accepting an old client's data or settling a new loop.
            const live = liveComments[commentCid];
            const stored = getState().comments[commentCid];
            if (isClientRetired(client) || (live && live !== comment))
                return;
            if (!live && (!stored || ((_a = updatedComment.updatedAt) !== null && _a !== void 0 ? _a : 0) < ((_b = stored.updatedAt) !== null && _b !== void 0 ? _b : 0)))
                return;
            updatedComment = normalizeCommentCommunityAddress(utils.clone(updatedComment));
            // A newer CommentUpdate ends the opening update, also for a reply whose cycle pkc-js never
            // ends. pkc-js emits "update" for other changes too, like a resolved author name.
            const isNewerCommentUpdate = ((_c = updatedComment.updatedAt) !== null && _c !== void 0 ? _c : 0) > ((_d = stored === null || stored === void 0 ? void 0 : stored.updatedAt) !== null && _d !== void 0 ? _d : 0);
            const persisted = persistComment(commentCid, updatedComment);
            if (isNewerCommentUpdate && liveComments[commentCid] === comment) {
                endOpeningUpdate(commentCid);
            }
            yield persisted;
        }));
        (_b = comment === null || comment === void 0 ? void 0 : comment.on) === null || _b === void 0 ? void 0 : _b.call(comment, "updatingstatechange", (updatingState) => {
            if (liveComments[commentCid] !== comment)
                return;
            setState((state) => ({
                comments: Object.assign(Object.assign({}, state.comments), { [commentCid]: Object.assign(Object.assign({}, state.comments[commentCid]), { updatingState }) }),
                loadFailed: updatingState === "failed" || updatingState === "succeeded"
                    ? getNextLoadFailed(state.loadFailed, commentCid, updatingState === "failed")
                    : state.loadFailed,
            }));
            if (updatingState === "succeeded" &&
                shouldRequestSparseCommentFollowup(commentCid, comment)) {
                sparseCommentFollowupRequested[commentCid] = true;
                requestCommentUpdate(commentCid, comment, {
                    stopAfterNextUpdate: !!stopCommentAfterNextUpdate[commentCid],
                });
                return;
            }
            if (updatingState === "succeeded" &&
                (comment.updatedAt || sparseCommentFollowupRequested[commentCid])) {
                clearCommentUpdateFollowup(commentCid);
            }
            if (updatingState === "failed") {
                clearCommentUpdateFollowup(commentCid);
            }
            if (updatingState === "succeeded" ||
                updatingState === "failed" ||
                isUnchangedUpdateCycleEnd(updatingState, commentCid, comment) ||
                isUnusedOneShotRetry(updatingState, commentCid)) {
                maybeStopCommentAfterOneShotUpdate(commentCid, comment);
                endOpeningUpdate(commentCid);
            }
            if (updatingState !== "waiting-retry") {
                delete commentUpdateAttemptFailed[commentCid];
            }
        });
        (_c = comment === null || comment === void 0 ? void 0 : comment.on) === null || _c === void 0 ? void 0 : _c.call(comment, "error", (error) => {
            if (liveComments[commentCid] !== comment)
                return;
            commentUpdateAttemptFailed[commentCid] = true;
            addCommentError(commentCid, error);
        });
        // set clients on comment so the frontend can display it, dont persist in db because a reload cancels updating
        utils.clientsOnStateChange(comment === null || comment === void 0 ? void 0 : comment.clients, (clientState, clientType, clientUrl, chainTicker) => {
            if (liveComments[commentCid] !== comment)
                return;
            setState((state) => {
                var _a;
                // make sure not undefined, sometimes happens in e2e tests
                if (!state.comments[commentCid]) {
                    return {};
                }
                const clients = Object.assign({}, (_a = state.comments[commentCid]) === null || _a === void 0 ? void 0 : _a.clients);
                const client = { state: clientState };
                if (chainTicker) {
                    const chainProviders = Object.assign(Object.assign({}, clients[clientType][chainTicker]), { [clientUrl]: client });
                    clients[clientType] = Object.assign(Object.assign({}, clients[clientType]), { [chainTicker]: chainProviders });
                }
                else {
                    clients[clientType] = Object.assign(Object.assign({}, clients[clientType]), { [clientUrl]: client });
                }
                return {
                    comments: Object.assign(Object.assign({}, state.comments), { [commentCid]: Object.assign(Object.assign({}, state.comments[commentCid]), { clients }) }),
                };
            });
        });
        // when publishing a comment, you don't yet know its CID
        // so when a new comment is fetched, check to see if it's your own
        // comment, and if yes, add the CID to your account comments database
        // if comment.timestamp isn't defined, it means the next update will contain the timestamp and author
        // which is used in addCidToAccountComment
        if (!(comment === null || comment === void 0 ? void 0 : comment.timestamp)) {
            (_d = comment === null || comment === void 0 ? void 0 : comment.once) === null || _d === void 0 ? void 0 : _d.call(comment, "update", () => liveComments[commentCid] === comment &&
                accountsStore
                    .getState()
                    .accountsActionsInternal.addCidToAccountComment(comment)
                    .catch((error) => withLogTags(log, {
                    cid: comment === null || comment === void 0 ? void 0 : comment.cid,
                    parentCid: comment === null || comment === void 0 ? void 0 : comment.parentCid,
                    publicKey: comment === null || comment === void 0 ? void 0 : comment.communityPublicKey,
                }).error("accountsActionsInternal.addCidToAccountComment error", {
                    commentCid: comment.cid,
                    errorCode: getLogErrorCode(error),
                })));
        }
    };
    // pkc-js stop() marks the comment stopped before it tears down the update loop, and update()
    // in between joins that loop, after which the comment never updates again
    const waitForLiveCommentStops = (commentCid) => __awaiter(void 0, void 0, void 0, function* () {
        while (liveCommentStops[commentCid]) {
            yield liveCommentStops[commentCid];
        }
    });
    // addCommentToStore passes cacheChecked, because it has read the cache already
    const ensureLiveComment = (commentCid, account, commentData, options) => __awaiter(void 0, void 0, void 0, function* () {
        yield waitForLiveCommentStops(commentCid);
        if (liveComments[commentCid]) {
            return liveComments[commentCid];
        }
        if (liveCommentPromises[commentCid]) {
            return liveCommentPromises[commentCid];
        }
        const liveCommentPromise = (() => __awaiter(void 0, void 0, void 0, function* () {
            var _a, _b;
            // Whichever action creates the live comment, seed it from the cache: a comment created
            // without its CommentIpfs emits that alone first, which would replace a cached CommentUpdate.
            const cachedCommentData = (options === null || options === void 0 ? void 0 : options.cacheChecked)
                ? undefined
                : yield readCachedComment(commentCid);
            // A settings change can replace the owner while createComment is awaiting the client.
            // Do not start the old instance or leave future subscribers attached to it.
            while (true) {
                const owner = getCurrentAccount(account);
                if (!owner)
                    throw Error("comment client was retired");
                const client = owner.pkc;
                const release = retainClient(client);
                let adopted = false;
                try {
                    const comment = normalizeCommentCommunityAddress(yield createCommentSeededFromCache(commentCid, owner, cachedCommentData, commentData));
                    if (((_a = getCurrentAccount(owner)) === null || _a === void 0 ? void 0 : _a.pkc) !== client)
                        continue;
                    initializeComment(commentCid, comment, client);
                    const unwatch = onClientRetired(client, (replacement) => {
                        if (liveComments[commentCid] !== comment)
                            return;
                        // Prevent the old instance's stop events from settling the next cycle.
                        delete liveComments[commentCid];
                        const stopped = liveCommentStops[commentCid] || stopLiveComment(commentCid, comment, true);
                        void stopped.then(() => {
                            var _a;
                            (_a = comment.removeAllListeners) === null || _a === void 0 ? void 0 : _a.call(comment);
                            initializedComments.delete(comment);
                            releaseLiveComment(commentCid, comment);
                        });
                        if (!replacement) {
                            endOpeningUpdate(commentCid);
                            return;
                        }
                        // refreshComment restarts its own waiter. A shared loop or pending opening
                        // update has to be explicitly restarted even if no hook re-renders.
                        if (!hasCommentAutoUpdateSubscribers(commentCid) &&
                            !getState().openingUpdatesPending[commentCid])
                            return;
                        void restartComment(commentCid, replacement);
                    });
                    commentClients.set(comment, {
                        client,
                        release: () => {
                            unwatch();
                            release();
                        },
                    });
                    adopted = true;
                    return comment;
                }
                catch (error) {
                    if (((_b = getCurrentAccount(owner)) === null || _b === void 0 ? void 0 : _b.pkc) === client)
                        throw error;
                }
                finally {
                    if (!adopted)
                        release();
                }
            }
        }))();
        liveCommentPromises[commentCid] = liveCommentPromise;
        try {
            return yield liveCommentPromise;
        }
        finally {
            if (liveCommentPromises[commentCid] === liveCommentPromise) {
                delete liveCommentPromises[commentCid];
            }
        }
    });
    const requestCommentUpdate = (commentCid, comment, options) => {
        var _a;
        if (liveComments[commentCid] !== comment)
            return;
        if (options === null || options === void 0 ? void 0 : options.stopAfterNextUpdate) {
            stopCommentAfterNextUpdate[commentCid] = true;
        }
        else {
            delete stopCommentAfterNextUpdate[commentCid];
        }
        // Resolves whether update() started or attached to an update loop.
        if (typeof comment.update !== "function")
            return;
        return withClient((_a = commentClients.get(comment)) === null || _a === void 0 ? void 0 : _a.client, () => comment.update()).then(() => liveComments[commentCid] === comment, (error) => {
            if (liveComments[commentCid] !== comment)
                return false;
            const updateError = handleCommentUpdateError(commentCid, comment, error);
            withLogTags(log, { cid: commentCid, publicKey: comment === null || comment === void 0 ? void 0 : comment.communityPublicKey }).trace("comment.update error", { commentCid, errorCode: getLogErrorCode(updateError) });
            return false;
        });
    };
    // Whether the cycle update() began or joined has already ended, for a shared loop that will
    // emit nothing more until its next poll (see waitForCommentUpdateCycle).
    const isJoinedUpdateCycleSettled = (commentCid, comment) => typeof (comment === null || comment === void 0 ? void 0 : comment.updatedAt) === "number" &&
        (comment.updatingState === "succeeded" ||
            isUnchangedUpdateCycleEnd(comment.updatingState, commentCid, comment)) &&
        !shouldWaitForSparseCommentFollowup(commentCid, comment);
    const requestOpeningUpdate = (commentCid, comment) => {
        var _a;
        void ((_a = requestCommentUpdate(commentCid, comment, { stopAfterNextUpdate: true })) === null || _a === void 0 ? void 0 : _a.then((updateStarted) => {
            if (updateStarted && isJoinedUpdateCycleSettled(commentCid, comment)) {
                maybeStopCommentAfterOneShotUpdate(commentCid, comment);
                endOpeningUpdate(commentCid);
            }
        }));
    };
    const restartComment = (commentCid, replacement) => __awaiter(void 0, void 0, void 0, function* () {
        try {
            const comment = yield ensureLiveComment(commentCid, replacement, getState().comments[commentCid]);
            if (hasCommentAutoUpdateSubscribers(commentCid))
                requestCommentUpdate(commentCid, comment);
            else if (getState().openingUpdatesPending[commentCid])
                requestOpeningUpdate(commentCid, comment);
            else if (!pendingRefreshes[commentCid])
                maybeReleaseStoppedLiveComment(commentCid, comment);
        }
        catch (error) {
            endOpeningUpdate(commentCid);
            addCommentError(commentCid, toCommentUpdateError(error));
            setLoadFailed(commentCid);
        }
    });
    // Waits for the update cycle that startUpdate() begins or joins. pkc-js runs one update loop
    // per CID: when another instance already updates this comment (for example the account's own
    // reply, whose update subscribes to its post), update() mirrors that shared loop instead of
    // starting a cycle, and when auto-update subscribers keep this comment updating, update() does
    // nothing. Either loop only emits again on its next poll, up to a minute later on a quiet
    // community, but its latest CommentUpdate is current, so joining a loop that has already
    // settled settles as soon as update() returns.
    const waitForCommentUpdateCycle = (commentCid, comment, startUpdate) => new Promise((resolve, reject) => {
        var _a, _b, _c;
        let settled = false;
        const settle = () => {
            settled = true;
            cleanup();
            resolve(normalizeCommentCommunityAddress(utils.clone(comment)));
        };
        const isSettledUpdatingState = (updatingState) => updatingState === "succeeded" ||
            isUnchangedUpdateCycleEnd(updatingState, commentCid, comment);
        const onUpdatingStateChange = (updatingState) => {
            var _a;
            // Nothing else waits for this cycle, which may never end, e.g. without a CommentUpdate, so
            // settle at its next retry, where the store stops the comment if nothing else uses it.
            if (updatingState === "waiting-retry" && refreshesOutlivedSubscribers[commentCid]) {
                settle();
                return;
            }
            if (isSettledUpdatingState(updatingState)) {
                if (shouldWaitForSparseCommentFollowup(commentCid, comment)) {
                    return;
                }
                settle();
                return;
            }
            if (updatingState === "failed") {
                settled = true;
                cleanup();
                reject(((_a = getState().errors[commentCid]) === null || _a === void 0 ? void 0 : _a.slice(-1)[0]) || Error("comment update failed"));
            }
        };
        const onError = (error) => {
            settled = true;
            cleanup();
            reject(error);
        };
        let unwatch;
        const cleanup = () => {
            unwatch === null || unwatch === void 0 ? void 0 : unwatch();
            removeCommentListener(comment, "updatingstatechange", onUpdatingStateChange);
            removeCommentListener(comment, "error", onError);
        };
        const binding = commentClients.get(comment);
        if (!binding || liveComments[commentCid] !== comment) {
            reject(retiredDuringRefresh);
            return;
        }
        unwatch = onClientRetired(binding.client, () => {
            settled = true;
            cleanup();
            reject(retiredDuringRefresh);
        });
        (_a = comment === null || comment === void 0 ? void 0 : comment.on) === null || _a === void 0 ? void 0 : _a.call(comment, "updatingstatechange", onUpdatingStateChange);
        (_b = comment === null || comment === void 0 ? void 0 : comment.on) === null || _b === void 0 ? void 0 : _b.call(comment, "error", onError);
        void ((_c = startUpdate()) === null || _c === void 0 ? void 0 : _c.then((updateStarted) => {
            if (!updateStarted || settled || !isJoinedUpdateCycleSettled(commentCid, comment)) {
                return;
            }
            // No event will end this cycle, so detach a one-shot update here as the event would.
            maybeStopCommentAfterOneShotUpdate(commentCid, comment);
            settle();
        }));
    });
    return {
        comments: {},
        errors: {},
        openingUpdatesPending: {},
        loadFailed: {},
        addCommentToStore(commentCid, account, commentData) {
            return __awaiter(this, void 0, void 0, function* () {
                const { comments } = getState();
                const pendingKey = commentCid + account.id;
                // comment is in store already, do nothing
                let comment = comments[commentCid];
                if (comment || pkcGetCommentPending[pendingKey]) {
                    return;
                }
                pkcGetCommentPending[pendingKey] = true;
                // only hooks that leave during this fetch end its failing update early
                delete oneShotUpdateConsumersLeft[commentCid];
                try {
                    // try to find comment in database
                    const owner = getCurrentAccount(account);
                    if (!owner)
                        throw Error("comment client was retired");
                    comment = yield withClient(owner.pkc, () => getCommentFromDatabase(commentCid, owner, commentData));
                    if (!comment) {
                        comment = yield ensureLiveComment(commentCid, account, commentData, {
                            cacheChecked: true,
                        });
                        comment = normalizeCommentCommunityAddress(comment);
                        withLogTags(log, { cid: commentCid, publicKey: comment === null || comment === void 0 ? void 0 : comment.communityPublicKey })("commentsStore.addCommentToStore", { commentCid, updatingState: comment === null || comment === void 0 ? void 0 : comment.updatingState });
                        setState((state) => ({
                            comments: Object.assign(Object.assign({}, state.comments), { [commentCid]: utils.clone(comment) }),
                            openingUpdatesPending: Object.assign(Object.assign({}, state.openingUpdatesPending), { [commentCid]: true }),
                        }));
                    }
                    else {
                        comment = normalizeCommentCommunityAddress(comment);
                        setState((state) => ({
                            comments: Object.assign(Object.assign({}, state.comments), { [commentCid]: utils.clone(comment) }),
                            openingUpdatesPending: Object.assign(Object.assign({}, state.openingUpdatesPending), { [commentCid]: true }),
                        }));
                        // add comment replies pages to repliesPagesStore so they can be used in useComment
                        repliesPagesStore.getState().addRepliesPageCommentsToStore(comment);
                        comment = yield ensureLiveComment(commentCid, account, mergeCommentData(commentCid, comment, commentData), { cacheChecked: true });
                    }
                    // A handoff can occur after ensureLiveComment returns and before the store
                    // marks the opening update pending. In that case the old loop has already left.
                    if (comment && liveComments[commentCid] !== comment) {
                        comment = yield ensureLiveComment(commentCid, account, getState().comments[commentCid]);
                    }
                    if (comment)
                        requestOpeningUpdate(commentCid, comment);
                }
                catch (e) {
                    endOpeningUpdate(commentCid);
                    addCommentError(commentCid, e);
                    setLoadFailed(commentCid);
                    throw e;
                }
                finally {
                    pkcGetCommentPending[pendingKey] = false;
                }
            });
        },
        startCommentAutoUpdate(commentCid, subscriberId, account, commentData) {
            return __awaiter(this, void 0, void 0, function* () {
                const hadAutoUpdateSubscribers = hasCommentAutoUpdateSubscribers(commentCid);
                commentAutoUpdateSubscribers[commentCid] = Object.assign(Object.assign({}, (commentAutoUpdateSubscribers[commentCid] || {})), { [subscriberId]: true });
                delete refreshesOutlivedSubscribers[commentCid];
                if (hadAutoUpdateSubscribers && liveComments[commentCid]) {
                    return;
                }
                const storedComment = getState().comments[commentCid];
                const liveComment = yield ensureLiveComment(commentCid, account, mergeCommentData(commentCid, storedComment, commentData));
                if (!storedComment) {
                    setState((state) => ({
                        comments: Object.assign(Object.assign({}, state.comments), { [commentCid]: utils.clone(liveComment) }),
                    }));
                }
                if (!hasCommentAutoUpdateSubscribers(commentCid)) {
                    if (deferStopUntilRequestedUpdateEnds(commentCid)) {
                        return;
                    }
                    yield stopLiveComment(commentCid, liveComment);
                    maybeReleaseStoppedLiveComment(commentCid, liveComment);
                    return;
                }
                requestCommentUpdate(commentCid, liveComment);
            });
        },
        stopCommentAutoUpdate(commentCid, subscriberId) {
            return __awaiter(this, void 0, void 0, function* () {
                if (commentAutoUpdateSubscribers[commentCid]) {
                    delete commentAutoUpdateSubscribers[commentCid][subscriberId];
                    if (Object.keys(commentAutoUpdateSubscribers[commentCid]).length === 0) {
                        delete commentAutoUpdateSubscribers[commentCid];
                    }
                }
                if (pendingRefreshes[commentCid] && !hasCommentAutoUpdateSubscribers(commentCid)) {
                    refreshesOutlivedSubscribers[commentCid] = true;
                }
                markOneShotUpdateConsumerLeft(commentCid);
                if (hasCommentAutoUpdateSubscribers(commentCid) ||
                    deferStopUntilRequestedUpdateEnds(commentCid)) {
                    return;
                }
                delete stopCommentAfterNextUpdate[commentCid];
                delete oneShotUpdateConsumersLeft[commentCid];
                const liveComment = liveComments[commentCid];
                yield stopLiveComment(commentCid, liveComment);
                maybeReleaseStoppedLiveComment(commentCid, liveComment);
            });
        },
        // keeps a failing update requested on open retrying while a hook waits for it
        addOpeningUpdateWaiter(commentCid, waiterId) {
            openingUpdateWaiters[commentCid] = Object.assign(Object.assign({}, openingUpdateWaiters[commentCid]), { [waiterId]: true });
        },
        removeOpeningUpdateWaiter(commentCid, waiterId) {
            if (!openingUpdateWaiters[commentCid]) {
                return;
            }
            delete openingUpdateWaiters[commentCid][waiterId];
            if (!hasOpeningUpdateWaiters(commentCid)) {
                delete openingUpdateWaiters[commentCid];
            }
            markOneShotUpdateConsumerLeft(commentCid);
        },
        refreshComment(commentCid, account, commentData) {
            return __awaiter(this, void 0, void 0, function* () {
                // counted from the start, so a subscriber that leaves while the refresh stops the comment
                // defers its stop instead of stopping the comment again
                pendingRefreshes[commentCid] = (pendingRefreshes[commentCid] || 0) + 1;
                // a new refresh wants its whole cycle, so earlier refreshes wait for the cycle end again too
                delete refreshesOutlivedSubscribers[commentCid];
                try {
                    while (true) {
                        const storedComment = getState().comments[commentCid];
                        const liveComment = yield ensureLiveComment(commentCid, account, mergeCommentData(commentCid, storedComment, commentData));
                        if (!hasCommentAutoUpdateSubscribers(commentCid) &&
                            (liveComment === null || liveComment === void 0 ? void 0 : liveComment.updatingState) !== "stopped") {
                            yield stopLiveComment(commentCid, liveComment);
                        }
                        // another stop may have begun meanwhile, e.g. when the update requested on open ended
                        yield waitForLiveCommentStops(commentCid);
                        try {
                            return yield waitForCommentUpdateCycle(commentCid, liveComment, () => requestCommentUpdate(commentCid, liveComment, {
                                stopAfterNextUpdate: !hasCommentAutoUpdateSubscribers(commentCid),
                            }));
                        }
                        catch (error) {
                            if (error !== retiredDuringRefresh)
                                throw error;
                        }
                    }
                }
                finally {
                    const remainingRefreshes = (pendingRefreshes[commentCid] || 0) - 1;
                    if (remainingRefreshes > 0) {
                        pendingRefreshes[commentCid] = remainingRefreshes;
                    }
                    else {
                        delete pendingRefreshes[commentCid];
                        delete refreshesOutlivedSubscribers[commentCid];
                    }
                    markOneShotUpdateConsumerLeft(commentCid);
                }
            });
        },
    };
});
const getCommentFromDatabase = (commentCid, account, initialCommentData) => __awaiter(void 0, void 0, void 0, function* () {
    const commentData = yield commentsDatabase.getItem(commentCid);
    if (!commentData) {
        return;
    }
    try {
        const comment = normalizeCommentCommunityAddress(yield account.pkc.createComment(mergeCommentData(commentCid, commentData, initialCommentData)));
        return comment;
    }
    catch (e) {
        // need to log this always or it could silently fail in production and cache never be used
        console.error("failed pkc.createComment(cachedComment)", {
            cachedComment: commentData,
            error: e,
        });
    }
});
const readCachedComment = (commentCid) => __awaiter(void 0, void 0, void 0, function* () {
    try {
        return (yield commentsDatabase.getItem(commentCid));
    }
    catch (error) {
        withLogTags(log, { cid: commentCid }).error("commentsStore cached comment read error", {
            commentCid,
            errorCode: getLogErrorCode(error),
        });
    }
});
// Like getCommentFromDatabase, skips a cache entry pkc-js can no longer parse, e.g. after a schema
// change, and creates the comment from the caller's data alone.
const createCommentSeededFromCache = (commentCid, account, cachedCommentData, commentData) => __awaiter(void 0, void 0, void 0, function* () {
    if (cachedCommentData) {
        try {
            return yield account.pkc.createComment(normalizeCommentCommunityAddress(mergeCommentData(commentCid, cachedCommentData, commentData)));
        }
        catch (error) {
            console.error("failed pkc.createComment(cachedComment)", {
                cachedComment: cachedCommentData,
                error,
            });
        }
    }
    return account.pkc.createComment(normalizeCommentCommunityAddress(mergeCommentData(commentCid, commentData)));
});
// reset store in between tests
const originalState = commentsStore.getState();
// async function because some stores have async init
export const resetCommentsStore = () => __awaiter(void 0, void 0, void 0, function* () {
    pkcGetCommentPending = {};
    for (const commentCid in commentAutoUpdateSubscribers) {
        delete commentAutoUpdateSubscribers[commentCid];
    }
    for (const commentCid in openingUpdateWaiters) {
        delete openingUpdateWaiters[commentCid];
    }
    for (const commentCid in stopCommentAfterNextUpdate) {
        delete stopCommentAfterNextUpdate[commentCid];
    }
    for (const commentCid in sparseCommentFollowupRequested) {
        delete sparseCommentFollowupRequested[commentCid];
    }
    for (const commentCid in commentUpdateAttemptFailed) {
        delete commentUpdateAttemptFailed[commentCid];
    }
    for (const commentCid in pendingRefreshes) {
        delete pendingRefreshes[commentCid];
    }
    for (const commentCid in refreshesOutlivedSubscribers) {
        delete refreshesOutlivedSubscribers[commentCid];
    }
    for (const commentCid in oneShotUpdateConsumersLeft) {
        delete oneShotUpdateConsumersLeft[commentCid];
    }
    for (const commentCid in liveCommentPromises) {
        delete liveCommentPromises[commentCid];
    }
    for (const commentCid in liveCommentStops) {
        delete liveCommentStops[commentCid];
    }
    for (const commentCid in liveComments) {
        delete liveComments[commentCid];
    }
    // remove all event listeners
    yield Promise.all(listeners.map((listener) => __awaiter(void 0, void 0, void 0, function* () {
        var _a, _b;
        try {
            if (typeof (listener === null || listener === void 0 ? void 0 : listener.stop) === "function") {
                yield listener.stop();
            }
        }
        catch (_c) { }
        (_a = commentClients.get(listener)) === null || _a === void 0 ? void 0 : _a.release();
        commentClients.delete(listener);
        initializedComments.delete(listener);
        trackedListeners.delete(listener);
        (_b = listener === null || listener === void 0 ? void 0 : listener.removeAllListeners) === null || _b === void 0 ? void 0 : _b.call(listener);
    })));
    listeners.length = 0;
    // destroy all component subscriptions to the store
    commentsStore.destroy();
    // restore original state
    commentsStore.setState(originalState);
});
// reset database and store in between tests
export const resetCommentsDatabaseAndStore = () => __awaiter(void 0, void 0, void 0, function* () {
    yield localForageLru.createInstance({ name: "bitsocialReactHooks-comments" }).clear();
    yield resetCommentsStore();
});
export default commentsStore;
//# sourceMappingURL=comments-store.js.map