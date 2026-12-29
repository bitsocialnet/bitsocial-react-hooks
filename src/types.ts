// Note: the commented out types are TODO functionalities to implement

/**
 * Public interface
 */

export interface Options {
  accountName?: string;
  onError?(error: Error): void;
}

export interface Result {
  state: string;
  error: Error | undefined;
  errors: Error[];
}

export interface NameResolverInfo {
  key: string;
  nameSystem: string;
  chainTicker: string;
  provider: string;
  providerLabel: string;
}

export type CommunityIdentifier =
  | {
      name: string;
      publicKey?: string;
    }
  | {
      name?: string;
      publicKey: string;
    };

// useAccount(options): result
export type AccountSyncOptions = {
  syncUrl: string;
  accountName?: string;
  signal?: AbortSignal;
};

export interface UseAccountOptions extends Options {}
export interface AccountKarma {
  replyUpvoteCount: number;
  replyDownvoteCount: number;
  replyScore: number;
  postUpvoteCount: number;
  postDownvoteCount: number;
  postScore: number;
  upvoteCount: number;
  downvoteCount: number;
  score: number;
}
export interface UseAccountResult extends Result, Account {
  /** Calculated from locally known account comments, keyed by their communityAddress. */
  karmaByCommunity?: Record<string, AccountKarma>;
  /** Built-in wallet generation. An external login may temporarily replace author.wallets.eth. */
  ethWalletDerivation?: "legacy" | "hkdf-v1";
  /** True if this signer may have been used directly as a legacy wallet key. Rotation never clears it. */
  signerSeedExposed?: boolean;
}

// useAccounts(options): result
export interface UseAccountsOptions extends Options {}
export interface UseAccountsResult extends Result {
  accounts: Account[];
}

// useAccountComments(options): result
export interface UseAccountCommentsOptions extends Options {
  filter?: AccountPublicationsFilter;
  commentCid?: string;
  commentIndices?: number[];
  communityAddress?: string;
  parentCid?: string;
  newerThan?: number;
  page?: number;
  pageSize?: number;
  sortType?: "new" | "old";
  /** @deprecated use sortType */
  order?: "asc" | "desc";
}
export interface UseAccountCommentsResult extends Result {
  accountComments: AccountComment[];
}

// useAccountComment(options): result
export interface UseAccountCommentOptions extends Options {
  commentIndex?: number;
  commentCid?: string;
}
export interface UseAccountCommentResult extends Result, AccountComment {}

// useIsAccountComment(options): boolean
export interface UseIsAccountCommentOptions extends Options {
  comment?: Comment;
}

// useAccountVotes(options): result
export interface UseAccountVotesOptions extends Options {
  filter?: AccountPublicationsFilter;
  vote?: number;
  commentCid?: string;
  communityAddress?: string;
  newerThan?: number;
  page?: number;
  pageSize?: number;
  sortType?: "new" | "old";
  /** @deprecated use sortType */
  order?: "asc" | "desc";
}
export interface UseAccountVotesResult extends Result {
  accountVotes: AccountVote[];
}

// useAccountVote(options): result
export interface UseAccountVoteOptions extends Options {
  commentCid?: string;
}
export interface UseAccountVoteResult extends Result, AccountVote {
  commentCid: string | undefined;
  vote: number | undefined;
}

// useAccountEdits(options): result
export interface UseAccountEditsOptions extends Options {
  filter?: AccountPublicationsFilter;
}
export interface UseAccountEditsResult extends Result {
  accountEdits: AccountEdit[];
}

// useNotifications(options): result
// a notification object, or a reply notification's cid. Objects without a `type` are replies.
export type NotificationTarget = Notification | { [key: string]: any } | string;
export interface UseNotificationsOptions extends Options {}
export interface UseNotificationsResult extends Result {
  notifications: Notification[];
  markAsRead(notification?: NotificationTarget): Promise<void>;
  markAsUnread(notification: NotificationTarget): Promise<void>;
  deleteNotification(notification: NotificationTarget): Promise<void>;
  deleteAllNotifications(): Promise<void>;
}

// useAccountCommunities(options): result
export interface UseAccountCommunitiesOptions extends Options {
  onlyIfCached?: boolean;
}
export interface UseAccountCommunitiesResult extends Result {
  accountCommunities: { [communityAddress: string]: AccountCommunity & Partial<Community> };
}

// usePubsubSubscribe(options): result
export interface UsePubsubSubscribeOptions extends Options {
  communityAddress?: string;
}
export interface UsePubsubSubscribeResult extends Result {}

// useComment(options): result
export interface UseCommentOptions extends Options {
  commentCid?: string;
  community?: CommunityIdentifier;
  /** Initial data passed to pkc.createComment, for example an embedded crosspost record. */
  initialComment?: Comment;
  onlyIfCached?: boolean;
  autoUpdate?: boolean;
}
export interface UseCommentResult extends Result, Comment {
  refresh(): Promise<void>;
}

export interface Crosspost {
  cid: string;
  comment: Comment;
}

export interface UseCrosspostOptions extends Options {
  crosspost?: Crosspost;
  autoUpdate?: boolean;
}

export interface UseCrosspostResult extends UseCommentResult {
  /** True once the referenced community's signed CommentUpdate has been loaded. */
  isCommunityVerified: boolean;
}

// useComments(options): result
export interface UseCommentsOptions extends Options {
  commentCids?: string[];
  onlyIfCached?: boolean;
  autoUpdate?: boolean;
}
export interface UseCommentsResult extends Result {
  // TODO: remove | undefined, that shouldn't happen when comments have comment.state
  comments: (Comment | undefined)[];
  refresh(): Promise<void>;
}

// useValidateComment(options): result
export interface UseValidateCommentOptions extends Options {
  comment?: Comment;
  validateReplies?: boolean;
}
export interface UseValidateCommentResult extends Result {
  valid: boolean;
}

// validateComment(comment, options): result
export interface ValidateCommentOptions {
  /** @deprecated Ignored, validateComment no longer uses an account. */
  accountName?: string;
  /** Also validate the replies preloaded in comment.raw.commentUpdate.replies. Defaults to true. */
  validateReplies?: boolean;
  /**
   * The comment's community as loaded by useCommunity. Its signer must have signed the
   * commentUpdate. Without it, the signer must be the communityPublicKey the author signed.
   */
  community?: Community;
}
export type ValidateCommentResult = { valid: true } | { valid: false; reason: string };

// useCommentThumbnailUrl(options): result
// export interface UseCommentThumbnailUrlOptions extends Options {
//   comment?: Comment
// }
// export interface UseCommentThumbnailUrlResult extends Result {
//   thumnbailUrl: string | undefined
// }

// useReplies(options): result
export interface UseRepliesOptions extends Options {
  comment?: Comment;
  onlyIfCached?: boolean;
  sortType?: string;
  repliesPerPage?: number;
  flat?: boolean;
  flatDepth?: number;
  accountComments?: FeedOptionsAccountComments;
  filter?: CommentsFilter;
  validateOptimistically?: boolean; // assume replies are valid to first render immediately, then validate, then remove invalid replies, generally safe because validation takes less than 100ms
  /** Empty nested lists accept their first replies by default, then remain stable. */
  streamPage?: boolean;
}
export interface UseRepliesResult extends Result {
  replies: Comment[];
  bufferedReplies: Comment[];
  updatedReplies: Comment[];
  hasMore: boolean;
  // the comment's replies are published, but not under the requested sortType
  sortTypeUnavailable: boolean;
  loadMore(): Promise<void>;
  reset(): Promise<void>;
}

// useEditedComment(options): result
export interface UseEditedCommentOptions extends Options {
  comment?: Comment;
}
export interface UseEditedCommentResult extends Result {
  // editedComment only contains the succeeded and pending props, failed props aren't added
  editedComment: Comment | undefined;
  succeededEdits: { [succeededEditPropertyName: string]: any };
  pendingEdits: { [pendingEditPropertyName: string]: any };
  failedEdits: { [failedEditPropertyName: string]: any };
  // state: 'initializing' | 'unedited' | 'succeeded' | 'pending' | 'failed'
}

// useCommunity(options): result
export type CommunitySyncState =
  | "initializing"
  | "loading"
  | "retrying"
  | "succeeded"
  | "failed"
  | "stopped";

export interface UseCommunityOptions extends Options {
  community?: CommunityIdentifier;
  onlyIfCached?: boolean;
  /** Keep the community updating while mounted (default true). False loads it once. */
  autoUpdate?: boolean;
}
/**
 * How the loading of a community stands: the fields useCommunity adds to the community, and
 * useCommunities reports for each community in `communityLoadStatuses`.
 */
export interface CommunityLoadStatus extends Result {
  syncState: CommunitySyncState;
  hasCachedData: boolean;
  /**
   * True while the community has no record and a load of it failed, including an unreachable
   * community that pkc-js keeps retrying. Stays true through later attempts until one loads it.
   */
  firstLoadFailed: boolean;
  lastFetchAttemptAt: number | undefined;
  lastSuccessfulFetchAt: number | undefined;
  /** The transient error behind the current retries, cleared once the community updates. */
  lastRetriableError: Error | undefined;
}
export interface UseCommunityResult extends Community, CommunityLoadStatus {}

// useCommunities(options): result
export interface UseCommunitiesOptions extends Options {
  communities?: CommunityIdentifier[];
  onlyIfCached?: boolean;
  /** Keep the communities updating while mounted (default true). False loads them once. */
  autoUpdate?: boolean;
}
export interface UseCommunitiesResult extends Result {
  communities: (Community | undefined)[];
  /**
   * The load status of each requested community, at the same index as in the `communities`
   * option, reported the same way as by useCommunity. Unlike `communities`, every entry is defined,
   * also for a community that has not reached the store.
   */
  communityLoadStatuses: CommunityLoadStatus[];
}

// useCommunityStats(options): result
export interface UseCommunityStatsOptions extends Options {
  community?: CommunityIdentifier;
  onlyIfCached?: boolean;
}
export interface UseCommunityStatsResult extends Result, CommunityStats {}

// useResolvedCommunityAddress(options): result
export interface UseResolvedCommunityAddressOptions extends Options {
  communityAddress: string | undefined;
  cache?: boolean;
}
export interface UseResolvedCommunityAddressResult extends Result {
  resolvedAddress: string | undefined;
  chainProvider: ChainProvider | undefined;
}

// useFeed(options): result
export interface FeedTimeWindowCount {
  newerThan: number;
  postCount: number;
  communityCount: number;
  // All contributing page chains are loaded and their sorts cover this window. Counts precede validation on load.
  complete: boolean;
}
export interface UseFeedOptions extends Options {
  communities?: CommunityIdentifier[];
  sortType?: string;
  postsPerPage?: number;
  newerThan?: number;
  // Also count matching community posts in these windows (seconds, Infinity for all time).
  timeWindows?: readonly number[];
  accountComments?: FeedOptionsAccountComments;
  filter?: CommentsFilter;
  modQueue?: string[];
  includeBlockedCids?: boolean; // keep the posts whose cid the account blocked (account.blockedCids) in the feed
}
export interface UseFeedResult extends Result {
  // the loaded posts, each kept as it was when first loaded, so the list never changes under the reader
  feed: Comment[];
  // the same posts in their latest state (reply count, votes, pin, lock), once the community publishes updates
  updatedFeed: Comment[];
  // the posts fetched but not loaded yet, they join the feed on loadMore() or reset()
  bufferedFeed: Comment[];
  // One entry per requested time window, in the same order. Omitted when no windows are requested.
  timeWindowCounts?: FeedTimeWindowCount[];
  hasMore: boolean;
  loadMore(): Promise<void>;
  expandTimeWindow(newerThan?: number): Promise<void>;
  communityKeysWithNewerPosts: string[];
  // communities that still have posts to load, until each has loaded and fetched its last page
  communityKeysWithMore: string[];
  // loaded communities that do not serve the requested sortType, so they add nothing to the feed
  communityKeysWithUnavailableSort: string[];
  reset(): Promise<void>;
}

// useBufferedFeeds(options): result
export interface UseBufferedFeedsOptions extends Options {
  // buffered feeds always leave out blocked cids, includeBlockedCids is a useFeed option
  feedsOptions?: Omit<UseFeedOptions, "includeBlockedCids" | "timeWindows">[];
}
export interface UseBufferedFeedsResult extends Result {
  bufferedFeeds: Comment[][];
}

// useAuthor(options): result
export interface UseAuthorOptions extends Options {
  authorAddress?: string;
  // the last known comment cid of this author (required, can't fetch author from author address alone)
  commentCid?: string;
}
export interface KnownCommunityRole extends Role {
  communityAddress: string;
  communityPublicKey?: string;
}
export interface UseAuthorResult extends Result {
  /** Matches from cached communities only. An empty list means no known roles. */
  knownCommunityRoles: KnownCommunityRole[];
  author: Author | undefined;
}

// useAuthorComments(options): result
export interface UseAuthorCommentsOptions extends Options {
  authorAddress?: string;
  // the last known comment cid of this author (required, can't fetch author comment from author address alone)
  commentCid?: string;
  // TODO: add filter
  filter?: CommentsFilter;
}
export interface UseAuthorCommentsResult extends Result {
  // TODO: remove | undefined, that shouldn't happen when comments have comment.state
  authorComments: (Comment | undefined)[];
  lastCommentCid: string | undefined;
  hasMore: boolean;
  loadMore(): Promise<void>;
}

// useResolvedAuthorAddress(options): result
export interface UseResolvedAuthorAddressOptions extends Options {
  author?: Author;
  cache?: boolean;
}
export interface UseResolvedAuthorAddressResult extends Result {
  resolvedAddress: string | undefined;
  chainProvider: ChainProvider | undefined;
  nameResolver: NameResolverInfo | undefined;
}

// useAuthorAvatar(options): result
/** @deprecated Use suggested.avatarUrl from the author's BSIP-14 author community. */
export interface UseAuthorAvatarOptions extends Options {
  author?: Author;
}
/** @deprecated Use suggested.avatarUrl from the author's BSIP-14 author community. */
export interface UseAuthorAvatarResult extends Result {
  imageUrl: string | undefined;
  metadataUrl: string | undefined;
  chainProvider: ChainProvider | undefined;
}

// useAuthorAddress(options): result
export interface UseAuthorAddressOptions extends Options {
  comment?: Comment;
}
export interface UseAuthorAddressResult extends Result {
  authorAddress: string | undefined;
  shortAuthorAddress: string | undefined;
  authorAddressChanged: boolean;
}

// useCreateAccount(options): result
// export interface UseCreateAccountOptions extends Options {}
// export interface UseCreateAccountResult extends Result {
//   createdAccount: Account | undefined
//   createAccount(): Promise<void>
// }

// useDeleteAccount(options): result
// export interface UseDeleteAccountOptions extends Options {}
// export interface UseDeleteAccountResult extends Result {
//   deletedAccount: Account | undefined
//   deleteAccount(): Promise<void>
// }

// useSetAccount(options): result
// export interface UseSetAccountOptions extends Options {
//   account?: Account
// }
// export interface UseSetAccountResult extends Result {
//   account: Account | undefined
//   setAccount(): Promise<void>
// }

// useSetActiveAccount(options): result
// export interface UseSetActiveAccountOptions extends Options {
//   activeAccount?: string
// }
// export interface UseSetActiveAccountResult extends Result {
//   activeAccount: string | undefined
//   setActiveAccount(): Promise<void>
// }

// useSetAccountsOrder(options): result
// export interface UseSetAccountsOrderOptions extends Options {
//   accountsOrder?: string[]
// }
// export interface UseSetAccountsOrderResult extends Result {
//   accountsOrder: string[]
//   setAccountsOrder(): Promise<void>
// }

// useImportAccount(options): result
// export interface UseImportAccountOptions extends Options {
//   account?: string
// }
// export interface UseImportAccountResult extends Result {
//   importedAccount: Account | undefined
//   importAccount(): Promise<void>
// }

// useExportAccount(options): result
// export interface UseExportAccountOptions extends Options {}
// export interface UseExportAccountResult extends Result {
//   exportedAccount: string | undefined
//   exportAccount(): Promise<void>
// }

// usePublishComment(options): result
/** An author-signed image, video or audio attachment. Additional protocol fields are preserved. */
export interface CommentGalleryItem {
  url: string;
  htmlTagName: "img" | "video" | "audio";
  width?: number;
  height?: number;
  alt?: string;
  [key: string]: unknown;
}

/**
 * The third argument of a publish `onError`, from the publish hooks and the `accountsActions.publish*`
 * actions. `final` is true when the error ended the publish: pkc-js stopped the publication with it, or
 * `publish()` or the publish action rejected. It is false for an error pkc-js recovers from, e.g. a
 * challenge it could not decrypt, after which the publication keeps publishing and can still succeed,
 * for an error a stopped publication emits while it is torn down, and for an error emitted after the
 * challenge verification, which decided the outcome. At most one error per publication is final.
 */
export interface PublishErrorInfo {
  final: boolean;
}

/** The decision for this verification, before the consumer can abandon the publication. */
export interface PublishVerificationInfo {
  isRetrying: boolean;
}

export interface UsePublishCommentOptions extends Options {
  /**
   * Called with each publish error, the publication it came from (undefined when the publish failed
   * before one was created) and whether the error ended the publish. The publish hooks always pass all
   * three; the extra arguments are optional only to keep these options assignable to `Options`.
   */
  onError?(error: Error, comment?: Comment, info?: PublishErrorInfo): void;
  /** Requires the community to enable maxPostGalleryItems or maxReplyGalleryItems. */
  gallery?: CommentGalleryItem[];
  /**
   * Approve a copy of the filtered comment before PKC creation and history changes.
   * Only true proceeds. The key comes from the community used for filtering.
   * Excludes the signer, challenge request and any later preview enrichment.
   * Automatic attempts reuse this check unless onBeforeRepublish returns a new one.
   */
  validatePreparedComment?(
    comment: Readonly<CreateCommentOptions>,
    communityPublicKey?: string,
  ): boolean | Promise<boolean>;
  /** Called with the provisional comment, then again if persistence shifts its index. Manual retries wait for the durable claim. */
  onPendingComment?(accountCommentIndex: number, comment: AccountComment): void;
  /**
   * abandonPublish abandons this publication only, while the result's abandonPublish() abandons the
   * latest one, which differs once publishComment() was called again before this challenge was answered.
   */
  onChallenge?(
    challenge: Challenge,
    comment?: Comment,
    abandonPublish?: () => Promise<void>,
  ): Promise<void>;
  onChallengeVerification?(
    challengeVerification: ChallengeVerification,
    comment?: Comment,
    info?: PublishVerificationInfo,
  ): Promise<void>;
  /**
   * Called before each automatic republish after a failed challenge answer, with the options about to be
   * republished: the last published options, without callbacks, with timestamp set to the current time
   * (the same as the last timestamp if the republish happens within the same second). Resolves to the
   * options to publish instead, which go through the same validation and wordfilters as the first
   * publish. A rejection ends the publish and is reported through onError. While it runs, the pending
   * comment keeps its last publishing state.
   */
  onBeforeRepublish?(
    publishCommentOptions: PublishCommentOptions,
  ): PublishCommentOptions | Promise<PublishCommentOptions>;
  [publishOption: string]: any;
}
export interface UsePublishCommentResult extends Result {
  /** Waiting for a new challenge or verdict after an automatically retried verification. */
  isRetrying?: boolean;
  index: number | undefined;
  challenge: Challenge | undefined;
  challengeVerification: ChallengeVerification | undefined;
  publishComment(): Promise<void>;
  /** Explicitly retry the original failed account row in place, using this hook's options. */
  retryFailedComment(failed: AccountComment): Promise<void>;
  abandonPublish(): Promise<void>;
  publishChallengeAnswers: PublishChallengeAnswers;
}

// usePublishVote(options): result
export interface UsePublishVoteOptions extends Options {
  /** Called like `UsePublishCommentOptions.onError`. */
  onError?(error: Error, vote?: Vote, info?: PublishErrorInfo): void;
  onChallenge?(challenge: Challenge, comment?: Comment): Promise<void>;
  onChallengeVerification?(
    challengeVerification: ChallengeVerification,
    comment?: Comment,
    info?: PublishVerificationInfo,
  ): Promise<void>;
  [publishOption: string]: any;
}
export interface UsePublishVoteResult extends Result {
  /** Waiting for a new challenge or verdict after an automatically retried verification. */
  isRetrying?: boolean;
  challenge: Challenge | undefined;
  challengeVerification: ChallengeVerification | undefined;
  publishVote(): Promise<void>;
  abandonPublish(): Promise<void>;
  publishChallengeAnswers: PublishChallengeAnswers;
}

// usePublishCommentEdit(options): result
export interface UsePublishCommentEditOptions extends Options {
  /** Called like `UsePublishCommentOptions.onError`. */
  onError?(error: Error, commentEdit?: CommentEdit, info?: PublishErrorInfo): void;
  onChallenge?(challenge: Challenge, comment?: Comment): Promise<void>;
  onChallengeVerification?(
    challengeVerification: ChallengeVerification,
    comment?: Comment,
    info?: PublishVerificationInfo,
  ): Promise<void>;
  [publishOption: string]: any;
}
export interface UsePublishCommentEditResult extends Result {
  /** Waiting for a new challenge or verdict after an automatically retried verification. */
  isRetrying?: boolean;
  challenge: Challenge | undefined;
  challengeVerification: ChallengeVerification | undefined;
  publishCommentEdit(): Promise<void>;
  publishChallengeAnswers: PublishChallengeAnswers;
}

// usePublishCommentModeration(options): result
export interface UsePublishCommentModerationOptions extends Options {
  /** Called like `UsePublishCommentOptions.onError`. */
  onError?(error: Error, commentModeration?: CommentModeration, info?: PublishErrorInfo): void;
  onChallenge?(challenge: Challenge, comment?: Comment): Promise<void>;
  onChallengeVerification?(
    challengeVerification: ChallengeVerification,
    comment?: Comment,
    info?: PublishVerificationInfo,
  ): Promise<void>;
  [publishOption: string]: any;
}
export interface UsePublishCommentModerationResult extends Result {
  /** Waiting for a new challenge or verdict after an automatically retried verification. */
  isRetrying?: boolean;
  challenge: Challenge | undefined;
  challengeVerification: ChallengeVerification | undefined;
  publishCommentModeration(): Promise<void>;
  publishChallengeAnswers: PublishChallengeAnswers;
}

// usePublishCommunityEdit(options): result
export interface UsePublishCommunityEditOptions extends Options {
  communityAddress?: string;
  /** Called like `UsePublishCommentOptions.onError`. */
  onError?(error: Error, communityEdit?: CommunityEdit, info?: PublishErrorInfo): void;
  onChallenge?(challenge: Challenge, comment?: Comment): Promise<void>;
  onChallengeVerification?(
    challengeVerification: ChallengeVerification,
    comment?: Comment,
    info?: PublishVerificationInfo,
  ): Promise<void>;
  [publishOption: string]: any;
}
export interface UsePublishCommunityEditResult extends Result {
  /** Waiting for a new challenge or verdict after an automatically retried verification. */
  isRetrying?: boolean;
  challenge: Challenge | undefined;
  challengeVerification: ChallengeVerification | undefined;
  publishCommunityEdit(): Promise<void>;
  publishChallengeAnswers: PublishChallengeAnswers;
}

// useCreateCommunity(options): result
export interface UseCreateCommunityOptions extends Options {
  [createCommunityOption: string]: any;
}
export interface UseCreateCommunityResult extends Result {
  createdCommunity: Community | undefined;
  /** Resolves to the created community, also after the component unmounts, or to undefined if it fails. */
  createCommunity(): Promise<Community | undefined>;
}

// useExportCommunity(options): result
export interface UseExportCommunityOptions extends Options {
  communityAddress?: string;
  communityAddresses?: string[];
  includePrivateKey?: boolean;
  exportPath?: string;
  signal?: AbortSignal;
}
export interface UseExportCommunityResult extends Result {
  /** The finished exports, each with the `url` to download it from. */
  communityExports: CommunityExport[];
  /** Resolves once every export has finished, or with undefined when one failed. */
  exportCommunity(): Promise<CommunityExport[] | undefined>;
}

// useDeleteCommunity(options): result
// export interface UseDeleteCommunityOptions extends Options {
//   communityAddress?: string
// }
// export interface UseDeleteCommunityResult extends Result {
//   deletedCommunity: Community | undefined
//   deleteCommunity(): Promise<void>
// }

// useSubscribe(options): result
export interface UseSubscribeOptions extends Options {
  communityAddress?: string;
  multisubAddress?: string;
  authorAddress?: string;
}
export interface UseSubscribeResult extends Result {
  subscribed: boolean | undefined;
  subscribe(): Promise<void>;
  unsubscribe(): Promise<void>;
}

// useBlock(options): result
export interface UseBlockOptions extends Options {
  address?: string;
  cid?: string;
}
export interface UseBlockResult extends Result {
  blocked: boolean | undefined;
  block(): Promise<void>;
  unblock(): Promise<void>;
}

// useSaveComment(options): result
export interface UseSaveCommentOptions extends Options {
  commentCid?: string;
}
export interface UseSaveCommentResult extends Result {
  saved: boolean | undefined;
  saveComment(): Promise<void>;
  unsaveComment(): Promise<void>;
}

// useNotify(options): result
// export interface UseNotifyOptions extends Options {
//   communityAddress?: string
//   multisubAddress?: string
//   authorAddress?: string
//   commentCid?: string
// }
// export interface UseNotifyCommunityResult extends Result {
//   notifying: boolean | undefined
//   notify(): Promise<void>
//   unnotify(): Promise<void>
// }

// useLimit(options): result
// export interface UseLimitOptions extends Options {
//   address?: string
// }
// export interface UseLimitResult extends Result {
//   limited: number | undefined
//   limit(): Promise<void>
//   unlimit(): Promise<void>
// }

// useSave(options): result
// export interface UseSaveOptions extends Options {
//   commentCid?: string
// }
// export interface UseSaveResult extends Result {
//   saved: boolean | undefined
//   save(): Promise<void>
//   unsave(): Promise<void>
// }

// useDeleteComment(options): result
// export interface UseDeleteCommentOptions extends Options {
//   commentCid?: string
//   accountCommentIndex?: number
// }
// export interface UseDeleteCommentResult extends Result {
//   deletedComment: Comment | undefined
//   deleteComment(): Promise<void>
//   undeleteComment(): Promise<void>
// }

export interface UseClientsStatesOptions extends Options {
  comment?: Comment;
  community?: Community;
}
type ClientUrls = string[];
type Peer = string;
export interface UseClientsStatesResult extends Result {
  states: { [state: string]: ClientUrls };
  peers: { [clientUrl: string]: Peer[] };
}

export interface UseCommunitiesStatesOptions extends Options {
  communities?: CommunityIdentifier[];
}
export interface UseCommunitiesStatesResult extends Result {
  states: { [state: string]: { communityAddresses: string[]; clientUrls: string[] } };
  peers: { [clientUrl: string]: Peer[] };
}

export type PkcRpcChallengeOptionInput = {
  option: string;
  label: string;
  default?: string;
  description?: string;
  placeholder?: string;
  required?: boolean;
  [key: string]: unknown;
};
export type PkcRpcChallengeSettings = {
  optionInputs?: PkcRpcChallengeOptionInput[];
  type?: string;
  challenge?: string;
  caseInsensitive?: boolean;
  description?: string;
  [key: string]: unknown;
};
export type PkcRpcSettings = {
  pkcOptions?: Record<string, unknown>;
  challenges?: Record<string, PkcRpcChallengeSettings>;
  [key: string]: any;
};
export interface UsePkcRpcSettingsOptions extends Options {}
export interface UsePkcRpcSettingsResult extends Result {
  pkcRpcSettings: PkcRpcSettings | undefined;
  setPkcRpcSettings(pkcRpcSettings: PkcRpcSettings): Promise<void>;
}

/**
 * TODO: define these types more in depth, most are already defined in:
 * https://github.com/pkcprotocol/pkc-js or
 * https://github.com/bitsocialnet/bitsocial-react-hooks/blob/master/docs/schema.md
 */
// `account.createdAt` is the unix timestamp in seconds of when the account was generated, or
// undefined for accounts created before the field existed. It stays undeclared for the same
// weak-target reason as Comment below: a named optional field would stop Account from being
// assignable to consumer shapes that have only optional fields.
export type Account = { [key: string]: any };
export type AccountsActions = { [key: string]: any };
export type PublishCommentOptions = { [key: string]: any };
export type PublishVoteOptions = { [key: string]: any };
export type PublishCommentEditOptions = { [key: string]: any };
export type PublishCommentModerationOptions = { [key: string]: any };
export type PublishCommunityEditOptions = { [key: string]: any };
export interface ExportCommunityOptions {
  includePrivateKey?: boolean;
  exportPath?: string;
  signal?: AbortSignal;
  [key: string]: unknown;
}
/**
 * A CHALLENGE message. Its `challenges` is a non-empty record keyed by challenge index (the
 * position in community.challenges, as a decimal string), holding only the challenges still
 * pending, so the keys can be sparse: { "0": { challenge, type, caseInsensitive }, "3": {...} }.
 */
export type Challenge = { [key: string]: any };
export type ChallengeVerification = { [key: string]: any };
/**
 * Challenge answers keyed by challenge index (the position in community.challenges, as a decimal
 * string), for example { "0": "4", "3": "blue" }. Answer each key of the CHALLENGE's `challenges`.
 */
export type ChallengeAnswersByIndex = { [challengeIndex: string]: string };
/** The answers record, or the same record wrapped as { challengeAnswers }. */
export type PublishChallengeAnswersInput =
  | ChallengeAnswersByIndex
  | { challengeAnswers: ChallengeAnswersByIndex };
/**
 * Publishes the answers to the latest CHALLENGE of the publication. Rejects when the answers are
 * missing or empty.
 */
export interface PublishChallengeAnswers {
  (challengeAnswers: PublishChallengeAnswersInput): Promise<void>;
  /**
   * @deprecated Positional answers are mapped onto the ascending challenge indexes of the latest
   * CHALLENGE. Pass a record keyed by challenge index instead.
   */
  (challengeAnswers: string[] | { challengeAnswers: string[] }): Promise<void>;
}
export type CreateCommentOptions = { [key: string]: any };
export type CreateCommunityOptions = { [key: string]: any };
export type CreateVoteOptions = { [key: string]: any };
export interface CommentMedia {
  mediaType: "image" | "gif" | "video" | "audio" | "webpage" | undefined;
  mediaUrl: string | undefined;
  thumbnailUrl: string | undefined;
}
export interface UseCommentMediaOptions {
  comment?: Comment;
}
// Keep this open shape assignable to consumers selecting arbitrary optional comment fields.
// Adding a named optional field triggers TypeScript weak-target checks (see types.compat.test.ts).
export type Comment = { [key: string]: any };
export type Vote = { [key: string]: any };
export type CommentEdit = { [key: string]: any };
export type CommentModeration = { [key: string]: any };
export type CommunityEdit = { [key: string]: any };
export type Community = { [key: string]: any };
export type CommunityExport = {
  communityAddress: string;
  exportId: string;
  name?: string;
  publicKey?: string;
  includePrivateKey?: boolean;
  progress?: number;
  url?: string;
  [key: string]: unknown;
};
export type CommunityStats = { [key: string]: any };
// reply notifications are the reply comment with type "reply". Moderation notifications tell the
// author that mods approved, disapproved or removed one of their comments, which is in `comment`
export type ModerationNotificationType =
  | "commentApproved"
  | "commentDisapproved"
  | "commentRemoved";
export type NotificationType = "reply" | ModerationNotificationType;
export type Notification = { [key: string]: any; type: NotificationType };
export type Nft = { [key: string]: any };
export type Author = { [key: string]: any };
export type Wallet = { [key: string]: any };

/**
 * Communities and comments store
 */
export type Communities = { [communityAddress: string]: Community };
export type Comments = { [commentCid: string]: Comment };

/**
 * Accounts store
 */
export type Accounts = { [accountId: string]: Account };
export type AccountNamesToAccountIds = { [accountName: string]: string };
export interface AccountComment extends Comment {
  /** Local identity of this CID-less publication attempt. Changes on each manual retry. */
  publishAttemptId?: string;
  index: number;
  accountId: string;
  moderationNotifications?: AccountCommentModerationNotifications;
}
// created when a comment update shows mods approved, disapproved or removed the account's comment
export type AccountCommentModerationNotification = {
  timestamp: number;
  markedAsRead: boolean;
  reason?: string;
};
export type AccountCommentModerationNotifications = {
  [type in ModerationNotificationType]?: AccountCommentModerationNotification;
};
export type AccountComments = AccountComment[];
export type AccountsComments = { [accountId: string]: AccountComments };
export type AccountCommentsIndex = {
  byCommunityAddress: { [communityAddress: string]: number[] };
  byParentCid: { [parentCid: string]: number[] };
};
export type AccountsCommentsIndexes = { [accountId: string]: AccountCommentsIndex };
export type CommentCidsToAccountsComments = {
  [commentCid: string]: { accountId: string; accountCommentIndex: number };
};
export interface AccountCommentReply extends Comment {
  markedAsRead: boolean;
}
export type AccountCommentsReplies = { [replyCid: string]: AccountCommentReply };
export type AccountsCommentsReplies = { [accountId: string]: AccountCommentsReplies };
// keyed by reply cid, or by `${type}:${cid}` for moderation notifications
export type AccountDeletedNotifications = { [notificationKey: string]: true };
export type AccountsDeletedNotifications = { [accountId: string]: AccountDeletedNotifications };
export type AccountsNotifications = { [accountId: string]: Notification[] };
export type Role = {
  role: "owner" | "admin" | "moderator";
};
export type AccountCommunity = {
  role: Role;
};
export type AccountsVotes = { [accountId: string]: AccountVotes };
export type AccountVotes = { [commentCid: string]: AccountVote };
export type AccountVote = {
  // has all the publish options like commentCid, vote, timestamp, etc
  [publishOption: string]: any;
};
export type AccountsEdits = { [accountId: string]: AccountEdits };
export type AccountEdits = { [commentCidOrCommunityAddress: string]: AccountEdit[] };
export type AccountEditPropertySummary = {
  /** The author publication that supplied this field, absent for moderation. */
  authorEdit?: AccountEdit;
  timestamp: number;
  value: any;
};
export type AccountEditsSummary = {
  [commentCidOrCommunityAddress: string]: {
    [propertyName: string]: AccountEditPropertySummary;
  };
};
export type AccountsEditsSummaries = { [accountId: string]: AccountEditsSummary };
export type AccountEdit = {
  // has all the publish options like commentCid, vote, timestamp, etc (both comment edits and community edits)
  [publishOption: string]: any;
};
export type AccountPublicationsFilter = (
  publication: AccountComment | AccountVote | AccountEdit,
) => Boolean;

/**
 * Feeds store
 */
export type Feed = Comment[];
export type Feeds = { [feedName: string]: Feed };
export type FeedOptions = {
  communities: CommunityIdentifier[];
  communityKeys: string[];
  sortType?: string;
  /** @deprecated Ignored. Feed sort names are no longer derived from time windows. */
  requestedSortType?: string;
  accountId: string;
  pageNumber: number;
  postsPerPage: number;
  filter: CommentsFilter;
  newerThan?: number;
  accountComments?: FeedOptionsAccountComments;
  modQueue?: string[];
  includeBlockedCids?: boolean;
};
export type FeedOptionsAccountComments = {
  newerThan?: number;
  append?: boolean; // default to prepend, set append: true to append instead
  limit?: number; // only add the newest `limit` account comments, default to no limit
};
export type FeedsOptions = { [feedName: string]: FeedOptions };
export type FeedCommunitiesPostCounts = { [communityAddress: string]: number };
export type FeedsCommunitiesPostCounts = { [feedName: string]: FeedCommunitiesPostCounts };
export type CommunityPage = {
  nextCid?: string;
  comments: Comment[];
};
export type CommunitiesPages = { [pageCid: string]: CommunityPage };
export type CommentsFilter = {
  filter(comment: Comment): Boolean;
  key: string;
};

/**
 * Replies store
 */
// NOTE: to have different replies options for different depth, eg smaller repliesPerPage for depth > 1,
// we will need another prop, eg `{depth: '>1': {repliesPerPage: 3}}`, because of how react renders work
export type RepliesFeedOptions = {
  commentCid: string;
  commentDepth: number;
  postCid: string;
  sortType?: string;
  accountId: string;
  pageNumber: number;
  repliesPerPage: number;
  onlyIfCached?: boolean;
  flat?: boolean;
  accountComments?: FeedOptionsAccountComments;
  filter?: CommentsFilter;
  /** Empty nested lists accept their first replies by default, then remain stable. */
  streamPage?: boolean;
};
export type RepliesFeedsOptions = { [feedName: string]: RepliesFeedOptions };
export type RepliesPage = CommunityPage;
export type RepliesPages = { [pageCid: string]: RepliesPage };

/**
 * Authors comments store
 */
// authorCommentsName is a string used a key to represent authorAddress + filter + accountId
export type AuthorsComments = { [authorCommentsName: string]: Comment[] };
export type AuthorCommentsOptions = {
  authorAddress: string;
  namedIdentity?: { name: string; publicKey: string };
  pageNumber: number;
  filter?: CommentsFilter;
  accountId: string;
};
export type AuthorsCommentsOptions = { [authorCommentsName: string]: FeedOptions };

/**
 * Other
 */
export type ChainProvider = {
  chainId?: number;
  urls?: string[];
};
export type ChainProviders = { [chainTicker: string]: ChainProvider };
