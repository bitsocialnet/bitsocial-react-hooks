var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import { hasFailedRollbacks, onRollbacksSettled } from "./publication-rollbacks.js";
import { retainClient } from "./client-lifecycle.js";
// Pending comments and edits already expire after this interval in the account hooks.
export const pendingExpirySeconds = 20 * 60;
const noResponseCode = "ERR_PUBSUB_DID_NOT_RECEIVE_RESPONSE_AFTER_PUBLISHING_CHALLENGE_REQUEST";
// pkc-js sends the message as the reason in a failed CHALLENGEVERIFICATION.
// Its error events instead carry the code.
const duplicateReasons = {
    comment: ["ERR_DUPLICATE_COMMENT", "Comment is duplicated"],
    commentEdit: ["ERR_DUPLICATE_COMMENT_EDIT", "CommentEdit is duplicated"],
    commentModeration: ["ERR_DUPLICATE_COMMENT_MODERATION", "CommentModeration is duplicated"],
    vote: [],
    communityEdit: [],
};
export const isPublishEndingError = (publication, error) => {
    var _a, _b;
    return (publication === null || publication === void 0 ? void 0 : publication.state) === "stopped" &&
        (publication.publishingState === "failed" ||
            Boolean((_a = error === null || error === void 0 ? void 0 : error.details) === null || _a === void 0 ? void 0 : _a.publishThrowError) ||
            ((_b = error === null || error === void 0 ? void 0 : error.details) === null || _b === void 0 ? void 0 : _b.newState) === "stopped");
};
const publishing = new Map();
const historyLock = (id) => "bitsocial:publication:" + id;
// Don't hold a lock during network I/O. Take an exclusive local snapshot only
// when no tab has provisional rows, and defer instead of queuing behind a prompt.
export function withSyncHistory(accountId, merge) {
    var _a;
    const locks = (_a = globalThis.navigator) === null || _a === void 0 ? void 0 : _a.locks;
    if (!(locks === null || locks === void 0 ? void 0 : locks.request))
        return merge();
    return locks.request(historyLock(accountId), { ifAvailable: true }, (lock) => {
        if (!lock)
            throw Error("Account sync deferred during publication");
        return merge();
    });
}
// A full publish and rollback can occur between two reads of a sync snapshot.
const generations = new Map();
export const getPublicationGeneration = (accountId) => { var _a; return (_a = generations.get(accountId)) !== null && _a !== void 0 ? _a : 0; };
export const isPublishing = (accountId) => publishing.has(accountId) || hasFailedRollbacks(accountId);
function retainPublisher(account) {
    var _a;
    const release = retainClient(account === null || account === void 0 ? void 0 : account.pkc);
    const id = account === null || account === void 0 ? void 0 : account.id;
    generations.set(id, getPublicationGeneration(id) + 1);
    const active = (_a = publishing.get(id)) !== null && _a !== void 0 ? _a : { count: 0 };
    publishing.set(id, active);
    active.count++;
    return () => {
        if (--active.count === 0) {
            publishing.delete(id);
            if (active.unlock)
                onRollbacksSettled(id, active.unlock);
        }
        release();
    };
}
export function withPublisher(account, work) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a, _b;
        const release = retainPublisher(account);
        try {
            const locks = (_a = globalThis.navigator) === null || _a === void 0 ? void 0 : _a.locks;
            if (locks === null || locks === void 0 ? void 0 : locks.request) {
                // The initial action can return before verification. All exchanges in
                // this tab share the lock until the last verdict or durable rollback.
                const active = publishing.get(account.id);
                (_b = active.ready) !== null && _b !== void 0 ? _b : (active.ready = new Promise((resolve, reject) => {
                    void locks
                        .request(historyLock(account.id), { mode: "shared" }, () => new Promise((unlock) => {
                        active.unlock = unlock;
                        resolve();
                    }))
                        .catch(reject);
                }));
                yield active.ready;
            }
            return yield work();
        }
        finally {
            release();
        }
    });
}
// publish() can resolve while a challenge exchange is still in flight.
const publicationClients = new Map();
// Comments and votes have their own cancellable sessions. Edits need to stop
// on deletion as well, even if their original client has since been replaced.
export const getPendingEdits = (accountId) => [...publicationClients]
    .filter(([, owner]) => owner.editAccountId === accountId)
    .map(([publication]) => publication);
export const releasePublicationClient = (publication) => {
    var _a;
    (_a = publicationClients.get(publication)) === null || _a === void 0 ? void 0 : _a.release();
    publicationClients.delete(publication);
};
export const resetPublications = () => {
    generations.clear();
    for (const publication of publicationClients.keys()) {
        publication.removeAllListeners();
        releasePublicationClient(publication);
    }
};
// Each pkc-js instance runs one exchange. Only the signed wire record from the
// first exchange may be replayed: new create options would sign a different post.
export const publishWithRecovery = (publication, attempt) => __awaiter(void 0, void 0, void 0, function* () {
    let deadline;
    const release = retainPublisher(attempt.account);
    publicationClients.set(publication, {
        release: () => {
            clearTimeout(deadline);
            release();
        },
        editAccountId: attempt.type === "comment" || attempt.type === "vote" ? undefined : attempt.account.id,
    });
    let detached = false;
    let ended = false;
    let duplicate = false;
    let unconfirmed = attempt.isReplay;
    let suppressedSuccess = false;
    const reasons = duplicateReasons[attempt.type];
    const confirmDuplicate = (evidence) => {
        duplicate = true;
        ended = true;
        // A local hook result, like the result of a locally applied community edit.
        // Keep the original evidence intact; there is no success receipt or CID to invent.
        const result = attempt.onVerification({ challengeSuccess: true, alreadyPublished: true, duplicateEvidence: evidence }, true);
        attempt.onPublishingStateChange("succeeded", true);
        return result;
    };
    const report = (error, rejected) => __awaiter(void 0, void 0, void 0, function* () {
        var _a;
        if (detached || duplicate)
            return;
        const terminal = rejected || isPublishEndingError(publication, error);
        const finish = terminal && !ended;
        try {
            if (terminal && !ended && attempt.isReplay && reasons.includes(error === null || error === void 0 ? void 0 : error.code)) {
                yield confirmDuplicate(error);
                return;
            }
            if (finish && (error === null || error === void 0 ? void 0 : error.code) === noResponseCode && attempt.onUnconfirmed) {
                detached = true;
                yield attempt.onUnconfirmed(error);
                return;
            }
            const signed = (_a = publication.raw) === null || _a === void 0 ? void 0 : _a.pubsubMessageToPublish;
            if (terminal &&
                !ended &&
                !attempt.isReplay &&
                (error === null || error === void 0 ? void 0 : error.code) === noResponseCode &&
                (signed === null || signed === void 0 ? void 0 : signed.signature)) {
                detached = true;
                if (attempt.canReplay && !attempt.canReplay(error))
                    return;
                attempt.onPublishingStateChange("unconfirmed");
                try {
                    const replay = yield attempt.createFromSigned(signed);
                    if (attempt.canReplay && !attempt.canReplay(error))
                        return;
                    // e.g. answers and proof CIDs are part of the request, outside the signed record.
                    replay.challengeRequest = publication.challengeRequest;
                    attempt.onReplay(replay);
                }
                catch (replayError) {
                    if (!attempt.canReplay || attempt.canReplay(error)) {
                        attempt.onPublishingStateChange("failed");
                        yield attempt.onRejection(replayError);
                    }
                }
                return;
            }
            if (terminal) {
                ended = true;
                unconfirmed = false;
            }
            // Terminal callbacks can remove an edit or restore an earlier vote in
            // IndexedDB. Keep sync deferred until that write has settled.
            if (rejected)
                yield attempt.onRejection(error);
            else
                yield attempt.onError(error);
        }
        finally {
            if (finish)
                releasePublicationClient(publication);
        }
    });
    publication.once("challengeverification", (verification) => __awaiter(void 0, void 0, void 0, function* () {
        if (detached || ended)
            return;
        try {
            ended = true;
            unconfirmed = false;
            if (attempt.isReplay &&
                !verification.challengeSuccess &&
                reasons.includes(verification.reason)) {
                yield confirmDuplicate(verification);
            }
            else {
                const result = attempt.onVerification(verification);
                // RPC can deliver the only "succeeded" event while pkc-js is still verifying
                // the comment. Release it only after that verification succeeds.
                if (suppressedSuccess && verification.challengeSuccess) {
                    attempt.onPublishingStateChange("succeeded");
                }
                yield result;
            }
        }
        finally {
            releasePublicationClient(publication);
        }
    }));
    // The protocol's no-response timer ends when a challenge arrives. A closed
    // prompt or missing verdict must not keep an optimistic row and its client
    // alive forever. Use the normal final rejection path, including rollback.
    let expiring = false;
    const expireChallenge = () => __awaiter(void 0, void 0, void 0, function* () {
        var _a;
        if (detached || ended || !publicationClients.has(publication))
            return;
        expiring = true;
        const error = Error("Publication challenge expired without a verdict");
        try {
            yield publication.stop();
            // pkc-js only changes publishingState to stopped if stop won. If it
            // already accepted a verdict, let verification finish and save its CID.
            if (publication.publishingState !== "stopped")
                return;
        }
        catch (cause) {
            Object.assign(error, { cause });
        }
        finally {
            expiring = false;
        }
        if (detached || ended || !publicationClients.has(publication))
            return;
        detached = true;
        try {
            try {
                attempt.onPublishingStateChange("failed");
            }
            finally {
                yield ((_a = attempt.onUnconfirmed) !== null && _a !== void 0 ? _a : attempt.onRejection)(error);
            }
        }
        finally {
            releasePublicationClient(publication);
        }
    });
    publication.once("challenge", () => {
        if (detached || ended || !publicationClients.has(publication))
            return;
        deadline = setTimeout(expireChallenge, pendingExpirySeconds * 1000);
        if (attempt.isReplay) {
            unconfirmed = false;
            attempt.onPublishingStateChange(publication.publishingState);
        }
    });
    publication.on("publishingstatechange", (state) => {
        var _a;
        if (detached || duplicate)
            return;
        // Only stop() emits publishingState "stopped". A verdict or failure can
        // change state to "stopped" earlier, while its normal teardown is pending.
        if (state === "stopped" && !ended) {
            if (expiring)
                return;
            const rollback = (_a = attempt.onStop) === null || _a === void 0 ? void 0 : _a.call(attempt);
            if (rollback) {
                ended = true;
                unconfirmed = false;
                void rollback.catch(attempt.onError).finally(() => releasePublicationClient(publication));
            }
            else {
                // A session already abandoned by its owner can still forward late events.
                releasePublicationClient(publication);
            }
        }
        if (unconfirmed) {
            if (state === "succeeded")
                suppressedSuccess = true;
            return;
        }
        attempt.onPublishingStateChange(state);
    });
    publication.on("error", (error) => report(error, false));
    try {
        yield publication.publish();
    }
    catch (error) {
        yield report(error, true);
    }
});
//# sourceMappingURL=publish-with-recovery.js.map