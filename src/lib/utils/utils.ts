import assert from "../assert";
import QuickLru from "quick-lru";
import Logger from "@pkcprotocol/pkc-logger";
import PkcJs from "../pkc-js";
import { Comment } from "../../types";
import { areEquivalentCommunityAddresses } from "../community-address";
import { doesCommentMatchCommunityRef } from "../community-ref";
import { getCommentCommunityAddress, normalizePublicationOptionsForStore } from "../pkc-compat";
import { getPageRpcClients } from "../pkc-compat";
const log = Logger("bitsocial-react-hooks:utils");

const merge = (...args: any) => {
  // @ts-ignore
  const clonedArgs = args.map((arg) => {
    assert(arg && typeof arg === "object", `utils.merge argument '${arg}' not an object`);
    return clone(arg);
  });
  const mergedObj: any = {};
  while (clonedArgs.length) {
    const currentArg = clonedArgs.shift();
    for (const i in currentArg) {
      if (currentArg[i] === undefined || currentArg[i] === null) {
        continue;
      }
      mergedObj[i] = currentArg[i];
    }
  }
  return mergedObj;
};

const clone = (obj: any) => {
  assert(obj && typeof obj === "object", `utils.clone argument '${obj}' not an object`);
  let clonedObj: any = {};

  // clean the object to be cloned
  for (const i in obj) {
    // remove functions
    if (typeof obj[i] === "function") {
      continue;
    }
    // remove internal props
    if (i.startsWith("_")) {
      continue;
    }
    if (obj[i] === undefined || obj[i] === null) {
      continue;
    }
    // pkc-js has a bug where pkc instances have circular deps
    if (obj[i]?.constructor?.name === "PKC") {
      continue;
    }
    clonedObj[i] = obj[i];
  }

  // clone the object
  clonedObj = JSON.parse(JSON.stringify(clonedObj));
  return clonedObj;
};

// this function should not clone the comments to not waste memory
export const flattenCommentsPages = (pageInstanceOrPagesInstance: any) => {
  const flattenedComments = [];

  // if is a Page instance
  if (pageInstanceOrPagesInstance?.comments) {
    for (const comment of pageInstanceOrPagesInstance.comments) {
      flattenedComments.push(comment);
      if (comment.replies?.pages && Object.keys(comment.replies.pages).length) {
        flattenedComments.push(...flattenCommentsPages(comment.replies));
      }
    }
  }

  // if is a Pages instance
  else if (pageInstanceOrPagesInstance?.pages) {
    for (const sortType in pageInstanceOrPagesInstance.pages) {
      flattenedComments.push(...flattenCommentsPages(pageInstanceOrPagesInstance.pages[sortType]));
    }
  }

  // if is a Pages.pages instance
  else {
    for (const sortType in pageInstanceOrPagesInstance) {
      const page = pageInstanceOrPagesInstance[sortType];
      if (page?.comments?.length) {
        flattenedComments.push(...flattenCommentsPages(page));
      }
    }
  }

  // remove duplicate comments
  const flattenedCommentsObject = {};
  for (const comment of flattenedComments) {
    // @ts-ignore
    flattenedCommentsObject[comment.cid] = comment;
  }
  const uniqueFlattened = [];
  for (const cid in flattenedCommentsObject) {
    // @ts-ignore
    uniqueFlattened.push(flattenedCommentsObject[cid]);
  }

  return uniqueFlattened;
};

const memo = (functionToMemo: Function, memoOptions: any) => {
  assert(typeof functionToMemo === "function", `memo first argument must be a function`);
  const pendingPromises: any = new Map();
  const cache = new QuickLru(memoOptions);

  // preserve function name
  const memoedFunctionName = functionToMemo.name || "memoedFunction";
  const obj = {
    [memoedFunctionName]: async (...args: any) => {
      let cacheKey = args[0];
      if (args.length > 1) {
        cacheKey = "";
        for (const arg of args) {
          if (
            typeof arg !== "string" &&
            typeof arg !== "number" &&
            arg !== undefined &&
            arg !== null
          ) {
            const argumentIndex = args.indexOf(arg);
            throw Error(
              `memoed function '${memoedFunctionName}' invalid argument number '${argumentIndex}' '${arg}', memoed function can only use multiple arguments if they are all of type string, number, undefined or null`,
            );
          }
          cacheKey += arg;
        }
      }

      // has cached result
      const cached = cache.get(cacheKey);
      if (cached) {
        return cached;
      }

      // don't request the same thing twice if fetching is pending
      let pendingPromise = pendingPromises.get(cacheKey);
      if (pendingPromise) {
        return pendingPromise;
      }

      // create the pending promise
      let resolve: any, reject: any;
      pendingPromise = new Promise((_resolve, _reject) => {
        resolve = _resolve;
        reject = _reject;
      });
      pendingPromises.set(cacheKey, pendingPromise);

      // execute the function
      try {
        const result = await functionToMemo(...args);
        cache.set(cacheKey, result);
        pendingPromises.delete(cacheKey);
        resolve?.(result);
      } catch (error) {
        pendingPromises.delete(cacheKey);
        reject?.(error);
      }

      return pendingPromise;
    },
  };
  return obj[memoedFunctionName];
};

const memoSync = (functionToMemo: Function, memoOptions: any) => {
  assert(typeof functionToMemo === "function", `memo first argument must be a function`);
  const cache = new QuickLru(memoOptions);

  // preserve function name
  const memoedFunctionName = functionToMemo.name || "memoedFunction";
  const obj = {
    [memoedFunctionName]: (...args: any) => {
      let cacheKey = args[0];
      if (args.length > 1) {
        cacheKey = "";
        for (const arg of args) {
          if (
            typeof arg !== "string" &&
            typeof arg !== "number" &&
            arg !== undefined &&
            arg !== null
          ) {
            const argumentIndex = args.indexOf(arg);
            throw Error(
              `memoed function '${memoedFunctionName}' invalid argument number '${argumentIndex}' '${arg}', memoed function can only use multiple arguments if they are all of type string, number, undefined or null`,
            );
          }
          cacheKey += arg;
        }
      }

      // has cached result
      const cached = cache.get(cacheKey);
      if (cached) {
        return cached;
      }

      // execute the function
      const result = functionToMemo(...args);
      if (typeof result?.then === "function") {
        throw Error(
          `memoed function '${memoedFunctionName}' is an async function, cannot be used with memoSync, use memo instead`,
        );
      }
      cache.set(cacheKey, result);
      return result;
    },
  };
  return obj[memoedFunctionName];
};

const clientsOnStateChange = (clients: any, onStateChange: Function) => {
  for (const clientUrl in clients?.ipfsGateways) {
    clients?.ipfsGateways?.[clientUrl].on("statechange", (state: string) =>
      onStateChange(state, "ipfsGateways", clientUrl),
    );
  }
  for (const clientUrl in clients?.kuboRpcClients) {
    clients?.kuboRpcClients?.[clientUrl].on("statechange", (state: string) =>
      onStateChange(state, "kuboRpcClients", clientUrl),
    );
  }
  for (const clientUrl in clients?.pubsubKuboRpcClients) {
    clients?.pubsubKuboRpcClients?.[clientUrl].on("statechange", (state: string) =>
      onStateChange(state, "pubsubKuboRpcClients", clientUrl),
    );
  }
  const rpcClients = getPageRpcClients(clients);
  for (const clientUrl in rpcClients) {
    rpcClients?.[clientUrl].on("statechange", (state: string) =>
      onStateChange(state, "pkcRpcClients", clientUrl),
    );
  }
  for (const clientUrl in clients?.libp2pJsClients) {
    clients?.libp2pJsClients?.[clientUrl].on("statechange", (state: string) =>
      onStateChange(state, "libp2pJsClients", clientUrl),
    );
  }
  for (const chainTicker in clients?.chainProviders) {
    for (const clientUrl in clients?.chainProviders?.[chainTicker]) {
      clients?.chainProviders?.[chainTicker]?.[clientUrl].on("statechange", (state: string) =>
        onStateChange(state, "chainProviders", clientUrl, chainTicker),
      );
    }
  }
  for (const resolverKey in clients?.nameResolvers) {
    clients?.nameResolvers?.[resolverKey].on("statechange", (state: string) =>
      onStateChange(state, "nameResolvers", resolverKey),
    );
  }
};

const pageClientsOnStateChange = (clients: any, onStateChange: Function) => {
  for (const sortType in clients?.ipfsGateways) {
    for (const clientUrl in clients?.ipfsGateways?.[sortType]) {
      clients?.ipfsGateways?.[sortType]?.[clientUrl].on("statechange", (state: string) =>
        onStateChange(state, "ipfsGateways", sortType, clientUrl),
      );
    }
  }
  for (const sortType in clients?.kuboRpcClients) {
    for (const clientUrl in clients?.kuboRpcClients?.[sortType]) {
      clients?.kuboRpcClients?.[sortType]?.[clientUrl].on("statechange", (state: string) =>
        onStateChange(state, "kuboRpcClients", sortType, clientUrl),
      );
    }
  }
  const rpcPageClients = getPageRpcClients(clients);
  for (const sortType in rpcPageClients) {
    for (const clientUrl in rpcPageClients?.[sortType]) {
      rpcPageClients?.[sortType]?.[clientUrl].on("statechange", (state: string) =>
        onStateChange(state, "pkcRpcClients", sortType, clientUrl),
      );
    }
  }
  for (const sortType in clients?.libp2pJsClients) {
    for (const clientUrl in clients?.libp2pJsClients?.[sortType]) {
      clients?.libp2pJsClients?.[sortType]?.[clientUrl].on("statechange", (state: string) =>
        onStateChange(state, "libp2pJsClients", sortType, clientUrl),
      );
    }
  }
};

export const communityPostsCacheExpired = (community: any) => {
  // NOTE: fetchedAt is undefined on owner communities
  if (!community || community.fetchedAt == null) {
    return false;
  }
  // if community cache is older than 1 hour, its community.posts are considered expired
  const oneHourAgo = Date.now() / 1000 - 60 * 60;
  return oneHourAgo > community.fetchedAt;
};

export const removeInvalidComments = async (
  comments: Comment[],
  { validateReplies, blockCommunity }: any,
  pkc: any,
) => {
  if (!comments.length) {
    return [];
  }
  const isValid = await Promise.all(
    comments.map((comment) => commentIsValid(comment, { validateReplies, blockCommunity }, pkc)),
  );
  const validComments = comments.filter((_, i) => isValid[i]);
  return validComments;
};

const communitiesWithInvalidComments: { [communityAddress: string]: boolean } = {};
export const commentIsValid = async (
  comment: Comment,
  { validateReplies, blockCommunity }: any = {},
  pkc: any,
) => {
  validateReplies = Boolean(validateReplies);
  if (blockCommunity === undefined || blockCommunity === null) {
    blockCommunity = true;
  }
  if (!comment) {
    return false;
  }
  if (communitiesWithInvalidComments[comment.communityAddress]) {
    console.log(
      `community '${comment.communityAddress}' had an invalid comment, invalidate all its future comments to avoid wasting resources`,
    );
    return false;
  }
  // without a pkc client, e.g. for a feed whose account was deleted, the comment can't be validated,
  // which says nothing about its community, so don't block it
  if (typeof pkc?.validateComment !== "function") {
    return false;
  }
  try {
    await pkc.validateComment(comment, { validateReplies });
  } catch (e) {
    if (blockCommunity && comment.communityAddress) {
      communitiesWithInvalidComments[comment.communityAddress] = true;
    }
    console.log("invalid comment", { comment, error: e });
    return false;
  }
  return true;
};

const repliesAreValid = async (
  comment: Comment,
  { validateReplies, blockCommunity, community }: any = {},
  pkc: any,
) => {
  validateReplies = Boolean(validateReplies);
  if (blockCommunity === undefined || blockCommunity === null) {
    blockCommunity = true;
  }
  if (!comment) {
    return false;
  }
  const commentCommunityAddress = getCommentCommunityAddress(comment);
  if (commentCommunityAddress && communitiesWithInvalidComments[commentCommunityAddress]) {
    console.log(
      `community '${commentCommunityAddress}' had an invalid comment, invalidate all its future comments to avoid wasting resources`,
    );
    return false;
  }
  const replyPageArray: any[] = Object.values(comment.replies?.pages || {});
  const replies = replyPageArray.flatMap((replyPage: any) => replyPage?.comments || []);
  const normalizedReplies = replies.map((reply) => {
    const normalizedReply = normalizePublicationOptionsForStore(reply) as Comment;
    normalizedReply.communityAddress =
      getCommentCommunityAddress(normalizedReply) || commentCommunityAddress;
    return normalizedReply;
  });

  // manual validation
  for (const reply of normalizedReplies) {
    if (
      !(community
        ? doesCommentMatchCommunityRef(reply, community, community)
        : areEquivalentCommunityAddresses(
            getCommentCommunityAddress(reply),
            commentCommunityAddress,
          )) ||
      reply.depth !== comment.depth + 1 ||
      reply.parentCid !== comment.cid
    ) {
      if (blockCommunity && commentCommunityAddress) {
        communitiesWithInvalidComments[commentCommunityAddress] = true;
      }
      console.log("invalid comment", {
        comment: reply,
        error: "reply does not match the current community, depth, or parentCid",
      });
      return false;
    }
  }

  // signature verification, commentIsValid returns false instead of throwing, and blocks the
  // community of an invalid reply itself
  const repliesValidity = await Promise.all(
    normalizedReplies.map((reply) =>
      commentIsValid(reply, { validateReplies: false, blockCommunity }, pkc),
    ),
  );
  return !repliesValidity.includes(false);
};

const utils = {
  merge,
  clone,
  flattenCommentsPages,
  memo,
  memoSync,
  retryInfinity: (f: any, o?: any): any => {},
  // export timeout values to mock them in tests
  retryInfinityMinTimeout: 1000,
  // the page stores keep a fetch pending while it sleeps between retries, so a longer cap would
  // keep that page from loading for about as long as an outage lasted
  retryInfinityMaxTimeout: 1000 * 60,
  clientsOnStateChange,
  pageClientsOnStateChange,
  communityPostsCacheExpired,
  commentIsValid,
  removeInvalidComments,
  repliesAreValid,
};

// options.shouldRetry lets the caller stop retrying, e.g. once the client functionToRetry uses was
// replaced, it's checked after each failed attempt and after each sleep, and rejects with the last error
const retryInfinity = async (functionToRetry: any, options?: any) => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const shouldRetry = () => !options?.shouldRetry || options.shouldRetry();
  let attempt = 0;
  while (true) {
    try {
      const res = await functionToRetry();
      return res;
    } catch (e) {
      const error = e || Error(`retryInfinity failed attempt ${attempt}`);
      options?.onError(error);
      if (!shouldRetry()) {
        throw error;
      }
      const factor = 2;
      let timeout = Math.round(utils.retryInfinityMinTimeout * Math.pow(factor, attempt++));
      timeout = Math.min(timeout, utils.retryInfinityMaxTimeout);
      await sleep(timeout);
      if (!shouldRetry()) {
        throw error;
      }
    }
  }
};
utils.retryInfinity = retryInfinity;

export default utils;
