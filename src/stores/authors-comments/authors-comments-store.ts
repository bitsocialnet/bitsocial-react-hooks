import { resolveAuthorNameWithProtocol } from "../../lib/pkc-compat";
import type { PkcClient } from "../../lib/pkc-types";
import { getLogErrorCode } from "../../lib/log-tags";
import { matchesAuthorIdentifier } from "../../lib/author-identity";
import Logger from "@pkcprotocol/pkc-logger";
const log = Logger({ namespace: "bitsocial-react-hooks:authors:stores" });
import createStore from "zustand";
import assert from "../../lib/assert";
import {
  CommentsFilter,
  AuthorCommentsOptions,
  AuthorsComments,
  Account,
  Comment,
} from "../../types";
import commentsStore, { CommentsState } from "../comments";
import QuickLru from "quick-lru";
import {
  toSizes,
  getUpdatedLoadedAndBufferedComments,
  getNextCommentCidToFetchNotFetched,
} from "./utils";
import accountsStore from "../accounts";
import { withClient } from "../accounts/client-lifecycle";

// reddit loads approximately 25 posts per page while infinite scrolling
export const commentsPerPage = 25;
// keep large buffer because fetching cids is slow
export const commentBufferSize = 50;

type ProfileResolution = {
  request: Promise<string>;
  subscribers: Map<string, number>;
  result?: { key?: string; error?: Error };
};

type AuthorsCommentsState = {
  profileResolutions: Map<PkcClient, Map<string, ProfileResolution>>;
  subscribeToProfileName: (client: PkcClient, name: string, candidateKey: string) => () => void;
  // authorCommentsName is a string used a key to represent authorAddress + filter + accountId
  options: { [authorCommentsName: string]: AuthorCommentsOptions };
  loadedComments: { [authorCommentsName: string]: Comment[] };
  hasMoreBufferedComments: { [authorCommentsName: string]: boolean };
  bufferedCommentCids: { [authorAddress: string]: Set<string> };
  nextCommentCidsToFetch: { [authorAddress: string]: string | undefined };
  shouldFetchNextComment: { [authorAddress: string]: boolean };
  lastCommentCids: { [authorAddress: string]: string | undefined };
  addAuthorCommentsToStore: Function;
  setNextCommentCidsToFetch: Function;
  incrementPageNumber: Function;
  addBufferedCommentCid: Function;
  updateLoadedComments: Function;
  setLastCommentCid: Function;
};

// Only share verification while a profile is open. A later visit must be able to retry
// a failed lookup or discover a new owner of the name.
const subscribeToProfileName = (client: PkcClient, name: string, candidateKey: string) => {
  const current = () => authorsCommentsStore.getState().profileResolutions.get(client)?.get(name);
  const update = (value?: ProfileResolution) => {
    const profileResolutions = new Map(authorsCommentsStore.getState().profileResolutions);
    const names = new Map(profileResolutions.get(client));
    if (value) names.set(name, value);
    else names.delete(name);
    if (names.size) profileResolutions.set(client, names);
    else profileResolutions.delete(client);
    authorsCommentsStore.setState({ profileResolutions });
  };

  const existing = current();
  // A different signer may now own the same name. Share pending lookups across consumers,
  // but refresh a settled lookup when a new candidate appears.
  const subscribers = new Map(existing?.subscribers);
  const reusable = !existing?.result || subscribers.has(candidateKey) ? existing : undefined;
  subscribers.set(candidateKey, (subscribers.get(candidateKey) ?? 0) + 1);
  const request =
    reusable?.request ?? withClient(client, () => resolveAuthorNameWithProtocol(client, { name }));
  update({ request, subscribers, result: reusable?.result });
  if (!reusable) {
    const finish = (result: { key: string } | { error: Error }) => {
      const entry = current();
      if (entry?.request === request) update({ ...entry, result });
    };
    void request.then(
      (key) => finish({ key }),
      (error) => finish({ error }),
    );
  }
  return () => {
    const entry = current();
    const count = entry?.subscribers.get(candidateKey);
    if (!entry || !count) return;
    const remaining = new Map(entry.subscribers);
    if (count > 1) remaining.set(candidateKey, count - 1);
    else remaining.delete(candidateKey);
    update(remaining.size ? { ...entry, subscribers: remaining } : undefined);
  };
};

const authorsCommentsStore = createStore<AuthorsCommentsState>(
  (setState: Function, getState: Function) => ({
    profileResolutions: new Map(),
    subscribeToProfileName,
    options: {},
    loadedComments: {},
    hasMoreBufferedComments: {},
    bufferedCommentCids: {},
    lastCommentCids: {},
    nextCommentCidsToFetch: {},
    shouldFetchNextComment: {},

    addAuthorCommentsToStore: (
      authorCommentsName: string,
      authorAddress: string,
      commentCid: string,
      filter: CommentsFilter | undefined,
      account: Account,
      namedIdentity?: AuthorCommentsOptions["namedIdentity"],
    ) => {
      assert(
        authorCommentsName && typeof authorCommentsName === "string",
        `addAuthorCommentsToStore.incrementPageNumber invalid argument authorCommentsName '${authorCommentsName}'`,
      );
      assert(
        authorAddress && typeof authorAddress === "string",
        `authorsCommentsStore.addAuthorCommentsToStore invalid argument authorAddress '${authorAddress}'`,
      );
      assert(
        commentCid && typeof commentCid === "string",
        `authorsCommentsStore.addAuthorCommentsToStore invalid argument commentCid '${commentCid}'`,
      );
      assert(
        !filter || typeof filter?.filter === "function",
        `authorsCommentsStore.addAuthorCommentsToStore invalid argument filter.filter '${filter?.filter}'`,
      );
      assert(
        !filter || typeof filter?.key === "string",
        `authorsCommentsStore.addAuthorCommentsToStore invalid argument filter.key '${filter?.key}'`,
      );
      assert(
        typeof account?.pkc?.getComment === "function",
        `authorsCommentsStore.addAuthorCommentsToStore account '${account}' invalid`,
      );

      const { options, updateLoadedComments } = getState();
      // in store already, do nothing
      if (options[authorCommentsName]) {
        return;
      }
      const authorCommentsOptions = {
        authorAddress,
        namedIdentity,
        pageNumber: 1,
        filter,
        accountId: account.id,
      };

      // subscribe to nextCommentCidsToFetch and shouldFetchNextComment to fetch the comments
      authorsCommentsStore.subscribe(
        fetchCommentOnShouldFetchOrNextCidChange(authorCommentsOptions),
      );

      log("authorsCommentsActions.addAuthorCommentsToStore", {
        authorCommentsName,
        authorCommentsOptions,
        commentCid,
        previousAuthorsCommentsOptions: options,
      });
      setState((state: AuthorsCommentsState) => ({
        options: { ...state.options, [authorCommentsName]: authorCommentsOptions },
        loadedComments: { ...state.loadedComments, [authorCommentsName]: [] },
        hasMoreBufferedComments: { ...state.hasMoreBufferedComments, [authorCommentsName]: true },
        bufferedCommentCids: {
          ...state.bufferedCommentCids,
          [authorAddress]: state.bufferedCommentCids[authorAddress] || new Set(),
        },
        lastCommentCids: {
          ...state.lastCommentCids,
          [authorAddress]: state.lastCommentCids[authorAddress] || undefined,
        },
        nextCommentCidsToFetch: {
          ...state.nextCommentCidsToFetch,
          [authorAddress]: state.nextCommentCidsToFetch[authorAddress] || commentCid,
        },
        shouldFetchNextComment: {
          ...state.shouldFetchNextComment,
          [authorAddress]: state.shouldFetchNextComment[authorAddress] || true,
        },
      }));

      // update loadedComments in case the author already has bufferedCommentCids
      updateLoadedComments();
    },

    setNextCommentCidsToFetch: (authorAddress: string, authorComment: Comment) => {
      assert(
        authorAddress && typeof authorAddress === "string",
        `authorsCommentsActions.setNextCommentCidsToFetch invalid argument authorAddress '${authorAddress}'`,
      );
      assert(
        typeof authorComment?.timestamp === "number",
        `authorsCommentsActions.setNextCommentCidsToFetch invalid argument authorComment '${authorComment}'`,
      );
      const { nextCommentCidsToFetch, shouldFetchNextComment, lastCommentCids } = getState();
      if (typeof shouldFetchNextComment[authorAddress] !== "boolean") {
        throw Error(
          `authorsCommentsActions.setNextCommentCidsToFetch can't set nextCommentCidToFetch '${authorAddress}' not in store`,
        );
      }
      const nextCommentCidToFetch = authorComment?.author?.previousCommentCid;
      if (nextCommentCidToFetch === nextCommentCidsToFetch[authorAddress]) {
        throw Error(
          `authorsCommentsActions.setNextCommentCidsToFetch can't set nextCommentCidToFetch '${authorAddress}' to '${nextCommentCidToFetch}' same value`,
        );
      }
      const nextCommentCidToFetchNotFetched =
        getNextCommentCidToFetchNotFetched(nextCommentCidToFetch);

      // log.trace('authorsCommentsActions.setNextCommentCidsToFetch', {
      //   authorAddress,
      //   authorComment,
      //   previousNextCommentCidToFetch: nextCommentCidsToFetch[authorAddress],
      //   nextCommentCidToFetch,
      //   nextCommentCidToFetchNotFetched,
      //   lastCommentCid: lastCommentCids[authorAddress],
      //   shouldFetchNextComment: shouldFetchNextComment[authorAddress],
      // })
      setState((state: AuthorsCommentsState) => ({
        nextCommentCidsToFetch: {
          ...state.nextCommentCidsToFetch,
          [authorAddress]: nextCommentCidToFetchNotFetched,
        },
      }));
    },

    incrementPageNumber: (authorCommentsName: string) => {
      assert(
        authorCommentsName && typeof authorCommentsName === "string",
        `authorsCommentsActions.incrementPageNumber invalid argument authorCommentsName '${authorCommentsName}'`,
      );
      const { options, updateLoadedComments, loadedComments, nextCommentCidsToFetch } = getState();
      if (!options[authorCommentsName]) {
        throw Error(
          `authorsCommentsActions.incrementPageNumber can't increment page number of options '${authorCommentsName}' not in store`,
        );
      }
      assert(
        options[authorCommentsName].pageNumber * commentsPerPage <=
          loadedComments[authorCommentsName].length,
        `authorsCommentsActions.incrementPageNumber cannot increment page number before current page has loaded`,
      );

      log("authorsCommentsActions.incrementPageNumber", {
        authorCommentsName,
        pageNumber: options[authorCommentsName].pageNumber + 1,
        nextCommentCidsToFetch: nextCommentCidsToFetch[options[authorCommentsName].authorAddress],
      });
      setState(({ options }: AuthorsCommentsState) => {
        const authorCommentOptions = { ...options[authorCommentsName] };
        authorCommentOptions.pageNumber++;
        return { options: { ...options, [authorCommentsName]: authorCommentOptions } };
      });

      // must update loadedComments to reflect the new added page
      updateLoadedComments();
    },

    addBufferedCommentCid: (authorAddress: string, commentCid: string) => {
      assert(
        authorAddress && typeof authorAddress === "string",
        `authorsCommentsActions.addBufferedCommentCid invalid argument authorAddress '${authorAddress}'`,
      );
      assert(
        commentCid && typeof commentCid === "string",
        `authorsCommentsActions.addBufferedCommentCid invalid argument commentCid '${commentCid}'`,
      );

      const { bufferedCommentCids } = getState();
      if (!bufferedCommentCids[authorAddress]) {
        throw Error(
          `authorsCommentsActions.addBufferedCommentCid can't add commentCid '${authorAddress}' not in store`,
        );
      }
      if (bufferedCommentCids[authorAddress].has(commentCid)) {
        throw Error(
          `authorsCommentsActions.addBufferedCommentCid can't add commentCid '${authorAddress}' '${commentCid}' already added`,
        );
      }

      // log.trace('authorsCommentsActions.addBufferedCommentCid', {authorAddress, commentCid, previousBufferedCommentCidsSize: bufferedCommentCids[authorAddress].size})
      setState((state: AuthorsCommentsState) => ({
        bufferedCommentCids: {
          ...state.bufferedCommentCids,
          [authorAddress]: new Set([...bufferedCommentCids[authorAddress], commentCid]),
        },
      }));
    },

    updateLoadedComments() {
      const { comments } = commentsStore.getState();
      let {
        loadedComments: previousAuthorsLoadedComments,
        bufferedCommentCids,
        options,
        nextCommentCidsToFetch,
        lastCommentCids,
      } = getState();

      const newAuthorsLoadedComments: AuthorsComments = {};
      const newShouldFetchNextComment: { [authorAddress: string]: boolean } = {};
      const newHasMoreBufferedComments: { [authorCommentsName: string]: boolean } = {};
      const authorCommentsNames = Object.keys(options);
      for (const name of authorCommentsNames) {
        const { authorAddress, pageNumber, filter } = options[name];
        const previousLoadedComments = previousAuthorsLoadedComments[name];
        const unfilteredBufferedComments: Comment[] = [...bufferedCommentCids[authorAddress]].map(
          (commentCid: string) => comments[commentCid],
        );

        const { loadedComments, bufferedComments: filteredBufferedComments } =
          getUpdatedLoadedAndBufferedComments(
            previousLoadedComments,
            unfilteredBufferedComments,
            pageNumber,
            filter,
            comments,
          );
        newAuthorsLoadedComments[name] = loadedComments;
        newHasMoreBufferedComments[name] = filteredBufferedComments.length > loadedComments.length;

        // if another authorCommentOptions should fetch, don't change it
        if (newShouldFetchNextComment[authorAddress] !== true) {
          // fetch if less comments than full page + buffer size
          newShouldFetchNextComment[authorAddress] =
            filteredBufferedComments.length < pageNumber * commentsPerPage + commentBufferSize;
        }
      }

      // log.trace('authorsCommentsActions.updateLoadedComments', {
      //   bufferedCommentCids,
      //   bufferedCommentCidsSizes: toSizes(bufferedCommentCids),
      //   previousAuthorsLoadedComments,
      //   newAuthorsLoadedComments,
      //   previousAuthorsLoadedCommentsSizes: toSizes(previousAuthorsLoadedComments),
      //   newAuthorsLoadedCommentsSizes: toSizes(newAuthorsLoadedComments),
      //   newShouldFetchNextComment,
      //   lastCommentCids
      // })
      setState(() => ({
        loadedComments: newAuthorsLoadedComments,
        shouldFetchNextComment: newShouldFetchNextComment,
        hasMoreBufferedComments: newHasMoreBufferedComments,
      }));
    },

    setLastCommentCid: (authorAddress: string, lastCommentCid: string) => {
      assert(
        authorAddress && typeof authorAddress === "string",
        `authorsCommentsActions.setLastCommentCid invalid argument authorAddress '${authorAddress}'`,
      );
      assert(
        lastCommentCid && typeof lastCommentCid === "string",
        `authorsCommentsActions.setLastCommentCid invalid argument lastCommentCid '${lastCommentCid}'`,
      );
      const { lastCommentCids, shouldFetchNextComment, nextCommentCidsToFetch } = getState();
      if (typeof shouldFetchNextComment[authorAddress] !== "boolean") {
        throw Error(
          `authorsCommentsActions.setLastCommentCid can't set lastCommentCid '${authorAddress}' not in store`,
        );
      }
      if (lastCommentCid === lastCommentCids[authorAddress]) {
        throw Error(
          `authorsCommentsActions.setLastCommentCid can't set setLastCommentCid '${authorAddress}' to '${lastCommentCid}' same value`,
        );
      }

      log("authorsCommentsActions.setLastCommentCid", {
        authorAddress,
        lastCommentCid,
        previousLastCommentCid: lastCommentCids[authorAddress],
        shouldFetchNextComment: shouldFetchNextComment[authorAddress],
        nextCommentCidsToFetch: nextCommentCidsToFetch[authorAddress],
      });
      setState((state: AuthorsCommentsState) => ({
        lastCommentCids: { ...state.lastCommentCids, [authorAddress]: lastCommentCid },
      }));
    },
  }),
);

// This store watches the comments it fetches for the rest of the session, so it waits for the
// update addCommentToStore requests on open, and a frozen useComment that leaves cannot end it.
const addCommentToCommentsStore = (commentCid: string, account: Account) => {
  const { addOpeningUpdateWaiter, addCommentToStore } = commentsStore.getState();
  addOpeningUpdateWaiter(commentCid, "authorsCommentsStore");
  return addCommentToStore(commentCid, account);
};

// if nextCommentCidsToFetch or shouldFetchNextComment changed, fetch the next comment
const fetchCommentOnShouldFetchOrNextCidChange =
  (options: AuthorCommentsOptions) => (state: AuthorsCommentsState) => {
    const nextCommentCidToFetch = state.nextCommentCidsToFetch[options.authorAddress];
    if (!nextCommentCidToFetch) {
      return;
    }

    // the buffered comments are already full, not need to fetch next comment
    const shouldFetchNextComment = state.shouldFetchNextComment[options.authorAddress];
    if (!shouldFetchNextComment) {
      return;
    }

    // when comment has fetched, update loadedComments, bufferedComments and shouldFetchNextComment
    const authorCommentKey = getAuthorCommentKey(options.authorAddress, nextCommentCidToFetch);
    if (!authorCommentCidsFetching[authorCommentKey]) {
      authorCommentCidsFetching[authorCommentKey] = true;
      const onChange = updateCommentsOnCommentsChange(options, nextCommentCidToFetch);
      commentsStore.subscribe(onChange);
      // A named profile verifies the first cid before opening its chain. That comment may
      // already be loaded and may never emit another update.
      queueMicrotask(() => onChange(commentsStore.getState()));
    }

    // start fetching comment
    const account = accountsStore.getState().accounts[options.accountId];
    addCommentToCommentsStore(nextCommentCidToFetch, account).catch((error: unknown) =>
      log.error(
        "authorsCommentsStore fetchCommentOnShouldFetchOrNextCidChange addCommentToStore error",
        { nextCommentCidToFetch, accountId: options.accountId, errorCode: getLogErrorCode(error) },
      ),
    );
  };

// the chains of 2 authors can reach the same cid, and each chain must handle it (e.g. end on a
// comment by another author), so fetching listeners and previous comments are keyed per author
const getAuthorCommentKey = (authorAddress: string, commentCid: string) =>
  `${authorAddress} ${commentCid}`;

const matchesProfile = (comment: Comment, options: AuthorCommentsOptions) => {
  const identity = options.namedIdentity;
  return identity
    ? comment.author?.publicKey === identity.publicKey &&
        comment.author.name === identity.name &&
        comment.author.nameResolved !== false
    : matchesAuthorIdentifier(comment.author, options.authorAddress);
};

// pkc-js may reject a name after the comment entered an open profile. Loaded pages
// normally preserve their existing rows, so evict the cid from those and the buffer.
const removeRejectedComment = (authorAddress: string, commentCid: string) => {
  const { bufferedCommentCids, loadedComments, lastCommentCids, options, updateLoadedComments } =
    authorsCommentsStore.getState();
  if (!bufferedCommentCids[authorAddress]?.has(commentCid)) return;
  const remaining = new Set(bufferedCommentCids[authorAddress]);
  remaining.delete(commentCid);
  const loaded = { ...loadedComments };
  for (const [name, option] of Object.entries(options)) {
    if (option.authorAddress === authorAddress) {
      loaded[name] = loaded[name].filter((comment) => comment.cid !== commentCid);
    }
  }
  authorsCommentsStore.setState({
    bufferedCommentCids: { ...bufferedCommentCids, [authorAddress]: remaining },
    loadedComments: loaded,
    lastCommentCids:
      lastCommentCids[authorAddress] === commentCid
        ? { ...lastCommentCids, [authorAddress]: undefined }
        : lastCommentCids,
  });
  updateLoadedComments();
};

// if commentStore changed, update loadedComments, bufferedCommentCids, shouldFetchNextComment and nextCommentCidsToFetch
let previousComments = new QuickLru({ maxSize: 10000 });
let authorCommentCidsFetching: { [authorCommentKey: string]: boolean } = {};
let communityLastCommentCidsFetching: { [commentCid: string]: boolean } = {};
const updateCommentsOnCommentsChange =
  (options: AuthorCommentsOptions, commentCid: string) => (state: CommentsState) => {
    const authorCommentKey = getAuthorCommentKey(options.authorAddress, commentCid);
    // not a next cid, do nothing
    if (!authorCommentCidsFetching[authorCommentKey]) {
      return;
    }
    const comment = state.comments[commentCid];
    // comment hasn't changed, do nothing
    if (!comment?.timestamp || comment === previousComments.get(authorCommentKey)) {
      return;
    }
    previousComments.set(authorCommentKey, comment);
    if (!matchesProfile(comment, options)) {
      removeRejectedComment(options.authorAddress, commentCid);
      // a next cid by another author can't continue the author's comments, so nothing is left to
      // fetch, otherwise the chain would wait on it forever
      if (
        commentCid === authorsCommentsStore.getState().nextCommentCidsToFetch[options.authorAddress]
      ) {
        log.error("authorsCommentsStore next comment cid has a different author address", {
          commentCid,
          authorAddress: options.authorAddress,
          commentAuthorAddress: comment.author?.address,
        });
        authorsCommentsStore.setState((state: AuthorsCommentsState) => ({
          nextCommentCidsToFetch: {
            ...state.nextCommentCidsToFetch,
            [options.authorAddress]: undefined,
          },
        }));
      }
      return;
    }

    const {
      addBufferedCommentCid,
      bufferedCommentCids,
      updateLoadedComments,
      setNextCommentCidsToFetch,
      nextCommentCidsToFetch,
    } = authorsCommentsStore.getState();

    // the comment is a new comment, add it to buffered comment cids
    if (!bufferedCommentCids[options.authorAddress].has(commentCid)) {
      addBufferedCommentCid(options.authorAddress, commentCid);
    }

    // the comment was the last cid to fetch, set the next cid to fetch as the author previous cid
    const nextCidToFetch = nextCommentCidsToFetch[options.authorAddress];
    if (commentCid === nextCidToFetch) {
      setNextCommentCidsToFetch(options.authorAddress, comment);
    }

    // one of the comment changed, must update loaded comments
    updateLoadedComments();

    // the changed comment might have a new author.community.lastCommentCid, try to fetch it
    const communityLastCommentCid = comment.author?.community?.lastCommentCid;
    if (communityLastCommentCid) {
      // when last comment has fetched, update lastCommentCid
      const lastCommentKey = getAuthorCommentKey(options.authorAddress, communityLastCommentCid);
      if (!communityLastCommentCidsFetching[lastCommentKey]) {
        communityLastCommentCidsFetching[lastCommentKey] = true;
        commentsStore.subscribe(
          setLastCommentCidOnCommentsChange(options, communityLastCommentCid),
        );
      }

      // start fetching lastCommentCid
      const account = accountsStore.getState().accounts[options.accountId];
      addCommentToCommentsStore(communityLastCommentCid, account).catch((error: unknown) =>
        log.error("authorsCommentsStore updateCommentsOnCommentsChange addCommentToStore error", {
          communityLastCommentCid,
          accountId: options.accountId,
          errorCode: getLogErrorCode(error),
        }),
      );
    }
  };

let previousLastComments = new QuickLru({ maxSize: 10000 });
const setLastCommentCidOnCommentsChange =
  (options: AuthorCommentsOptions, commentCid: string) => (state: CommentsState) => {
    // not a last cid candidate, do nothing
    const lastCommentKey = getAuthorCommentKey(options.authorAddress, commentCid);
    if (!communityLastCommentCidsFetching[lastCommentKey]) {
      return;
    }
    const { comments } = state;

    const comment = comments[commentCid];
    // comment hasn't changed, do nothing
    if (!comment?.timestamp || comment === previousLastComments.get(lastCommentKey)) {
      return;
    }
    previousLastComments.set(lastCommentKey, comment);
    if (!matchesProfile(comment, options)) {
      removeRejectedComment(options.authorAddress, commentCid);
      return;
    }

    const {
      addBufferedCommentCid,
      lastCommentCids,
      bufferedCommentCids,
      setLastCommentCid,
      setNextCommentCidsToFetch,
      updateLoadedComments,
    } = authorsCommentsStore.getState();

    // if the comment is a new comment, add it to buffered comment cids
    if (!bufferedCommentCids[options.authorAddress].has(commentCid)) {
      addBufferedCommentCid(options.authorAddress, commentCid);
    }

    // already last comment cid, no need to set it
    if (commentCid === lastCommentCids[options.authorAddress]) {
      return;
    }

    // if comment is newer than current lastCommentCid and all bufferedComments, is lastCommentCid
    const currentLastCommentCid = lastCommentCids[options.authorAddress];
    const currentLastComment = comments[currentLastCommentCid || ""];
    // comment is older or equal to current lastCommentCid, do nothing
    if (comment.timestamp <= (currentLastComment?.timestamp || 0)) {
      log.trace(
        `authorsCommentsStore setLastCommentCidOnCommentsChange don't set lastCommentCid older than current lastCommentCid`,
        { commentCid: comment.cid, currentLastCommentCid: currentLastComment?.cid },
      );
      return;
    }

    // make sure lastComment is newer than all comments already in bufferedComments
    const bufferedComments: Comment[] = [...bufferedCommentCids[options.authorAddress]].map(
      (commentCid: string) => comments[commentCid],
    );
    for (const bufferedComment of bufferedComments) {
      const bufferedTs =
        bufferedComment == null || bufferedComment.timestamp == null
          ? 0
          : bufferedComment.timestamp;
      if (bufferedTs > comment.timestamp) {
        log.trace(
          `authorsCommentsStore setLastCommentCidOnCommentsChange don't set lastCommentCid older than buffered comments`,
          {
            commentCid: comment.cid,
            currentLastCommentCid: currentLastComment?.cid,
            bufferedCommentCount: bufferedComments.length,
          },
        );
        return;
      }
    }

    // is last comment cid, set it
    log(`authorsCommentsStore setLastCommentCidOnCommentsChange`, {
      lastCommentCid: comment.cid,
      currentLastCommentCid: currentLastComment?.cid,
      bufferedCommentCount: bufferedComments.length,
    });
    setLastCommentCid(options.authorAddress, commentCid);
    // add the last comment to loadedComments
    updateLoadedComments();
    // start a new linked list of comments to fetch using the lastComment.author.previousCommentCid,
    // unless the list already continues from there, e.g. the lastComment is the one it started from
    const previousCommentCid = comment.author?.previousCommentCid;
    if (
      previousCommentCid &&
      previousCommentCid !==
        authorsCommentsStore.getState().nextCommentCidsToFetch[options.authorAddress]
    ) {
      setNextCommentCidsToFetch(options.authorAddress, comment);
    }
  };

// reset store in between tests
const originalState = authorsCommentsStore.getState();
// async function because some stores have async init
export const resetAuthorsCommentsStore = async () => {
  communityLastCommentCidsFetching = {};
  previousComments = new QuickLru({ maxSize: 10000 });
  authorCommentCidsFetching = {};
  previousLastComments = new QuickLru({ maxSize: 10000 });

  // destroy all component subscriptions to the store
  authorsCommentsStore.destroy();
  // restore original state
  authorsCommentsStore.setState(originalState);
};

// reset database and store in between tests
export const resetAuthorsCommentsDatabaseAndStore = async () => {
  await resetAuthorsCommentsStore();
};

export default authorsCommentsStore;
