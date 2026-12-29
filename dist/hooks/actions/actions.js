var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __rest = (this && this.__rest) || function (s, e) {
    var t = {};
    for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
        t[p] = s[p];
    if (s != null && typeof Object.getOwnPropertySymbols === "function")
        for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) {
            if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
                t[p[i]] = s[p[i]];
        }
    return t;
};
import { useEffect, useMemo, useRef, useState } from "react";
import useAccountsStore from "../../stores/accounts/index.js";
import Logger from "@pkcprotocol/pkc-logger";
const log = Logger({ namespace: "bitsocial-react-hooks:actions:hooks" });
import assert from "../../lib/assert.js";
import { useAccountId } from "../accounts/index.js";
import { useStoredAccount } from "../accounts/utils.js";
/** Wraps a callback to no-op when guard returns false. Exported for coverage. */
export function withGuardActive(guardActive, fn) {
    return ((...args) => {
        if (!guardActive())
            return;
        return fn(...args);
    });
}
const noop = () => { };
/** For usePublishComment: when abandoned, catch should no-op. Exported for coverage. */
export function handlePublishErrorWhenAbandoned(activeRequestIdRef, requestId, error, setErrors, onError) {
    if (activeRequestIdRef.current !== requestId)
        return;
    setErrors((errors) => [...errors, error]);
    // the publish action rejected, which ends the publish, before or without a publication
    (onError !== null && onError !== void 0 ? onError : noop)(error, undefined, { final: true });
}
/** Clears what the previous publication left in a publish hook's result. */
const clearPublicationResult = (...setters) => {
    for (const setState of setters)
        setState(undefined);
};
/** For usePublishVote catch. Exported for coverage. */
export function handlePublishVoteError(error, setErrors, onError) {
    setErrors((errors) => [...errors, error]);
    // the publish action rejected, which ends the publish, before or without a publication
    (onError !== null && onError !== void 0 ? onError : noop)(error, undefined, { final: true });
}
/**
 * Sets a publish hook's state from a publishing state the store reports. pkc-js also reports
 * "failed" for an error it recovers from, while the publication keeps publishing, so the hook state
 * only becomes "failed" once the publish is over. Once the publish failed, a publishing state pkc-js
 * reports after the error that ended it, e.g. an RPC server's "stopped", does not replace "failed".
 */
const setPublishingStateOfPublication = (setPublishingState, publishFailedRef, publishingState, publication) => {
    if (publishFailedRef.current)
        return;
    if (publishingState === "failed" && (publication === null || publication === void 0 ? void 0 : publication.state) === "publishing")
        return;
    setPublishingState(publishingState);
};
/**
 * A final error ends the hook state failed, whatever publishing state pkc-js reported last: an
 * earlier "failed" that was ignored above, an RPC server's state, or none when publish() rejected
 * before a challenge exchange existed.
 */
const setFailedStateOnFinalError = (setPublishingState, publishFailedRef, info) => {
    if (!(info === null || info === void 0 ? void 0 : info.final))
        return;
    publishFailedRef.current = true;
    setPublishingState("failed");
};
/** A verification and its retry decision arrive together. The last verification survives a
 * failure preparing the replacement publication, even though the retry is then over. */
const usePublicationVerification = () => {
    var _a;
    const [result, setResult] = useState();
    return {
        challengeVerification: result === null || result === void 0 ? void 0 : result.verification,
        isRetrying: (_a = result === null || result === void 0 ? void 0 : result.isRetrying) !== null && _a !== void 0 ? _a : false,
        setChallengeVerification: (verification, info) => { var _a; return setResult(verification ? { verification, isRetrying: (_a = info === null || info === void 0 ? void 0 : info.isRetrying) !== null && _a !== void 0 ? _a : false } : undefined); },
        endRetry: () => setResult((previous) => (previous === null || previous === void 0 ? void 0 : previous.isRetrying) ? Object.assign(Object.assign({}, previous), { isRetrying: false }) : previous),
    };
};
/**
 * The publish options of one usePublishCommentEdit, usePublishCommentModeration or
 * usePublishCommunityEdit call. Only the latest call writes the hook result, so a late state or
 * error of an earlier publication that is still running can't replace the newer one's; the app's
 * callbacks still get the earlier publication's challenge, verification and errors.
 */
const getPublishEditCallOptions = (options, isActiveRequest, setters) => {
    // set by this call's final error, see setPublishingStateOfPublication
    const publishFailed = { current: false };
    return Object.assign(Object.assign({}, options), { onChallenge: (challenge, publication) => __awaiter(void 0, void 0, void 0, function* () {
            var _a;
            if (isActiveRequest()) {
                // cannot set a function directly with setState
                setters.setPublishChallengeAnswers(() => publication === null || publication === void 0 ? void 0 : publication.publishChallengeAnswers.bind(publication));
                setters.setChallenge(challenge);
                // an automatic republish's challenge replaces the previous attempt's failed verification
                setters.setChallengeVerification(undefined);
            }
            (_a = options.onChallenge) === null || _a === void 0 ? void 0 : _a.call(options, challenge, publication);
        }), onChallengeVerification: (challengeVerification, publication, info) => __awaiter(void 0, void 0, void 0, function* () {
            var _a;
            if (isActiveRequest())
                setters.setChallengeVerification(challengeVerification, info);
            (_a = options.onChallengeVerification) === null || _a === void 0 ? void 0 : _a.call(options, challengeVerification, publication, info);
        }), onPublishingStateChange: (publishingState, publication) => {
            if (isActiveRequest()) {
                setPublishingStateOfPublication(setters.setPublishingState, publishFailed, publishingState, publication);
            }
        }, onError: (error, publication, info) => __awaiter(void 0, void 0, void 0, function* () {
            var _a;
            if (isActiveRequest()) {
                setters.setErrors((errors) => [...errors, error]);
                if (info === null || info === void 0 ? void 0 : info.final)
                    setters.endRetry();
                setFailedStateOnFinalError(setters.setPublishingState, publishFailed, info);
            }
            (_a = options.onError) === null || _a === void 0 ? void 0 : _a.call(options, error, publication, info);
        }) });
};
const publishChallengeAnswersNotReady = () => __awaiter(void 0, void 0, void 0, function* () {
    throw Error(`can't call publishChallengeAnswers() before result.challenge is defined (before the challenge message is received)`);
});
export function useSubscribe(options) {
    var _a;
    assert(!options || typeof options === "object", `useSubscribe options argument '${options}' not an object`);
    const { communityAddress, accountName, onError } = options || {};
    const account = useStoredAccount(accountName);
    const accountsActions = useAccountsStore((state) => state.accountsActions);
    const [errors, setErrors] = useState([]);
    let state = "initializing";
    let subscribed;
    // before the account and communityAddress is defined, nothing can happen
    if (account && communityAddress) {
        state = "ready";
        subscribed = Boolean((_a = account.subscriptions) === null || _a === void 0 ? void 0 : _a.includes(communityAddress));
    }
    const subscribe = () => __awaiter(this, void 0, void 0, function* () {
        try {
            yield accountsActions.subscribe(communityAddress, accountName);
        }
        catch (e) {
            setErrors((errors) => [...errors, e]);
            onError === null || onError === void 0 ? void 0 : onError(e);
        }
    });
    const unsubscribe = () => __awaiter(this, void 0, void 0, function* () {
        try {
            yield accountsActions.unsubscribe(communityAddress, accountName);
        }
        catch (e) {
            setErrors((errors) => [...errors, e]);
            onError === null || onError === void 0 ? void 0 : onError(e);
        }
    });
    return useMemo(() => ({
        subscribed,
        subscribe,
        unsubscribe,
        state,
        error: errors[errors.length - 1],
        errors,
    }), [state, subscribed, errors, communityAddress, accountName]);
}
export function useBlock(options) {
    assert(!options || typeof options === "object", `useBlock options argument '${options}' not an object`);
    const { address, cid, accountName, onError } = options || {};
    if (address && cid) {
        throw Error(`can't useBlock with both an address '${address}' and cid '${cid}' argument at the same time`);
    }
    const account = useStoredAccount(accountName);
    const accountsActions = useAccountsStore((state) => state.accountsActions);
    const [errors, setErrors] = useState([]);
    let state = "initializing";
    let blocked;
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
    const block = () => __awaiter(this, void 0, void 0, function* () {
        try {
            if (cid) {
                yield accountsActions.blockCid(cid, accountName);
            }
            else {
                yield accountsActions.blockAddress(address, accountName);
            }
        }
        catch (e) {
            setErrors((errors) => [...errors, e]);
            onError === null || onError === void 0 ? void 0 : onError(e);
        }
    });
    const unblock = () => __awaiter(this, void 0, void 0, function* () {
        try {
            if (cid) {
                yield accountsActions.unblockCid(cid, accountName);
            }
            else {
                yield accountsActions.unblockAddress(address, accountName);
            }
        }
        catch (e) {
            setErrors((errors) => [...errors, e]);
            onError === null || onError === void 0 ? void 0 : onError(e);
        }
    });
    return useMemo(() => ({
        blocked,
        block,
        unblock,
        state,
        error: errors[errors.length - 1],
        errors,
    }), [state, blocked, errors, address, accountName]);
}
export function useSaveComment(options) {
    assert(!options || typeof options === "object", `useSaveComment options argument '${options}' not an object`);
    const { commentCid, accountName, onError } = options || {};
    const account = useStoredAccount(accountName);
    const accountsActions = useAccountsStore((state) => state.accountsActions);
    const [errors, setErrors] = useState([]);
    let state = "initializing";
    let saved;
    if (account && commentCid) {
        state = "ready";
        saved = account.savedComments.includes(commentCid);
    }
    const saveComment = () => __awaiter(this, void 0, void 0, function* () {
        try {
            yield accountsActions.saveComment(commentCid, accountName);
        }
        catch (e) {
            setErrors((errors) => [...errors, e]);
            onError === null || onError === void 0 ? void 0 : onError(e);
        }
    });
    const unsaveComment = () => __awaiter(this, void 0, void 0, function* () {
        try {
            yield accountsActions.unsaveComment(commentCid, accountName);
        }
        catch (e) {
            setErrors((errors) => [...errors, e]);
            onError === null || onError === void 0 ? void 0 : onError(e);
        }
    });
    return useMemo(() => ({
        saved,
        saveComment,
        unsaveComment,
        state,
        error: errors[errors.length - 1],
        errors,
    }), [state, saved, errors, commentCid, accountName, onError]);
}
export function usePublishComment(options) {
    assert(!options || typeof options === "object", `usePublishComment options argument '${options}' not an object`);
    const _a = options || {}, { accountName } = _a, publishCommentOptions = __rest(_a, ["accountName"]);
    const accountsActions = useAccountsStore((state) => state.accountsActions);
    const accountId = useAccountId(accountName);
    const [errors, setErrors] = useState([]);
    const [publishingState, setPublishingState] = useState();
    const [index, setIndex] = useState();
    const [challenge, setChallenge] = useState();
    const { challengeVerification, isRetrying, setChallengeVerification, endRetry } = usePublicationVerification();
    const [publishChallengeAnswers, setPublishChallengeAnswers] = useState();
    const publishRequestIdRef = useRef(0);
    // set by a final error of the latest publication, see setPublishingStateOfPublication
    const publishFailedRef = useRef(false);
    // the latest publication, until it is abandoned or the store rejects it. Only its events write the
    // hook state, and abandonPublish() abandons it.
    const activePublishRequestIdRef = useRef(undefined);
    const abandonActivePublishRef = useRef(undefined);
    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);
    let initialState = "initializing";
    if (accountId && options)
        initialState = "ready";
    const resetPublishState = () => clearPublicationResult(setChallenge, setChallengeVerification, setPublishChallengeAnswers, setIndex, setPublishingState);
    const retrying = useRef(undefined);
    const submit = (retry) => __awaiter(this, void 0, void 0, function* () {
        var _a;
        // Repeated clicks must not replace the first request's challenge and abandon handlers.
        const attemptId = (_a = retry === null || retry === void 0 ? void 0 : retry.failed) === null || _a === void 0 ? void 0 : _a.publishAttemptId;
        if (attemptId && retrying.current === attemptId)
            return;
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
        let abandonPendingComment;
        let deferredAbandon;
        const resolveDeferredAbandon = () => {
            deferredAbandon === null || deferredAbandon === void 0 ? void 0 : deferredAbandon.resolve();
            deferredAbandon = undefined;
        };
        const cancelPending = () => __awaiter(this, void 0, void 0, function* () {
            if (abandonPendingComment)
                return abandonPendingComment();
            if (settled)
                return;
            // abandon the comment once the store reports it, or resolve if the store never does
            yield new Promise((resolve, reject) => {
                deferredAbandon = { resolve, reject };
            });
        });
        let saveError;
        const abandon = () => __awaiter(this, void 0, void 0, function* () {
            if (abandoned && !saveError)
                return;
            abandoned = true;
            const previous = saveError;
            saveError = undefined;
            if (isActive()) {
                activePublishRequestIdRef.current = undefined;
                if (mountedRef.current)
                    resetPublishState();
            }
            try {
                yield cancelPending();
                if (publishRequestIdRef.current === requestId) {
                    abandonActivePublishRef.current = undefined;
                    if (mountedRef.current && previous)
                        setErrors((errors) => errors.filter((error) => error !== previous));
                }
            }
            catch (cause) {
                if (!retry)
                    throw cause;
                // This is the result of the user's cancel action, not a late
                // publication event. The challenge may outlive the publisher.
                const error = cause instanceof Error ? cause : Error(String(cause));
                saveError = error;
                if (mountedRef.current && publishRequestIdRef.current === requestId) {
                    setErrors((errors) => [...errors.filter((item) => item !== previous), error]);
                }
                originalOnError === null || originalOnError === void 0 ? void 0 : originalOnError(error, undefined, { final: true });
            }
        });
        abandonActivePublishRef.current = abandon;
        const { onError: originalOnError, onChallenge: originalOnChallenge, onChallengeVerification: originalOnChallengeVerification, onPendingComment: originalOnPendingComment, } = publishCommentOptions;
        const activePublishCommentOptions = Object.assign(Object.assign({}, publishCommentOptions), { onError: (error, comment, info) => __awaiter(this, void 0, void 0, function* () {
                if (abandoned)
                    return;
                if (updatesHookState()) {
                    setErrors((errors) => [...errors, error]);
                    if (info === null || info === void 0 ? void 0 : info.final)
                        endRetry();
                    if (retry && (info === null || info === void 0 ? void 0 : info.final)) {
                        publishFailedRef.current = true;
                        setPublishingState((state) => (state === "unconfirmed" ? state : "failed"));
                    }
                    else {
                        setFailedStateOnFinalError(setPublishingState, publishFailedRef, info);
                    }
                }
                (originalOnError !== null && originalOnError !== void 0 ? originalOnError : noop)(error, comment, info);
            }), onChallenge: (challenge, comment) => __awaiter(this, void 0, void 0, function* () {
                if (abandoned)
                    return;
                if (updatesHookState()) {
                    setPublishChallengeAnswers(() => comment === null || comment === void 0 ? void 0 : comment.publishChallengeAnswers.bind(comment));
                    setChallenge(challenge);
                    // an automatic republish's challenge replaces the previous attempt's failed verification
                    setChallengeVerification(undefined);
                }
                (originalOnChallenge !== null && originalOnChallenge !== void 0 ? originalOnChallenge : noop)(challenge, comment, abandon);
            }), onChallengeVerification: (challengeVerification, comment, info) => __awaiter(this, void 0, void 0, function* () {
                if (abandoned)
                    return;
                if (updatesHookState()) {
                    setChallengeVerification(challengeVerification, info);
                }
                (originalOnChallengeVerification !== null && originalOnChallengeVerification !== void 0 ? originalOnChallengeVerification : noop)(challengeVerification, comment, info);
            }), onPublishingStateChange: withGuardActive(updatesHookState, (publishingState, comment) => {
                if (publishingState === "succeeded")
                    endRetry();
                setPublishingStateOfPublication(setPublishingState, publishFailedRef, publishingState, comment);
            }), 
            // called once the pending comment is stored, and again when a deletion shifts its index
            _onPendingCommentIndex: (pendingIndex, _pendingComment, abandonComment) => {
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
            }, onPendingComment: withGuardActive(isActive, (pendingIndex, pendingComment) => originalOnPendingComment === null || originalOnPendingComment === void 0 ? void 0 : originalOnPendingComment(pendingIndex, pendingComment)) });
        try {
            if (retry) {
                yield accountsActions.retryFailedComment(retry.failed, activePublishCommentOptions, accountName);
            }
            else {
                yield accountsActions.publishComment(activePublishCommentOptions, accountName);
            }
            settled = true;
            // the comment was deleted before the store reported it, so there is nothing left to abandon
            resolveDeferredAbandon();
        }
        catch (e) {
            settled = true;
            if (publishRequestIdRef.current === requestId)
                retrying.current = undefined;
            resolveDeferredAbandon();
            try {
                if (!mountedRef.current && isActive()) {
                    (originalOnError !== null && originalOnError !== void 0 ? originalOnError : noop)(e, undefined, { final: true });
                }
                else {
                    if (isActive()) {
                        endRetry();
                        setPublishingState("failed");
                    }
                    handlePublishErrorWhenAbandoned(activePublishRequestIdRef, requestId, e, setErrors, originalOnError);
                }
            }
            finally {
                if (isActive()) {
                    activePublishRequestIdRef.current = undefined;
                    abandonActivePublishRef.current = undefined;
                }
            }
        }
    });
    const abandonPublish = () => __awaiter(this, void 0, void 0, function* () {
        if (abandonActivePublishRef.current) {
            yield abandonActivePublishRef.current();
            return;
        }
        if (mountedRef.current) {
            resetPublishState();
        }
    });
    return useMemo(() => ({
        index,
        challenge,
        challengeVerification,
        isRetrying,
        publishComment: () => submit(),
        retryFailedComment: (failed) => submit({ failed }),
        abandonPublish,
        publishChallengeAnswers: publishChallengeAnswers || publishChallengeAnswersNotReady,
        state: publishingState || initialState,
        error: errors[errors.length - 1],
        errors,
    }), [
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
    ]);
}
export function usePublishVote(options) {
    assert(!options || typeof options === "object", `usePublishVote options argument '${options}' not an object`);
    const _a = options || {}, { accountName } = _a, publishVoteOptions = __rest(_a, ["accountName"]);
    const accountsActions = useAccountsStore((state) => state.accountsActions);
    const accountId = useAccountId(accountName);
    const [errors, setErrors] = useState([]);
    const [publishingState, setPublishingState] = useState();
    const [challenge, setChallenge] = useState();
    const { challengeVerification, isRetrying, setChallengeVerification, endRetry } = usePublicationVerification();
    const [publishChallengeAnswers, setPublishChallengeAnswers] = useState();
    // each publishVote() call gets its own request id and abandonPublish() clears the active one, so
    // the stopped publication's late events (like the "stopped" publishing state) neither overwrite
    // the cleared hook state nor leak into the next publication
    const publishVoteRequestIdRef = useRef(0);
    // set by a final error of the latest vote, see setPublishingStateOfPublication
    const publishFailedRef = useRef(false);
    const activePublishVoteRequestIdRef = useRef(undefined);
    // given by the store as publishVote() starts, it abandons the vote in the account that publishes it
    const abandonActiveVoteRef = useRef(undefined);
    let initialState = "initializing";
    // before the accountId and options is defined, nothing can happen
    if (accountId && options) {
        initialState = "ready";
    }
    // define onError if not defined
    const originalOnError = publishVoteOptions.onError;
    const onError = (error, vote, info) => __awaiter(this, void 0, void 0, function* () {
        setErrors((errors) => [...errors, error]);
        if (info === null || info === void 0 ? void 0 : info.final)
            endRetry();
        setFailedStateOnFinalError(setPublishingState, publishFailedRef, info);
        originalOnError === null || originalOnError === void 0 ? void 0 : originalOnError(error, vote, info);
    });
    publishVoteOptions.onError = onError;
    // define onChallenge if not defined
    const originalOnChallenge = publishVoteOptions.onChallenge;
    const onChallenge = (challenge, vote) => __awaiter(this, void 0, void 0, function* () {
        setPublishChallengeAnswers(() => vote === null || vote === void 0 ? void 0 : vote.publishChallengeAnswers.bind(vote));
        setChallenge(challenge);
        // an automatic republish's challenge replaces the previous attempt's failed verification
        setChallengeVerification(undefined);
        (originalOnChallenge !== null && originalOnChallenge !== void 0 ? originalOnChallenge : (() => { }))(challenge, vote);
    });
    publishVoteOptions.onChallenge = onChallenge;
    const originalOnChallengeVerification = publishVoteOptions.onChallengeVerification;
    const onChallengeVerification = (challengeVerification, vote, info) => __awaiter(this, void 0, void 0, function* () {
        setChallengeVerification(challengeVerification, info);
        (originalOnChallengeVerification !== null && originalOnChallengeVerification !== void 0 ? originalOnChallengeVerification : noop)(challengeVerification, vote, info);
    });
    publishVoteOptions.onChallengeVerification = onChallengeVerification;
    // change state on publishing state change
    publishVoteOptions.onPublishingStateChange = (publishingState, vote) => {
        setPublishingStateOfPublication(setPublishingState, publishFailedRef, publishingState, vote);
    };
    const publishVote = () => __awaiter(this, void 0, void 0, function* () {
        const requestId = publishVoteRequestIdRef.current + 1;
        publishVoteRequestIdRef.current = requestId;
        publishFailedRef.current = false;
        activePublishVoteRequestIdRef.current = requestId;
        abandonActiveVoteRef.current = undefined;
        const isActiveRequest = () => activePublishVoteRequestIdRef.current === requestId;
        clearPublicationResult(setChallenge, setChallengeVerification, setPublishChallengeAnswers, setPublishingState);
        setErrors([]);
        const activePublishVoteOptions = Object.assign(Object.assign({}, publishVoteOptions), { onChallenge: (challenge, vote) => {
                if (isActiveRequest())
                    onChallenge(challenge, vote);
            }, onChallengeVerification: (challengeVerification, vote, info) => {
                if (isActiveRequest())
                    onChallengeVerification(challengeVerification, vote, info);
            }, onPublishingStateChange: (publishingState, vote) => {
                if (isActiveRequest()) {
                    setPublishingStateOfPublication(setPublishingState, publishFailedRef, publishingState, vote);
                }
            }, 
            // an earlier or abandoned vote's error still reaches the app's onError, but not the result
            onError: (error, vote, info) => {
                if (isActiveRequest())
                    onError(error, vote, info);
                else
                    originalOnError === null || originalOnError === void 0 ? void 0 : originalOnError(error, vote, info);
            }, _onVotePublishSession: (abandonVote) => {
                if (isActiveRequest())
                    abandonActiveVoteRef.current = abandonVote;
            } });
        try {
            yield accountsActions.publishVote(activePublishVoteOptions, accountName);
        }
        catch (e) {
            if (isActiveRequest()) {
                endRetry();
                setPublishingState("failed");
                handlePublishVoteError(e, setErrors, originalOnError);
            }
            else {
                originalOnError === null || originalOnError === void 0 ? void 0 : originalOnError(e, undefined, { final: true });
            }
        }
    });
    const abandonPublish = () => __awaiter(this, void 0, void 0, function* () {
        const abandonVote = abandonActiveVoteRef.current;
        activePublishVoteRequestIdRef.current = undefined;
        abandonActiveVoteRef.current = undefined;
        setChallenge(undefined);
        setChallengeVerification(undefined);
        setPublishChallengeAnswers(undefined);
        setPublishingState(undefined);
        yield (abandonVote === null || abandonVote === void 0 ? void 0 : abandonVote());
    });
    return useMemo(() => ({
        challenge,
        challengeVerification,
        isRetrying,
        publishVote,
        abandonPublish,
        publishChallengeAnswers: publishChallengeAnswers || publishChallengeAnswersNotReady,
        state: publishingState || initialState,
        error: errors[errors.length - 1],
        errors,
    }), [
        publishingState,
        initialState,
        errors,
        challenge,
        challengeVerification,
        isRetrying,
        options,
        accountName,
        publishChallengeAnswers,
    ]);
}
export function usePublishCommentEdit(options) {
    assert(!options || typeof options === "object", `usePublishCommentEdit options argument '${options}' not an object`);
    const _a = options || {}, { accountName } = _a, publishCommentEditOptions = __rest(_a, ["accountName"]);
    const accountsActions = useAccountsStore((state) => state.accountsActions);
    const accountId = useAccountId(accountName);
    const [errors, setErrors] = useState([]);
    const [publishingState, setPublishingState] = useState();
    const [challenge, setChallenge] = useState();
    const { challengeVerification, isRetrying, setChallengeVerification, endRetry } = usePublicationVerification();
    const [publishChallengeAnswers, setPublishChallengeAnswers] = useState();
    let initialState = "initializing";
    // before the accountId and options is defined, nothing can happen
    if (accountId && options) {
        initialState = "ready";
    }
    // the latest publishCommentEdit() call owns the result
    const publishRequestIdRef = useRef(0);
    const publishCommentEdit = () => __awaiter(this, void 0, void 0, function* () {
        var _a;
        const requestId = ++publishRequestIdRef.current;
        const isActiveRequest = () => publishRequestIdRef.current === requestId;
        clearPublicationResult(setChallenge, setChallengeVerification, setPublishChallengeAnswers, setPublishingState);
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
            yield accountsActions.publishCommentEdit(callOptions, accountName);
        }
        catch (e) {
            if (isActiveRequest()) {
                endRetry();
                setPublishingState("failed");
                setErrors((errors) => [...errors, e]);
            }
            // the publish action rejected, which ends the publish, before or without a publication
            (_a = publishCommentEditOptions.onError) === null || _a === void 0 ? void 0 : _a.call(publishCommentEditOptions, e, undefined, { final: true });
        }
    });
    return useMemo(() => ({
        challenge,
        challengeVerification,
        isRetrying,
        publishCommentEdit,
        publishChallengeAnswers: publishChallengeAnswers || publishChallengeAnswersNotReady,
        state: publishingState || initialState,
        error: errors[errors.length - 1],
        errors,
    }), [
        publishingState,
        initialState,
        errors,
        challenge,
        challengeVerification,
        isRetrying,
        options,
        accountName,
        publishChallengeAnswers,
    ]);
}
export function usePublishCommentModeration(options) {
    assert(!options || typeof options === "object", `usePublishCommentModeration options argument '${options}' not an object`);
    const _a = options || {}, { accountName } = _a, publishCommentModerationOptions = __rest(_a, ["accountName"]);
    const accountsActions = useAccountsStore((state) => state.accountsActions);
    const accountId = useAccountId(accountName);
    const [errors, setErrors] = useState([]);
    const [publishingState, setPublishingState] = useState();
    const [challenge, setChallenge] = useState();
    const { challengeVerification, isRetrying, setChallengeVerification, endRetry } = usePublicationVerification();
    const [publishChallengeAnswers, setPublishChallengeAnswers] = useState();
    let initialState = "initializing";
    // before the accountId and options is defined, nothing can happen
    if (accountId && options) {
        initialState = "ready";
    }
    // the latest publishCommentModeration() call owns the result
    const publishRequestIdRef = useRef(0);
    const publishCommentModeration = () => __awaiter(this, void 0, void 0, function* () {
        var _a;
        const requestId = ++publishRequestIdRef.current;
        const isActiveRequest = () => publishRequestIdRef.current === requestId;
        clearPublicationResult(setChallenge, setChallengeVerification, setPublishChallengeAnswers, setPublishingState);
        setErrors([]);
        const callOptions = getPublishEditCallOptions(publishCommentModerationOptions, isActiveRequest, {
            setErrors,
            setPublishingState,
            setChallenge,
            endRetry,
            setChallengeVerification,
            setPublishChallengeAnswers,
        });
        try {
            yield accountsActions.publishCommentModeration(callOptions, accountName);
        }
        catch (e) {
            if (isActiveRequest()) {
                endRetry();
                setPublishingState("failed");
                setErrors((errors) => [...errors, e]);
            }
            // the publish action rejected, which ends the publish, before or without a publication
            (_a = publishCommentModerationOptions.onError) === null || _a === void 0 ? void 0 : _a.call(publishCommentModerationOptions, e, undefined, { final: true });
        }
    });
    return useMemo(() => ({
        challenge,
        challengeVerification,
        isRetrying,
        publishCommentModeration,
        publishChallengeAnswers: publishChallengeAnswers || publishChallengeAnswersNotReady,
        state: publishingState || initialState,
        error: errors[errors.length - 1],
        errors,
    }), [
        publishingState,
        initialState,
        errors,
        challenge,
        challengeVerification,
        isRetrying,
        options,
        accountName,
        publishChallengeAnswers,
    ]);
}
export function usePublishCommunityEdit(options) {
    assert(!options || typeof options === "object", `usePublishCommunityEdit options argument '${options}' not an object`);
    const _a = options || {}, { accountName, communityAddress } = _a, publishCommunityEditOptions = __rest(_a, ["accountName", "communityAddress"]);
    const accountsActions = useAccountsStore((state) => state.accountsActions);
    const accountId = useAccountId(accountName);
    const [errors, setErrors] = useState([]);
    const [publishingState, setPublishingState] = useState();
    const [challenge, setChallenge] = useState();
    const { challengeVerification, isRetrying, setChallengeVerification, endRetry } = usePublicationVerification();
    const [publishChallengeAnswers, setPublishChallengeAnswers] = useState();
    let initialState = "initializing";
    // before the accountId and options is defined, nothing can happen
    if (accountId && communityAddress) {
        initialState = "ready";
    }
    // the latest publishCommunityEdit() call owns the result
    const publishRequestIdRef = useRef(0);
    const publishCommunityEdit = () => __awaiter(this, void 0, void 0, function* () {
        var _a;
        const requestId = ++publishRequestIdRef.current;
        const isActiveRequest = () => publishRequestIdRef.current === requestId;
        clearPublicationResult(setChallenge, setChallengeVerification, setPublishChallengeAnswers, setPublishingState);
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
            yield accountsActions.publishCommunityEdit(communityAddress, callOptions, accountName);
        }
        catch (e) {
            if (isActiveRequest()) {
                endRetry();
                setPublishingState("failed");
                setErrors((errors) => [...errors, e]);
            }
            // the publish action rejected, which ends the publish, before or without a publication
            (_a = publishCommunityEditOptions.onError) === null || _a === void 0 ? void 0 : _a.call(publishCommunityEditOptions, e, undefined, { final: true });
        }
    });
    return useMemo(() => ({
        challenge,
        challengeVerification,
        isRetrying,
        publishCommunityEdit,
        publishChallengeAnswers: publishChallengeAnswers || publishChallengeAnswersNotReady,
        state: publishingState || initialState,
        error: errors[errors.length - 1],
        errors,
    }), [
        publishingState,
        initialState,
        errors,
        challenge,
        challengeVerification,
        isRetrying,
        options,
        accountName,
        publishChallengeAnswers,
    ]);
}
export function useCreateCommunity(options) {
    assert(!options || typeof options === "object", `useCreateCommunity options argument '${options}' not an object`);
    const _a = options || {}, { accountName, onError } = _a, createCommunityOptions = __rest(_a, ["accountName", "onError"]);
    const accountId = useAccountId(accountName);
    const accountsActions = useAccountsStore((state) => state.accountsActions);
    const [errors, setErrors] = useState([]);
    const [state, setState] = useState();
    const [createdCommunity, setCreatedCommunity] = useState();
    let initialState = "initializing";
    // before the accountId and options is defined, nothing can happen
    if (accountId && options) {
        initialState = "ready";
    }
    const createCommunity = () => __awaiter(this, void 0, void 0, function* () {
        try {
            setState("creating");
            const createdCommunity = yield accountsActions.createCommunity(createCommunityOptions, accountName);
            setCreatedCommunity(createdCommunity);
            setState("succeeded");
            // the state above is lost if the component unmounted meanwhile, the caller still gets the community
            return createdCommunity;
        }
        catch (e) {
            setErrors((errors) => [...errors, e]);
            setState("failed");
            onError === null || onError === void 0 ? void 0 : onError(e);
        }
    });
    return useMemo(() => ({
        createdCommunity,
        createCommunity,
        state: state || initialState,
        error: errors[errors.length - 1],
        errors,
    }), [state, errors, createdCommunity, options, accountName]);
}
export function useExportCommunity(options) {
    assert(!options || typeof options === "object", `useExportCommunity options argument '${options}' not an object`);
    const _a = options || {}, { accountName, communityAddress, communityAddresses, onError } = _a, exportCommunityOptions = __rest(_a, ["accountName", "communityAddress", "communityAddresses", "onError"]);
    const accountsActions = useAccountsStore((state) => state.accountsActions);
    const accountId = useAccountId(accountName);
    const [errors, setErrors] = useState([]);
    const [exportingState, setExportingState] = useState();
    const [communityExports, setCommunityExports] = useState([]);
    const targetCommunityAddresses = communityAddresses || (communityAddress ? [communityAddress] : undefined);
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
    const [exportingContext, setExportingContext] = useState();
    let initialState = "initializing";
    if (accountId) {
        initialState = "ready";
    }
    const hasCurrentExportState = accountId &&
        (exportingContext === null || exportingContext === void 0 ? void 0 : exportingContext.key) === exportContextKey &&
        exportingContext.version === exportContextVersionRef.current;
    const exportCommunity = () => __awaiter(this, void 0, void 0, function* () {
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
            const communityExports = yield accountsActions.exportCommunity(targetCommunityAddresses, exportCommunityOptions, accountName);
            if (exportRequestIdRef.current === requestId) {
                setCommunityExports(communityExports);
                setExportingState("succeeded");
            }
            return communityExports;
        }
        catch (e) {
            if (exportRequestIdRef.current === requestId) {
                setExportingState("failed");
                setErrors((errors) => [...errors, e]);
            }
            onError === null || onError === void 0 ? void 0 : onError(e);
        }
    });
    return {
        communityExports: hasCurrentExportState ? communityExports : [],
        exportCommunity,
        state: hasCurrentExportState ? exportingState : initialState,
        error: hasCurrentExportState ? errors[errors.length - 1] : undefined,
        errors: hasCurrentExportState ? errors : [],
    };
}
//# sourceMappingURL=actions.js.map