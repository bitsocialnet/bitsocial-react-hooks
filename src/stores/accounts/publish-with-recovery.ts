import type { ChallengeVerification } from "../../types";

const noResponseCode = "ERR_PUBSUB_DID_NOT_RECEIVE_RESPONSE_AFTER_PUBLISHING_CHALLENGE_REQUEST";

// pkc-js sends the message as the reason in a failed CHALLENGEVERIFICATION.
// Its error events instead carry the code.
const duplicateReasons = {
  comment: ["ERR_DUPLICATE_COMMENT", "Comment is duplicated"],
  commentEdit: ["ERR_DUPLICATE_COMMENT_EDIT", "CommentEdit is duplicated"],
  commentModeration: ["ERR_DUPLICATE_COMMENT_MODERATION", "CommentModeration is duplicated"],
  vote: [],
  communityEdit: [],
} as const;

export const isPublishEndingError = (publication: any, error: any) =>
  publication?.state === "stopped" &&
  (publication.publishingState === "failed" ||
    Boolean(error?.details?.publishThrowError) ||
    error?.details?.newState === "stopped");

type PublishAttempt = {
  type: keyof typeof duplicateReasons;
  isReplay: boolean;
  createFromSigned: (signed: any) => Promise<any>;
  onReplay: (publication: any) => void;
  canReplay?: (timeout: unknown) => boolean;
  onVerification: (verification: ChallengeVerification, alreadyPublished?: boolean) => void;
  onError: (error: any) => void;
  onRejection: (error: any) => void;
  onPublishingStateChange: (state: string, alreadyPublished?: boolean) => void;
};

// Each pkc-js instance runs one exchange. Only the signed wire record from the
// first exchange may be replayed: new create options would sign a different post.
export const publishWithRecovery = async (publication: any, attempt: PublishAttempt) => {
  let replaced = false;
  let ended = false;
  let duplicate = false;
  let unconfirmed = attempt.isReplay;
  let suppressedSuccess = false;
  const reasons: readonly string[] = duplicateReasons[attempt.type];
  const confirmDuplicate = (evidence: unknown) => {
    duplicate = true;
    ended = true;
    // A local hook result, like the result of a locally applied community edit.
    // Keep the original evidence intact; there is no success receipt or CID to invent.
    attempt.onVerification(
      { challengeSuccess: true, alreadyPublished: true, duplicateEvidence: evidence },
      true,
    );
    attempt.onPublishingStateChange("succeeded", true);
  };

  const report = async (error: any, rejected: boolean) => {
    if (replaced || duplicate) return;
    const terminal = rejected || isPublishEndingError(publication, error);
    if (terminal && !ended && attempt.isReplay && reasons.includes(error?.code)) {
      confirmDuplicate(error);
      return;
    }
    const signed = publication.raw?.pubsubMessageToPublish;
    if (
      terminal &&
      !ended &&
      !attempt.isReplay &&
      error?.code === noResponseCode &&
      signed?.signature
    ) {
      replaced = true;
      if (attempt.canReplay && !attempt.canReplay(error)) return;
      attempt.onPublishingStateChange("unconfirmed");
      try {
        const replay = await attempt.createFromSigned(signed);
        if (attempt.canReplay && !attempt.canReplay(error)) return;
        // e.g. answers and proof CIDs are part of the request, outside the signed record.
        replay.challengeRequest = publication.challengeRequest;
        attempt.onReplay(replay);
      } catch (replayError) {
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
    if (rejected) attempt.onRejection(error);
    else attempt.onError(error);
  };

  publication.once("challengeverification", (verification: ChallengeVerification) => {
    if (replaced || duplicate) return;
    ended = true;
    unconfirmed = false;
    if (
      attempt.isReplay &&
      !verification.challengeSuccess &&
      reasons.includes(verification.reason)
    ) {
      confirmDuplicate(verification);
    } else {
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
  publication.on("publishingstatechange", (state: string) => {
    if (replaced || duplicate) return;
    if (unconfirmed) {
      if (state === "succeeded") suppressedSuccess = true;
      return;
    }
    attempt.onPublishingStateChange(state);
  });
  publication.on("error", (error: any) => report(error, false));
  try {
    await publication.publish();
  } catch (error) {
    await report(error, true);
  }
};
