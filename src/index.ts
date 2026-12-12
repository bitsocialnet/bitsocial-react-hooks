import polyfill from "./lib/polyfill";
polyfill();

// accounts
import {
  useAccount,
  useAccounts,
  useAccountComment,
  useAccountComments,
  useIsAccountComment,
  isAccountComment,
  useAccountVotes,
  useAccountVote,
  useAccountEdits,
  useEditedComment,
  useNotifications,
  useAccountCommunities,
  usePubsubSubscribe,
} from "./hooks/accounts";

// comments
import { getCommentMedia, useCommentMedia } from "./hooks/comment-media";
import {
  useComment,
  useComments,
  useCrosspost,
  useValidateComment,
  validateComment,
} from "./hooks/comments";

// replies
import { useReplies } from "./hooks/replies";

// communities
import {
  useCommunity,
  useCommunities,
  useCommunityStats,
  useListCommunities,
  useResolvedCommunityAddress,
} from "./hooks/communities";

// feeds
import { useFeed, useBufferedFeeds } from "./hooks/feeds";

// authors
import {
  useAuthor,
  useAuthorComments,
  useAuthorAvatar,
  useResolvedAuthorAddress,
  useAuthorAddress,
  setAuthorAvatarsWhitelistedTokenAddresses,
  resetAuthorAddressCacheForTesting,
} from "./hooks/authors";

// actions
import {
  useSubscribe,
  useBlock,
  useSaveComment,
  usePublishComment,
  usePublishVote,
  useCreateCommunity,
  usePublishCommentEdit,
  usePublishCommentModeration,
  usePublishCommunityEdit,
  useExportCommunity,
} from "./hooks/actions";

// actions that don't have their own hooks yet
import { syncAccount, startAccountSync } from "./stores/accounts/account-sync";
export type { AccountSyncOptions } from "./stores/accounts/account-sync";
import {
  createAccount,
  deleteAccount,
  deleteComment,
  setAccount,
  rotateAccountEthWallet,
  setActiveAccount,
  setAccountsOrder,
  importAccount,
  exportAccount,
  deleteCommunity,
} from "./stores/accounts/accounts-actions";

// states
import { useClientsStates, useCommunitiesStates } from "./hooks/states";

// pkc-rpc
import { usePkcRpcSettings } from "./hooks/pkc-rpc";

// chain
import {
  getEthWalletFromPkcPrivateKey,
  getEthPrivateKeyFromPkcPrivateKey,
  getAccountEthWallet,
  isAccountEthWallet,
  validateEthWallet,
} from "./lib/chain";

// utils
import { setPkcJs, restorePkcJs } from "./lib/pkc-js";
import { setOnlineStatus } from "./lib/online-status";
import { deleteDatabases, deleteCaches } from "./lib/debug-utils";
import { createCrosspost } from "./lib/crosspost";
import {
  getAvailablePostSortTypes,
  getAvailableReplySortTypes,
  getPreloadedPostSortType,
  getPreloadedReplySortType,
  getPreloadedPostSortTypes,
  getPreloadedReplySortTypes,
  getPostPageSortType,
  getReplyPageSortType,
  getSortTimeframeSeconds,
  isFlatSortType,
  resolvePostSortType,
  resolveReplySortType,
} from "./lib/page-sorts";

// types
export * from "./types";

// IMPORTANT: should be the same as 'export default hooks'
export {
  // accounts
  useAccount,
  useAccounts,
  useAccountComment,
  useAccountComments,
  useIsAccountComment,
  isAccountComment,
  useAccountVotes,
  useAccountVote,
  useAccountEdits,
  useAccountCommunities,
  useNotifications,
  usePubsubSubscribe,
  // comments
  getCommentMedia,
  useCommentMedia,
  useComment,
  useComments,
  useCrosspost,
  useEditedComment,
  useValidateComment,
  validateComment,
  // replies
  useReplies,
  // communities
  useCommunity,
  useCommunities,
  useCommunityStats,
  useListCommunities,
  useResolvedCommunityAddress,
  // authors
  useAuthor,
  useAuthorComments,
  useAuthorAvatar,
  useResolvedAuthorAddress,
  useAuthorAddress,
  setAuthorAvatarsWhitelistedTokenAddresses,
  resetAuthorAddressCacheForTesting,
  // feeds
  useFeed,
  useBufferedFeeds,
  // actions
  useSubscribe,
  useBlock,
  useSaveComment,
  usePublishComment,
  usePublishVote,
  usePublishCommentEdit,
  usePublishCommentModeration,
  usePublishCommunityEdit,
  useCreateCommunity,
  useExportCommunity,
  // actions that don't have their own hooks yet
  syncAccount,
  startAccountSync,
  createAccount,
  deleteAccount,
  deleteComment,
  setAccount,
  rotateAccountEthWallet,
  setActiveAccount,
  setAccountsOrder,
  importAccount,
  exportAccount,
  deleteCommunity,
  // states
  useClientsStates,
  useCommunitiesStates,
  // pkc-rpc
  usePkcRpcSettings,
  // chain
  getEthWalletFromPkcPrivateKey,
  getEthPrivateKeyFromPkcPrivateKey,
  getAccountEthWallet,
  isAccountEthWallet,
  validateEthWallet,
  // utils
  setPkcJs,
  setOnlineStatus,
  restorePkcJs,
  deleteDatabases,
  deleteCaches,
  createCrosspost,
  getAvailablePostSortTypes,
  getAvailableReplySortTypes,
  getPreloadedPostSortType,
  getPreloadedReplySortType,
  getPreloadedPostSortTypes,
  getPreloadedReplySortTypes,
  getPostPageSortType,
  getReplyPageSortType,
  getSortTimeframeSeconds,
  isFlatSortType,
  resolvePostSortType,
  resolveReplySortType,
};

// IMPORTANT: should be the same as 'export {}'
const hooks = {
  // accounts
  useAccount,
  useAccounts,
  useAccountComment,
  useAccountComments,
  useIsAccountComment,
  isAccountComment,
  useAccountVotes,
  useAccountVote,
  useAccountEdits,
  useAccountCommunities,
  useNotifications,
  usePubsubSubscribe,
  // comments
  getCommentMedia,
  useCommentMedia,
  useComment,
  useComments,
  useCrosspost,
  useEditedComment,
  useValidateComment,
  validateComment,
  // replies
  useReplies,
  // communities
  useCommunity,
  useCommunities,
  useCommunityStats,
  useListCommunities,
  useResolvedCommunityAddress,
  // authors
  useAuthor,
  useAuthorComments,
  /** @deprecated Use suggested.avatarUrl from the author's BSIP-14 author community. */
  useAuthorAvatar,
  useResolvedAuthorAddress,
  useAuthorAddress,
  /** @deprecated Use suggested.avatarUrl from the author's BSIP-14 author community. */
  setAuthorAvatarsWhitelistedTokenAddresses,
  resetAuthorAddressCacheForTesting,
  // feeds
  useFeed,
  useBufferedFeeds,
  // actions
  useSubscribe,
  useBlock,
  useSaveComment,
  usePublishComment,
  usePublishVote,
  usePublishCommentEdit,
  usePublishCommentModeration,
  usePublishCommunityEdit,
  useCreateCommunity,
  useExportCommunity,
  // actions that don't have their own hooks yet
  syncAccount,
  startAccountSync,
  createAccount,
  deleteAccount,
  deleteComment,
  setAccount,
  rotateAccountEthWallet,
  setActiveAccount,
  setAccountsOrder,
  importAccount,
  exportAccount,
  deleteCommunity,
  // states
  useClientsStates,
  useCommunitiesStates,
  // pkc-rpc
  usePkcRpcSettings,
  // chain
  getEthWalletFromPkcPrivateKey,
  getEthPrivateKeyFromPkcPrivateKey,
  getAccountEthWallet,
  isAccountEthWallet,
  validateEthWallet,
  // utils
  setPkcJs,
  setOnlineStatus,
  restorePkcJs,
  deleteDatabases,
  deleteCaches,
  createCrosspost,
  getAvailablePostSortTypes,
  getAvailableReplySortTypes,
  getPreloadedPostSortType,
  getPreloadedReplySortType,
  getPreloadedPostSortTypes,
  getPreloadedReplySortTypes,
  getPostPageSortType,
  getReplyPageSortType,
  getSortTimeframeSeconds,
  isFlatSortType,
  resolvePostSortType,
  resolveReplySortType,
};

export default hooks;
