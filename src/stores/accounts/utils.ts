import { stringify } from "safe-stable-stringify";
import { getStoredAuthorKey } from "../../lib/author-identity";
import { withClient } from "./client-lifecycle";
import { resolveAuthorNameWithProtocol } from "../../lib/pkc-compat";
import {
  Account,
  Role,
  Communities,
  AccountComment,
  AccountsComments,
  AccountsCommentsIndexes,
  AccountCommentsIndex,
  CommentCidsToAccountsComments,
  Comment,
  AccountEdit,
  AccountEditsSummary,
  AccountVote,
  ModerationNotificationType,
} from "../../types";
import assert from "../../lib/assert";
import Logger from "@pkcprotocol/pkc-logger";
const log = Logger({ namespace: "bitsocial-react-hooks:accounts:stores" });
import commentsStore from "../comments";
import repliesPagesStore from "../replies-pages";
import communitiesPagesStore from "../communities-pages";
import repliesCommentsStore from "../replies/replies-comments-store";
import PkcJs from "../../lib/pkc-js";
import { getCommentVoteCountsVersion } from "../../lib/utils/optimistic-vote-counts";

// A role keyed by a domain belongs to its resolved signer. Only look it up when
// the account claims that exact name and the community lists it.
const roleRank: Record<Role["role"], number> = { moderator: 1, admin: 2, owner: 3 };
const getRoleCandidates = (account: Account, community: Communities[string]) => {
  const { name, publicKey } = account.author;
  const keyRole: Role | undefined = publicKey ? community.roles?.[publicKey] : undefined;
  const nameRole: Role | undefined = name ? community.roles?.[name] : undefined;
  const preferName = nameRole && (!keyRole || roleRank[nameRole.role] > roleRank[keyRole.role]);
  return { keyRole, nameRole: preferName ? nameRole : undefined };
};

export const resolveAccountRole = async (account: Account, community: Communities[string]) => {
  const { keyRole, nameRole } = getRoleCandidates(account, community);
  if (!nameRole) return keyRole;
  const verified = await verifyAccountRoleName(account);
  if (verified) return nameRole;
  // Only live updates to the same account identity can retain a listed role during
  // an outage. Never grant a role from a backup or the account's previous name.
  const previousRole = account.communities[community.address]?.role;
  if (verified === undefined && previousRole?.role === nameRole.role) return previousRole;
  return keyRole;
};

const verifyAccountRoleName = async (account: Account) => {
  try {
    const resolved = await withClient(account.pkc, () =>
      resolveAuthorNameWithProtocol(account.pkc, {
        name: account.author.name,
        cache: { maxAge: 0 },
      }),
    );
    return resolved === account.author.publicKey;
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    if (
      code === "ERR_AUTHOR_NAME_HAS_NO_RECORD" ||
      code === "ERR_RESOLVED_TEXT_RECORD_TO_NON_IPNS" ||
      code === "ERR_AUTHOR_NAME_NOT_NORMALIZED" ||
      code === "ERR_AUTHOR_ADDRESS_IS_NOT_A_DOMAIN_OR_B58"
    )
      return false;
    return undefined;
  }
};

export const getAccountCommunities = async (
  account: Account,
  source: Communities | (() => Communities),
) => {
  const readCommunities = typeof source === "function" ? source : () => source;
  const communities = readCommunities();
  assert(
    typeof account.author?.publicKey === "string",
    `accountsStore utils getAccountCommunities invalid account.author.publicKey '${account.author?.publicKey}'`,
  );
  assert(
    communities && typeof communities === "object",
    `accountsStore utils getAccountCommunities invalid communities '${communities}'`,
  );
  const accountCommunities = { ...account.communities };
  const verified = Object.values(communities).some(
    (community) => community && getRoleCandidates(account, community).nameRole,
  )
    ? await verifyAccountRoleName(account)
    : false;
  // A role can be revoked while the name lookup is in flight.
  for (const [address, community] of Object.entries(readCommunities())) {
    if (!community) continue;
    const { keyRole, nameRole } = getRoleCandidates(account, community);
    const role = verified && nameRole ? nameRole : keyRole;
    const key = community.address || address;
    if (role) accountCommunities[key] = { ...accountCommunities[key], role };
    else if (community.roles) delete accountCommunities[key];
  }
  return accountCommunities;
};

export const getCommentCidsToAccountsComments = (accountsComments: AccountsComments) => {
  const commentCidsToAccountsComments: CommentCidsToAccountsComments = {};
  for (const accountId in accountsComments) {
    for (const accountComment of accountsComments[accountId]) {
      if (accountComment.cid) {
        commentCidsToAccountsComments[accountComment.cid] = {
          accountId,
          accountCommentIndex: accountComment.index,
        };
      }
    }
  }
  return commentCidsToAccountsComments;
};

const cloneWithoutFunctions = (value: any): any => {
  if (Array.isArray(value)) {
    return value
      .map((entry) => cloneWithoutFunctions(entry))
      .filter((entry) => entry !== undefined);
  }
  if (!value || typeof value !== "object") {
    return typeof value === "function" ? undefined : value;
  }

  const clonedValue: Record<string, any> = {};
  for (const key in value) {
    if (typeof value[key] === "function") {
      continue;
    }
    const clonedChild = cloneWithoutFunctions(value[key]);
    if (clonedChild !== undefined) {
      clonedValue[key] = clonedChild;
    }
  }
  return clonedValue;
};

const compactStoredCommentAuthor = (author: any) => {
  if (!author || typeof author !== "object") {
    return undefined;
  }

  const compactAuthor = cloneWithoutFunctions({
    publicKey: author.publicKey,
    name: author.name,
    nameResolved: author.nameResolved,
    address: author.address,
    shortAddress: author.shortAddress,
    displayName: author.displayName,
    avatar: author.avatar,
    flair: author.flair,
  });

  return compactAuthor && Object.keys(compactAuthor).length > 0 ? compactAuthor : undefined;
};

export const compactStoredOriginalComment = (originalComment: any) => {
  if (!originalComment || typeof originalComment !== "object") {
    return undefined;
  }

  const compactOriginalComment = cloneWithoutFunctions({
    cid: originalComment.cid,
    content: originalComment.content,
    title: originalComment.title,
    link: originalComment.link,
    linkWidth: originalComment.linkWidth,
    linkHeight: originalComment.linkHeight,
    linkHtmlTagName: originalComment.linkHtmlTagName,
    thumbnailUrl: originalComment.thumbnailUrl,
    media: originalComment.media,
    flairs: originalComment.flairs,
    spoiler: originalComment.spoiler,
    nsfw: originalComment.nsfw,
    deleted: originalComment.deleted,
    removed: originalComment.removed,
    reason: originalComment.reason,
    quotedCids: originalComment.quotedCids,
    parentCid: originalComment.parentCid,
    postCid: originalComment.postCid,
    communityAddress: originalComment.communityAddress,
    timestamp: originalComment.timestamp,
    author: compactStoredCommentAuthor(originalComment.author),
  });

  return compactOriginalComment && Object.keys(compactOriginalComment).length > 0
    ? compactOriginalComment
    : undefined;
};

const compactStoredReplies = (replies: any) => {
  if (!replies || typeof replies !== "object") {
    return undefined;
  }

  const compactReplies = cloneWithoutFunctions(
    Object.fromEntries(
      Object.entries(replies).filter(
        ([replyKey]) => replyKey !== "pages" && replyKey !== "clients",
      ),
    ),
  );

  return compactReplies && Object.keys(compactReplies).length > 0 ? compactReplies : undefined;
};

export const sanitizeAccountCommentForState = (comment: Comment) => {
  const sanitizedComment = cloneWithoutFunctions({
    ...comment,
    signer: undefined,
    raw: undefined,
    replies: comment?.replies
      ? Object.fromEntries(
          Object.entries(comment.replies).filter(([replyKey]) => replyKey !== "pages"),
        )
      : comment?.replies,
  });

  if (!sanitizedComment || typeof sanitizedComment !== "object") {
    return sanitizedComment;
  }
  if (sanitizedComment?.replies?.pages) {
    sanitizedComment.replies = { ...sanitizedComment.replies };
    delete sanitizedComment.replies.pages;
  }
  if (sanitizedComment?.replies && Object.keys(sanitizedComment.replies).length === 0) {
    delete sanitizedComment.replies;
  }
  return sanitizedComment;
};

export const sanitizeStoredAccountComment = (comment: Comment) => {
  const preprocessedComment = {
    ...comment,
    signer: undefined,
    clients: undefined,
    raw: undefined,
    replies: compactStoredReplies(comment?.replies),
    original: comment?.edit ? compactStoredOriginalComment(comment.original) : undefined,
  };
  const sanitizedComment = cloneWithoutFunctions(preprocessedComment);
  if (!sanitizedComment || typeof sanitizedComment !== "object") {
    return sanitizedComment;
  }
  if (sanitizedComment?.replies && Object.keys(sanitizedComment.replies).length === 0) {
    delete sanitizedComment.replies;
  }
  if (sanitizedComment?.original && Object.keys(sanitizedComment.original).length === 0) {
    delete sanitizedComment.original;
  }
  return sanitizedComment;
};

export const getAccountCommentsIndex = (
  accountComments: AccountComment[] | undefined,
): AccountCommentsIndex => {
  const index: AccountCommentsIndex = {
    byCommunityAddress: {},
    byParentCid: {},
  };
  for (const accountComment of accountComments || []) {
    if (accountComment.communityAddress) {
      if (!index.byCommunityAddress[accountComment.communityAddress]) {
        index.byCommunityAddress[accountComment.communityAddress] = [];
      }
      index.byCommunityAddress[accountComment.communityAddress].push(accountComment.index);
    }
    if (accountComment.parentCid) {
      if (!index.byParentCid[accountComment.parentCid]) {
        index.byParentCid[accountComment.parentCid] = [];
      }
      index.byParentCid[accountComment.parentCid].push(accountComment.index);
    }
  }
  return index;
};

export const getAccountsCommentsIndexes = (accountsComments: AccountsComments) => {
  const indexes: AccountsCommentsIndexes = {};
  for (const accountId in accountsComments) {
    indexes[accountId] = getAccountCommentsIndex(accountsComments[accountId]);
  }
  return indexes;
};

const accountEditNonPropertyNames = new Set([
  "author",
  "signer",
  "clientId",
  "commentCid",
  "communityAddress",
  "communityName",
  "communityPublicKey",
  "challengeRequest",
  "challengeAnswers",
  "signature",
  "protocolVersion",
  "timestamp",
]);

export const COMMENT_MODERATION_AUTHOR_SUMMARY_KEY = "commentModeration.author";

const normalizeAccountEditForSummary = (accountEdit: AccountEdit) => {
  const normalizedAccountEdit = { ...accountEdit };
  const commentModeration = normalizedAccountEdit.commentModeration;
  if (commentModeration && typeof commentModeration === "object") {
    const { author, ...commentModerationProperties } = commentModeration;
    Object.assign(normalizedAccountEdit, commentModerationProperties);
    if (Object.prototype.hasOwnProperty.call(commentModeration, "author")) {
      normalizedAccountEdit[COMMENT_MODERATION_AUTHOR_SUMMARY_KEY] = author;
    }
    delete normalizedAccountEdit.commentModeration;
  }
  const communityEdit = normalizedAccountEdit.communityEdit ?? normalizedAccountEdit.communityEdit;
  if (communityEdit && typeof communityEdit === "object") {
    Object.assign(normalizedAccountEdit, communityEdit);
  }
  delete normalizedAccountEdit.communityEdit;
  delete normalizedAccountEdit.communityEdit;
  return normalizedAccountEdit;
};

// Keep only the public author-edit options. A moderation can set some of the same
// properties, but it isn't the author's edit. Never borrow an older edit's signature.
const getAuthorEdit = (edit: AccountEdit) => {
  if (!edit?.commentCid || edit.commentModeration || edit.communityEdit) return;
  const authorEdit: AccountEdit = { commentCid: edit.commentCid, timestamp: edit.timestamp };
  for (const field of [
    "communityAddress",
    "communityName",
    "communityPublicKey",
    "content",
    "deleted",
    "flairs",
    "spoiler",
    "nsfw",
    "reason",
  ]) {
    if (edit[field] !== undefined) authorEdit[field] = edit[field];
  }
  return authorEdit;
};

export const getAccountEditPropertySummary = (
  accountEdits: AccountEdit[] | undefined,
  previous?: AccountEditsSummary[string],
) => {
  const accountEditPropertySummary: AccountEditsSummary[string] = { ...previous };
  for (const accountEdit of accountEdits || []) {
    const normalizedAccountEdit = normalizeAccountEditForSummary(accountEdit);
    const authorEdit = getAuthorEdit(accountEdit);
    for (const propertyName in normalizedAccountEdit) {
      if (
        (normalizedAccountEdit[propertyName] === undefined &&
          propertyName !== COMMENT_MODERATION_AUTHOR_SUMMARY_KEY) ||
        accountEditNonPropertyNames.has(propertyName)
      ) {
        continue;
      }
      const previousTimestamp = accountEditPropertySummary[propertyName]?.timestamp || 0;
      if ((normalizedAccountEdit.timestamp || 0) >= previousTimestamp) {
        // Keep insertion order aligned with publication order for same-second edits.
        delete accountEditPropertySummary[propertyName];
        accountEditPropertySummary[propertyName] = {
          timestamp: normalizedAccountEdit.timestamp,
          value: normalizedAccountEdit[propertyName],
          ...(authorEdit?.[propertyName] !== undefined && { authorEdit }),
        };
      }
    }
  }
  return accountEditPropertySummary;
};

export const getAccountsEditsSummary = (accountEdits: {
  [commentCidOrCommunityAddress: string]: AccountEdit[];
}) => {
  const summary: AccountEditsSummary = {};
  for (const target in accountEdits || {}) {
    summary[target] = getAccountEditPropertySummary(accountEdits[target]);
  }
  return summary;
};

interface CommentLinkDimensions {
  linkWidth?: number;
  linkHeight?: number;
  linkHtmlTagName?: "img" | "video" | "audio";
}

// polyfill Promise.any, exported for test coverage of empty-array branch
const promiseAny = <T>(promises: Promise<T>[]): Promise<T> =>
  new Promise((res, rej) => {
    let count = promises.length;
    if (count === 0) return rej(Error("all promises rejected"));
    promises.forEach((p) =>
      Promise.resolve(p)
        .then(res)
        .catch((e) => {
          if (--count === 0) rej(Error("all promises rejected"));
        }),
    );
  });

export const fetchCommentLinkDimensions = async (link: string): Promise<CommentLinkDimensions> => {
  if (!link) {
    return {};
  }

  const fetchImageDimensions = (url: string) =>
    new Promise<CommentLinkDimensions>((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        // don't accept 0px value
        if (!image.width || !image.height) {
          return reject(Error(`failed fetching image dimensions for url '${url}'`));
        }
        resolve({
          linkWidth: image.width,
          linkHeight: image.height,
          linkHtmlTagName: "img",
        });

        // remove image from memory
        try {
          image.src = "";
        } catch (e) {}
      };
      image.onerror = (error) => {
        reject(Error(`failed fetching image dimensions for url '${url}'`));
      };

      // max loading time
      const timeout = 10000;
      setTimeout(
        () =>
          reject(Error(`failed fetching image dimensions for url '${url}' timeout '${timeout}'`)),
        timeout,
      );

      // start loading
      image.src = url;
    });

  const fetchVideoDimensions = (url: string) =>
    new Promise<CommentLinkDimensions>((resolve, reject) => {
      const video = document.createElement("video");
      video.muted = true;
      video.loop = false;
      video.addEventListener("loadeddata", () => {
        // don't accept 0px value
        if (!video.videoWidth || !video.videoHeight) {
          return reject(Error(`failed fetching video dimensions for url '${url}'`));
        }
        resolve({
          linkWidth: video.videoWidth,
          linkHeight: video.videoHeight,
          linkHtmlTagName: "video",
        });
        // prevent video from playing
        try {
          video.pause();
        } catch (e) {}
        // prevent video from loading
        try {
          video.src = "";
        } catch (e) {}
      });
      video.addEventListener("error", (error) => {
        reject(Error(`failed fetching video dimensions for url '${url}'`));
      });

      // max loading time
      const timeout = 30000;
      setTimeout(
        () =>
          reject(Error(`failed fetching video dimensions for url '${url}' timeout '${timeout}'`)),
        timeout,
      );

      // start loading
      video.src = url;
    });

  const fetchAudio = (url: string) =>
    new Promise<CommentLinkDimensions>((resolve, reject) => {
      const audio = document.createElement("audio");
      audio.addEventListener("loadeddata", () => {
        resolve({
          linkHtmlTagName: "audio",
        });
        try {
          audio.pause();
        } catch {}
        try {
          audio.src = "";
        } catch {}
      });
      audio.addEventListener("error", () =>
        reject(Error(`failed fetching audio html tag name for url '${url}'`)),
      );

      const timeout = 20000;
      setTimeout(
        () =>
          reject(
            Error(`failed fetching audio html tag name for url '${url}' timeout '${timeout}'`),
          ),
        timeout,
      );

      audio.src = url;
    });

  try {
    if (new URL(link).protocol !== "https:") {
      throw Error(`failed fetching comment.link dimensions for link '${link}' not https protocol`);
    }
    // an <audio> element also loads a video file's audio track, often before the <video> element
    // decodes a frame, so the audio result only counts once the image and video probes both failed
    const audio = fetchAudio(link);
    audio.catch(() => {});
    const dimensions = await promiseAny([
      fetchImageDimensions(link),
      fetchVideoDimensions(link),
    ]).catch(() => audio);
    return dimensions;
  } catch (error: any) {
    log.error("fetchCommentLinkDimensions error", { error, link });
    return {};
  }
};

// The same account comment can be in two histories with or without a cid: published on one device,
// and still pending or failed on the other. Without a cid on both sides, it is the comment published
// at the same time and place with the same signed fields; an edit changes the content and keeps the
// signed one in original, which leaves out a field the comment was signed without.
export const signedCommentIdentity = (comment: any) => {
  const original = comment?.original ?? comment;
  // Use the same stable payload for import and sync. JSON key order in galleries
  // and embedded crossposts can differ between a pending and a confirmed copy.
  // Moderation can replace flairs and flags, and link metadata can arrive after
  // the pending row. Neither identifies a different publication.
  return stringify([
    comment?.timestamp,
    comment?.communityAddress,
    comment?.parentCid,
    getStoredAuthorKey(comment?.author) ?? getStoredAuthorKey(original?.author),
    original?.content,
    original?.title,
    original?.link,
    original?.gallery ?? comment?.gallery,
    original?.crosspost ?? comment?.crosspost,
    original?.quotedCids ?? comment?.quotedCids,
  ])!;
};
export const isSameAccountComment = (comment: any, otherComment: any) =>
  comment?.cid && otherComment?.cid
    ? comment.cid === otherComment.cid
    : signedCommentIdentity(comment) === signedCommentIdentity(otherComment);

export const getInitAccountCommentsToUpdate = (accountsComments: AccountsComments) => {
  const accountCommentsToUpdate: { accountComment: AccountComment; accountId: string }[] = [];
  for (const accountId in accountsComments) {
    for (const accountComment of accountsComments[accountId]) {
      accountCommentsToUpdate.push({ accountComment, accountId });
    }
  }

  // update newer comments first, more likely to have notifications
  accountCommentsToUpdate.sort((a, b) => b.accountComment.timestamp - a.accountComment.timestamp);

  // updating too many comments during init slows down fetching comments/subs, but comments
  // pending mod approval are always updated so the author gets notified when mods review them
  if (accountCommentsToUpdate.length > 10) {
    const olderPendingApprovalComments = accountCommentsToUpdate
      .slice(10)
      .filter(({ accountComment }) => accountComment.pendingApproval === true);
    accountCommentsToUpdate.length = 10;
    accountCommentsToUpdate.push(...olderPendingApprovalComments);
  }

  // TODO: add some algo to fetch all notifications (even old), but not on init
  // during downtimes when we're not fetching anything else
  return accountCommentsToUpdate;
};

export const moderationNotificationTypes: ModerationNotificationType[] = [
  "commentApproved",
  "commentDisapproved",
  "commentRemoved",
];

export const isModerationNotificationType = (type: unknown): type is ModerationNotificationType =>
  moderationNotificationTypes.includes(type as ModerationNotificationType);

// a moderation notification has the cid of the account's own comment, which a reply notification
// can also have, so it is stored and deleted under its own key
export const getModerationNotificationKey = (type: ModerationNotificationType, cid: string) =>
  `${type}:${cid}`;

export const getAccountCommentDepth = (comment: Comment) => {
  if (!comment.parentCid) {
    return 0;
  }
  let parentCommentDepth = commentsStore.getState().comments[comment.parentCid]?.depth;
  if (typeof parentCommentDepth === "number") {
    return parentCommentDepth + 1;
  }
  parentCommentDepth = repliesPagesStore.getState().comments[comment.parentCid]?.depth;
  if (typeof parentCommentDepth === "number") {
    return parentCommentDepth + 1;
  }
  parentCommentDepth = communitiesPagesStore.getState().comments[comment.parentCid]?.depth;
  if (typeof parentCommentDepth === "number") {
    return parentCommentDepth + 1;
  }
  // if can't find the parent comment depth anywhere, don't include it with the account comment
  // it will be added automatically when challenge verification is received
};

// the cid of the post a pending account comment belongs to, when the caches know its parent
export const getAccountCommentPostCid = (
  comment: Comment,
  ...additionalParentCandidates: (Comment | undefined)[]
): string | undefined => {
  // never replace the value the caller published with
  if (comment.postCid) {
    return comment.postCid;
  }
  // a post's own postCid is its cid, which doesn't exist until challenge verification
  if (!comment.parentCid) {
    return;
  }
  const parentComments = [
    commentsStore.getState().comments[comment.parentCid],
    repliesPagesStore.getState().comments[comment.parentCid],
    communitiesPagesStore.getState().comments[comment.parentCid],
    ...additionalParentCandidates,
  ];
  for (const parentComment of parentComments) {
    if (typeof parentComment?.postCid === "string" && parentComment.postCid) {
      return parentComment.postCid;
    }
    // the parent is the post
    if (parentComment?.depth === 0) {
      return comment.parentCid;
    }
  }
  // if can't find the thread root anywhere, don't include it with the account comment
  // it will be added automatically when challenge verification is received
};

export const getFreshestLoadedComment = (
  commentCid: string,
  ...additionalCandidates: (Comment | undefined)[]
): Comment | undefined => {
  const candidates = [
    commentsStore.getState().comments[commentCid],
    repliesPagesStore.getState().comments[commentCid],
    communitiesPagesStore.getState().comments[commentCid],
    repliesCommentsStore.getState().comments[commentCid],
    ...additionalCandidates,
  ];
  return candidates.reduce<Comment | undefined>(
    (freshest, candidate) =>
      getCommentVoteCountsVersion(candidate) > getCommentVoteCountsVersion(freshest)
        ? candidate
        : freshest,
    undefined,
  );
};

export const addShortAddressesToAccountComment = (comment: Comment) => {
  comment = { ...comment };
  try {
    comment.shortCommunityAddress = PkcJs.PKC.getShortAddress({
      address: comment.communityAddress,
    });
  } catch (e) {}
  try {
    comment.author = { ...comment.author };
    comment.author.shortAddress = PkcJs.PKC.getShortAddress({
      address: comment.author.address,
    });
  } catch (e) {}
  return comment;
};

// Account votes and edits are stored as their publish options, without the short community address
// account comments get when they are created. Derive it when they are read instead of storing it,
// so history stored by earlier versions has it too and no stored record is rewritten. Votes and
// edits are stored without their author, so there is no author.shortAddress to add.
// Cached per record so a record that didn't change keeps its identity between renders.
const accountPublicationsWithShortCommunityAddress = new WeakMap<object, any>();
export const addShortCommunityAddressToAccountPublication = <
  Publication extends AccountVote | AccountEdit | undefined,
>(
  publication: Publication,
): Publication => {
  if (
    !publication ||
    typeof publication.communityAddress !== "string" ||
    publication.shortCommunityAddress
  ) {
    return publication;
  }
  let publicationWithShortCommunityAddress =
    accountPublicationsWithShortCommunityAddress.get(publication);
  if (!publicationWithShortCommunityAddress) {
    publicationWithShortCommunityAddress = publication;
    try {
      const shortCommunityAddress = PkcJs.PKC.getShortAddress({
        address: publication.communityAddress,
      });
      if (shortCommunityAddress) {
        publicationWithShortCommunityAddress = { ...publication, shortCommunityAddress };
      }
    } catch {}
    accountPublicationsWithShortCommunityAddress.set(
      publication,
      publicationWithShortCommunityAddress,
    );
  }
  return publicationWithShortCommunityAddress;
};

const utils = {
  getAccountCommunities,
  getCommentCidsToAccountsComments,
  getAccountCommentsIndex,
  getAccountsCommentsIndexes,
  sanitizeAccountCommentForState,
  sanitizeStoredAccountComment,
  getAccountEditPropertySummary,
  getAccountsEditsSummary,
  fetchCommentLinkDimensions,
  getInitAccountCommentsToUpdate,
  getAccountCommentDepth,
  getAccountCommentPostCid,
  getFreshestLoadedComment,
  addShortAddressesToAccountComment,
  addShortCommunityAddressToAccountPublication,
  promiseAny,
};

export default utils;
