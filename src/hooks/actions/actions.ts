import { useEffect, useMemo, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import useAccountsStore from "../../stores/accounts";
import Logger from "@pkcprotocol/pkc-logger";
const log = Logger({ namespace: "bitsocial-react-hooks:actions:hooks" });
import assert from "../../lib/assert";
import { useAccountId } from "../accounts";
import { useStoredAccount } from "../accounts/utils";

/** Wraps a callback to no-op when guard returns false. Exported for coverage. */
export function withGuardActive<T extends (...args: any[]) => void>(
  guardActive: () => boolean,
  fn: T,
): T {
  return ((...args: Parameters<T>) => {
    if (!guardActive()) return;
    return fn(...args);
  }) as T;
}

const noop = () => {};

type PublishOnError = (error: Error, publication?: any, info?: PublishErrorInfo) => void;

/** For usePublishComment: when abandoned, catch should no-op. Exported for coverage. */
export function handlePublishErrorWhenAbandoned(
  activeRequestIdRef: { current: number | undefined },
  requestId: number,
  error: Error,
  setErrors: Dispatch<SetStateAction<Error[]>>,
  onError?: PublishOnError,
): void {
  if (activeRequestIdRef.current !== requestId) return;
  setErrors((errors) => [...errors, error]);
  // the publish action rejected, which ends the publish, before or without a publication
  (onError ?? noop)(error, undefined, { final: true });
}

/** Clears what the previous publication left in a publish hook's result. */
const clearPublicationResult = (...setters: Dispatch<SetStateAction<any>>[]) => {
  for (const setState of setters) setState(undefined);
};

/** For usePublishVote catch. Exported for coverage. */
export function handlePublishVoteError(
  error: Error,
  setErrors: Dispatch<SetStateAction<Error[]>>,
  onError?: PublishOnError,
): void {
  setErrors((errors) => [...errors, error]);
  // the publish action rejected, which ends the publish, before or without a publication
  (onError ?? noop)(error, undefined, { final: true });
}

/**
 * Sets a publish hook's state from a publishing state the store reports. pkc-js also reports
 * "failed" for an error it recovers from, while the publication keeps publishing, so the hook state
 * only becomes "failed" once the publish is over. Once the publish failed, a publishing state pkc-js
 * reports after the error that ended it, e.g. an RPC server's "stopped", does not replace "failed".
 */
const setPublishingStateOfPublication = (
  setPublishingState: Dispatch<SetStateAction<string | undefined>>,
  publishFailedRef: { current: boolean },
  publishingState: string,
  publication?: any,
) => {
  if (publishFailedRef.current) return;
  if (publishingState === "failed" && publication?.state === "publishing") return;
  setPublishingState(publishingState);
};

/**
 * A final error ends the hook state failed, whatever publishing state pkc-js reported last: an
 * earlier "failed" that was ignored above, an RPC server's state, or none when publish() rejected
 * before a challenge exchange existed.
 */
const setFailedStateOnFinalError = (
  setPublishingState: Dispatch<SetStateAction<string | undefined>>,
  publishFailedRef: { current: boolean },
  info?: PublishErrorInfo,
) => {
  if (!info?.final) return;
  publishFailedRef.current = true;
  setPublishingState("failed");
};

/** A verification and its retry decision arrive together. The last verification survives a
 * failure preparing the replacement publication, even though the retry is then over. */
const usePublicationVerification = () => {
  const [result, setResult] = useState<{
    verification: ChallengeVerification;
    isRetrying: boolean;
  }>();
  return {
    challengeVerification: result?.verification,
    isRetrying: result?.isRetrying ?? false,
    setChallengeVerification: (
      verification?: ChallengeVerification,
      info?: PublishVerificationInfo,
    ) =>
      setResult(verification ? { verification, isRetrying: info?.isRetrying ?? false } : undefined),
    endRetry: () =>
      setResult((previous) =>
        previous?.isRetrying ? { ...previous, isRetrying: false } : previous,
      ),
  };
};

type PublishResultSetters = {
  setErrors: Dispatch<SetStateAction<Error[]>>;
  setPublishingState: Dispatch<SetStateAction<string | undefined>>;
  setChallenge: Dispatch<SetStateAction<any>>;
  setChallengeVerification: ReturnType<
    typeof usePublicationVerification
  >["setChallengeVerification"];
  endRetry: () => void;
  setPublishChallengeAnswers: Dispatch<SetStateAction<any>>;
};

/**
 * The publish options of one usePublishCommentEdit, usePublishCommentModeration or
 * usePublishCommunityEdit call. Only the latest call writes the hook result, so a late state or
 * error of an earlier publication that is still running can't replace the newer one's; the app's
 * callbacks still get the earlier publication's challenge, verification and errors.
 */
const getPublishEditCallOptions = (
  options: { [option: string]: any },
  isActiveRequest: () => boolean,
  setters: PublishResultSetters,
) => {
  // set by this call's final error, see setPublishingStateOfPublication
  const publishFailed = { current: false };
  return {
    ...options,
    onChallenge: async (challenge: any, publication: any) => {
      if (isActiveRequest()) {
        // cannot set a function directly with setState
        setters.setPublishChallengeAnswers(() =>
          publication?.publishChallengeAnswers.bind(publication),
        );
        setters.setChallenge(challenge);
        // an automatic republish's challenge replaces the previous attempt's failed verification
        setters.setChallengeVerification(undefined);
      }
      options.onChallenge?.(challenge, publication);
    },
    onChallengeVerification: async (
      challengeVerification: ChallengeVerification,
      publication: any,
      info?: PublishVerificationInfo,
    ) => {
      if (isActiveRequest()) setters.setChallengeVerification(challengeVerification, info);
      options.onChallengeVerification?.(challengeVerification, publication, info);
    },
    onPublishingStateChange: (publishingState: string, publication?: any) => {
      if (isActiveRequest()) {
        setPublishingStateOfPublication(
          setters.setPublishingState,
          publishFailed,
          publishingState,
          publication,
        );
      }
    },
    onError: async (error: Error, publication?: any, info?: PublishErrorInfo) => {
      if (isActiveRequest()) {
        setters.setErrors((errors) => [...errors, error]);
        if (info?.final) setters.endRetry();
        setFailedStateOnFinalError(setters.setPublishingState, publishFailed, info);
      }
      options.onError?.(error, publication, info);
    },
  };
};
import type {
  UseSubscribeOptions,
  UseSubscribeResult,
  AccountComment,
  UsePublishCommentOptions,
  UsePublishCommentResult,
  UseBlockOptions,
  UseBlockResult,
  UseSaveCommentOptions,
  UseSaveCommentResult,
  UseCreateCommunityOptions,
  UseCreateCommunityResult,
  UseExportCommunityOptions,
  UseExportCommunityResult,
  UsePublishVoteOptions,
  UsePublishVoteResult,
  UsePublishCommentEditOptions,
  UsePublishCommentEditResult,
  UsePublishCommentModerationOptions,
  UsePublishCommentModerationResult,
  UsePublishCommunityEditOptions,
  UsePublishCommunityEditResult,
  Challenge,
  ChallengeVerification,
  Comment,
  Vote,
  Community,
  CommunityExport,
  PublishChallengeAnswers,
  PublishErrorInfo,
  PublishVerificationInfo,
} from "../../types";

type DeferredAbandon = {
  resolve: () => void;
  reject: (error: unknown) => void;
};
const publishChallengeAnswersNotReady: PublishChallengeAnswers = async () => {
  throw Error(
    `can't call publishChallengeAnswers() before result.challenge is defined (before the challenge message is received)`,
  );
};

export function useSubscribe(options?: UseSubscribeOptions): UseSubscribeResult {
  assert(
    !options || typeof options === "object",
    `useSubscribe options argument '${options}' not an object`,
  );
  const { communityAddress, accountName, onError } = options || {};
  const account = useStoredAccount(accountName);
  const accountsActions = useAccountsStore((state) => state.accountsActions);
  const [errors, setErrors] = useState<Error[]>([]);
  let state = "initializing";
  let subscribed: boolean | undefined;

  // before the account and communityAddress is defined, nothing can happen
  if (account && communityAddress) {
    state = "ready";
    subscribed = Boolean(account.subscriptions?.includes(communityAddress));
  }

  const subscribe = async () => {
    try {
      await accountsActions.subscribe(communityAddress, accountName);
    } catch (e: any) {
      setErrors((errors) => [...errors, e]);
      onError?.(e);
    }
  };

  const unsubscribe = async () => {
    try {
      await accountsActions.unsubscribe(communityAddress, accountName);
    } catch (e: any) {
      setErrors((errors) => [...errors, e]);
      onError?.(e);
    }
  };

  return useMemo(
    () => ({
      subscribed,
      subscribe,
      unsubscribe,
      state,
      error: errors[errors.length - 1],
      errors,
    }),
    [state, subscribed, errors, communityAddress, accountName],
  );
}

export function useBlock(options?: UseBlockOptions): UseBlockResult {
  assert(
    !options || typeof options === "object",
    `useBlock options argument '${options}' not an object`,
  );
  const { address, cid, accountName, onError } = options || {};
  if (address && cid) {
    throw Error(
      `can't useBlock with both an address '${address}' and cid '${cid}' argument at the same time`,
    );
  }
  const account = useStoredAccount(accountName);
  const accountsActions = useAccountsStore((state) => state.accountsActions);
  const [errors, setErrors] = useState<Error[]>([]);
  let state = "initializing";
  let blocked: boolean | undefined;

  // before the account and address is defined, nothing can happen
  if (account && (address || cid)) {
    state = "ready";
    if (address) {
      blocked = Boolean(account.blockedAddresses[address]);
    }
    if (cid) {
      blocked = Boolean(account.blockedCids[cid]);
    }
  }

  const block = async () => {
    try {
      if (cid) {
        await accountsActions.blockCid(cid, accountName);
      } else {
        await accountsActions.blockAddress(address, accountName);
      }
    } catch (e: any) {
      setErrors((errors) => [...errors, e]);
      onError?.(e);
    }
  };

  const unblock = async () => {
    try {
      if (cid) {
        await accountsActions.unblockCid(cid, accountName);
      } else {
        await accountsActions.unblockAddress(address, accountName);
      }
    } catch (e: any) {
      setErrors((errors) => [...errors, e]);
      onError?.(e);
    }
  };

  return useMemo(
    () => ({
      blocked,
      block,
      unblock,
      state,
      error: errors[errors.length - 1],
      errors,
    }),
    [state, blocked, errors, address, accountName],
  );
}

export function useSaveComment(options?: UseSaveCommentOptions): UseSaveCommentResult {
  assert(
    !options || typeof options === "object",
    `useSaveComment options argument '${options}' not an object`,
  );
  const { commentCid, accountName, onError } = options || {};
  const account = useStoredAccount(accountName);
  const accountsActions = useAccountsStore((state) => state.accountsActions);
  const [errors, setErrors] = useState<Error[]>([]);
  let state = "initializing";
  let saved: boolean | undefined;

  if (account && commentCid) {
    state = "ready";
    saved = account.savedComments.includes(commentCid);
  }

  const saveComment = async () => {
    try {
      await accountsActions.saveComment(commentCid, accountName);
    } catch (e: any) {
      setErrors((errors) => [...errors, e]);
      onError?.(e);
    }
  };

  const unsaveComment = async () => {
    try {
      await accountsActions.unsaveComment(commentCid, accountName);
    } catch (e: any) {
      setErrors((errors) => [...errors, e]);
      onError?.(e);
    }
  };

  return useMemo(
    () => ({
      saved,
      saveComment,
      unsaveComment,
      state,
      error: errors[errors.length - 1],
      errors,
    }),
    [state, saved, errors, commentCid, accountName, onError],
  );
}

export function usePublishComment(options?: UsePublishCommentOptions): UsePublishCommentResult {
  assert(
    !options || typeof options === "object",
    `usePublishComment options argument '${options}' not an object`,
  );
  const { accountName, ...publishCommentOptions } = options || {};
  const accountsActions = useAccountsStore((state) => state.accountsActions);
  const accountId = useAccountId(accountName);
  const [errors, setErrors] = useState<Error[]>([]);
  const [publishingState, setPublishingState] = useState<string>();
  const [index, setIndex] = useState<number>();
  const [challenge, setChallenge] = useState<Challenge>();
  const { challengeVerification, isRetrying, setChallengeVerification, endRetry } =
    usePublicationVerification();
  const [publishChallengeAnswers, setPublishChallengeAnswers] = useState<PublishChallengeAnswers>();
  const publishRequestIdRef = useRef(0);
  // set by a final error of the latest publication, see setPublishingStateOfPublication
  const publishFailedRef = useRef(false);
  // the latest publication, until it is abandoned or the store rejects it. Only its events write the
  // hook state, and abandonPublish() abandons it.
  const activePublishRequestIdRef = useRef<number | undefined>(undefined);
  const abandonActivePublishRef = useRef<(() => Promise<void>) | undefined>(undefined);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  let initialState = "initializing";
  if (accountId && options) initialState = "ready";

  const resetPublishState = () =>
    clearPublicationResult(
      setChallenge,
      setChallengeVerification,
      setPublishChallengeAnswers,
      setIndex,
      setPublishingState,
    );

  const retrying = useRef<string | undefined>(undefined);
  const submit = async (retry?: { failed: AccountComment }) => {
    // Repeated clicks must not replace the first request's challenge and abandon handlers.
    const attemptId = retry?.failed?.publishAttemptId;
    if (attemptId && retrying.current === attemptId) return;
    retrying.current = attemptId;
    const requestId = publishRequestIdRef.current + 1;
    publishRequestIdRef.current = requestId;
    activePublishRequestIdRef.current = requestId;
    const isActive = () => activePublishRequestIdRef.current === requestId;
    const updatesHookState = () => mountedRef.current && isActive();
    publishFailedRef.current = false;
    if (mountedRef.current) {
      resetPublishState();
      setErrors([]);
    }
    // once abandoned, the publication's late events reach neither the hook state nor the callbacks
    let abandoned = false;
    let settled = false;
    // given by the store with the pending comment index, bound to the account that publishes and to
    // the index the comment has now
    let abandonPendingComment: (() => Promise<void>) | undefined;
    let deferredAbandon: DeferredAbandon | undefined;
    const resolveDeferredAbandon = () => {
      deferredAbandon?.resolve();
      deferredAbandon = undefined;
    };
    const cancelPending = async () => {
      if (abandonPendingComment) return abandonPendingComment();
      if (settled) return;
      // abandon the comment once the store reports it, or resolve if the store never does
      await new Promise<void>((resolve, reject) => {
        deferredAbandon = { resolve, reject };
      });
    };
    let saveError: Error | undefined;
    const abandon = async () => {
      if (abandoned && !saveError) return;
      abandoned = true;
      const previous = saveError;
      saveError = undefined;
      if (isActive()) {
        activePublishRequestIdRef.current = undefined;
        if (mountedRef.current) resetPublishState();
      }
      try {
        await cancelPending();
        if (publishRequestIdRef.current === requestId) {
          abandonActivePublishRef.current = undefined;
          if (mountedRef.current && previous)
            setErrors((errors) => errors.filter((error) => error !== previous));
        }
      } catch (cause) {
        if (!retry) throw cause;
        // This is the result of the user's cancel action, not a late
        // publication event. The challenge may outlive the publisher.
        const error = cause instanceof Error ? cause : Error(String(cause));
        saveError = error;
        if (mountedRef.current && publishRequestIdRef.current === requestId) {
          setErrors((errors) => [...errors.filter((item) => item !== previous), error]);
        }
        originalOnError?.(error, undefined, { final: true });
      }
    };
    abandonActivePublishRef.current = abandon;

    const {
      onError: originalOnError,
      onChallenge: originalOnChallenge,
      onChallengeVerification: originalOnChallengeVerification,
      onPendingComment: originalOnPendingComment,
    } = publishCommentOptions;
    const activePublishCommentOptions = {
      ...publishCommentOptions,
      onError: async (error: Error, comment?: Comment, info?: PublishErrorInfo) => {
        if (abandoned) return;
        if (updatesHookState()) {
          setErrors((errors) => [...errors, error]);
          if (info?.final) endRetry();
          if (retry && info?.final) {
            publishFailedRef.current = true;
            setPublishingState((state) => (state === "unconfirmed" ? state : "failed"));
          } else {
            setFailedStateOnFinalError(setPublishingState, publishFailedRef, info);
          }
        }
        (originalOnError ?? noop)(error, comment, info);
      },
      onChallenge: async (challenge: Challenge, comment: Comment) => {
        if (abandoned) return;
        if (updatesHookState()) {
          setPublishChallengeAnswers(() => comment?.publishChallengeAnswers.bind(comment));
          setChallenge(challenge);
          // an automatic republish's challenge replaces the previous attempt's failed verification
          setChallengeVerification(undefined);
        }
        (originalOnChallenge ?? noop)(challenge, comment, abandon);
      },
      onChallengeVerification: async (
        challengeVerification: ChallengeVerification,
        comment: Comment,
        info?: PublishVerificationInfo,
      ) => {
        if (abandoned) return;
        if (updatesHookState()) {
          setChallengeVerification(challengeVerification, info);
        }
        (originalOnChallengeVerification ?? noop)(challengeVerification, comment, info);
      },
      onPublishingStateChange: withGuardActive(
        updatesHookState,
        (publishingState: string, comment?: Comment) => {
          if (publishingState === "succeeded") endRetry();
          setPublishingStateOfPublication(
            setPublishingState,
            publishFailedRef,
            publishingState,
            comment,
          );
        },
      ),
      // called once the pending comment is stored, and again when a deletion shifts its index
      _onPendingCommentIndex: (
        pendingIndex: number,
        _pendingComment: Comment,
        abandonComment: () => Promise<void>,
      ) => {
        abandonPendingComment = abandonComment;
        if (deferredAbandon) {
          const { resolve, reject } = deferredAbandon;
          deferredAbandon = undefined;
          void abandonComment().then(resolve, reject);
          return;
        }
        if (updatesHookState()) {
          setIndex(pendingIndex);
        }
      },
      onPendingComment: withGuardActive(isActive, (pendingIndex, pendingComment) =>
        originalOnPendingComment?.(pendingIndex, pendingComment),
      ),
    };
    try {
      if (retry) {
        await accountsActions.retryFailedComment(
          retry.failed,
          activePublishCommentOptions,
          accountName,
        );
      } else {
        await accountsActions.publishComment(activePublishCommentOptions, accountName);
      }
      settled = true;
      // the comment was deleted before the store reported it, so there is nothing left to abandon
      resolveDeferredAbandon();
    } catch (e: any) {
      settled = true;
      if (publishRequestIdRef.current === requestId) retrying.current = undefined;
      resolveDeferredAbandon();
      try {
        if (!mountedRef.current && isActive()) {
          (originalOnError ?? noop)(e, undefined, { final: true });
        } else {
          if (isActive()) {
            endRetry();
            setPublishingState("failed");
          }
          handlePublishErrorWhenAbandoned(
            activePublishRequestIdRef,
            requestId,
            e,
            setErrors,
            originalOnError,
          );
        }
      } finally {
        if (isActive()) {
          activePublishRequestIdRef.current = undefined;
          abandonActivePublishRef.current = undefined;
        }
      }
    }
  };

  const abandonPublish = async () => {
    if (abandonActivePublishRef.current) {
      await abandonActivePublishRef.current();
      return;
    }
    if (mountedRef.current) {
      resetPublishState();
    }
  };

  return useMemo(
    () => ({
      index,
      challenge,
      challengeVerification,
      isRetrying,
      publishComment: () => submit(),
      retryFailedComment: (failed: AccountComment) => submit({ failed }),
      abandonPublish,
      publishChallengeAnswers: publishChallengeAnswers || publishChallengeAnswersNotReady,
      state: publishingState || initialState,
      error: errors[errors.length - 1],
      errors,
    }),
    [
      publishingState,
      initialState,
      errors,
      index,
      challenge,
      challengeVerification,
      isRetrying,
      options,
      accountName,
      publishChallengeAnswers,
    ],
  );
}

export function usePublishVote(options?: UsePublishVoteOptions): UsePublishVoteResult {
  assert(
    !options || typeof options === "object",
    `usePublishVote options argument '${options}' not an object`,
  );
  const { accountName, ...publishVoteOptions } = options || {};
  const accountsActions = useAccountsStore((state) => state.accountsActions);
  const accountId = useAccountId(accountName);
  const [errors, setErrors] = useState<Error[]>([]);
  const [publishingState, setPublishingState] = useState<string>();
  const [challenge, setChallenge] = useState<Challenge>();
  const { challengeVerification, isRetrying, setChallengeVerification, endRetry } =
    usePublicationVerification();
  const [publishChallengeAnswers, setPublishChallengeAnswers] = useState<PublishChallengeAnswers>();
  // each publishVote() call gets its own request id and abandonPublish() clears the active one, so
  // the stopped publication's late events (like the "stopped" publishing state) neither overwrite
  // the cleared hook state nor leak into the next publication
  const publishVoteRequestIdRef = useRef(0);
  // set by a final error of the latest vote, see setPublishingStateOfPublication
  const publishFailedRef = useRef(false);
  const activePublishVoteRequestIdRef = useRef<number | undefined>(undefined);
  // given by the store as publishVote() starts, it abandons the vote in the account that publishes it
  const abandonActiveVoteRef = useRef<() => Promise<void>>(undefined);

  let initialState = "initializing";
  // before the accountId and options is defined, nothing can happen
  if (accountId && options) {
    initialState = "ready";
  }

  // define onError if not defined
  const originalOnError = publishVoteOptions.onError;
  const onError = async (error: Error, vote?: Vote, info?: PublishErrorInfo) => {
    setErrors((errors) => [...errors, error]);
    if (info?.final) endRetry();
    setFailedStateOnFinalError(setPublishingState, publishFailedRef, info);
    originalOnError?.(error, vote, info);
  };
  publishVoteOptions.onError = onError;

  // define onChallenge if not defined
  const originalOnChallenge = publishVoteOptions.onChallenge;
  const onChallenge = async (challenge: Challenge, vote: Vote) => {
    setPublishChallengeAnswers(() => vote?.publishChallengeAnswers.bind(vote));
    setChallenge(challenge);
    // an automatic republish's challenge replaces the previous attempt's failed verification
    setChallengeVerification(undefined);
    (originalOnChallenge ?? (() => {}))(challenge, vote);
  };
  publishVoteOptions.onChallenge = onChallenge;

  const originalOnChallengeVerification = publishVoteOptions.onChallengeVerification;
  const onChallengeVerification = async (
    challengeVerification: ChallengeVerification,
    vote: Vote,
    info?: PublishVerificationInfo,
  ) => {
    setChallengeVerification(challengeVerification, info);
    (originalOnChallengeVerification ?? noop)(challengeVerification, vote, info);
  };
  publishVoteOptions.onChallengeVerification = onChallengeVerification;

  // change state on publishing state change
  publishVoteOptions.onPublishingStateChange = (publishingState: string, vote?: Vote) => {
    setPublishingStateOfPublication(setPublishingState, publishFailedRef, publishingState, vote);
  };

  const publishVote = async () => {
    const requestId = publishVoteRequestIdRef.current + 1;
    publishVoteRequestIdRef.current = requestId;
    publishFailedRef.current = false;
    activePublishVoteRequestIdRef.current = requestId;
    abandonActiveVoteRef.current = undefined;
    const isActiveRequest = () => activePublishVoteRequestIdRef.current === requestId;
    clearPublicationResult(
      setChallenge,
      setChallengeVerification,
      setPublishChallengeAnswers,
      setPublishingState,
    );
    setErrors([]);
    const activePublishVoteOptions = {
      ...publishVoteOptions,
      onChallenge: (challenge: Challenge, vote: Vote) => {
        if (isActiveRequest()) onChallenge(challenge, vote);
      },
      onChallengeVerification: (
        challengeVerification: ChallengeVerification,
        vote: Vote,
        info?: PublishVerificationInfo,
      ) => {
        if (isActiveRequest()) onChallengeVerification(challengeVerification, vote, info);
      },
      onPublishingStateChange: (publishingState: string, vote?: Vote) => {
        if (isActiveRequest()) {
          setPublishingStateOfPublication(
            setPublishingState,
            publishFailedRef,
            publishingState,
            vote,
          );
        }
      },
      // an earlier or abandoned vote's error still reaches the app's onError, but not the result
      onError: (error: Error, vote?: Vote, info?: PublishErrorInfo) => {
        if (isActiveRequest()) onError(error, vote, info);
        else originalOnError?.(error, vote, info);
      },
      _onVotePublishSession: (abandonVote: () => Promise<void>) => {
        if (isActiveRequest()) abandonActiveVoteRef.current = abandonVote;
      },
    };
    try {
      await accountsActions.publishVote(activePublishVoteOptions, accountName);
    } catch (e: any) {
      if (isActiveRequest()) {
        endRetry();
        setPublishingState("failed");
        handlePublishVoteError(e, setErrors, originalOnError);
      } else {
        originalOnError?.(e, undefined, { final: true });
      }
    }
  };

  const abandonPublish = async () => {
    const abandonVote = abandonActiveVoteRef.current;
    activePublishVoteRequestIdRef.current = undefined;
    abandonActiveVoteRef.current = undefined;
    setChallenge(undefined);
    setChallengeVerification(undefined);
    setPublishChallengeAnswers(undefined);
    setPublishingState(undefined);
    await abandonVote?.();
  };

  return useMemo(
    () => ({
      challenge,
      challengeVerification,
      isRetrying,
      publishVote,
      abandonPublish,
      publishChallengeAnswers: publishChallengeAnswers || publishChallengeAnswersNotReady,
      state: publishingState || initialState,
      error: errors[errors.length - 1],
      errors,
    }),
    [
      publishingState,
      initialState,
      errors,
      challenge,
      challengeVerification,
      isRetrying,
      options,
      accountName,
      publishChallengeAnswers,
    ],
  );
}

export function usePublishCommentEdit(
  options?: UsePublishCommentEditOptions,
): UsePublishCommentEditResult {
  assert(
    !options || typeof options === "object",
    `usePublishCommentEdit options argument '${options}' not an object`,
  );
  const { accountName, ...publishCommentEditOptions } = options || {};
  const accountsActions = useAccountsStore((state) => state.accountsActions);
  const accountId = useAccountId(accountName);
  const [errors, setErrors] = useState<Error[]>([]);
  const [publishingState, setPublishingState] = useState<string>();
  const [challenge, setChallenge] = useState<Challenge>();
  const { challengeVerification, isRetrying, setChallengeVerification, endRetry } =
    usePublicationVerification();
  const [publishChallengeAnswers, setPublishChallengeAnswers] = useState<PublishChallengeAnswers>();

  let initialState = "initializing";
  // before the accountId and options is defined, nothing can happen
  if (accountId && options) {
    initialState = "ready";
  }

  // the latest publishCommentEdit() call owns the result
  const publishRequestIdRef = useRef(0);

  const publishCommentEdit = async () => {
    const requestId = ++publishRequestIdRef.current;
    const isActiveRequest = () => publishRequestIdRef.current === requestId;
    clearPublicationResult(
      setChallenge,
      setChallengeVerification,
      setPublishChallengeAnswers,
      setPublishingState,
    );
    setErrors([]);
    const callOptions = getPublishEditCallOptions(publishCommentEditOptions, isActiveRequest, {
      setErrors,
      setPublishingState,
      setChallenge,
      endRetry,
      setChallengeVerification,
      setPublishChallengeAnswers,
    });
    try {
      await accountsActions.publishCommentEdit(callOptions, accountName);
    } catch (e: any) {
      if (isActiveRequest()) {
        endRetry();
        setPublishingState("failed");
        setErrors((errors) => [...errors, e]);
      }
      // the publish action rejected, which ends the publish, before or without a publication
      publishCommentEditOptions.onError?.(e, undefined, { final: true });
    }
  };

  return useMemo(
    () => ({
      challenge,
      challengeVerification,
      isRetrying,
      publishCommentEdit,
      publishChallengeAnswers: publishChallengeAnswers || publishChallengeAnswersNotReady,
      state: publishingState || initialState,
      error: errors[errors.length - 1],
      errors,
    }),
    [
      publishingState,
      initialState,
      errors,
      challenge,
      challengeVerification,
      isRetrying,
      options,
      accountName,
      publishChallengeAnswers,
    ],
  );
}

export function usePublishCommentModeration(
  options?: UsePublishCommentModerationOptions,
): UsePublishCommentModerationResult {
  assert(
    !options || typeof options === "object",
    `usePublishCommentModeration options argument '${options}' not an object`,
  );
  const { accountName, ...publishCommentModerationOptions } = options || {};
  const accountsActions = useAccountsStore((state) => state.accountsActions);
  const accountId = useAccountId(accountName);
  const [errors, setErrors] = useState<Error[]>([]);
  const [publishingState, setPublishingState] = useState<string>();
  const [challenge, setChallenge] = useState<Challenge>();
  const { challengeVerification, isRetrying, setChallengeVerification, endRetry } =
    usePublicationVerification();
  const [publishChallengeAnswers, setPublishChallengeAnswers] = useState<PublishChallengeAnswers>();

  let initialState = "initializing";
  // before the accountId and options is defined, nothing can happen
  if (accountId && options) {
    initialState = "ready";
  }

  // the latest publishCommentModeration() call owns the result
  const publishRequestIdRef = useRef(0);

  const publishCommentModeration = async () => {
    const requestId = ++publishRequestIdRef.current;
    const isActiveRequest = () => publishRequestIdRef.current === requestId;
    clearPublicationResult(
      setChallenge,
      setChallengeVerification,
      setPublishChallengeAnswers,
      setPublishingState,
    );
    setErrors([]);
    const callOptions = getPublishEditCallOptions(
      publishCommentModerationOptions,
      isActiveRequest,
      {
        setErrors,
        setPublishingState,
        setChallenge,
        endRetry,
        setChallengeVerification,
        setPublishChallengeAnswers,
      },
    );
    try {
      await accountsActions.publishCommentModeration(callOptions, accountName);
    } catch (e: any) {
      if (isActiveRequest()) {
        endRetry();
        setPublishingState("failed");
        setErrors((errors) => [...errors, e]);
      }
      // the publish action rejected, which ends the publish, before or without a publication
      publishCommentModerationOptions.onError?.(e, undefined, { final: true });
    }
  };

  return useMemo(
    () => ({
      challenge,
      challengeVerification,
      isRetrying,
      publishCommentModeration,
      publishChallengeAnswers: publishChallengeAnswers || publishChallengeAnswersNotReady,
      state: publishingState || initialState,
      error: errors[errors.length - 1],
      errors,
    }),
    [
      publishingState,
      initialState,
      errors,
      challenge,
      challengeVerification,
      isRetrying,
      options,
      accountName,
      publishChallengeAnswers,
    ],
  );
}

export function usePublishCommunityEdit(
  options?: UsePublishCommunityEditOptions,
): UsePublishCommunityEditResult {
  assert(
    !options || typeof options === "object",
    `usePublishCommunityEdit options argument '${options}' not an object`,
  );
  const { accountName, communityAddress, ...publishCommunityEditOptions } = options || {};
  const accountsActions = useAccountsStore((state) => state.accountsActions);
  const accountId = useAccountId(accountName);
  const [errors, setErrors] = useState<Error[]>([]);
  const [publishingState, setPublishingState] = useState<string>();
  const [challenge, setChallenge] = useState<Challenge>();
  const { challengeVerification, isRetrying, setChallengeVerification, endRetry } =
    usePublicationVerification();
  const [publishChallengeAnswers, setPublishChallengeAnswers] = useState<PublishChallengeAnswers>();

  let initialState = "initializing";
  // before the accountId and options is defined, nothing can happen
  if (accountId && communityAddress) {
    initialState = "ready";
  }

  // the latest publishCommunityEdit() call owns the result
  const publishRequestIdRef = useRef(0);

  const publishCommunityEdit = async () => {
    const requestId = ++publishRequestIdRef.current;
    const isActiveRequest = () => publishRequestIdRef.current === requestId;
    clearPublicationResult(
      setChallenge,
      setChallengeVerification,
      setPublishChallengeAnswers,
      setPublishingState,
    );
    setErrors([]);
    const callOptions = getPublishEditCallOptions(publishCommunityEditOptions, isActiveRequest, {
      setErrors,
      setPublishingState,
      setChallenge,
      endRetry,
      setChallengeVerification,
      setPublishChallengeAnswers,
    });
    try {
      await accountsActions.publishCommunityEdit(communityAddress, callOptions, accountName);
    } catch (e: any) {
      if (isActiveRequest()) {
        endRetry();
        setPublishingState("failed");
        setErrors((errors) => [...errors, e]);
      }
      // the publish action rejected, which ends the publish, before or without a publication
      publishCommunityEditOptions.onError?.(e, undefined, { final: true });
    }
  };

  return useMemo(
    () => ({
      challenge,
      challengeVerification,
      isRetrying,
      publishCommunityEdit,
      publishChallengeAnswers: publishChallengeAnswers || publishChallengeAnswersNotReady,
      state: publishingState || initialState,
      error: errors[errors.length - 1],
      errors,
    }),
    [
      publishingState,
      initialState,
      errors,
      challenge,
      challengeVerification,
      isRetrying,
      options,
      accountName,
      publishChallengeAnswers,
    ],
  );
}

export function useCreateCommunity(options?: UseCreateCommunityOptions): UseCreateCommunityResult {
  assert(
    !options || typeof options === "object",
    `useCreateCommunity options argument '${options}' not an object`,
  );
  const { accountName, onError, ...createCommunityOptions } = options || {};
  const accountId = useAccountId(accountName);
  const accountsActions = useAccountsStore((state) => state.accountsActions);
  const [errors, setErrors] = useState<Error[]>([]);
  const [state, setState] = useState<string>();
  const [createdCommunity, setCreatedCommunity] = useState<Community>();

  let initialState = "initializing";
  // before the accountId and options is defined, nothing can happen
  if (accountId && options) {
    initialState = "ready";
  }

  const createCommunity = async (): Promise<Community | undefined> => {
    try {
      setState("creating");
      const createdCommunity = await accountsActions.createCommunity(
        createCommunityOptions,
        accountName,
      );
      setCreatedCommunity(createdCommunity);
      setState("succeeded");
      // the state above is lost if the component unmounted meanwhile, the caller still gets the community
      return createdCommunity;
    } catch (e: any) {
      setErrors((errors) => [...errors, e]);
      setState("failed");
      onError?.(e);
    }
  };

  return useMemo(
    () => ({
      createdCommunity,
      createCommunity,
      state: state || initialState,
      error: errors[errors.length - 1],
      errors,
    }),
    [state, errors, createdCommunity, options, accountName],
  );
}

export function useExportCommunity(options?: UseExportCommunityOptions): UseExportCommunityResult {
  assert(
    !options || typeof options === "object",
    `useExportCommunity options argument '${options}' not an object`,
  );
  const { accountName, communityAddress, communityAddresses, onError, ...exportCommunityOptions } =
    options || {};
  const accountsActions = useAccountsStore((state) => state.accountsActions);
  const accountId = useAccountId(accountName);
  const [errors, setErrors] = useState<Error[]>([]);
  const [exportingState, setExportingState] = useState<string>();
  const [communityExports, setCommunityExports] = useState<CommunityExport[]>([]);
  const targetCommunityAddresses =
    communityAddresses || (communityAddress ? [communityAddress] : undefined);
  const exportContextKey = JSON.stringify([
    accountId || null,
    targetCommunityAddresses || null,
    exportCommunityOptions.includePrivateKey === true,
    exportCommunityOptions.exportPath,
  ]);
  const previousExportContextKeyRef = useRef(exportContextKey);
  const exportContextVersionRef = useRef(0);
  const exportRequestIdRef = useRef(0);
  if (previousExportContextKeyRef.current !== exportContextKey) {
    previousExportContextKeyRef.current = exportContextKey;
    exportContextVersionRef.current += 1;
  }
  const [exportingContext, setExportingContext] = useState<{
    key: string;
    version: number;
  }>();

  let initialState = "initializing";
  if (accountId) {
    initialState = "ready";
  }
  const hasCurrentExportState =
    accountId &&
    exportingContext?.key === exportContextKey &&
    exportingContext.version === exportContextVersionRef.current;

  const exportCommunity = async () => {
    // only the latest export writes the result, whatever context an earlier one was started in
    const requestId = ++exportRequestIdRef.current;
    try {
      setExportingContext({
        key: exportContextKey,
        version: exportContextVersionRef.current,
      });
      setExportingState("exporting");
      setCommunityExports([]);
      setErrors([]);
      const communityExports = await accountsActions.exportCommunity(
        targetCommunityAddresses,
        exportCommunityOptions,
        accountName,
      );
      if (exportRequestIdRef.current === requestId) {
        setCommunityExports(communityExports);
        setExportingState("succeeded");
      }
      return communityExports;
    } catch (e: any) {
      if (exportRequestIdRef.current === requestId) {
        setExportingState("failed");
        setErrors((errors) => [...errors, e]);
      }
      onError?.(e);
    }
  };

  return {
    communityExports: hasCurrentExportState ? communityExports : [],
    exportCommunity,
    state: hasCurrentExportState ? exportingState! : initialState,
    error: hasCurrentExportState ? errors[errors.length - 1] : undefined,
    errors: hasCurrentExportState ? errors : [],
  };
}
