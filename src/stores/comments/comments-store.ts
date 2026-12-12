import localForageLru from "../../lib/localforage-lru";
const commentsDatabase = localForageLru.createInstance({
  name: "bitsocialReactHooks-comments",
  size: 5000,
});
import Logger from "@pkcprotocol/pkc-logger";
import { getLogErrorCode, withLogTags } from "../../lib/log-tags";
export const log = Logger({ namespace: "bitsocial-react-hooks:comments:stores" });
import { Comment, Comments, Account } from "../../types";
import utils from "../../lib/utils";
import createStore from "zustand";
import accountsStore from "../accounts";
import {
  getCurrentAccount,
  isClientRetired,
  onClientRetired,
  retainClient,
  withClient,
} from "../accounts/client-lifecycle";
import repliesPagesStore from "../replies-pages";
import { normalizeCommentCommunityAddress } from "../../lib/pkc-compat";

let pkcGetCommentPending: { [key: string]: boolean } = {};
const liveComments: { [commentCid: string]: Comment } = {};
const commentClients = new WeakMap<Comment, { client: any; release: () => void }>();
const retiredDuringRefresh = Symbol("retiredDuringRefresh");
const liveCommentPromises: { [commentCid: string]: Promise<Comment> | undefined } = {};
// settles when every comment.stop() in progress for the CID has returned
const liveCommentStops: { [commentCid: string]: Promise<void> | undefined } = {};
const commentAutoUpdateSubscribers: {
  [commentCid: string]: { [subscriberId: string]: true };
} = {};
// hooks and stores waiting for the update requested on open: a frozen useComment until it
// settles, and the authors-comments store, which never leaves
const openingUpdateWaiters: {
  [commentCid: string]: { [waiterId: string]: true };
} = {};
const stopCommentAfterNextUpdate: { [commentCid: string]: boolean } = {};
const sparseCommentFollowupRequested: { [commentCid: string]: boolean } = {};
// set when the current update attempt emitted an error, until the next attempt starts
const commentUpdateAttemptFailed: { [commentCid: string]: boolean } = {};
// refreshComment calls waiting for their update cycle to end
const pendingRefreshes: { [commentCid: string]: number } = {};
// CIDs whose pending refreshes outlived the last auto-update subscriber, e.g. the hook that called
// refresh() unmounted
const refreshesOutlivedSubscribers: { [commentCid: string]: true } = {};
// CIDs whose last hook or refresh left while their one-shot update may still be retrying
const oneShotUpdateConsumersLeft: { [commentCid: string]: true } = {};
const initializedComments = new WeakSet<object>();
const trackedListeners = new WeakSet<object>();

// reset all event listeners in between tests
export const listeners: any = [];

export type CommentsState = {
  comments: Comments;
  errors: { [commentCid: string]: Error[] };
  // CIDs whose update requested by addCommentToStore has not ended yet. A frozen useComment or
  // useComments waits for it, so a copy cached on an earlier visit is not frozen in place.
  openingUpdatesPending: { [commentCid: string]: true };
  // CIDs whose last load failed: pkc-js reported "failed" (a non-retriable error, e.g. an invalid
  // signature), comment.update() rejected, or the store could not create the comment. Kept until a
  // load succeeds, because the "stopped" that follows when pkc-js or the store stops the failed
  // comment replaces its updatingState, and pkc-js retries a failed CommentUpdate at the
  // community's next update.
  loadFailed: { [commentCid: string]: true };
  addCommentToStore: Function;
  startCommentAutoUpdate: Function;
  stopCommentAutoUpdate: Function;
  addOpeningUpdateWaiter: Function;
  removeOpeningUpdateWaiter: Function;
  refreshComment: Function;
};

const removeCommentListener = (comment: any, event: string, listener: (...args: any[]) => void) => {
  if (typeof comment?.off === "function") {
    comment.off(event, listener);
    return;
  }
  if (typeof comment?.removeListener === "function") {
    comment.removeListener(event, listener);
  }
};

const getCommentAutoUpdateSubscribersCount = (commentCid: string) =>
  Object.keys(commentAutoUpdateSubscribers[commentCid] || {}).length;

const hasCommentAutoUpdateSubscribers = (commentCid: string) =>
  getCommentAutoUpdateSubscribersCount(commentCid) > 0;

const hasOpeningUpdateWaiters = (commentCid: string) =>
  Object.keys(openingUpdateWaiters[commentCid] || {}).length > 0;

// hooks and refreshes that keep a failing one-shot update retrying
const hasOneShotUpdateConsumers = (commentCid: string) =>
  hasCommentAutoUpdateSubscribers(commentCid) ||
  hasOpeningUpdateWaiters(commentCid) ||
  (Boolean(pendingRefreshes[commentCid]) && !refreshesOutlivedSubscribers[commentCid]);

const markOneShotUpdateConsumerLeft = (commentCid: string) => {
  if (!hasOneShotUpdateConsumers(commentCid)) {
    oneShotUpdateConsumersLeft[commentCid] = true;
  }
};

const mergeCommentData = (
  commentCid: string,
  ...commentDataList: (Comment | undefined)[]
): Comment => {
  const mergedCommentData: Comment = { cid: commentCid };
  for (const commentData of commentDataList) {
    if (commentData && typeof commentData === "object") {
      Object.assign(mergedCommentData, utils.clone(commentData));
    }
  }
  mergedCommentData.cid = commentCid;
  return mergedCommentData;
};

const releaseLiveComment = (commentCid: string, comment?: Comment) => {
  const liveComment = comment || liveComments[commentCid];
  if (liveComment) {
    commentClients.get(liveComment)?.release();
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

const maybeReleaseStoppedLiveComment = (commentCid: string, comment?: Comment) => {
  if (!comment || hasCommentAutoUpdateSubscribers(commentCid)) {
    return;
  }
  if (liveComments[commentCid] !== comment) {
    return;
  }
  releaseLiveComment(commentCid, comment);
};

// returns the same object when nothing changes, so the store doesn't notify for nothing
const getNextLoadFailed = (
  loadFailed: CommentsState["loadFailed"],
  commentCid: string,
  failed: boolean,
) => {
  if (Boolean(loadFailed[commentCid]) === failed) {
    return loadFailed;
  }
  const nextLoadFailed = { ...loadFailed };
  if (failed) {
    nextLoadFailed[commentCid] = true;
  } else {
    delete nextLoadFailed[commentCid];
  }
  return nextLoadFailed;
};

const commentsStore = createStore<CommentsState>((setState: Function, getState: Function) => {
  const addCommentError = (commentCid: string, error: Error) => {
    setState((state: CommentsState) => {
      let commentErrors = state.errors[commentCid] || [];
      commentErrors = [...commentErrors, error];
      return { ...state, errors: { ...state.errors, [commentCid]: commentErrors } };
    });
  };

  const setLoadFailed = (commentCid: string) => {
    setState((state: CommentsState) => {
      const loadFailed = getNextLoadFailed(state.loadFailed, commentCid, true);
      return loadFailed === state.loadFailed ? state : { loadFailed };
    });
  };

  const persistComment = async (commentCid: string, snapshot: Comment) => {
    // Store the update before the database write. pkc-js emits "updatingstatechange" right after
    // "update", so waiting on the write would let "succeeded" land on a CID-only entry, and a
    // frozen useComment would settle on that empty shell.
    setState((state: CommentsState) => ({
      comments: { ...state.comments, [commentCid]: snapshot },
    }));

    // The page store retains child objects by reference. Isolate only the preloaded
    // pages from the snapshot already taken at the live update boundary.
    const pages = snapshot.replies?.pages;
    repliesPagesStore.getState().addRepliesPageCommentsToStore({
      cid: snapshot.cid,
      communityPublicKey: snapshot.communityPublicKey,
      replies: pages && typeof pages === "object" ? { pages: utils.clone(pages) } : undefined,
    });

    await commentsDatabase.setItem(commentCid, snapshot);
    withLogTags(log, {
      cid: commentCid,
      publicKey: snapshot.communityPublicKey,
      parentCid: snapshot.parentCid,
    })("commentsStore comment update", { commentCid, updatedAt: snapshot.updatedAt });
  };

  const clearCommentUpdateFollowup = (commentCid: string) => {
    delete sparseCommentFollowupRequested[commentCid];
  };

  const endOpeningUpdate = (commentCid: string) => {
    if (!getState().openingUpdatesPending[commentCid]) {
      return;
    }
    setState((state: CommentsState) => {
      const openingUpdatesPending = { ...state.openingUpdatesPending };
      delete openingUpdatesPending[commentCid];
      return { openingUpdatesPending };
    });
  };

  // When the last auto-update subscriber leaves during the opening update or a refresh, stopping
  // would abort it and leave a frozen useComment on a cached copy or a refresh that never
  // settles, so stop when that update ends instead.
  const deferStopUntilRequestedUpdateEnds = (commentCid: string) => {
    if (!getState().openingUpdatesPending[commentCid] && !pendingRefreshes[commentCid]) {
      return false;
    }
    stopCommentAfterNextUpdate[commentCid] = true;
    return true;
  };

  // ensureLiveComment waits for these before it hands the comment out again
  const trackLiveCommentStop = (commentCid: string, stopCall: unknown) => {
    const stopped = Promise.resolve(stopCall).then(
      () => {},
      () => {},
    );
    const previousStops = liveCommentStops[commentCid];
    const stops = previousStops ? Promise.all([previousStops, stopped]).then(() => {}) : stopped;
    liveCommentStops[commentCid] = stops;
    void stops.then(() => {
      if (liveCommentStops[commentCid] === stops) {
        delete liveCommentStops[commentCid];
      }
    });
  };

  const stopLiveComment = async (commentCid: string, comment?: Comment, replacing = false) => {
    clearCommentUpdateFollowup(commentCid);
    // a stopped comment gets no further update from this cycle
    if (!replacing) endOpeningUpdate(commentCid);
    const liveComment = comment || liveComments[commentCid];
    if (typeof liveComment?.stop !== "function") {
      return;
    }
    try {
      const stopCall = liveComment.stop();
      trackLiveCommentStop(commentCid, stopCall);
      await stopCall;
    } catch (error) {
      withLogTags(log, { cid: commentCid, publicKey: liveComment?.communityPublicKey }).trace(
        "comment.stop error",
        { commentCid, errorCode: getLogErrorCode(error) },
      );
    }
  };

  const maybeStopCommentAfterOneShotUpdate = (commentCid: string, comment: Comment) => {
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

  const toCommentUpdateError = (error: unknown) =>
    error instanceof Error ? error : Error("comment update failed");

  const emitCommentError = (comment: Comment, error: Error) => {
    const emit = (comment as any)?.emit;
    if (typeof emit !== "function") {
      return;
    }
    try {
      emit.call(comment, "error", error);
    } catch (emitError) {
      if (emitError !== error) {
        withLogTags(log, {
          cid: comment?.cid,
          parentCid: comment?.parentCid,
          publicKey: comment?.communityPublicKey,
        }).trace("comment.update error event error", {
          commentCid: comment.cid,
          errorCode: getLogErrorCode(emitError),
        });
      }
    }
  };

  const handleCommentUpdateError = (commentCid: string, comment: Comment, error: unknown) => {
    const updateError = toCommentUpdateError(error);
    clearCommentUpdateFollowup(commentCid);

    if (!getState().errors[commentCid]?.includes(updateError)) {
      emitCommentError(comment, updateError);
      if (!getState().errors[commentCid]?.includes(updateError)) {
        addCommentError(commentCid, updateError);
      }
    }
    setLoadFailed(commentCid);

    maybeStopCommentAfterOneShotUpdate(commentCid, comment);
    endOpeningUpdate(commentCid);
    return updateError;
  };

  const isSparseCommentUpdate = (comment: Comment) => !!comment?.timestamp && !comment?.updatedAt;

  // A CID-only comment update can settle after immutable IPFS data; one follow-up
  // update gives PKC a chance to load mutable community data such as replies.
  const shouldRequestSparseCommentFollowup = (commentCid: string, comment: Comment) =>
    !sparseCommentFollowupRequested[commentCid] &&
    (stopCommentAfterNextUpdate[commentCid] || hasCommentAutoUpdateSubscribers(commentCid)) &&
    isSparseCommentUpdate(comment);

  const shouldWaitForSparseCommentFollowup = (commentCid: string, comment: Comment) =>
    sparseCommentFollowupRequested[commentCid] && isSparseCommentUpdate(comment);

  // pkc-js ends an update cycle that found no newer CommentUpdate with "waiting-retry". A
  // retriable failure also ends in "waiting-retry", after an error event, and must keep retrying.
  // Once the comment has a CommentUpdate, an error-free "waiting-retry" settles a one-shot update
  // or refresh; until then, keep waiting for the first one.
  const isUnchangedUpdateCycleEnd = (updatingState: string, commentCid: string, comment: Comment) =>
    updatingState === "waiting-retry" &&
    !commentUpdateAttemptFailed[commentCid] &&
    typeof comment?.updatedAt === "number";

  // A one-shot update keeps retrying after a retriable error while anything waits for it, and for
  // callers that never register. Once the hooks and refreshes that used it have all left, e.g. a
  // frozen useComment of a comment whose community is unreachable unmounted, its next retry ends
  // it instead of retrying for the rest of the session.
  const isUnusedOneShotRetry = (updatingState: string, commentCid: string) =>
    updatingState === "waiting-retry" &&
    Boolean(stopCommentAfterNextUpdate[commentCid]) &&
    Boolean(oneShotUpdateConsumersLeft[commentCid]) &&
    !hasOneShotUpdateConsumers(commentCid);

  const initializeComment = (commentCid: string, comment: Comment, client: Account["pkc"]) => {
    if (!trackedListeners.has(comment)) {
      trackedListeners.add(comment);
      listeners.push(comment);
    }
    if (initializedComments.has(comment as object)) {
      liveComments[commentCid] = comment;
      return;
    }
    initializedComments.add(comment as object);
    liveComments[commentCid] = comment;

    comment?.on?.("update", async (updatedComment: Comment) => {
      // A released one-shot comment can be updated again by another caller. Keep its
      // cache current without accepting an old client's data or settling a new loop.
      const live = liveComments[commentCid];
      const stored = getState().comments[commentCid];
      if (isClientRetired(client) || (live && live !== comment)) return;
      if (!live && (!stored || (updatedComment.updatedAt ?? 0) < (stored.updatedAt ?? 0))) return;
      updatedComment = normalizeCommentCommunityAddress(utils.clone(updatedComment)) as Comment;
      // A newer CommentUpdate ends the opening update, also for a reply whose cycle pkc-js never
      // ends. pkc-js emits "update" for other changes too, like a resolved author name.
      const isNewerCommentUpdate = (updatedComment.updatedAt ?? 0) > (stored?.updatedAt ?? 0);
      const persisted = persistComment(commentCid, updatedComment);
      if (isNewerCommentUpdate && liveComments[commentCid] === comment) {
        endOpeningUpdate(commentCid);
      }
      await persisted;
    });

    comment?.on?.("updatingstatechange", (updatingState: string) => {
      if (liveComments[commentCid] !== comment) return;
      setState((state: CommentsState) => ({
        comments: {
          ...state.comments,
          [commentCid]: { ...state.comments[commentCid], updatingState },
        },
        loadFailed:
          updatingState === "failed" || updatingState === "succeeded"
            ? getNextLoadFailed(state.loadFailed, commentCid, updatingState === "failed")
            : state.loadFailed,
      }));

      if (
        updatingState === "succeeded" &&
        shouldRequestSparseCommentFollowup(commentCid, comment)
      ) {
        sparseCommentFollowupRequested[commentCid] = true;
        requestCommentUpdate(commentCid, comment, {
          stopAfterNextUpdate: !!stopCommentAfterNextUpdate[commentCid],
        });
        return;
      }

      if (
        updatingState === "succeeded" &&
        (comment.updatedAt || sparseCommentFollowupRequested[commentCid])
      ) {
        clearCommentUpdateFollowup(commentCid);
      }
      if (updatingState === "failed") {
        clearCommentUpdateFollowup(commentCid);
      }

      if (
        updatingState === "succeeded" ||
        updatingState === "failed" ||
        isUnchangedUpdateCycleEnd(updatingState, commentCid, comment) ||
        isUnusedOneShotRetry(updatingState, commentCid)
      ) {
        maybeStopCommentAfterOneShotUpdate(commentCid, comment);
        endOpeningUpdate(commentCid);
      }
      if (updatingState !== "waiting-retry") {
        delete commentUpdateAttemptFailed[commentCid];
      }
    });

    comment?.on?.("error", (error: Error) => {
      if (liveComments[commentCid] !== comment) return;
      commentUpdateAttemptFailed[commentCid] = true;
      addCommentError(commentCid, error);
    });

    // set clients on comment so the frontend can display it, dont persist in db because a reload cancels updating
    utils.clientsOnStateChange(
      comment?.clients,
      (clientState: string, clientType: string, clientUrl: string, chainTicker?: string) => {
        if (liveComments[commentCid] !== comment) return;
        setState((state: CommentsState) => {
          // make sure not undefined, sometimes happens in e2e tests
          if (!state.comments[commentCid]) {
            return {};
          }
          const clients = { ...state.comments[commentCid]?.clients };
          const client = { state: clientState };
          if (chainTicker) {
            const chainProviders = { ...clients[clientType][chainTicker], [clientUrl]: client };
            clients[clientType] = { ...clients[clientType], [chainTicker]: chainProviders };
          } else {
            clients[clientType] = { ...clients[clientType], [clientUrl]: client };
          }
          return {
            comments: {
              ...state.comments,
              [commentCid]: { ...state.comments[commentCid], clients },
            },
          };
        });
      },
    );

    // when publishing a comment, you don't yet know its CID
    // so when a new comment is fetched, check to see if it's your own
    // comment, and if yes, add the CID to your account comments database
    // if comment.timestamp isn't defined, it means the next update will contain the timestamp and author
    // which is used in addCidToAccountComment
    if (!comment?.timestamp) {
      comment?.once?.(
        "update",
        () =>
          liveComments[commentCid] === comment &&
          accountsStore
            .getState()
            .accountsActionsInternal.addCidToAccountComment(comment)
            .catch((error: any) =>
              withLogTags(log, {
                cid: comment?.cid,
                parentCid: comment?.parentCid,
                publicKey: comment?.communityPublicKey,
              }).error("accountsActionsInternal.addCidToAccountComment error", {
                commentCid: comment.cid,
                errorCode: getLogErrorCode(error),
              }),
            ),
      );
    }
  };

  // pkc-js stop() marks the comment stopped before it tears down the update loop, and update()
  // in between joins that loop, after which the comment never updates again
  const waitForLiveCommentStops = async (commentCid: string) => {
    while (liveCommentStops[commentCid]) {
      await liveCommentStops[commentCid];
    }
  };

  // addCommentToStore passes cacheChecked, because it has read the cache already
  const ensureLiveComment = async (
    commentCid: string,
    account: Account,
    commentData?: Comment,
    options?: { cacheChecked?: boolean },
  ) => {
    await waitForLiveCommentStops(commentCid);
    if (liveComments[commentCid]) {
      return liveComments[commentCid];
    }
    if (liveCommentPromises[commentCid]) {
      return liveCommentPromises[commentCid] as Promise<Comment>;
    }

    const liveCommentPromise = (async () => {
      // Whichever action creates the live comment, seed it from the cache: a comment created
      // without its CommentIpfs emits that alone first, which would replace a cached CommentUpdate.
      const cachedCommentData = options?.cacheChecked
        ? undefined
        : await readCachedComment(commentCid);
      // A settings change can replace the owner while createComment is awaiting the client.
      // Do not start the old instance or leave future subscribers attached to it.
      while (true) {
        const owner = getCurrentAccount(account);
        if (!owner) throw Error("comment client was retired");
        const client = owner.pkc;
        const release = retainClient(client);
        let adopted = false;
        try {
          const comment = normalizeCommentCommunityAddress(
            await createCommentSeededFromCache(commentCid, owner, cachedCommentData, commentData),
          ) as Comment;
          if (getCurrentAccount(owner)?.pkc !== client) continue;
          initializeComment(commentCid, comment, client);
          const unwatch = onClientRetired(client, (replacement) => {
            if (liveComments[commentCid] !== comment) return;
            // Prevent the old instance's stop events from settling the next cycle.
            delete liveComments[commentCid];
            const stopped =
              liveCommentStops[commentCid] || stopLiveComment(commentCid, comment, true);
            void stopped.then(() => {
              comment.removeAllListeners?.();
              initializedComments.delete(comment);
              releaseLiveComment(commentCid, comment);
            });
            if (!replacement) {
              endOpeningUpdate(commentCid);
              return;
            }
            // refreshComment restarts its own waiter. A shared loop or pending opening
            // update has to be explicitly restarted even if no hook re-renders.
            if (
              !hasCommentAutoUpdateSubscribers(commentCid) &&
              !getState().openingUpdatesPending[commentCid]
            )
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
        } catch (error) {
          if (getCurrentAccount(owner)?.pkc === client) throw error;
        } finally {
          if (!adopted) release();
        }
      }
    })();
    liveCommentPromises[commentCid] = liveCommentPromise;

    try {
      return await liveCommentPromise;
    } finally {
      if (liveCommentPromises[commentCid] === liveCommentPromise) {
        delete liveCommentPromises[commentCid];
      }
    }
  };

  const requestCommentUpdate = (
    commentCid: string,
    comment: Comment,
    options?: { stopAfterNextUpdate?: boolean },
  ) => {
    if (liveComments[commentCid] !== comment) return;
    if (options?.stopAfterNextUpdate) {
      stopCommentAfterNextUpdate[commentCid] = true;
    } else {
      delete stopCommentAfterNextUpdate[commentCid];
    }

    // Resolves whether update() started or attached to an update loop.
    if (typeof comment.update !== "function") return;
    return withClient(commentClients.get(comment)?.client, () => comment.update()).then(
      () => liveComments[commentCid] === comment,
      (error: unknown) => {
        if (liveComments[commentCid] !== comment) return false;
        const updateError = handleCommentUpdateError(commentCid, comment, error);
        withLogTags(log, { cid: commentCid, publicKey: comment?.communityPublicKey }).trace(
          "comment.update error",
          { commentCid, errorCode: getLogErrorCode(updateError) },
        );
        return false;
      },
    );
  };

  // Whether the cycle update() began or joined has already ended, for a shared loop that will
  // emit nothing more until its next poll (see waitForCommentUpdateCycle).
  const isJoinedUpdateCycleSettled = (commentCid: string, comment: Comment) =>
    typeof comment?.updatedAt === "number" &&
    (comment.updatingState === "succeeded" ||
      isUnchangedUpdateCycleEnd(comment.updatingState, commentCid, comment)) &&
    !shouldWaitForSparseCommentFollowup(commentCid, comment);

  const requestOpeningUpdate = (commentCid: string, comment: Comment) => {
    void requestCommentUpdate(commentCid, comment, { stopAfterNextUpdate: true })?.then(
      (updateStarted: boolean) => {
        if (updateStarted && isJoinedUpdateCycleSettled(commentCid, comment)) {
          maybeStopCommentAfterOneShotUpdate(commentCid, comment);
          endOpeningUpdate(commentCid);
        }
      },
    );
  };

  const restartComment = async (commentCid: string, replacement: Account) => {
    try {
      const comment = await ensureLiveComment(
        commentCid,
        replacement,
        getState().comments[commentCid],
      );
      if (hasCommentAutoUpdateSubscribers(commentCid)) requestCommentUpdate(commentCid, comment);
      else if (getState().openingUpdatesPending[commentCid])
        requestOpeningUpdate(commentCid, comment);
      else if (!pendingRefreshes[commentCid]) maybeReleaseStoppedLiveComment(commentCid, comment);
    } catch (error) {
      endOpeningUpdate(commentCid);
      addCommentError(commentCid, toCommentUpdateError(error));
      setLoadFailed(commentCid);
    }
  };

  // Waits for the update cycle that startUpdate() begins or joins. pkc-js runs one update loop
  // per CID: when another instance already updates this comment (for example the account's own
  // reply, whose update subscribes to its post), update() mirrors that shared loop instead of
  // starting a cycle, and when auto-update subscribers keep this comment updating, update() does
  // nothing. Either loop only emits again on its next poll, up to a minute later on a quiet
  // community, but its latest CommentUpdate is current, so joining a loop that has already
  // settled settles as soon as update() returns.
  const waitForCommentUpdateCycle = (
    commentCid: string,
    comment: Comment,
    startUpdate: () => Promise<boolean> | undefined,
  ) =>
    new Promise<Comment>((resolve, reject) => {
      let settled = false;
      const settle = () => {
        settled = true;
        cleanup();
        resolve(normalizeCommentCommunityAddress(utils.clone(comment)) as Comment);
      };
      const isSettledUpdatingState = (updatingState: string) =>
        updatingState === "succeeded" ||
        isUnchangedUpdateCycleEnd(updatingState, commentCid, comment);

      const onUpdatingStateChange = (updatingState: string) => {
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
          reject(getState().errors[commentCid]?.slice(-1)[0] || Error("comment update failed"));
        }
      };

      const onError = (error: Error) => {
        settled = true;
        cleanup();
        reject(error);
      };

      let unwatch: (() => void) | undefined;
      const cleanup = () => {
        unwatch?.();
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
      comment?.on?.("updatingstatechange", onUpdatingStateChange);
      comment?.on?.("error", onError);

      void startUpdate()?.then((updateStarted) => {
        if (!updateStarted || settled || !isJoinedUpdateCycleSettled(commentCid, comment)) {
          return;
        }
        // No event will end this cycle, so detach a one-shot update here as the event would.
        maybeStopCommentAfterOneShotUpdate(commentCid, comment);
        settle();
      });
    });

  return {
    comments: {},
    errors: {},
    openingUpdatesPending: {},
    loadFailed: {},

    async addCommentToStore(commentCid: string, account: Account, commentData?: Comment) {
      const { comments } = getState();
      const pendingKey = commentCid + account.id;

      // comment is in store already, do nothing
      let comment: Comment | undefined = comments[commentCid];
      if (comment || pkcGetCommentPending[pendingKey]) {
        return;
      }
      pkcGetCommentPending[pendingKey] = true;
      // only hooks that leave during this fetch end its failing update early
      delete oneShotUpdateConsumersLeft[commentCid];

      try {
        // try to find comment in database
        const owner = getCurrentAccount(account);
        if (!owner) throw Error("comment client was retired");
        comment = await withClient(owner.pkc, () =>
          getCommentFromDatabase(commentCid, owner, commentData),
        );

        if (!comment) {
          comment = await ensureLiveComment(commentCid, account, commentData, {
            cacheChecked: true,
          });
          comment = normalizeCommentCommunityAddress(comment);
          withLogTags(log, { cid: commentCid, publicKey: comment?.communityPublicKey })(
            "commentsStore.addCommentToStore",
            { commentCid, updatingState: comment?.updatingState },
          );
          setState((state: CommentsState) => ({
            comments: { ...state.comments, [commentCid]: utils.clone(comment) },
            openingUpdatesPending: { ...state.openingUpdatesPending, [commentCid]: true },
          }));
        } else {
          comment = normalizeCommentCommunityAddress(comment);
          setState((state: CommentsState) => ({
            comments: { ...state.comments, [commentCid]: utils.clone(comment) },
            openingUpdatesPending: { ...state.openingUpdatesPending, [commentCid]: true },
          }));

          // add comment replies pages to repliesPagesStore so they can be used in useComment
          repliesPagesStore.getState().addRepliesPageCommentsToStore(comment);

          comment = await ensureLiveComment(
            commentCid,
            account,
            mergeCommentData(commentCid, comment, commentData),
            { cacheChecked: true },
          );
        }

        // A handoff can occur after ensureLiveComment returns and before the store
        // marks the opening update pending. In that case the old loop has already left.
        if (comment && liveComments[commentCid] !== comment) {
          comment = await ensureLiveComment(commentCid, account, getState().comments[commentCid]);
        }
        if (comment) requestOpeningUpdate(commentCid, comment);
      } catch (e: any) {
        endOpeningUpdate(commentCid);
        addCommentError(commentCid, e);
        setLoadFailed(commentCid);
        throw e;
      } finally {
        pkcGetCommentPending[pendingKey] = false;
      }
    },

    async startCommentAutoUpdate(
      commentCid: string,
      subscriberId: string,
      account: Account,
      commentData?: Comment,
    ) {
      const hadAutoUpdateSubscribers = hasCommentAutoUpdateSubscribers(commentCid);
      commentAutoUpdateSubscribers[commentCid] = {
        ...(commentAutoUpdateSubscribers[commentCid] || {}),
        [subscriberId]: true,
      };
      delete refreshesOutlivedSubscribers[commentCid];

      if (hadAutoUpdateSubscribers && liveComments[commentCid]) {
        return;
      }

      const storedComment = getState().comments[commentCid];
      const liveComment = await ensureLiveComment(
        commentCid,
        account,
        mergeCommentData(commentCid, storedComment, commentData),
      );

      if (!storedComment) {
        setState((state: CommentsState) => ({
          comments: { ...state.comments, [commentCid]: utils.clone(liveComment) },
        }));
      }

      if (!hasCommentAutoUpdateSubscribers(commentCid)) {
        if (deferStopUntilRequestedUpdateEnds(commentCid)) {
          return;
        }
        await stopLiveComment(commentCid, liveComment);
        maybeReleaseStoppedLiveComment(commentCid, liveComment);
        return;
      }

      requestCommentUpdate(commentCid, liveComment);
    },

    async stopCommentAutoUpdate(commentCid: string, subscriberId: string) {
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

      if (
        hasCommentAutoUpdateSubscribers(commentCid) ||
        deferStopUntilRequestedUpdateEnds(commentCid)
      ) {
        return;
      }

      delete stopCommentAfterNextUpdate[commentCid];
      delete oneShotUpdateConsumersLeft[commentCid];
      const liveComment = liveComments[commentCid];
      await stopLiveComment(commentCid, liveComment);
      maybeReleaseStoppedLiveComment(commentCid, liveComment);
    },

    // keeps a failing update requested on open retrying while a hook waits for it
    addOpeningUpdateWaiter(commentCid: string, waiterId: string) {
      openingUpdateWaiters[commentCid] = {
        ...openingUpdateWaiters[commentCid],
        [waiterId]: true,
      };
    },

    removeOpeningUpdateWaiter(commentCid: string, waiterId: string) {
      if (!openingUpdateWaiters[commentCid]) {
        return;
      }
      delete openingUpdateWaiters[commentCid][waiterId];
      if (!hasOpeningUpdateWaiters(commentCid)) {
        delete openingUpdateWaiters[commentCid];
      }
      markOneShotUpdateConsumerLeft(commentCid);
    },

    async refreshComment(commentCid: string, account: Account, commentData?: Comment) {
      // counted from the start, so a subscriber that leaves while the refresh stops the comment
      // defers its stop instead of stopping the comment again
      pendingRefreshes[commentCid] = (pendingRefreshes[commentCid] || 0) + 1;
      // a new refresh wants its whole cycle, so earlier refreshes wait for the cycle end again too
      delete refreshesOutlivedSubscribers[commentCid];
      try {
        while (true) {
          const storedComment = getState().comments[commentCid];
          const liveComment = await ensureLiveComment(
            commentCid,
            account,
            mergeCommentData(commentCid, storedComment, commentData),
          );

          if (
            !hasCommentAutoUpdateSubscribers(commentCid) &&
            liveComment?.updatingState !== "stopped"
          ) {
            await stopLiveComment(commentCid, liveComment);
          }
          // another stop may have begun meanwhile, e.g. when the update requested on open ended
          await waitForLiveCommentStops(commentCid);

          try {
            return await waitForCommentUpdateCycle(commentCid, liveComment, () =>
              requestCommentUpdate(commentCid, liveComment, {
                stopAfterNextUpdate: !hasCommentAutoUpdateSubscribers(commentCid),
              }),
            );
          } catch (error) {
            if (error !== retiredDuringRefresh) throw error;
          }
        }
      } finally {
        const remainingRefreshes = (pendingRefreshes[commentCid] || 0) - 1;
        if (remainingRefreshes > 0) {
          pendingRefreshes[commentCid] = remainingRefreshes;
        } else {
          delete pendingRefreshes[commentCid];
          delete refreshesOutlivedSubscribers[commentCid];
        }
        markOneShotUpdateConsumerLeft(commentCid);
      }
    },
  };
});

const getCommentFromDatabase = async (
  commentCid: string,
  account: Account,
  initialCommentData?: Comment,
) => {
  const commentData: any = await commentsDatabase.getItem(commentCid);
  if (!commentData) {
    return;
  }
  try {
    const comment = normalizeCommentCommunityAddress(
      await account.pkc.createComment(
        mergeCommentData(commentCid, commentData, initialCommentData),
      ),
    );
    return comment;
  } catch (e) {
    // need to log this always or it could silently fail in production and cache never be used
    console.error("failed pkc.createComment(cachedComment)", {
      cachedComment: commentData,
      error: e,
    });
  }
};

const readCachedComment = async (commentCid: string) => {
  try {
    return (await commentsDatabase.getItem(commentCid)) as Comment | undefined;
  } catch (error) {
    withLogTags(log, { cid: commentCid }).error("commentsStore cached comment read error", {
      commentCid,
      errorCode: getLogErrorCode(error),
    });
  }
};

// Like getCommentFromDatabase, skips a cache entry pkc-js can no longer parse, e.g. after a schema
// change, and creates the comment from the caller's data alone.
const createCommentSeededFromCache = async (
  commentCid: string,
  account: Account,
  cachedCommentData?: Comment,
  commentData?: Comment,
) => {
  if (cachedCommentData) {
    try {
      return await account.pkc.createComment(
        normalizeCommentCommunityAddress(
          mergeCommentData(commentCid, cachedCommentData, commentData),
        ),
      );
    } catch (error) {
      console.error("failed pkc.createComment(cachedComment)", {
        cachedComment: cachedCommentData,
        error,
      });
    }
  }
  return account.pkc.createComment(
    normalizeCommentCommunityAddress(mergeCommentData(commentCid, commentData)),
  );
};

// reset store in between tests
const originalState = commentsStore.getState();
// async function because some stores have async init
export const resetCommentsStore = async () => {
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
  await Promise.all(
    listeners.map(async (listener: any) => {
      try {
        if (typeof listener?.stop === "function") {
          await listener.stop();
        }
      } catch {}
      commentClients.get(listener)?.release();
      commentClients.delete(listener);
      initializedComments.delete(listener);
      trackedListeners.delete(listener);
      listener?.removeAllListeners?.();
    }),
  );
  listeners.length = 0;

  // destroy all component subscriptions to the store
  commentsStore.destroy();
  // restore original state
  commentsStore.setState(originalState);
};

// reset database and store in between tests
export const resetCommentsDatabaseAndStore = async () => {
  await localForageLru.createInstance({ name: "bitsocialReactHooks-comments" }).clear();
  await resetCommentsStore();
};

export default commentsStore;
