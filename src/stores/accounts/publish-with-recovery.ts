import type { Account } from "../../types";
import { hasFailedRollbacks, onRollbacksSettled } from "./publication-rollbacks";
import { retainClient } from "./client-lifecycle";
import type { ChallengeVerification } from "../../types";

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
} as const;

export const isPublishEndingError = (publication: any, error: any) =>
  publication?.state === "stopped" &&
  (publication.publishingState === "failed" ||
    Boolean(error?.details?.publishThrowError) ||
    error?.details?.newState === "stopped");

// Optimistic votes and edits can still roll back. Never copy them to another device
// before a verdict, including while a replacement client is being installed.
type Publishers = { count: number; ready?: Promise<void>; unlock?: () => void };
const publishing = new Map<string, Publishers>();
const historyLock = (id: string) => "bitsocial:publication:" + id;

// Don't hold a lock during network I/O. Take an exclusive local snapshot only
// when no tab has provisional rows, and defer instead of queuing behind a prompt.
export function withSyncHistory<T>(accountId: string, merge: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (!locks?.request) return merge();
  return locks.request(historyLock(accountId), { ifAvailable: true }, (lock) => {
    if (!lock) throw Error("Account sync deferred during publication");
    return merge();
  });
}

// A full publish and rollback can occur between two reads of a sync snapshot.
const generations = new Map<string, number>();
export const getPublicationGeneration = (accountId: string) => generations.get(accountId) ?? 0;
export const isPublishing = (accountId: string) =>
  publishing.has(accountId) || hasFailedRollbacks(accountId);
function retainPublisher(account: Account) {
  const release = retainClient(account?.pkc);
  const id = account?.id;
  generations.set(id, getPublicationGeneration(id) + 1);
  const active = publishing.get(id) ?? { count: 0 };
  publishing.set(id, active);
  active.count++;
  return () => {
    if (--active.count === 0) {
      publishing.delete(id);
      if (active.unlock) onRollbacksSettled(id, active.unlock);
    }
    release();
  };
}

export async function withPublisher<T>(account: Account, work: () => Promise<T>) {
  const release = retainPublisher(account);
  try {
    const locks = globalThis.navigator?.locks;
    if (locks?.request) {
      // The initial action can return before verification. All exchanges in
      // this tab share the lock until the last verdict or durable rollback.
      const active = publishing.get(account.id)!;
      active.ready ??= new Promise<void>((resolve, reject) => {
        void locks
          .request(
            historyLock(account.id),
            { mode: "shared" },
            () =>
              new Promise<void>((unlock) => {
                active.unlock = unlock;
                resolve();
              }),
          )
          .catch(reject);
      });
      await active.ready;
    }
    return await work();
  } finally {
    release();
  }
}

// publish() can resolve while a challenge exchange is still in flight.
const publicationClients = new Map<any, { release: () => void; editAccountId?: string }>();

// Comments and votes have their own cancellable sessions. Edits need to stop
// on deletion as well, even if their original client has since been replaced.
export const getPendingEdits = (accountId: string) =>
  [...publicationClients]
    .filter(([, owner]) => owner.editAccountId === accountId)
    .map(([publication]) => publication);

export const releasePublicationClient = (publication: object) => {
  publicationClients.get(publication)?.release();
  publicationClients.delete(publication);
};

export const resetPublications = () => {
  generations.clear();
  for (const publication of publicationClients.keys()) {
    publication.removeAllListeners();
    releasePublicationClient(publication);
  }
};

type PublishAttempt = {
  account: Account;
  type: keyof typeof duplicateReasons;
  isReplay: boolean;
  onUnconfirmed?: (error: Error) => Promise<void>;
  createFromSigned: (signed: any) => Promise<any>;
  onReplay: (publication: any) => void;
  canReplay?: (timeout: unknown) => boolean;
  onVerification: (verification: ChallengeVerification, alreadyPublished?: boolean) => void;
  onError: (error: any) => void;
  onRejection: (error: any) => void;
  onStop?: () => Promise<void> | void;
  onPublishingStateChange: (state: string, alreadyPublished?: boolean) => void;
};

// Each pkc-js instance runs one exchange. Only the signed wire record from the
// first exchange may be replayed: new create options would sign a different post.
export const publishWithRecovery = async (publication: any, attempt: PublishAttempt) => {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const release = retainPublisher(attempt.account);
  publicationClients.set(publication, {
    release: () => {
      clearTimeout(deadline);
      release();
    },
    editAccountId:
      attempt.type === "comment" || attempt.type === "vote" ? undefined : attempt.account.id,
  });
  let detached = false;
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
    const result = attempt.onVerification(
      { challengeSuccess: true, alreadyPublished: true, duplicateEvidence: evidence },
      true,
    );
    attempt.onPublishingStateChange("succeeded", true);
    return result;
  };

  const report = async (error: any, rejected: boolean) => {
    if (detached || duplicate) return;
    const terminal = rejected || isPublishEndingError(publication, error);
    const finish = terminal && !ended;
    try {
      if (terminal && !ended && attempt.isReplay && reasons.includes(error?.code)) {
        await confirmDuplicate(error);
        return;
      }
      if (finish && error?.code === noResponseCode && attempt.onUnconfirmed) {
        detached = true;
        await attempt.onUnconfirmed(error);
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
        detached = true;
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
            await attempt.onRejection(replayError);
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
      if (rejected) await attempt.onRejection(error);
      else await attempt.onError(error);
    } finally {
      if (finish) releasePublicationClient(publication);
    }
  };

  publication.once("challengeverification", async (verification: ChallengeVerification) => {
    if (detached || ended) return;
    try {
      ended = true;
      unconfirmed = false;
      if (
        attempt.isReplay &&
        !verification.challengeSuccess &&
        reasons.includes(verification.reason)
      ) {
        await confirmDuplicate(verification);
      } else {
        const result = attempt.onVerification(verification);
        // RPC can deliver the only "succeeded" event while pkc-js is still verifying
        // the comment. Release it only after that verification succeeds.
        if (suppressedSuccess && verification.challengeSuccess) {
          attempt.onPublishingStateChange("succeeded");
        }
        await result;
      }
    } finally {
      releasePublicationClient(publication);
    }
  });
  // The protocol's no-response timer ends when a challenge arrives. A closed
  // prompt or missing verdict must not keep an optimistic row and its client
  // alive forever. Use the normal final rejection path, including rollback.
  let expiring = false;
  const expireChallenge = async () => {
    if (detached || ended || !publicationClients.has(publication)) return;
    expiring = true;
    const error = Error("Publication challenge expired without a verdict");
    try {
      await publication.stop();
      // pkc-js only changes publishingState to stopped if stop won. If it
      // already accepted a verdict, let verification finish and save its CID.
      if (publication.publishingState !== "stopped") return;
    } catch (cause) {
      Object.assign(error, { cause });
    } finally {
      expiring = false;
    }
    if (detached || ended || !publicationClients.has(publication)) return;
    detached = true;
    try {
      try {
        attempt.onPublishingStateChange("failed");
      } finally {
        await (attempt.onUnconfirmed ?? attempt.onRejection)(error);
      }
    } finally {
      releasePublicationClient(publication);
    }
  };
  publication.once("challenge", () => {
    if (detached || ended || !publicationClients.has(publication)) return;
    deadline = setTimeout(expireChallenge, pendingExpirySeconds * 1000);
    if (attempt.isReplay) {
      unconfirmed = false;
      attempt.onPublishingStateChange(publication.publishingState);
    }
  });
  publication.on("publishingstatechange", (state: string) => {
    if (detached || duplicate) return;
    // Only stop() emits publishingState "stopped". A verdict or failure can
    // change state to "stopped" earlier, while its normal teardown is pending.
    if (state === "stopped" && !ended) {
      if (expiring) return;
      const rollback = attempt.onStop?.();
      if (rollback) {
        ended = true;
        unconfirmed = false;
        void rollback.catch(attempt.onError).finally(() => releasePublicationClient(publication));
      } else {
        // A session already abandoned by its owner can still forward late events.
        releasePublicationClient(publication);
      }
    }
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
