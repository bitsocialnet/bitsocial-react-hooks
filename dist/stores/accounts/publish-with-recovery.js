var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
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
// Each pkc-js instance runs one exchange. Only the signed wire record from the
// first exchange may be replayed: new create options would sign a different post.
export const publishWithRecovery = (publication, attempt) => __awaiter(void 0, void 0, void 0, function* () {
    let replaced = false;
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
        attempt.onVerification({ challengeSuccess: true, alreadyPublished: true, duplicateEvidence: evidence }, true);
        attempt.onPublishingStateChange("succeeded", true);
    };
    const report = (error, rejected) => __awaiter(void 0, void 0, void 0, function* () {
        var _a;
        if (replaced || duplicate)
            return;
        const terminal = rejected || isPublishEndingError(publication, error);
        if (terminal && !ended && attempt.isReplay && reasons.includes(error === null || error === void 0 ? void 0 : error.code)) {
            confirmDuplicate(error);
            return;
        }
        const signed = (_a = publication.raw) === null || _a === void 0 ? void 0 : _a.pubsubMessageToPublish;
        if (terminal &&
            !ended &&
            !attempt.isReplay &&
            (error === null || error === void 0 ? void 0 : error.code) === noResponseCode &&
            (signed === null || signed === void 0 ? void 0 : signed.signature)) {
            replaced = true;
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
                    attempt.onRejection(replayError);
                }
            }
            return;
        }
        if (terminal) {
            ended = true;
            unconfirmed = false;
        }
        if (rejected)
            attempt.onRejection(error);
        else
            attempt.onError(error);
    });
    publication.once("challengeverification", (verification) => {
        if (replaced || duplicate)
            return;
        ended = true;
        unconfirmed = false;
        if (attempt.isReplay &&
            !verification.challengeSuccess &&
            reasons.includes(verification.reason)) {
            confirmDuplicate(verification);
        }
        else {
            attempt.onVerification(verification);
            // RPC can deliver the only "succeeded" event while pkc-js is still verifying
            // the comment. Release it only after that verification succeeds.
            if (suppressedSuccess && verification.challengeSuccess) {
                attempt.onPublishingStateChange("succeeded");
            }
        }
    });
    if (attempt.isReplay) {
        publication.once("challenge", () => {
            unconfirmed = false;
            attempt.onPublishingStateChange(publication.publishingState);
        });
    }
    publication.on("publishingstatechange", (state) => {
        if (replaced || duplicate)
            return;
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