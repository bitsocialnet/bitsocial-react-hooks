import { act } from "@testing-library/react";
import Logger from "@pkcprotocol/pkc-logger";
import { vi } from "vitest";
import testUtils, { renderHook } from "../../lib/test-utils";
import * as accountsActions from "./accounts-actions";
import * as accountsActionsInternal from "./accounts-actions-internal";
import accountsDatabase from "./accounts-database";
import accountsStore from "./accounts-store";
import accountGenerator from "./account-generator";
import communitiesStore from "../communities";
import commentsStore from "../comments";
import PkcJsMock, {
  PKC as BasePkc,
  Comment as BaseComment,
  Community as BaseCommunity,
} from "../../lib/pkc-js/pkc-js-mock";
import { setPkcJs } from "../../lib/pkc-js";
import * as protocolCompat from "../../lib/pkc-compat";

// The pkc-js mock gives every account the same signer. A backup from another device needs its
// own key, or importing it merges it into the first account here.
let otherSigningKeyCount = 0;
const withAnotherSigningKey = (backup: any) => {
  backup.account.signer = {
    ...backup.account.signer,
    privateKey: `another device's private key ${++otherSigningKeyCount}`,
  };
  return backup;
};

// Custom PKC that returns publications emitting challengeSuccess: false on first attempt
function createRetryPkcMock() {
  const baseInstance = new BasePkc();
  let retryCommentAttemptCount = 0;
  const failedOnce = new Set<string>();

  class RetryComment extends BaseComment {
    simulateChallengeVerificationEvent() {
      retryCommentAttemptCount++;
      const failFirst = retryCommentAttemptCount === 1;
      this.cid = this.content && `${this.content} cid`;
      const commentUpdate = this.cid && { cid: this.cid };
      const challengeSuccess = !failFirst;
      this.emit("challengeverification", {
        type: "CHALLENGEVERIFICATION",
        challengeRequestId: (this as any).challengeRequestId,
        challengeAnswerId: (this as any).challengeAnswerId,
        challengeSuccess,
        commentUpdate,
      });
      this.publishingState = "succeeded";
      this.emit("publishingstatechange", "succeeded");
    }
  }

  class RetryPkc extends BasePkc {
    async createComment(opts: any) {
      return new RetryComment(opts);
    }
    async createVote(opts: any) {
      const v = await baseInstance.createVote(opts);
      const orig = v.simulateChallengeVerificationEvent?.bind(v);
      if (orig) {
        v.simulateChallengeVerificationEvent = function () {
          if (!failedOnce.has("Vote")) {
            failedOnce.add("Vote");
            v.emit("challengeverification", {
              type: "CHALLENGEVERIFICATION",
              challengeRequestId: (v as any).challengeRequestId,
              challengeAnswerId: (v as any).challengeAnswerId,
              challengeSuccess: false,
              commentUpdate: undefined,
            });
            v.publishingState = "succeeded";
            v.emit("publishingstatechange", "succeeded");
            return;
          }
          orig();
        };
      }
      return v;
    }
    async createCommentEdit(opts: any) {
      const e = await baseInstance.createCommentEdit(opts);
      const orig = e.simulateChallengeVerificationEvent?.bind(e);
      if (orig) {
        e.simulateChallengeVerificationEvent = function () {
          if (!failedOnce.has("CommentEdit")) {
            failedOnce.add("CommentEdit");
            e.emit("challengeverification", {
              type: "CHALLENGEVERIFICATION",
              challengeRequestId: (e as any).challengeRequestId,
              challengeAnswerId: (e as any).challengeAnswerId,
              challengeSuccess: false,
              commentUpdate: undefined,
            });
            e.publishingState = "succeeded";
            e.emit("publishingstatechange", "succeeded");
            return;
          }
          orig();
        };
      }
      return e;
    }
    async createCommentModeration(opts: any) {
      const m = await baseInstance.createCommentModeration(opts);
      const orig = m.simulateChallengeVerificationEvent?.bind(m);
      if (orig) {
        m.simulateChallengeVerificationEvent = function () {
          if (!failedOnce.has("CommentModeration")) {
            failedOnce.add("CommentModeration");
            m.emit("challengeverification", {
              type: "CHALLENGEVERIFICATION",
              challengeRequestId: (m as any).challengeRequestId,
              challengeAnswerId: (m as any).challengeAnswerId,
              challengeSuccess: false,
              commentUpdate: undefined,
            });
            m.publishingState = "succeeded";
            m.emit("publishingstatechange", "succeeded");
            return;
          }
          orig();
        };
      }
      return m;
    }
    async createCommunityEdit(opts: any) {
      const e = await baseInstance.createCommunityEdit(opts);
      const orig = e.simulateChallengeVerificationEvent?.bind(e);
      if (orig) {
        e.simulateChallengeVerificationEvent = function () {
          if (!failedOnce.has("CommunityEdit")) {
            failedOnce.add("CommunityEdit");
            e.emit("challengeverification", {
              type: "CHALLENGEVERIFICATION",
              challengeRequestId: (e as any).challengeRequestId,
              challengeAnswerId: (e as any).challengeAnswerId,
              challengeSuccess: false,
              commentUpdate: undefined,
            });
            e.publishingState = "succeeded";
            e.emit("publishingstatechange", "succeeded");
            return;
          }
          orig();
        };
      }
      return e;
    }
  }

  const createRetryPkc: any = async (...args: any) => new RetryPkc(...args);
  createRetryPkc.getShortAddress = PkcJsMock.getShortAddress;
  createRetryPkc.getShortCid = PkcJsMock.getShortCid;
  return createRetryPkc;
}

describe("accounts-actions", () => {
  beforeAll(async () => {
    setPkcJs(PkcJsMock);
    await testUtils.resetDatabasesAndStores();
    testUtils.silenceReactWarnings();
  });

  afterAll(() => {
    testUtils.restoreAll();
  });

  describe("summary helpers", () => {
    test("addStoredAccountEditSummaryToState initializes missing account summary and keeps newer values", () => {
      const initial = accountsActions.addStoredAccountEditSummaryToState({} as any, "acc1", {
        commentCid: "cid-1",
        spoiler: true,
      });
      expect(initial.accountsEditsSummaries.acc1["cid-1"].spoiler.value).toBe(true);

      const stale = accountsActions.addStoredAccountEditSummaryToState(
        initial.accountsEditsSummaries as any,
        "acc1",
        {
          commentCid: "cid-1",
          spoiler: false,
          timestamp: -1,
        },
      );
      expect(stale.accountsEditsSummaries.acc1["cid-1"].spoiler.value).toBe(true);
    });

    test("incremental edit summaries preserve the latest publication when timestamps tie", () => {
      const base = { commentCid: "cid", timestamp: 10 };
      let summaries: Record<string, Record<string, any>> = {};
      for (const edit of [{ content: "first" }, { spoiler: true }, { content: "last" }]) {
        summaries = accountsActions.addStoredAccountEditSummaryToState(summaries, "acc", {
          ...base,
          ...edit,
        }).accountsEditsSummaries;
      }
      expect(Object.keys(summaries.acc.cid)).toEqual(["spoiler", "content"]);
      expect(summaries.acc.cid.content.authorEdit).toEqual({ ...base, content: "last" });
    });

    test("addStoredAccountEditSummaryToState preserves comment moderation author unban edits", () => {
      const result = accountsActions.addStoredAccountEditSummaryToState({} as any, "acc1", {
        commentCid: "cid-1",
        timestamp: 10,
        commentModeration: { author: undefined },
      });

      expect(result.accountsEditsSummaries.acc1["cid-1"]["commentModeration.author"]).toEqual({
        timestamp: 10,
        value: undefined,
      });
      expect(result.accountsEditsSummaries.acc1["cid-1"].author).toBeUndefined();
    });

    test("addStoredAccountEditSummaryToState is a no-op when edit has no target", () => {
      const summaries = { acc1: { existing: { spoiler: { timestamp: 1, value: true } } } };
      expect(
        accountsActions.addStoredAccountEditSummaryToState(summaries as any, "acc1", {
          timestamp: 2,
          spoiler: false,
        }),
      ).toEqual({ accountsEditsSummaries: summaries });
    });

    test("removeStoredAccountEditSummaryFromState removes target when last summary disappears", () => {
      const result = accountsActions.removeStoredAccountEditSummaryFromState(
        { acc1: { "cid-1": { spoiler: { timestamp: 1, value: true } } } } as any,
        { acc1: {} } as any,
        "acc1",
        { commentCid: "cid-1" },
      );
      expect(result.accountsEditsSummaries.acc1["cid-1"]).toBeUndefined();
    });

    test("removeStoredAccountEditSummaryFromState is a no-op when edit has no target", () => {
      const summaries = { acc1: { "cid-1": { spoiler: { timestamp: 1, value: true } } } };
      expect(
        accountsActions.removeStoredAccountEditSummaryFromState(
          summaries as any,
          { acc1: {} } as any,
          "acc1",
          { spoiler: true },
        ),
      ).toEqual({ accountsEditsSummaries: summaries });
    });

    test("removeStoredAccountEditSummaryFromState handles missing account summary", () => {
      const result = accountsActions.removeStoredAccountEditSummaryFromState(
        {} as any,
        { acc1: { "cid-1": [{ commentCid: "cid-1", spoiler: true, timestamp: 1 }] } } as any,
        "acc1",
        { commentCid: "cid-1" },
      );
      expect(result.accountsEditsSummaries.acc1["cid-1"].spoiler.value).toBe(true);
    });

    test("removeStoredAccountEditSummaryFromState recalculates summary after removing one edit", () => {
      const result = accountsActions.removeStoredAccountEditSummaryFromState(
        { acc1: { "cid-1": { spoiler: { timestamp: 2, value: false } } } } as any,
        {
          acc1: {
            "cid-1": [
              { commentCid: "cid-1", spoiler: true, timestamp: 1, clientId: "older" },
              { commentCid: "cid-1", spoiler: false, timestamp: 2, clientId: "newer" },
            ],
          },
        } as any,
        "acc1",
        { commentCid: "cid-1", spoiler: false, timestamp: 2, clientId: "newer" },
      );
      expect(result.accountsEditsSummaries.acc1["cid-1"].spoiler.value).toBe(true);
    });
  });

  describe("edit helper branches", () => {
    test("maybeUpdateAccountComment handles missing account bucket", () => {
      const result = accountsActions.maybeUpdateAccountComment({}, "acc1", 0, () => {});
      expect(result).toEqual({});
    });

    test("doesStoredAccountEditMatch falls back to deep equality without clientId", () => {
      const nextState = accountsActions.removeStoredAccountEditFromState(
        { acc1: { "cid-1": [{ commentCid: "cid-1", spoiler: true, timestamp: 1 }] } } as any,
        "acc1",
        { commentCid: "cid-1", spoiler: true, timestamp: 1 },
      );
      expect(nextState.accountsEdits.acc1["cid-1"]).toBeUndefined();
    });

    test("addStoredAccountEditToState initializes missing account edit buckets", () => {
      const nextState = accountsActions.addStoredAccountEditToState({} as any, "acc1", {
        commentCid: "cid-1",
        spoiler: true,
      });
      expect(nextState.accountsEdits.acc1["cid-1"][0].spoiler).toBe(true);
    });

    test("addStoredAccountEditToState uses community edit targets when commentCid is missing", () => {
      const nextState = accountsActions.addStoredAccountEditToState({} as any, "acc1", {
        communityAddress: "community.bso",
        title: "updated",
      });
      expect(nextState.accountsEdits.acc1["community.bso"][0].title).toBe("updated");
    });

    test("removeStoredAccountEditFromState handles missing account and comment buckets", () => {
      const nextState = accountsActions.removeStoredAccountEditFromState({} as any, "acc1", {
        commentCid: "cid-1",
      });
      expect(nextState.accountsEdits.acc1).toEqual({});
    });

    test("hasTerminalChallengeVerificationError accepts array challengeErrors", () => {
      expect(
        accountsActions.hasTerminalChallengeVerificationError({
          challengeSuccess: false,
          challengeErrors: ["boom"],
        }),
      ).toBe(true);
    });
  });

  describe("publication wordfilters", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    beforeEach(() => {
      communitiesStore.setState({
        communities: {
          "sub.bso": {
            address: "sub.bso",
            updatedAt: 1,
            challenges: [
              {
                publicOptions: {
                  "wordfilter/v1/rules": JSON.stringify([{ src: "plebbit", dst: "bitcoin" }]),
                },
              },
            ],
          },
        },
      } as any);
    });

    test("publishComment signs and stores the filtered publication", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const createComment = vi.spyOn(account.pkc, "createComment");

      await accountsActions.publishComment({
        communityAddress: "sub.bso",
        title: "A PLEBBIT post",
        content: "plebbit content",
        onChallenge: (_challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(createComment).toHaveBeenCalledWith(
        expect.objectContaining({ title: "A bitcoin post", content: "bitcoin content" }),
      );
      const accountId = accountsStore.getState().activeAccountId!;
      expect(accountsStore.getState().accountsComments[accountId]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ title: "A bitcoin post", content: "bitcoin content" }),
        ]),
      );
    });

    test("publishCommentEdit signs and stores the filtered edit", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const createCommentEdit = vi.spyOn(account.pkc, "createCommentEdit");

      await accountsActions.publishCommentEdit({
        communityAddress: "sub.bso",
        commentCid: "comment cid",
        content: "edit PLEBBIT",
        onChallenge: (_challenge: any, edit: any) => edit.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      expect(createCommentEdit).toHaveBeenCalledWith(
        expect.objectContaining({ content: "edit bitcoin" }),
      );
      const accountId = accountsStore.getState().activeAccountId!;
      expect(accountsStore.getState().accountsEdits[accountId]["comment cid"]).toEqual(
        expect.arrayContaining([expect.objectContaining({ content: "edit bitcoin" })]),
      );
    });

    test("uses an immediately available remote challenge config and stops the community", async () => {
      communitiesStore.setState({ communities: {} });
      const account = Object.values(accountsStore.getState().accounts)[0];
      const stop = vi.fn();
      vi.spyOn(account.pkc, "createCommunity").mockResolvedValue({
        address: "remote.bso",
        updatedAt: 1,
        challenges: [
          {
            publicOptions: {
              "wordfilter/v1/rules": JSON.stringify([{ src: "plebbit", dst: "bitcoin" }]),
            },
          },
        ],
        stop,
      });
      const createComment = vi.spyOn(account.pkc, "createComment");

      await accountsActions.publishComment({
        communityAddress: "remote.bso",
        content: "remote plebbit",
        onChallenge: (_challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      expect(createComment).toHaveBeenCalledWith(
        expect.objectContaining({ content: "remote bitcoin" }),
      );
      expect(stop).toHaveBeenCalledOnce();
    });

    test("uses challenge config populated by a resolved update without an event", async () => {
      communitiesStore.setState({ communities: {} });
      const account = Object.values(accountsStore.getState().accounts)[0];
      const remoteCommunity = new BaseCommunity({ address: "resolved.bso" }) as any;
      remoteCommunity.update = vi.fn().mockImplementation(async () => {
        remoteCommunity.updatedAt = 1;
        remoteCommunity.challenges = [
          {
            publicOptions: {
              "wordfilter/v1/rules": JSON.stringify([{ src: "plebbit", dst: "bitcoin" }]),
            },
          },
        ];
      });
      remoteCommunity.stop = vi.fn();
      vi.spyOn(account.pkc, "createCommunity").mockResolvedValue(remoteCommunity);
      const createComment = vi.spyOn(account.pkc, "createComment");

      await accountsActions.publishComment({
        communityAddress: "resolved.bso",
        content: "resolved plebbit",
        onChallenge: (_challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      expect(createComment).toHaveBeenCalledWith(
        expect.objectContaining({ content: "resolved bitcoin" }),
      );
      expect(remoteCommunity.stop).toHaveBeenCalledOnce();
    });

    test("ignores retriable community errors while loading challenge config", async () => {
      communitiesStore.setState({ communities: {} });
      const account = Object.values(accountsStore.getState().accounts)[0];
      const remoteCommunity = new BaseCommunity({ address: "flaky.bso" }) as any;
      remoteCommunity.update = vi.fn().mockImplementation(async () => {
        const retriableError = new Error("gateway fetch failed") as Error & { details?: any };
        retriableError.details = { retriableError: true };
        remoteCommunity.emit("error", retriableError);
        remoteCommunity.updatedAt = 1;
        remoteCommunity.challenges = [
          {
            publicOptions: {
              "wordfilter/v1/rules": JSON.stringify([{ src: "plebbit", dst: "bitcoin" }]),
            },
          },
        ];
        remoteCommunity.emit("update", remoteCommunity);
      });
      remoteCommunity.stop = vi.fn();
      vi.spyOn(account.pkc, "createCommunity").mockResolvedValue(remoteCommunity);
      const createComment = vi.spyOn(account.pkc, "createComment");

      await accountsActions.publishComment({
        communityAddress: "flaky.bso",
        content: "flaky plebbit",
        onChallenge: (_challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      expect(createComment).toHaveBeenCalledWith(
        expect.objectContaining({ content: "flaky bitcoin" }),
      );
      expect(remoteCommunity.stop).toHaveBeenCalledOnce();
    });

    test("publishVote signs the filtered author displayName", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const createVote = vi.spyOn(account.pkc, "createVote");

      await accountsActions.publishVote({
        communityAddress: "sub.bso",
        commentCid: "vote cid",
        vote: 1,
        author: { ...account.author, displayName: "plebbit hero" },
        onChallenge: (_challenge: any, vote: any) => vote.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      } as any);

      expect(createVote).toHaveBeenCalledWith(
        expect.objectContaining({
          author: expect.objectContaining({ displayName: "bitcoin hero" }),
        }),
      );
    });

    test("publishCommentModeration filters the reason when the community configures the path", async () => {
      communitiesStore.setState({
        communities: {
          "sub.bso": {
            address: "sub.bso",
            updatedAt: 1,
            challenges: [
              {
                publicOptions: {
                  "wordfilter/v1/rules": JSON.stringify([{ src: "plebbit", dst: "bitcoin" }]),
                  "wordfilter/v1/fieldNames": JSON.stringify([
                    "commentModeration.commentModeration.reason",
                  ]),
                },
              },
            ],
          },
        },
      } as any);
      const account = Object.values(accountsStore.getState().accounts)[0];
      const createCommentModeration = vi.spyOn(account.pkc, "createCommentModeration");

      await accountsActions.publishCommentModeration({
        communityAddress: "sub.bso",
        commentCid: "moderated cid",
        commentModeration: { removed: true, reason: "plebbit spam" },
        onChallenge: (_challenge: any, moderation: any) =>
          moderation.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      } as any);

      expect(createCommentModeration).toHaveBeenCalledWith(
        expect.objectContaining({
          commentModeration: expect.objectContaining({ removed: true, reason: "bitcoin spam" }),
        }),
      );
    });

    test("publishCommunityEdit filters configured title and description paths", async () => {
      communitiesStore.setState({
        communities: {
          "sub.bso": {
            address: "sub.bso",
            updatedAt: 1,
            challenges: [
              {
                publicOptions: {
                  "wordfilter/v1/rules": JSON.stringify([{ src: "plebbit", dst: "bitcoin" }]),
                  "wordfilter/v1/fieldNames": JSON.stringify([
                    "communityEdit.communityEdit.title",
                    "communityEdit.communityEdit.description",
                  ]),
                },
              },
            ],
          },
        },
      } as any);

      await accountsActions.publishCommunityEdit("sub.bso", {
        title: "plebbit board",
        description: "all about plebbit",
        onChallenge: (_challenge: any, edit: any) => edit.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      } as any);

      const accountId = accountsStore.getState().activeAccountId!;
      const storedEdits = accountsStore.getState().accountsEdits[accountId]["sub.bso"];
      expect(storedEdits).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            communityEdit: expect.objectContaining({
              title: "bitcoin board",
              description: "all about bitcoin",
            }),
          }),
        ]),
      );
    });

    test("stops a remote community when loading its challenge config fails", async () => {
      communitiesStore.setState({ communities: {} });
      const account = Object.values(accountsStore.getState().accounts)[0];
      const remoteCommunity = new BaseCommunity({ address: "unavailable.bso" }) as any;
      remoteCommunity.update = vi.fn().mockRejectedValue(new Error("config unavailable"));
      remoteCommunity.stop = vi.fn();
      vi.spyOn(account.pkc, "createCommunity").mockResolvedValue(remoteCommunity);

      await expect(
        accountsActions.publishComment({
          communityAddress: "unavailable.bso",
          content: "plebbit",
          onChallenge: () => {},
          onChallengeVerification: () => {},
        }),
      ).rejects.toThrow("config unavailable");
      expect(remoteCommunity.stop).toHaveBeenCalledOnce();
    });

    test("times out when remote challenge config never loads", async () => {
      vi.useFakeTimers();
      try {
        communitiesStore.setState({ communities: {} });
        const account = Object.values(accountsStore.getState().accounts)[0];
        const remoteCommunity = new BaseCommunity({ address: "timeout.bso" }) as any;
        remoteCommunity.update = vi.fn().mockResolvedValue(undefined);
        remoteCommunity.stop = vi.fn();
        vi.spyOn(account.pkc, "createCommunity").mockResolvedValue(remoteCommunity);

        const publication = accountsActions.publishComment({
          communityAddress: "timeout.bso",
          content: "plebbit",
          onChallenge: () => {},
          onChallengeVerification: () => {},
        });
        const rejection = expect(publication).rejects.toThrow(
          "timed out loading challenge settings for community 'timeout.bso'",
        );

        await vi.advanceTimersByTimeAsync(30_000);
        await rejection;
        expect(remoteCommunity.stop).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    });

    test("leaves invalid publications for the existing validator", async () => {
      await expect(accountsActions.publishComment({ content: "plebbit" } as any)).rejects.toThrow();
    });

    test("publishComment filters the author displayName through the defaults", async () => {
      communitiesStore.setState({
        communities: {
          "sub.bso": {
            address: "sub.bso",
            updatedAt: 1,
            challenges: [
              {
                publicOptions: {
                  "wordfilter/v1/rules": JSON.stringify([{ src: "forbidden", dst: "allowed" }]),
                },
              },
            ],
          },
        },
      } as any);
      const account = Object.values(accountsStore.getState().accounts)[0];
      const createComment = vi.spyOn(account.pkc, "createComment");
      createComment.mockClear();

      await accountsActions.publishComment({
        communityAddress: "sub.bso",
        content: "forbidden",
        author: { ...account.author, displayName: "forbidden fan" },
        onChallenge: (_challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      } as any);

      expect(createComment).toHaveBeenCalledWith(
        expect.objectContaining({
          author: expect.objectContaining({ displayName: "allowed fan" }),
        }),
      );
    });

    test("publishComment signs and stores configured flair text and leaves other fields alone", async () => {
      communitiesStore.setState({
        communities: {
          "sub.bso": {
            address: "sub.bso",
            updatedAt: 1,
            challenges: [
              {
                publicOptions: {
                  "wordfilter/v1/rules": JSON.stringify([{ src: "forbidden", dst: "allowed" }]),
                  "wordfilter/v1/fieldNames": JSON.stringify([
                    "comment.title",
                    "comment.flairs.0.text",
                  ]),
                },
              },
            ],
          },
        },
      } as any);
      const account = Object.values(accountsStore.getState().accounts)[0];
      const createComment = vi.spyOn(account.pkc, "createComment");
      createComment.mockClear();

      const pending = await accountsActions.publishComment({
        communityAddress: "sub.bso",
        title: "forbidden title",
        content: "forbidden content",
        flairs: [{ text: "forbidden flair" }],
        onChallenge: (_challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      const filtered = {
        title: "allowed title",
        content: "forbidden content",
        flairs: [{ text: "allowed flair" }],
      };
      expect(createComment).toHaveBeenCalledWith(expect.objectContaining(filtered));
      expect(pending).toMatchObject(filtered);
    });

    test.each([
      ["comment.link", "old", "new", "https://new.example/post", undefined],
      ["comment.linkHtmlTagName", "img", "video", "https://old.example/post", "video"],
    ])(
      "publishComment respects %s when preparing link metadata",
      async (field, src, dst, link, tag) => {
        const account = Object.values(accountsStore.getState().accounts)[0];
        const createComment = vi.spyOn(account.pkc, "createComment");
        const dimensions = vi
          .spyOn(await import("./utils"), "fetchCommentLinkDimensions")
          .mockResolvedValue({ linkHtmlTagName: "img" });
        const community = communitiesStore.getState().communities["sub.bso"];
        communitiesStore.setState({
          communities: {
            "sub.bso": {
              ...community,
              challenges: [
                {
                  publicOptions: {
                    "wordfilter/v1/rules": JSON.stringify([{ src, dst }]),
                    "wordfilter/v1/fieldNames": JSON.stringify([field]),
                  },
                },
              ],
            },
          },
        } as any);
        const verified = vi.fn();
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          link: "https://old.example/post",
          onChallenge: (_challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: verified,
        });
        await vi.waitFor(() => expect(verified).toHaveBeenCalled());
        if (field === "comment.link") expect(dimensions).not.toHaveBeenCalled();
        // After verification the store may create a separate instance for loading the CID.
        const signed = createComment.mock.calls.findLast(([options]) => options?.signer)![0];
        expect(signed.link).toBe(link);
        expect(signed.linkHtmlTagName).toBe(tag);
        expect(verified.mock.calls[0][1].link).toBe(link);
      },
    );

    test("publishComment merges multiple wordfilter challenges through the publish path", async () => {
      communitiesStore.setState({
        communities: {
          "sub.bso": {
            address: "sub.bso",
            updatedAt: 1,
            challenges: [
              {
                publicOptions: {
                  "wordfilter/v1/rules": JSON.stringify([{ src: "a", dst: "b" }]),
                },
              },
              {
                publicOptions: {
                  "wordfilter/v1/rules": JSON.stringify([{ src: "b", dst: "c" }]),
                },
              },
            ],
          },
        },
      } as any);
      const account = Object.values(accountsStore.getState().accounts)[0];
      const createComment = vi.spyOn(account.pkc, "createComment");
      createComment.mockClear();

      await accountsActions.publishComment({
        communityAddress: "sub.bso",
        content: "a",
        onChallenge: (_challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      expect(createComment).toHaveBeenCalledWith(expect.objectContaining({ content: "c" }));
    });

    test("publishComment ignores unparseable wordfilter rules and publishes unfiltered", async () => {
      communitiesStore.setState({
        communities: {
          "sub.bso": {
            address: "sub.bso",
            updatedAt: 1,
            challenges: [
              {
                publicOptions: {
                  "wordfilter/v1/rules": "{",
                },
              },
            ],
          },
        },
      } as any);
      const account = Object.values(accountsStore.getState().accounts)[0];
      const createComment = vi.spyOn(account.pkc, "createComment");
      createComment.mockClear();

      await accountsActions.publishComment({
        communityAddress: "sub.bso",
        content: "forbidden",
        onChallenge: (_challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      expect(createComment).toHaveBeenCalledWith(expect.objectContaining({ content: "forbidden" }));
    });

    test("a did-not-stabilise rule set rejects the publish and stores no pending comment", async () => {
      communitiesStore.setState({
        communities: {
          "sub.bso": {
            address: "sub.bso",
            updatedAt: 1,
            challenges: [
              {
                publicOptions: {
                  // removes one b per pass, so 40 b's need more than the contract's 32 passes
                  "wordfilter/v1/rules": JSON.stringify([{ src: "ab", dst: "a" }]),
                },
              },
            ],
          },
        },
      } as any);

      const accountId = accountsStore.getState().activeAccountId!;
      const accountCommentsBefore = accountsStore.getState().accountsComments[accountId] || [];

      await expect(
        accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "a" + "b".repeat(40),
          onChallenge: () => {},
          onChallengeVerification: () => {},
        }),
      ).rejects.toThrow("wordfilter rules did not stabilise");

      const accountComments = accountsStore.getState().accountsComments[accountId] || [];
      expect(accountComments.length).toBe(accountCommentsBefore.length);
    });

    test("uses the store community without creating a temporary one", async () => {
      communitiesStore.setState({
        communities: {
          "sub.bso": {
            address: "sub.bso",
            updatedAt: 1,
            challenges: [
              {
                publicOptions: {
                  "wordfilter/v1/rules": JSON.stringify([{ src: "forbidden", dst: "allowed" }]),
                },
              },
            ],
          },
        },
      } as any);
      const account = Object.values(accountsStore.getState().accounts)[0];
      const createCommunity = vi.spyOn(account.pkc, "createCommunity");
      createCommunity.mockClear();
      const createComment = vi.spyOn(account.pkc, "createComment");
      createComment.mockClear();

      await accountsActions.publishComment({
        communityAddress: "sub.bso",
        content: "forbidden",
        onChallenge: (_challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      expect(createComment).toHaveBeenCalledWith(expect.objectContaining({ content: "allowed" }));
      expect(createCommunity).not.toHaveBeenCalled();
    });

    test("publishCommentEdit filters displayName but respects a fieldNames subset excluding content", async () => {
      communitiesStore.setState({
        communities: {
          "sub.bso": {
            address: "sub.bso",
            updatedAt: 1,
            challenges: [
              {
                publicOptions: {
                  "wordfilter/v1/rules": JSON.stringify([{ src: "forbidden", dst: "allowed" }]),
                  "wordfilter/v1/fieldNames": JSON.stringify(["commentEdit.author.displayName"]),
                },
              },
            ],
          },
        },
      } as any);
      const account = Object.values(accountsStore.getState().accounts)[0];
      const createCommentEdit = vi.spyOn(account.pkc, "createCommentEdit");
      createCommentEdit.mockClear();

      await accountsActions.publishCommentEdit({
        communityAddress: "sub.bso",
        commentCid: "edit cid",
        content: "forbidden content",
        author: { ...account.author, displayName: "forbidden mod" },
        onChallenge: (_ch: any, e: any) => e.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      } as any);

      expect(createCommentEdit).toHaveBeenCalledWith(
        expect.objectContaining({
          content: "forbidden content",
          author: expect.objectContaining({ displayName: "allowed mod" }),
        }),
      );
    });
  });

  describe("publish author defaults", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("a name lookup cannot restore revoked roles or overwrite another account's subscription", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      await accountsActions.createAccount("Subscriber");
      const name = "moderator.bso";
      const address = "board.bso";
      communitiesStore.setState({
        communities: { [address]: { address, roles: { [name]: { role: "moderator" } } } },
      });
      const lookup = vi.spyOn(account.pkc, "resolveAuthorName").mockImplementationOnce(async () => {
        await accountsActions.subscribe(address, "Subscriber");
        communitiesStore.setState({ communities: { [address]: { address, roles: {} } } });
        return { resolvedAuthorName: account.author.publicKey };
      });
      try {
        await accountsActions.setAccount({ ...account, author: { ...account.author, name } });
        const { accounts, accountNamesToAccountIds } = accountsStore.getState();
        expect(lookup).toHaveBeenCalledTimes(1);
        expect(accounts[accountNamesToAccountIds.Subscriber].subscriptions).toContain(address);
        expect(accounts[account.id].communities[address]).toBeUndefined();
        expect(
          (await accountsDatabase.getAccount(account.id)).communities[address],
        ).toBeUndefined();
      } finally {
        lookup.mockRestore();
      }
    });

    test("an explicit name clear overrides a copied address when publishing", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      await accountsActions.setAccount({
        ...account,
        author: { ...account.author, name: "copied.bso" },
      });
      const named = accountsStore.getState().accounts[account.id];
      const create = vi.spyOn(named.pkc, "createComment");
      try {
        const pending = await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "unsigned name",
          author: { ...named.author, name: undefined },
          onChallenge: () => {},
          onChallengeVerification: () => {},
        });
        expect(create.mock.calls[0][0].author).not.toHaveProperty("name");
        expect(pending.author.name).toBeUndefined();
        await accountsActions.deleteComment(pending.index);
      } finally {
        create.mockRestore();
      }
    });

    test("persists signer identity through current and legacy name edits and publishes only the signed name", async () => {
      const active = () => Object.values(accountsStore.getState().accounts)[0];
      const setAuthor = (author: any) => accountsActions.setAccount({ ...active(), author });
      const key = active().signer.address;
      await setAuthor({ ...active().author, name: "first.bso" });
      await setAuthor({ ...active().author, address: "renamed.bso" });
      expect(active().author).toMatchObject({
        name: "renamed.bso",
        publicKey: key,
        address: "renamed.bso",
      });
      const exported = JSON.parse(await accountsActions.exportAccount());
      expect(exported.account.author).toMatchObject({ publicKey: key, name: "renamed.bso" });
      const create = vi.spyOn(active().pkc, "createComment");
      const pending = await accountsActions.publishComment({
        communityAddress: "sub.bso",
        content: "named post",
        onChallenge: () => {},
        onChallengeVerification: () => {},
      });
      expect(create.mock.calls[0][0].author).toMatchObject({ name: "renamed.bso" });
      expect(create.mock.calls[0][0].author).not.toHaveProperty("address");
      expect(create.mock.calls[0][0].author).not.toHaveProperty("publicKey");
      expect(pending.author).toMatchObject({ name: "renamed.bso", publicKey: key });
      await accountsActions.deleteComment(pending.index);
      await setAuthor({ ...active().author, name: undefined });
      expect(active().author.address).toBe(key);
      expect(active().author.name).toBeUndefined();
    });

    test("imports the legacy display domain and keeps its signer identity in the next backup", async () => {
      const old = withAnotherSigningKey(JSON.parse(await accountsActions.exportAccount()));
      old.account.version = 6;
      old.account.author = { address: "imported.bso" };
      const imported = await accountsActions.importAccount(JSON.stringify(old));
      const author = {
        publicKey: old.account.signer.address,
        name: "imported.bso",
        address: "imported.bso",
      };
      expect(imported.author).toMatchObject(author);
      expect(
        JSON.parse(await accountsActions.exportAccount(imported.name)).account.author,
      ).toMatchObject(author);
    });

    test("publishComment preserves account identity when overriding only displayName", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const createComment = vi.spyOn(account.pkc, "createComment");
      accountsStore.setState(({ accountsComments }) => ({
        accountsComments: {
          ...accountsComments,
          [account.id]: [
            {
              cid: "previous-comment-cid",
              author: { address: account.author.address },
            } as any,
          ],
        },
      }));

      await accountsActions.publishComment({
        communityAddress: "sub.bso",
        content: "partial author override",
        author: { displayName: "5chan Dev" },
        onChallenge: (_challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      expect(createComment).toHaveBeenCalledWith(
        expect.objectContaining({
          author: expect.objectContaining({
            displayName: "5chan Dev",
            previousCommentCid: "previous-comment-cid",
          }),
        }),
      );
    });

    describe("account wallets and another signer", () => {
      // the account's proofs name the account's signing key, which pkc-js 0.0.155 and later
      // check against the key that signs the publication
      const ethWallet = {
        address: "0x5050A4F4b3f9338C3472dcC01A87C76A144b3c9c",
        timestamp: 1790000000,
        signature: { signature: "0xsigned", type: "eip191" },
      };
      const otherSigner = { privateKey: "other private key", address: "other signer address" };
      const getAccountWithWallet = () => {
        const account = Object.values(accountsStore.getState().accounts)[0];
        const accountWithWallet = {
          ...account,
          author: { ...account.author, wallets: { eth: ethWallet } },
        };
        accountsStore.setState(({ accounts }) => ({
          accounts: { ...accounts, [account.id]: accountWithWallet },
        }));
        return accountWithWallet;
      };
      const publishCommentWith = (options: any) =>
        accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "signer test",
          onChallenge: () => {},
          onChallengeVerification: () => {},
          ...options,
        });

      test("publishComment signed by another signer doesn't carry the account's wallets", async () => {
        const account = getAccountWithWallet();
        const createComment = vi.spyOn(account.pkc, "createComment");
        await publishCommentWith({
          signer: otherSigner,
          author: { displayName: "anon", address: otherSigner.address },
        });

        const publishedAuthor = createComment.mock.calls[0][0].author;
        expect(publishedAuthor).toMatchObject({
          displayName: "anon",
        });
        expect(publishedAuthor).not.toHaveProperty("wallets");
        // the account itself keeps them
        expect(accountsStore.getState().accounts[account.id].author.wallets).toEqual({
          eth: ethWallet,
        });
      });

      test("publishComment keeps the account's wallets for the account signer and passed wallets for another", async () => {
        const account = getAccountWithWallet();
        const createComment = vi.spyOn(account.pkc, "createComment");
        await publishCommentWith({ signer: account.signer, author: { displayName: "me" } });
        expect(createComment.mock.lastCall![0].author.wallets).toEqual({ eth: ethWallet });

        const otherWallets = { eth: { ...ethWallet, timestamp: 1790000001 } };
        await publishCommentWith({
          signer: otherSigner,
          author: { address: otherSigner.address, wallets: otherWallets },
        });
        expect(createComment.mock.lastCall![0].author.wallets).toEqual(otherWallets);
      });

      test.each([
        {
          name: "publishVote",
          createMethod: "createVote",
          publish: (options: any) =>
            accountsActions.publishVote({ commentCid: "signer vote cid", vote: 1, ...options }),
        },
        {
          name: "publishCommentEdit",
          createMethod: "createCommentEdit",
          publish: (options: any) =>
            accountsActions.publishCommentEdit({
              commentCid: "signer edit cid",
              spoiler: true,
              ...options,
            }),
        },
        {
          name: "publishCommentModeration",
          createMethod: "createCommentModeration",
          publish: (options: any) =>
            accountsActions.publishCommentModeration({
              commentCid: "signer moderation cid",
              commentModeration: { locked: true },
              ...options,
            }),
        },
      ])(
        "$name signed by another signer doesn't carry the account's wallets",
        async ({ createMethod, publish }) => {
          const account: any = getAccountWithWallet();
          const create = vi.spyOn(account.pkc, createMethod);
          const options = {
            communityAddress: "sub.bso",
            onChallenge: () => {},
            onChallengeVerification: () => {},
          };
          await publish(options);
          expect(create.mock.lastCall![0].author.wallets).toEqual({ eth: ethWallet });

          await publish({ ...options, signer: otherSigner });
          expect(create.mock.lastCall![0].author).not.toHaveProperty("wallets");
          expect(create.mock.lastCall![0].author).not.toHaveProperty("address");
        },
      );
    });

    describe("pending reply postCid", () => {
      const publishReply = async (options: any) => {
        const account = Object.values(accountsStore.getState().accounts)[0];
        const createComment = vi.spyOn(account.pkc, "createComment");
        const { index } = await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "reply",
          onChallenge: () => {},
          onChallengeVerification: () => {},
          ...options,
        });
        const pendingComment = accountsStore.getState().accountsComments[account.id][index];
        const storedComment = (await accountsDatabase.getAccountComments(account.id))[index];
        await accountsActions.deleteComment(index);
        return { pendingComment, storedComment, createComment };
      };

      test("a direct reply to a post gets the post cid", async () => {
        commentsStore.setState(({ comments }: any) => ({
          comments: { ...comments, "post cid": { cid: "post cid", depth: 0 } },
        }));
        const { pendingComment, storedComment, createComment } = await publishReply({
          parentCid: "post cid",
        });
        expect(pendingComment.cid).toBeUndefined();
        expect(pendingComment.postCid).toBe("post cid");
        expect(pendingComment.depth).toBe(1);
        expect(storedComment.postCid).toBe("post cid");
        // the derived value is local metadata only, the publication is what the caller passed
        expect(createComment.mock.calls[0][0].postCid).toBeUndefined();
      });

      test("a nested reply gets its parent's postCid", async () => {
        commentsStore.setState(({ comments }: any) => ({
          comments: {
            ...comments,
            "reply cid": { cid: "reply cid", depth: 1, postCid: "post cid" },
          },
        }));
        const { pendingComment, storedComment } = await publishReply({ parentCid: "reply cid" });
        expect(pendingComment.postCid).toBe("post cid");
        expect(pendingComment.depth).toBe(2);
        expect(storedComment.postCid).toBe("post cid");
      });

      test("a reply to the account's own comment that only the accounts store has gets its post cid", async () => {
        const account = Object.values(accountsStore.getState().accounts)[0];
        const setOwnComments = (ownComments: any[]) =>
          accountsStore.setState(({ accountsComments }) => ({
            accountsComments: { ...accountsComments, [account.id]: ownComments },
            commentCidsToAccountsComments: Object.fromEntries(
              ownComments.map((comment, accountCommentIndex) => [
                comment.cid,
                { accountId: account.id, accountCommentIndex },
              ]),
            ),
          }));
        const ownPost = { cid: "own post cid", depth: 0, index: 0, accountId: account.id };
        const ownReply = {
          cid: "own reply cid",
          depth: 1,
          postCid: "post cid",
          index: 1,
          accountId: account.id,
        };
        setOwnComments([ownPost, ownReply]);
        const publishOwnReply = async (parentCid: string) => {
          const { index } = await accountsActions.publishComment({
            communityAddress: "sub.bso",
            content: "reply",
            parentCid,
            onChallenge: () => {},
            onChallengeVerification: () => {},
          });
          return accountsStore.getState().accountsComments[account.id][index].postCid;
        };
        expect(await publishOwnReply("own post cid")).toBe("own post cid");
        expect(await publishOwnReply("own reply cid")).toBe("post cid");
      });

      test("a caller-supplied postCid is never overwritten", async () => {
        commentsStore.setState(({ comments }: any) => ({
          comments: {
            ...comments,
            "reply cid": { cid: "reply cid", depth: 1, postCid: "post cid" },
          },
        }));
        const { pendingComment, createComment } = await publishReply({
          parentCid: "reply cid",
          postCid: "caller post cid",
        });
        expect(pendingComment.postCid).toBe("caller post cid");
        expect(createComment.mock.calls[0][0].postCid).toBe("caller post cid");
      });

      test("stays undefined when the parent is not in any cache", async () => {
        const { pendingComment, storedComment } = await publishReply({
          parentCid: "unknown parent cid",
        });
        expect(pendingComment.postCid).toBeUndefined();
        expect("postCid" in storedComment).toBe(false);
      });
    });

    test("publishComment does not inherit the account comment chain for another author address", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const createComment = vi.spyOn(account.pkc, "createComment");
      accountsStore.setState(({ accountsComments }) => ({
        accountsComments: {
          ...accountsComments,
          [account.id]: [
            {
              cid: "previous-comment-cid",
              author: { address: account.author.address },
            } as any,
          ],
        },
      }));

      await accountsActions.publishComment({
        communityAddress: "sub.bso",
        content: "different author address",
        author: { address: "alternate-author.bso" },
        onChallenge: (_challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      const publishedAuthor = createComment.mock.calls[0][0].author;
      expect(publishedAuthor).toMatchObject({ name: "alternate-author.bso" });
      expect(publishedAuthor).not.toHaveProperty("address");
      expect(publishedAuthor).not.toHaveProperty("previousCommentCid");
    });

    const setStoredAccountComments = (getStoredComments: (account: any) => any[]) => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      accountsStore.setState(({ accountsComments }) => ({
        accountsComments: { ...accountsComments, [account.id]: getStoredComments(account) },
      }));
      return account;
    };
    const publishNextComment = (author?: any) =>
      accountsActions.publishComment({
        communityAddress: "sub.bso",
        content: "next comment",
        ...(author && { author }),
        onChallenge: (_challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });
    const publishWithStoredAccountComments = async (
      getStoredComments: (account: any) => any[],
      {
        // the immutable author address in the CommentIpfs of a stored comment cid
        getCidAuthorAddress = (account: any) => account.author.address,
        author,
      }: { getCidAuthorAddress?: (account: any) => string; author?: any } = {},
    ) => {
      const account = setStoredAccountComments(getStoredComments);
      const createComment = vi.spyOn(account.pkc, "createComment");
      const getComment = vi
        .spyOn(account.pkc, "getComment")
        .mockImplementation(
          async () => ({ author: { publicKey: getCidAuthorAddress(account) } }) as any,
        );

      await publishNextComment(author);

      return { publishedAuthor: createComment.mock.calls[0][0].author, getComment };
    };
    const communityAuthor = { community: { postScore: 0, replyScore: 0 } };

    test("publishComment links a stored comment whose author address hooks <= 0.1.51 dropped once its cid author is the account", async () => {
      const { publishedAuthor, getComment } = await publishWithStoredAccountComments((account) => [
        { cid: "fresh-comment-cid", author: { address: account.author.address } },
        // hooks <= 0.1.51 replaced the stored author with the challenge commentUpdate author
        { cid: "legacy-comment-cid", author: communityAuthor },
      ]);

      expect(getComment).toHaveBeenCalledWith(
        expect.objectContaining({ cid: "legacy-comment-cid" }),
      );
      expect(publishedAuthor.previousCommentCid).toBe("legacy-comment-cid");
    });

    test("publishComment does not link a legacy stored comment published under an alternate author", async () => {
      const { publishedAuthor } = await publishWithStoredAccountComments(
        (account) => [
          { cid: "fresh-comment-cid", author: { address: account.author.address } },
          { cid: "legacy-comment-cid", author: communityAuthor },
        ],
        { getCidAuthorAddress: () => "alternate-author.bso" },
      );

      // falls back to the newest stored comment that kept the account author address
      expect(publishedAuthor.previousCommentCid).toBe("fresh-comment-cid");
    });

    test("publishComment does not link a legacy stored comment whose cid author fails to load", async () => {
      const { publishedAuthor } = await publishWithStoredAccountComments(
        (account) => [
          { cid: "older-legacy-comment-cid", author: communityAuthor },
          { cid: "fresh-comment-cid", author: { address: account.author.address } },
          { cid: "legacy-comment-cid", author: communityAuthor },
        ],
        {
          getCidAuthorAddress: () => {
            throw Error("failed loading comment ipfs");
          },
        },
      );

      expect(publishedAuthor.previousCommentCid).toBe("fresh-comment-cid");
    });

    test("publishComment links the newest stored comment by time", async () => {
      const { publishedAuthor } = await publishWithStoredAccountComments((account) => [
        { cid: "newest-comment-cid", author: { address: account.author.address }, timestamp: 200 },
        // merged from a backup of the account after the newer comment
        {
          cid: "merged-older-comment-cid",
          author: { address: account.author.address },
          timestamp: 100,
        },
      ]);

      expect(publishedAuthor.previousCommentCid).toBe("newest-comment-cid");
    });

    test("publishComment stops waiting for a legacy stored comment cid author after the timeout", async () => {
      // keep the clock moving so the pkc mock loading delays still elapse after the jump
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
      try {
        const account = setStoredAccountComments(() => [
          { cid: "legacy-comment-cid", author: communityAuthor },
        ]);
        const createComment = vi.spyOn(account.pkc, "createComment");
        vi.spyOn(account.pkc, "getComment").mockImplementation(
          ({ abortSignal }: any) =>
            new Promise((_resolve, reject) =>
              abortSignal.addEventListener("abort", () => reject(Error("aborted"))),
            ),
        );

        const publishing = publishNextComment();
        await vi.advanceTimersByTimeAsync(10_000);
        await publishing;

        expect(createComment.mock.calls[0][0].author).not.toHaveProperty("previousCommentCid");
      } finally {
        vi.useRealTimers();
      }
    });

    test("publishComment links the latest stored comment published with the account author", async () => {
      const { publishedAuthor, getComment } = await publishWithStoredAccountComments((account) => [
        { cid: "legacy-comment-cid", author: communityAuthor },
        {
          cid: "fresh-comment-cid",
          author: { address: account.author.address, ...communityAuthor },
        },
      ]);

      expect(getComment).not.toHaveBeenCalled();
      expect(publishedAuthor.previousCommentCid).toBe("fresh-comment-cid");
    });

    test("publishComment does not load a legacy stored comment author when publishing under an alternate author", async () => {
      const { publishedAuthor, getComment } = await publishWithStoredAccountComments(
        () => [{ cid: "legacy-comment-cid", author: communityAuthor }],
        { author: { address: "alternate-author.bso" } },
      );

      expect(getComment).not.toHaveBeenCalled();
      expect(publishedAuthor).not.toHaveProperty("previousCommentCid");
    });

    test("publishComment never links a stored pseudonymous comment", async () => {
      const { publishedAuthor, getComment } = await publishWithStoredAccountComments((account) => [
        { cid: "fresh-comment-cid", author: { address: account.author.address } },
        {
          cid: "pseudonymous-comment-cid",
          pseudonymityMode: "per-post",
          author: { address: "12D3KooWCommunityAssignedAliasAddress", ...communityAuthor },
        },
        // hooks <= 0.1.51 also dropped the alias address of pseudonymous comments
        {
          cid: "legacy-pseudonymous-comment-cid",
          pseudonymityMode: "per-author",
          author: communityAuthor,
        },
      ]);

      expect(getComment).not.toHaveBeenCalled();
      expect(publishedAuthor.previousCommentCid).toBe("fresh-comment-cid");
    });

    test("publishComment omits previousCommentCid when only pseudonymous comments are stored", async () => {
      const { publishedAuthor, getComment } = await publishWithStoredAccountComments(() => [
        {
          cid: "legacy-pseudonymous-comment-cid",
          pseudonymityMode: "per-post",
          author: communityAuthor,
        },
      ]);

      expect(getComment).not.toHaveBeenCalled();
      expect(publishedAuthor).not.toHaveProperty("previousCommentCid");
    });
  });

  describe("optional accountName branches", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("exportAccount with accountName uses named account", async () => {
      const rendered = renderHook(() => {
        const { accounts, accountNamesToAccountIds } = accountsStore.getState();
        const { exportAccount, createAccount } = accountsActions;
        return { accounts, accountNamesToAccountIds, exportAccount, createAccount };
      });
      const waitFor = testUtils.createWaitFor(rendered);

      await waitFor(() => Object.keys(rendered.result.current.accounts || {}).length >= 1);
      await act(async () => {
        await rendered.result.current.createAccount();
        await rendered.result.current.createAccount("OtherAccount");
      });

      let exported: any;
      await act(async () => {
        const json = await accountsActions.exportAccount("OtherAccount");
        exported = JSON.parse(json);
      });
      expect(exported?.account?.name).toBe("OtherAccount");
    });

    test("subscribe with accountName uses named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("SubAccount");
      });

      await act(async () => {
        await accountsActions.setActiveAccount("Account dress");
        await accountsActions.subscribe("sub1.bso");
      });
      await act(async () => {
        await accountsActions.setActiveAccount("SubAccount");
        await accountsActions.subscribe("sub2.bso", "SubAccount");
      });

      const { accounts } = accountsStore.getState();
      const subAccount = Object.values(accounts).find((a: any) => a.name === "SubAccount");
      expect(subAccount?.subscriptions).toContain("sub2.bso");
    });

    test("unsubscribe with accountName uses named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("UnsubAccount");
      });

      await act(async () => {
        await accountsActions.subscribe("sub1.bso", "UnsubAccount");
        await accountsActions.unsubscribe("sub1.bso", "UnsubAccount");
      });

      const { accounts } = accountsStore.getState();
      const unsubAccount = Object.values(accounts).find((a: any) => a.name === "UnsubAccount");
      expect(unsubAccount?.subscriptions).not.toContain("sub1.bso");
    });

    test("blockAddress with accountName uses named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("BlockAccount");
      });

      await act(async () => {
        await accountsActions.blockAddress("blocked-addr", "BlockAccount");
      });

      const { accounts } = accountsStore.getState();
      const blockAccount = Object.values(accounts).find((a: any) => a.name === "BlockAccount");
      expect(blockAccount?.blockedAddresses?.["blocked-addr"]).toBe(true);
    });

    test("unblockAddress with accountName uses named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("UnblockAccount");
      });

      await act(async () => {
        await accountsActions.blockAddress("blocked-addr", "UnblockAccount");
        await accountsActions.unblockAddress("blocked-addr", "UnblockAccount");
      });

      const { accounts } = accountsStore.getState();
      const unblockAccount = Object.values(accounts).find((a: any) => a.name === "UnblockAccount");
      expect(unblockAccount?.blockedAddresses?.["blocked-addr"]).toBeUndefined();
    });

    test("blockCid with accountName uses named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("BlockCidAccount");
      });

      await act(async () => {
        await accountsActions.blockCid("blocked-cid", "BlockCidAccount");
      });

      const { accounts } = accountsStore.getState();
      const blockCidAccount = Object.values(accounts).find(
        (a: any) => a.name === "BlockCidAccount",
      );
      expect(blockCidAccount?.blockedCids?.["blocked-cid"]).toBe(true);
    });

    test("unblockCid with accountName uses named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("UnblockCidAccount");
      });

      await act(async () => {
        await accountsActions.blockCid("blocked-cid", "UnblockCidAccount");
        await accountsActions.unblockCid("blocked-cid", "UnblockCidAccount");
      });

      const { accounts } = accountsStore.getState();
      const unblockCidAccount = Object.values(accounts).find(
        (a: any) => a.name === "UnblockCidAccount",
      );
      expect(unblockCidAccount?.blockedCids?.["blocked-cid"]).toBeUndefined();
    });

    test("deleteAccount with accountName deletes named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("ToDelete");
      });

      await act(async () => {
        await accountsActions.deleteAccount("ToDelete");
      });

      const { accountNamesToAccountIds } = accountsStore.getState();
      expect(accountNamesToAccountIds["ToDelete"]).toBeUndefined();
    });

    test("deleteAccount removes comment cid mappings for the deleted account", async () => {
      await act(async () => {
        await accountsActions.createAccount("ToDeleteWithComment");
      });

      await act(async () => {
        await accountsActions.publishComment(
          {
            communityAddress: "sub.bso",
            content: "delete-account-comment",
            onChallenge: (challenge: any, comment: any) =>
              comment.publishChallengeAnswers({ "0": "4" }),
            onChallengeVerification: () => {},
          },
          "ToDeleteWithComment",
        );
      });

      await new Promise((r) => setTimeout(r, 150));
      expect(
        accountsStore.getState().commentCidsToAccountsComments["delete-account-comment cid"],
      ).toBeDefined();

      await act(async () => {
        await accountsActions.deleteAccount("ToDeleteWithComment");
      });

      expect(
        accountsStore.getState().commentCidsToAccountsComments["delete-account-comment cid"],
      ).toBeUndefined();
    });

    test("deleteAccount stops the publications still pending for the deleted account", async () => {
      await act(async () => {
        await accountsActions.createAccount("ToDeleteWhilePublishing");
      });
      const deletedAccountId =
        accountsStore.getState().accountNamesToAccountIds["ToDeleteWhilePublishing"];
      const publications: any[] = [];
      const onChallengeVerification = vi.fn();
      await act(async () => {
        await accountsActions.publishComment(
          {
            communityAddress: "sub.bso",
            content: "pending when its account is deleted",
            onChallenge: (_challenge: any, comment: any) => publications.push(comment),
            onChallengeVerification,
          },
          "ToDeleteWhilePublishing",
        );
        await accountsActions.publishVote(
          {
            communityAddress: "sub.bso",
            commentCid: "vote when its account is deleted",
            vote: 1,
            onChallenge: (_challenge: any, vote: any) => publications.push(vote),
            onChallengeVerification,
          },
          "ToDeleteWhilePublishing",
        );
      });
      await vi.waitFor(() => expect(publications).toHaveLength(2));
      const stops = publications.map((publication) => vi.spyOn(publication, "stop"));
      const addAccountComment = vi.spyOn(accountsDatabase, "addAccountComment");
      const addAccountVote = vi.spyOn(accountsDatabase, "addAccountVote");
      try {
        await act(async () => {
          await accountsActions.deleteAccount("ToDeleteWhilePublishing");
        });
        for (const stop of stops) {
          expect(stop).toHaveBeenCalledOnce();
        }
        expect(accountsStore.getState().accountsCommentsReplies[deletedAccountId]).toBeUndefined();

        // a verification arriving anyway writes nothing for the deleted account
        await act(async () => {
          await Promise.all(
            publications.map((publication) => publication.publishChallengeAnswers({ "0": "4" })),
          );
        });
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(onChallengeVerification).toHaveBeenCalledTimes(2);
        expect(addAccountComment).not.toHaveBeenCalled();
        expect(addAccountVote).not.toHaveBeenCalled();
        expect(accountsStore.getState().accountsComments[deletedAccountId]).toBeUndefined();
        expect(accountsStore.getState().accountsVotes[deletedAccountId]).toBeUndefined();
      } finally {
        for (const spy of [...stops, addAccountComment, addAccountVote]) {
          spy.mockRestore();
        }
      }
    });

    test("deleteAccount stops the publications that start while the account is being deleted", async () => {
      await act(async () => {
        await accountsActions.createAccount("ToDeleteBeforePublishing");
      });
      const deletedAccountId =
        accountsStore.getState().accountNamesToAccountIds["ToDeleteBeforePublishing"];
      const deletedAccount = accountsStore.getState().accounts[deletedAccountId];
      // both publications wait on their wordfilter community load, before anything is saved
      let releaseCommunityLoads!: () => void;
      const communityLoadsBlocked = new Promise<void>(
        (resolve) => (releaseCommunityLoads = resolve),
      );
      const originalCreateCommunity = deletedAccount.pkc.createCommunity.bind(deletedAccount.pkc);
      const createCommunity = vi
        .spyOn(deletedAccount.pkc, "createCommunity")
        .mockImplementation(async (...args: any[]) => {
          await communityLoadsBlocked;
          return originalCreateCommunity(...args);
        });
      // and continue while deleteAccount is still removing the account
      let releaseRemoval!: () => void;
      const removalBlocked = new Promise<void>((resolve) => (releaseRemoval = resolve));
      const originalRemoveAccount = accountsDatabase.removeAccount.bind(accountsDatabase);
      const removeAccount = vi
        .spyOn(accountsDatabase, "removeAccount")
        .mockImplementation(async (...args) => {
          await removalBlocked;
          return originalRemoveAccount(...args);
        });
      const addAccountComment = vi.spyOn(accountsDatabase, "addAccountComment");
      const addAccountVote = vi.spyOn(accountsDatabase, "addAccountVote");
      const onPendingComment = vi.fn();
      const onChallenge = vi.fn();
      try {
        const publishCommentPromise = accountsActions.publishComment(
          {
            communityAddress: "sub.bso",
            content: "started when its account is deleted",
            onPendingComment,
            onChallenge,
            onChallengeVerification: () => {},
          },
          "ToDeleteBeforePublishing",
        );
        const publishVotePromise = accountsActions.publishVote(
          {
            communityAddress: "sub.bso",
            commentCid: "vote started when its account is deleted",
            vote: 1,
            onChallenge,
            onChallengeVerification: () => {},
          },
          "ToDeleteBeforePublishing",
        );
        await vi.waitFor(() => expect(createCommunity).toHaveBeenCalledTimes(2));
        const deleteAccountPromise = accountsActions.deleteAccount("ToDeleteBeforePublishing");
        await vi.waitFor(() => expect(removeAccount).toHaveBeenCalledOnce());

        releaseCommunityLoads();
        await expect(publishCommentPromise).rejects.toThrow(
          `account '${deletedAccountId}' was deleted`,
        );
        await publishVotePromise;
        releaseRemoval();
        await act(async () => {
          await deleteAccountPromise;
        });
        await new Promise((resolve) => setTimeout(resolve, 100));

        expect(onPendingComment).not.toHaveBeenCalled();
        expect(onChallenge).not.toHaveBeenCalled();
        expect(addAccountComment).not.toHaveBeenCalled();
        expect(addAccountVote).not.toHaveBeenCalled();
        expect(accountsStore.getState().accountsComments[deletedAccountId]).toBeUndefined();
        expect(accountsStore.getState().accountsVotes[deletedAccountId]).toBeUndefined();
      } finally {
        releaseCommunityLoads();
        releaseRemoval();
        for (const spy of [createCommunity, removeAccount, addAccountComment, addAccountVote]) {
          spy.mockRestore();
        }
      }
    });

    test("deleteAccount clears the account comments after a pending comment's first save", async () => {
      await act(async () => {
        await accountsActions.createAccount("ToDeleteWhileSaving");
      });
      const deletedAccountId =
        accountsStore.getState().accountNamesToAccountIds["ToDeleteWhileSaving"];
      let markSaveStarted!: () => void;
      const saveStarted = new Promise<void>((resolve) => (markSaveStarted = resolve));
      let releaseSave!: () => void;
      const saveBlocked = new Promise<void>((resolve) => (releaseSave = resolve));
      const originalAddAccountComment = accountsDatabase.addAccountComment.bind(accountsDatabase);
      const addAccountComment = vi
        .spyOn(accountsDatabase, "addAccountComment")
        .mockImplementation(async (...args) => {
          markSaveStarted();
          await saveBlocked;
          return originalAddAccountComment(...args);
        });
      const onChallenge = vi.fn();
      try {
        const publishPromise = accountsActions.publishComment(
          {
            communityAddress: "sub.bso",
            content: "saving when its account is deleted",
            onChallenge,
            onChallengeVerification: () => {},
          },
          "ToDeleteWhileSaving",
        );
        await saveStarted;
        const deleteAccountPromise = accountsActions.deleteAccount("ToDeleteWhileSaving");
        // long enough for the account database to be cleared if deleteAccount did not wait
        await new Promise((resolve) => setTimeout(resolve, 100));
        releaseSave();
        await act(async () => {
          await deleteAccountPromise;
        });
        await publishPromise;
        await new Promise((resolve) => setTimeout(resolve, 100));

        expect(onChallenge).not.toHaveBeenCalled();
        expect(await accountsDatabase.getAccountComments(deletedAccountId)).toEqual([]);
        expect(accountsStore.getState().accountsComments[deletedAccountId]).toBeUndefined();
      } finally {
        releaseSave();
        addAccountComment.mockRestore();
      }
    });

    test("deleteAccount keeps the comments and votes another account saves meanwhile", async () => {
      await act(async () => {
        await accountsActions.createAccount("ToDeleteWhileOtherAccountPublishes");
      });
      const { accountNamesToAccountIds, activeAccountId } = accountsStore.getState();
      const deletedAccountId = accountNamesToAccountIds["ToDeleteWhileOtherAccountPublishes"];
      let releaseRemoval!: () => void;
      const removalBlocked = new Promise<void>((resolve) => (releaseRemoval = resolve));
      const originalRemoveAccount = accountsDatabase.removeAccount.bind(accountsDatabase);
      const removeAccount = vi
        .spyOn(accountsDatabase, "removeAccount")
        .mockImplementation(async (...args) => {
          await removalBlocked;
          return originalRemoveAccount(...args);
        });
      try {
        const deleteAccountPromise = accountsActions.deleteAccount(
          "ToDeleteWhileOtherAccountPublishes",
        );
        await vi.waitFor(() => expect(removeAccount).toHaveBeenCalledOnce());
        await act(async () => {
          await accountsActions.publishComment({
            communityAddress: "sub.bso",
            content: "saved while another account is deleted",
            onChallenge: () => {},
            onChallengeVerification: () => {},
          });
          await accountsActions.publishVote({
            communityAddress: "sub.bso",
            commentCid: "voted while another account is deleted",
            vote: 1,
            onChallenge: () => {},
            onChallengeVerification: () => {},
          });
        });
        releaseRemoval();
        await act(async () => {
          await deleteAccountPromise;
        });

        const state = accountsStore.getState();
        expect(state.accounts[deletedAccountId]).toBeUndefined();
        expect(state.accountsComments[deletedAccountId]).toBeUndefined();
        expect(state.accountsComments[activeAccountId].map((comment) => comment.content)).toEqual([
          "saved while another account is deleted",
        ]);
        expect(
          state.accountsVotes[activeAccountId]["voted while another account is deleted"]?.vote,
        ).toBe(1);
      } finally {
        releaseRemoval();
        removeAccount.mockRestore();
      }
    });

    test("publishComment with accountName uses named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("PublishAccount");
      });

      const opts = {
        communityAddress: "sub.bso",
        content: "from named account",
        onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      };

      await act(async () => {
        await accountsActions.publishComment(opts, "PublishAccount");
      });

      const { accountsComments } = accountsStore.getState();
      const publishAccountId = accountsStore.getState().accountNamesToAccountIds["PublishAccount"];
      const comments = accountsComments[publishAccountId] || [];
      expect(comments.some((c: any) => c.content === "from named account")).toBe(true);
    });

    test("publishComment preserves challenge commentUpdate fields on the account comment", async () => {
      await act(async () => {
        await accountsActions.createAccount();
      });
      const account = Object.values(accountsStore.getState().accounts)[0];
      const createComment = account.pkc.createComment.bind(account.pkc);
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const publication: any = await createComment(opts);
        vi.spyOn(publication, "simulateChallengeVerificationEvent").mockImplementation(() => {
          const cid = "moderated comment cid";
          const commentUpdate: any = {
            cid,
            pendingApproval: true,
            reason: "AI moderation reason",
            removed: false,
          };
          Object.defineProperties(commentUpdate, {
            __proto__: { value: { polluted: true }, enumerable: true },
            constructor: { value: { polluted: true }, enumerable: true },
            prototype: { value: { polluted: true }, enumerable: true },
          });
          publication.cid = cid;
          publication.emit("challengeverification", {
            type: "CHALLENGEVERIFICATION",
            challengeRequestId: publication.challengeRequestId,
            challengeAnswerId: publication.challengeAnswerId,
            challengeSuccess: true,
            commentUpdate,
          });
          publication.publishingState = "succeeded";
          publication.emit("publishingstatechange", "succeeded");
        });
        return publication;
      });
      const onChallengeVerification = vi.fn();

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "moderated comment",
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification,
        });
      });

      const startedAt = Date.now();
      while (Date.now() - startedAt < 2000) {
        await act(async () => {});
        const comment = accountsStore.getState().accountsComments[account.id]?.[0];
        if (comment?.reason === "AI moderation reason") {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      const storedComment = accountsStore.getState().accountsComments[account.id]?.[0];
      expect(onChallengeVerification).toHaveBeenCalledWith(
        expect.objectContaining({
          commentUpdate: expect.objectContaining({ reason: "AI moderation reason" }),
        }),
        expect.objectContaining({
          cid: "moderated comment cid",
          pendingApproval: true,
          reason: "AI moderation reason",
          removed: false,
        }),
        { isRetrying: false },
      );
      expect(storedComment).toMatchObject({
        cid: "moderated comment cid",
        pendingApproval: true,
        reason: "AI moderation reason",
        removed: false,
      });
      expect(Object.prototype.hasOwnProperty.call(storedComment, "__proto__")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(storedComment, "constructor")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(storedComment, "prototype")).toBe(false);
      expect(({} as any).polluted).toBeUndefined();

      const persistedComments = await accountsDatabase.getAccountComments(account.id);
      expect(persistedComments[0]).toMatchObject({
        cid: "moderated comment cid",
        pendingApproval: true,
        reason: "AI moderation reason",
        removed: false,
      });
      expect(Object.prototype.hasOwnProperty.call(persistedComments[0], "__proto__")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(persistedComments[0], "constructor")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(persistedComments[0], "prototype")).toBe(false);
    });

    test("publishComment keeps the pseudonymous author and comment signature over the challenge commentUpdate", async () => {
      await act(async () => {
        await accountsActions.createAccount();
      });
      const account = Object.values(accountsStore.getState().accounts)[0];
      const aliasAddress = "12D3KooWCommunityAssignedAliasAddress";
      const cid = "pseudonymous comment cid";
      const aliasSignature = {
        publicKey: "alias public key",
        signature: "comment signature",
        type: "ed25519",
      };
      const communityUpdateSignature = {
        publicKey: "community public key",
        signature: "update signature",
        type: "ed25519",
      };
      const createComment = account.pkc.createComment.bind(account.pkc);
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const publication: any = await createComment(opts);
        vi.spyOn(publication, "simulateChallengeVerificationEvent").mockImplementation(() => {
          // pkc-js swaps in the published CommentIpfs before emitting, so a pseudonymous
          // community's alias replaces the account author
          publication.cid = cid;
          publication.pseudonymityMode = "per-post";
          publication.author = { address: aliasAddress, publicKey: aliasAddress };
          publication.signature = aliasSignature;
          publication.emit("challengeverification", {
            type: "CHALLENGEVERIFICATION",
            challengeRequestId: publication.challengeRequestId,
            challengeAnswerId: publication.challengeAnswerId,
            challengeSuccess: true,
            commentUpdate: {
              cid,
              author: { community: { postScore: 0, replyScore: 0 } },
              signature: communityUpdateSignature,
            },
          });
          publication.publishingState = "succeeded";
          publication.emit("publishingstatechange", "succeeded");
        });
        return publication;
      });

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "pseudonymous comment",
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      const startedAt = Date.now();
      while (Date.now() - startedAt < 2000) {
        await act(async () => {});
        if (accountsStore.getState().accountsComments[account.id]?.[0]?.cid === cid) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      const storedComment = accountsStore.getState().accountsComments[account.id]?.[0];
      expect(storedComment.cid).toBe(cid);
      expect(storedComment.author.address).toBe(aliasAddress);
      expect(storedComment.author.address).not.toBe(account.author.address);
      expect(storedComment.author.community).toEqual({ postScore: 0, replyScore: 0 });
      expect(storedComment.signature).toEqual(aliasSignature);

      const persistedComments = await accountsDatabase.getAccountComments(account.id);
      expect(persistedComments[0].author.address).toBe(aliasAddress);
      expect(persistedComments[0].author.community).toEqual({ postScore: 0, replyScore: 0 });
      expect(persistedComments[0].signature).toEqual(aliasSignature);
    });

    test("publishVote with accountName uses named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("VoteAccount");
      });

      const opts = {
        communityAddress: "sub.bso",
        commentCid: "comment cid",
        vote: 1,
        onChallenge: (ch: any, v: any) => v.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      };
      commentsStore.setState((state: any) => ({
        comments: {
          ...state.comments,
          [opts.commentCid]: {
            cid: opts.commentCid,
            timestamp: 100,
            updatedAt: 123,
            upvoteCount: 3,
            downvoteCount: 1,
          },
        },
      }));
      const voteAccountId = accountsStore.getState().accountNamesToAccountIds["VoteAccount"];
      accountsStore.setState((state: any) => ({
        accountsComments: {
          ...state.accountsComments,
          [voteAccountId]: [
            {
              cid: opts.commentCid,
              timestamp: 100,
              updatedAt: 456,
              upvoteCount: 3,
              downvoteCount: 1,
            },
          ],
        },
        commentCidsToAccountsComments: {
          ...state.commentCidsToAccountsComments,
          [opts.commentCid]: { accountId: voteAccountId, accountCommentIndex: 0 },
        },
      }));

      await act(async () => {
        await accountsActions.publishVote(opts, "VoteAccount");
      });

      const { accountsVotes } = accountsStore.getState();
      expect(accountsVotes[voteAccountId]?.["comment cid"]).toMatchObject({
        _optimisticVoteBase: 0,
        _optimisticVoteObservedAt: 456,
        _optimisticVoteTransitions: [
          {
            vote: 1,
            timestamp: expect.any(Number),
          },
        ],
      });
    });

    test("publishCommentEdit with accountName uses named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("EditAccount");
      });

      const opts = {
        communityAddress: "sub.bso",
        commentCid: "comment cid",
        spoiler: true,
        onChallenge: (ch: any, e: any) => e.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      };

      await act(async () => {
        await accountsActions.publishCommentEdit(opts, "EditAccount");
      });

      const { accountsEdits } = accountsStore.getState();
      const editAccountId = accountsStore.getState().accountNamesToAccountIds["EditAccount"];
      const edits = accountsEdits[editAccountId]?.["comment cid"] || [];
      expect(edits.length).toBeGreaterThan(0);
    });

    test("publishCommentModeration with accountName uses named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("ModAccount");
      });

      const opts = {
        communityAddress: "sub.bso",
        commentCid: "comment cid",
        commentModeration: { locked: true },
        onChallenge: (ch: any, m: any) => m.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      };

      await act(async () => {
        await accountsActions.publishCommentModeration(opts, "ModAccount");
      });

      const { accountsEdits } = accountsStore.getState();
      const modAccountId = accountsStore.getState().accountNamesToAccountIds["ModAccount"];
      const mods = accountsEdits[modAccountId]?.["comment cid"] || [];
      expect(mods.length).toBeGreaterThan(0);
    });

    test("publishCommunityEdit with accountName uses named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("SubEditAccount");
      });

      const opts = {
        title: "edited",
        onChallenge: (ch: any, e: any) => e.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      };

      await act(async () => {
        await accountsActions.publishCommunityEdit("remote-sub.bso", opts, "SubEditAccount");
      });
      // no throw = success
    });

    test("createCommunity with accountName uses named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("CreateSubAccount");
      });

      let sub: any;
      await act(async () => {
        sub = await accountsActions.createCommunity({ title: "My sub" }, "CreateSubAccount");
      });
      expect(sub?.address).toBeDefined();
    });

    test("exportCommunity exports one community from the active account", async () => {
      const communityExports = await accountsActions.exportCommunity("single-export.bso", {
        includePrivateKey: true,
      });

      expect(communityExports).toMatchObject([
        {
          communityAddress: "single-export.bso",
          exportId: "single-export.bso export 1",
          url: "file://single-export.bso.zip",
        },
      ]);
    });

    test("exportCommunity exports multiple communities concurrently", async () => {
      const originalExport = BaseCommunity.prototype.export;
      let activeExports = 0;
      let maxActiveExports = 0;
      BaseCommunity.prototype.export = async function (options: any) {
        activeExports++;
        maxActiveExports = Math.max(maxActiveExports, activeExports);
        await new Promise((resolve) => setTimeout(resolve, 20));
        const result = await originalExport.call(this, options);
        activeExports--;
        return result;
      };

      try {
        const communityExports = await accountsActions.exportCommunity([
          "bulk-export-1.bso",
          "bulk-export-2.bso",
        ]);

        expect(communityExports).toMatchObject([
          {
            communityAddress: "bulk-export-1.bso",
            exportId: "bulk-export-1.bso export 1",
            url: "file://bulk-export-1.bso.zip",
          },
          {
            communityAddress: "bulk-export-2.bso",
            exportId: "bulk-export-2.bso export 1",
            url: "file://bulk-export-2.bso.zip",
          },
        ]);
        expect(maxActiveExports).toBe(2);
      } finally {
        BaseCommunity.prototype.export = originalExport;
      }
    });

    test("exportCommunity keeps the requested communityAddress when export metadata conflicts", async () => {
      const originalExport = BaseCommunity.prototype.export;
      BaseCommunity.prototype.export = async function (options: any) {
        const result = await originalExport.call(this, options);
        return { ...result, communityAddress: "wrong-export-address.bso" };
      };

      try {
        const communityExports = await accountsActions.exportCommunity("requested-export.bso");

        expect(communityExports).toMatchObject([
          {
            communityAddress: "requested-export.bso",
            exportId: "requested-export.bso export 1",
            url: "file://requested-export.bso.zip",
          },
        ]);
      } finally {
        BaseCommunity.prototype.export = originalExport;
      }
    });

    test("exportCommunity defaults to account pkc communities", async () => {
      await act(async () => {
        await accountsActions.createCommunity({ title: "Export default list" });
      });

      const communityExports = await accountsActions.exportCommunity();

      expect(communityExports).toMatchObject([
        {
          communityAddress: "list community address 1",
          exportId: "list community address 1 export 1",
          url: "file://list community address 1.zip",
        },
        {
          communityAddress: "list community address 2",
          exportId: "list community address 2 export 1",
          url: "file://list community address 2.zip",
        },
        {
          communityAddress: "created community address",
          exportId: "created community address export 1",
          url: "file://created community address.zip",
        },
      ]);
    });

    test("exportCommunity with accountName uses named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("ExportSubAccount");
      });

      const communityExports = await accountsActions.exportCommunity(
        "named-export.bso",
        {},
        "ExportSubAccount",
      );

      expect(communityExports).toMatchObject([
        {
          communityAddress: "named-export.bso",
          exportId: "named-export.bso export 1",
          url: "file://named-export.bso.zip",
        },
      ]);
    });

    test.each([
      [
        "fails",
        [{ progress: 0, error: { code: "ERR_EXPORT_BACKUP_FAILED", message: "disk full" } }],
        "disk full",
      ],
      ["disappears", [], "was removed before it finished"],
    ])("exportCommunity rejects when the export %s after it started", async (_, end, message) => {
      const originalExport = BaseCommunity.prototype.export;
      BaseCommunity.prototype.export = async function () {
        this.exportRecords.push({ exportId: "export", progress: 0 } as any);
        setTimeout(() => {
          this.exportRecords = end.map((record) => ({ exportId: "export", ...record })) as any;
          this.emit("exportschange", this.exports);
        }, 10);
        return { exportId: "export" };
      };
      try {
        await expect(accountsActions.exportCommunity("ending-export.bso")).rejects.toThrow(message);
      } finally {
        BaseCommunity.prototype.export = originalExport;
      }
    });

    test.each([
      ["while the export runs", 10],
      ["before the node has answered", 0],
    ])("exportCommunity stops waiting when it is cancelled %s", async (_, delay) => {
      const originalExport = BaseCommunity.prototype.export;
      const controller = new AbortController();
      let countListeners = () => -1;
      // the node never confirms the cancellation
      BaseCommunity.prototype.export = async function () {
        countListeners = () => this.listenerCount("exportschange");
        this.exportRecords.push({ exportId: "export", progress: 0 } as any);
        if (delay) setTimeout(() => controller.abort(), delay);
        else controller.abort();
        return { exportId: "export" };
      };
      try {
        await expect(
          accountsActions.exportCommunity("cancelled-export.bso", { signal: controller.signal }),
        ).rejects.toMatchObject({ name: "AbortError" });
        expect(countListeners()).toBe(0);
      } finally {
        BaseCommunity.prototype.export = originalExport;
      }
    });

    test("exportCommunity validates inputs", async () => {
      const { accounts, activeAccountId } = accountsStore.getState();
      const account = accounts[activeAccountId || ""];
      accountsStore.setState({
        accounts: {
          ...accounts,
          [account.id]: { ...account, pkc: { communities: [] } },
        },
      });
      try {
        await expect(accountsActions.exportCommunity()).rejects.toThrow(
          "accountsActions.exportCommunity no community addresses to export",
        );
      } finally {
        accountsStore.setState({ accounts });
      }
      await expect(accountsActions.exportCommunity([undefined as any])).rejects.toThrow(
        "accountsActions.exportCommunity invalid communityAddress 'undefined'",
      );
      await expect(
        accountsActions.exportCommunity("bad-options.bso", "bad" as any),
      ).rejects.toThrow(
        "accountsActions.exportCommunity invalid exportCommunityOptions argument 'bad'",
      );
    });

    test("exportCommunity requires community.export", async () => {
      const createCommunity = BasePkc.prototype.createCommunity;
      BasePkc.prototype.createCommunity = async () => ({ address: "no-export.bso" }) as any;

      try {
        await expect(accountsActions.exportCommunity("no-export.bso")).rejects.toThrow(
          "accountsActions.exportCommunity community.export missing for communityAddress 'no-export.bso'",
        );
      } finally {
        BasePkc.prototype.createCommunity = createCommunity;
      }
    });

    test("publishCommunityEdit edits locally when the pkc instance hosts the owner's community", async () => {
      let community: any;
      await act(async () => {
        community = await accountsActions.createCommunity({ title: "hosted" });
      });
      const communityAddress = community.address;
      const account = accountsStore.getState().accounts[accountsStore.getState().activeAccountId!];
      expect(account.pkc.communities).toContainEqual(
        expect.objectContaining({ address: communityAddress }),
      );
      const editCommunitySpy = vi.spyOn(communitiesStore.getState(), "editCommunity");
      const createCommunityEditSpy = vi.spyOn(account.pkc, "createCommunityEdit");
      const onChallengeVerification = vi.fn();
      const onPublishingStateChange = vi.fn();
      const challenges = [
        {
          path: "@bitsocial/wordfilter-challenge",
          options: {
            "wordfilter/v1/rules": JSON.stringify([{ src: "plebbit", dst: "bitcoin" }]),
          },
          publicOptions: ["wordfilter/v1/rules"],
        },
      ];

      try {
        await act(async () => {
          await accountsActions.publishCommunityEdit(communityAddress, {
            title: "edited locally",
            challenges,
            onChallenge: () => {},
            onChallengeVerification,
            onPublishingStateChange,
          });
        });

        expect(editCommunitySpy).toHaveBeenCalledWith(
          communityAddress,
          expect.objectContaining({ title: "edited locally", challenges }),
          account,
        );
        expect(createCommunityEditSpy).not.toHaveBeenCalled();
        expect(onChallengeVerification).toHaveBeenCalledWith(
          { challengeSuccess: true },
          undefined,
          { isRetrying: false },
        );
        expect(onPublishingStateChange).toHaveBeenCalledWith("succeeded");
        expect(communitiesStore.getState().communities[communityAddress]?.title).toBe(
          "edited locally",
        );
      } finally {
        editCommunitySpy.mockRestore();
        createCommunityEditSpy.mockRestore();
      }
    });

    test("publishCommunityEdit publishes over pubsub when the pkc instance doesn't host the owner's community", async () => {
      const communityAddress = "owned-remote-community.bso";
      const { accounts, activeAccountId } = accountsStore.getState();
      const account = accounts[activeAccountId!];
      expect(account.pkc.communities).not.toContainEqual(
        expect.objectContaining({ address: communityAddress }),
      );
      // every owner signal that previously triggered a local edit
      const ownerAccount = {
        ...account,
        communities: { ...account.communities, [communityAddress]: { role: { role: "owner" } } },
      };
      accountsStore.setState({ accounts: { ...accounts, [account.id]: ownerAccount } });
      communitiesStore.setState({
        communities: {
          [communityAddress]: {
            address: communityAddress,
            updatedAt: 1,
            roles: { [account.author.address]: { role: "owner" } },
            signer: { address: account.signer.address },
          } as any,
        },
      });
      // like pkc-js RemoteCommunity, a community this pkc instance doesn't host can't be edited
      const createCommunity = account.pkc.createCommunity.bind(account.pkc);
      const createCommunitySpy = vi
        .spyOn(account.pkc, "createCommunity")
        .mockImplementation(async (options: any) => {
          const remoteCommunity: any = await createCommunity(options);
          remoteCommunity.edit = async () => {
            throw Error("Can't edit a remote community");
          };
          return remoteCommunity;
        });
      const editCommunitySpy = vi.spyOn(communitiesStore.getState(), "editCommunity");
      const createCommunityEditSpy = vi.spyOn(account.pkc, "createCommunityEdit");
      const onChallengeVerification = vi.fn();
      const onError = vi.fn();

      try {
        await act(async () => {
          await accountsActions.publishCommunityEdit(communityAddress, {
            title: "edited remotely",
            onChallenge: (_challenge: any, communityEdit: any) =>
              communityEdit.publishChallengeAnswers({ "0": "4" }),
            onChallengeVerification,
            onError,
          });
        });

        await vi.waitFor(() => expect(onChallengeVerification).toHaveBeenCalled());
        expect(editCommunitySpy).not.toHaveBeenCalled();
        expect(createCommunityEditSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            communityAddress,
            communityEdit: expect.objectContaining({ title: "edited remotely" }),
          }),
        );
        expect(onChallengeVerification).toHaveBeenCalledWith(
          expect.objectContaining({ challengeSuccess: true }),
          expect.anything(),
          { isRetrying: false },
        );
        expect(onError).not.toHaveBeenCalled();
      } finally {
        createCommunitySpy.mockRestore();
        editCommunitySpy.mockRestore();
        createCommunityEditSpy.mockRestore();
        accountsStore.setState({ accounts });
      }
    });

    test("publishCommunityEdit applies wordfilters to local owner edits", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const getPkcCommunityAddressesSpy = vi
        .spyOn(protocolCompat, "getPkcCommunityAddresses")
        .mockReturnValue(["owned-filtered.bso"]);
      const editCommunitySpy = vi.spyOn(communitiesStore.getState(), "editCommunity");

      try {
        communitiesStore.setState({
          communities: {
            "owned-filtered.bso": {
              address: "owned-filtered.bso",
              updatedAt: 1,
              roles: {
                [account.author.address]: { role: "owner" },
              },
              challenges: [
                {
                  publicOptions: {
                    "wordfilter/v1/rules": JSON.stringify([{ src: "plebbit", dst: "bitcoin" }]),
                    "wordfilter/v1/fieldNames": JSON.stringify([
                      "communityEdit.communityEdit.title",
                    ]),
                  },
                },
              ],
            } as any,
          },
        });

        await act(async () => {
          await accountsActions.publishCommunityEdit("owned-filtered.bso", {
            title: "plebbit board",
            onChallenge: () => {},
            onChallengeVerification: () => {},
          });
        });

        expect(editCommunitySpy).toHaveBeenCalledWith(
          "owned-filtered.bso",
          expect.objectContaining({ title: "bitcoin board" }),
          account,
        );
      } finally {
        getPkcCommunityAddressesSpy.mockRestore();
        editCommunitySpy.mockRestore();
      }
    });

    test("importAccount with no accountComments/votes/edits (branches 313, 316, 319)", async () => {
      await act(async () => {
        await accountsActions.createAccount("Minimal");
      });
      const exported = await accountsActions.exportAccount("Minimal");
      const parsed = JSON.parse(exported);
      parsed.accountComments = undefined;
      parsed.accountVotes = undefined;
      parsed.accountEdits = undefined;
      await testUtils.resetDatabasesAndStores();
      await act(async () => {
        await accountsActions.importAccount(JSON.stringify(parsed));
      });
      const { accounts } = accountsStore.getState();
      expect(Object.keys(accounts).length).toBeGreaterThan(0);
    });

    describe("account createdAt", () => {
      const getAccountByName = (name: string) => {
        const { accounts, accountNamesToAccountIds } = accountsStore.getState();
        return accounts[accountNamesToAccountIds[name]];
      };

      test("a created account keeps its createdAt through setAccount and a reload", async () => {
        const before = Math.floor(Date.now() / 1000);
        await act(async () => {
          await accountsActions.createAccount("Created");
        });
        const { createdAt, id } = getAccountByName("Created");
        expect(createdAt).toBeGreaterThanOrEqual(before);
        expect(createdAt).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));

        await act(async () => {
          await accountsActions.setAccount({
            ...getAccountByName("Created"),
            author: { ...getAccountByName("Created").author, displayName: "renamed" },
          });
        });
        expect(getAccountByName("Created").createdAt).toBe(createdAt);

        await testUtils.resetStores();
        await vi.waitFor(() => expect(accountsStore.getState().accounts[id]).toBeDefined());
        expect(accountsStore.getState().accounts[id].createdAt).toBe(createdAt);
      });

      test("export and import keep the original createdAt", async () => {
        await act(async () => {
          await accountsActions.createAccount("Portable createdAt");
        });
        const exported = JSON.parse(await accountsActions.exportAccount("Portable createdAt"));
        expect(exported.account.createdAt).toBe(getAccountByName("Portable createdAt").createdAt);

        // imported later, on another device
        exported.account.createdAt = 1_600_000_000;
        exported.account.name = "Imported createdAt";
        withAnotherSigningKey(exported);
        await act(async () => {
          await accountsActions.importAccount(JSON.stringify(exported));
        });
        const imported = getAccountByName("Imported createdAt");
        expect(imported.createdAt).toBe(1_600_000_000);
        const stored: any = await accountsDatabase.accountsDatabase.getItem(imported.id);
        expect(stored.createdAt).toBe(1_600_000_000);
      });

      test("a legacy account without createdAt stays unknown", async () => {
        await act(async () => {
          await accountsActions.createAccount("Legacy source");
        });
        const exported = JSON.parse(await accountsActions.exportAccount("Legacy source"));
        delete exported.account.createdAt;
        exported.account.name = "Legacy";
        withAnotherSigningKey(exported);
        await act(async () => {
          await accountsActions.importAccount(JSON.stringify(exported));
        });
        const legacy = getAccountByName("Legacy");
        expect(legacy.createdAt).toBeUndefined();

        // neither editing nor reloading the account invents a date
        await act(async () => {
          await accountsActions.setAccount({
            ...legacy,
            author: { ...legacy.author, displayName: "legacy" },
          });
        });
        expect(getAccountByName("Legacy").createdAt).toBeUndefined();
        await testUtils.resetStores();
        await vi.waitFor(() => expect(accountsStore.getState().accounts[legacy.id]).toBeDefined());
        const reloaded = accountsStore.getState().accounts[legacy.id];
        expect(reloaded.createdAt).toBeUndefined();
        expect(
          JSON.parse(await accountsActions.exportAccount("Legacy")).account,
        ).not.toHaveProperty("createdAt");
      });

      test("createdAt is not sent in publications", async () => {
        const account = Object.values(accountsStore.getState().accounts)[0];
        expect(typeof account.createdAt).toBe("number");
        const createComment = vi.spyOn(account.pkc, "createComment");
        const createVote = vi.spyOn(account.pkc, "createVote");
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "content",
          onChallenge: () => {},
          onChallengeVerification: () => {},
        });
        await accountsActions.publishVote({
          communityAddress: "sub.bso",
          commentCid: "comment cid",
          vote: 1,
          onChallenge: () => {},
          onChallengeVerification: () => {},
        });
        for (const [options] of [...createComment.mock.calls, ...createVote.mock.calls]) {
          expect(options).not.toHaveProperty("createdAt");
          expect(options.author).not.toHaveProperty("createdAt");
        }
        expect(createComment).toHaveBeenCalled();
        expect(createVote).toHaveBeenCalled();
      });
    });

    test("importAccount when name exists adds ' 2'", async () => {
      await act(async () => {
        await accountsActions.createAccount("Second");
      });
      const exported = JSON.stringify(
        withAnotherSigningKey(JSON.parse(await accountsActions.exportAccount("Second"))),
      );
      await act(async () => {
        await accountsActions.importAccount(exported);
      });
      const { accountNamesToAccountIds } = accountsStore.getState();
      expect(accountNamesToAccountIds["Second"]).toBeDefined();
      expect(accountNamesToAccountIds["Second 2"]).toBeDefined();
    });

    test("imports the existing identity without generating disposable credentials", async () => {
      await act(async () => {
        await accountsActions.createAccount("Portable");
      });
      const exported = withAnotherSigningKey(
        JSON.parse(await accountsActions.exportAccount("Portable")),
      );
      const originalId = exported.account.id;
      const originalSigner = exported.account.signer;
      delete exported.account.subscriptions;
      delete exported.account.blockedAddresses;
      delete exported.account.blockedCids;
      delete exported.account.savedComments;
      const generateDefaultAccountSpy = vi.spyOn(accountGenerator, "generateDefaultAccount");
      const importAccountHistorySpy = vi.spyOn(accountsDatabase, "importAccountHistory");
      try {
        await act(async () => {
          await accountsActions.importAccount(JSON.stringify(exported));
        });
        const { accounts, accountNamesToAccountIds } = accountsStore.getState();
        const importedAccount = accounts[accountNamesToAccountIds["Portable 2"]];
        expect(generateDefaultAccountSpy).not.toHaveBeenCalled();
        expect(importAccountHistorySpy).toHaveBeenCalledTimes(1);
        expect(importedAccount.id).not.toBe(originalId);
        expect(importedAccount.signer).toEqual(originalSigner);
        expect(importedAccount.author.address).toBe(exported.account.author.address);
        expect(importedAccount.subscriptions).toEqual([]);
        expect(importedAccount.blockedAddresses).toEqual({});
        expect(importedAccount.blockedCids).toEqual({});
        expect(importedAccount.savedComments).toEqual([]);
        expect(importedAccount.pkc).toBeDefined();
      } finally {
        generateDefaultAccountSpy.mockRestore();
        importAccountHistorySpy.mockRestore();
      }
    });

    test("rolls back a newly registered account when history import fails", async () => {
      await act(async () => {
        await accountsActions.createAccount("Rollback Source");
      });
      const backup = JSON.parse(await accountsActions.exportAccount("Rollback Source"));
      backup.account.name = "Rollback Import";
      withAnotherSigningKey(backup);
      const accountIdsBefore =
        await accountsDatabase.accountsMetadataDatabase.getItem("accountIds");
      const accountNamesBefore = await accountsDatabase.accountsMetadataDatabase.getItem(
        "accountNamesToAccountIds",
      );
      const accountKeysBefore = await accountsDatabase.accountsDatabase.keys();
      const importAccountHistorySpy = vi
        .spyOn(accountsDatabase, "importAccountHistory")
        .mockRejectedValueOnce(new Error("simulated history import failure"));
      const removeAccountSpy = vi.spyOn(accountsDatabase, "removeAccount");

      try {
        await expect(accountsActions.importAccount(JSON.stringify(backup))).rejects.toThrow(
          "simulated history import failure",
        );
        expect(removeAccountSpy).toHaveBeenCalledTimes(1);
        expect(await accountsDatabase.accountsMetadataDatabase.getItem("accountIds")).toEqual(
          accountIdsBefore,
        );
        expect(
          await accountsDatabase.accountsMetadataDatabase.getItem("accountNamesToAccountIds"),
        ).toEqual(accountNamesBefore);
        expect(await accountsDatabase.accountsDatabase.keys()).toEqual(accountKeysBefore);
        expect(
          accountsStore.getState().accountNamesToAccountIds["Rollback Import"],
        ).toBeUndefined();
      } finally {
        importAccountHistorySpy.mockRestore();
        removeAccountSpy.mockRestore();
      }
    });

    test("round-trips a 100 KiB backup with hundreds of history records through one bulk write", async () => {
      await act(async () => {
        await accountsActions.createAccount("Stress Source");
      });
      const backup = JSON.parse(await accountsActions.exportAccount("Stress Source"));
      backup.account.name = "Stress Backup";
      withAnotherSigningKey(backup);
      backup.accountComments = Array.from({ length: 120 }, (_, index) => ({
        cid: `comment-${index}`,
        communityAddress: "community.bso",
        content: `synthetic comment ${index}`,
        timestamp: 1_000 + index,
      }));
      backup.accountVotes = Array.from({ length: 120 }, (_, index) => ({
        commentCid: `vote-target-${index % 30}`,
        communityAddress: "community.bso",
        vote: index % 2 === 0 ? 1 : -1,
      }));
      backup.accountEdits = Array.from({ length: 120 }, (_, index) => ({
        commentCid: `edit-target-${index % 12}`,
        communityAddress: "community.bso",
        content: `synthetic edit ${index}`,
        timestamp: 1_000 + index,
      }));
      backup.fixturePadding = "";
      const targetBytes = 100 * 1024;
      const paddingLength = targetBytes - JSON.stringify(backup).length;
      expect(paddingLength).toBeGreaterThan(0);
      backup.fixturePadding = "x".repeat(paddingLength);
      const serializedBackup = JSON.stringify(backup);
      expect(serializedBackup).toHaveLength(targetBytes);

      const addCommentSpy = vi.spyOn(accountsDatabase, "addAccountComment");
      const addVoteSpy = vi.spyOn(accountsDatabase, "addAccountVote");
      const addEditSpy = vi.spyOn(accountsDatabase, "addAccountEdit");
      const bulkImportSpy = vi.spyOn(accountsDatabase, "importAccountHistory");
      const startUpdatingSpy = vi
        .spyOn(accountsActionsInternal, "startUpdatingAccountCommentOnCommentUpdateEvents")
        .mockResolvedValue(undefined);
      try {
        await act(async () => {
          await accountsActions.importAccount(serializedBackup);
        });
        expect(bulkImportSpy).toHaveBeenCalledTimes(1);
        expect(addCommentSpy).not.toHaveBeenCalled();
        expect(addVoteSpy).not.toHaveBeenCalled();
        expect(addEditSpy).not.toHaveBeenCalled();
        expect(startUpdatingSpy).toHaveBeenCalledTimes(10);

        const roundTripped = JSON.parse(await accountsActions.exportAccount("Stress Backup"));
        expect(roundTripped.accountComments).toHaveLength(120);
        expect(roundTripped.accountVotes).toHaveLength(120);
        expect(roundTripped.accountEdits).toHaveLength(120);
      } finally {
        addCommentSpy.mockRestore();
        addVoteSpy.mockRestore();
        addEditSpy.mockRestore();
        bulkImportSpy.mockRestore();
        startUpdatingSpy.mockRestore();
      }
    });

    describe("importing a backup of an account already on this device", () => {
      // the pkc-js mock gives every account the same signer, so a backup matches the first account
      const getBackupOfAccount = async () => {
        const { accountIds, accounts } = accountsStore.getState();
        const accountId = accountIds[0];
        const backup = JSON.parse(await accountsActions.exportAccount(accounts[accountId].name));
        // made on the other device after the account was copied there
        backup.account.name = "Renamed elsewhere";
        backup.accountComments = [
          { cid: "made-there-1", communityAddress: "board.bso", content: "one", timestamp: 1_000 },
          {
            cid: "made-there-2",
            communityAddress: "board.bso",
            parentCid: "made-there-1",
            content: "two",
            timestamp: 1_001,
          },
        ];
        backup.accountVotes = [
          { commentCid: "made-there-1", communityAddress: "board.bso", vote: 1, timestamp: 1_002 },
        ];
        backup.accountEdits = [
          {
            clientId: "edit-there",
            commentCid: "made-there-1",
            communityAddress: "board.bso",
            content: "edited there",
            timestamp: 1_003,
          },
        ];
        return { accountId, backup };
      };

      // the merge is written to the database, but its result reaches the store only on release()
      const holdMergeBeforeStore = () => {
        const mergeAccountHistory = accountsDatabase.mergeAccountHistory;
        let release!: () => void;
        const released = new Promise<void>((resolve) => (release = resolve));
        let setWritten!: () => void;
        const written = new Promise<void>((resolve) => (setWritten = resolve));
        const mergeSpy = vi
          .spyOn(accountsDatabase, "mergeAccountHistory")
          .mockImplementation(async (...args) => {
            const merged = await mergeAccountHistory(...args);
            setWritten();
            await released;
            return merged;
          });
        return {
          written,
          release,
          restore: () => {
            release();
            mergeSpy.mockRestore();
          },
        };
      };

      test("merges its history into the account instead of adding a copy", async () => {
        const { accountId, backup } = await getBackupOfAccount();
        const { accountIds: accountIdsBefore, accounts: accountsBefore } = accountsStore.getState();
        const startUpdatingSpy = vi
          .spyOn(accountsActionsInternal, "startUpdatingAccountCommentOnCommentUpdateEvents")
          .mockResolvedValue(undefined);
        try {
          let importedAccount: any;
          await act(async () => {
            importedAccount = await accountsActions.importAccount(JSON.stringify(backup));
          });
          const state = accountsStore.getState();
          expect(importedAccount).toBe(accountsBefore[accountId]);
          expect(state.accountIds).toEqual(accountIdsBefore);
          expect(state.accountNamesToAccountIds["Renamed elsewhere"]).toBeUndefined();
          expect(state.accounts[accountId]).toBe(accountsBefore[accountId]);
          expect(state.accountsComments[accountId].map(({ cid }) => cid)).toEqual([
            "made-there-1",
            "made-there-2",
          ]);
          expect(state.accountsCommentsIndexes[accountId].byParentCid["made-there-1"]).toEqual([1]);
          expect(state.commentCidsToAccountsComments["made-there-2"]).toEqual({
            accountId,
            accountCommentIndex: 1,
          });
          expect(state.accountsVotes[accountId]["made-there-1"].vote).toBe(1);
          expect(state.accountsEditsSummaries[accountId]["made-there-1"].content.value).toBe(
            "edited there",
          );
          expect(startUpdatingSpy).toHaveBeenCalledTimes(2);

          // importing the same backup again adds nothing
          startUpdatingSpy.mockClear();
          await act(async () => {
            await accountsActions.importAccount(JSON.stringify(backup));
          });
          expect(accountsStore.getState().accountsComments[accountId]).toHaveLength(2);
          expect(startUpdatingSpy).not.toHaveBeenCalled();
          const exported = JSON.parse(
            await accountsActions.exportAccount(accountsBefore[accountId].name),
          );
          expect(exported.accountComments).toHaveLength(2);
          expect(exported.accountVotes).toHaveLength(1);
          expect(exported.accountEdits).toHaveLength(1);
        } finally {
          startUpdatingSpy.mockRestore();
        }
      });

      test("reloads the account's edits when they were already loaded", async () => {
        const { accountId, backup } = await getBackupOfAccount();
        await act(async () => {
          await accountsActionsInternal.ensureAccountEditsLoaded(accountId);
        });
        expect(accountsStore.getState().accountsEditsLoaded[accountId]).toBe(true);

        await act(async () => {
          await accountsActions.importAccount(JSON.stringify(backup));
        });

        const state = accountsStore.getState();
        expect(state.accountsEditsLoaded[accountId]).toBe(true);
        expect(state.accountsEdits[accountId]["made-there-1"]).toEqual([
          expect.objectContaining({ clientId: "edit-there", content: "edited there" }),
        ]);
      });

      test("a comment published during the merge goes after the merged comments", async () => {
        const { accountId, backup } = await getBackupOfAccount();
        const accountName = accountsStore.getState().accounts[accountId].name;
        const startUpdatingSpy = vi
          .spyOn(accountsActionsInternal, "startUpdatingAccountCommentOnCommentUpdateEvents")
          .mockResolvedValue(undefined);
        const addAccountCommentSpy = vi.spyOn(accountsDatabase, "addAccountComment");
        const merge = holdMergeBeforeStore();
        try {
          let publishedComment: any;
          await act(async () => {
            const importing = accountsActions.importAccount(JSON.stringify(backup));
            const publishing = accountsActions.publishComment(
              {
                communityAddress: "board.bso",
                content: "published here",
                onChallenge: () => {},
                onChallengeVerification: () => {},
              },
              accountName,
            );
            await merge.written;
            await new Promise((resolve) => setTimeout(resolve, 100));
            // the comment is not saved while the merged comments are not in the store yet
            expect(addAccountCommentSpy).not.toHaveBeenCalled();
            merge.release();
            [, publishedComment] = await Promise.all([importing, publishing]);
          });

          expect(publishedComment.index).toBe(2);
          const storedContents = accountsStore
            .getState()
            .accountsComments[accountId].map(({ content }) => content);
          expect(storedContents).toEqual(["one", "two", "published here"]);
          const exported = JSON.parse(await accountsActions.exportAccount(accountName));
          expect(exported.accountComments.map(({ content }: any) => content)).toEqual(
            storedContents,
          );
        } finally {
          merge.restore();
          addAccountCommentSpy.mockRestore();
          startUpdatingSpy.mockRestore();
        }
      });

      test("keeps the store in step with the database when a comment is deleted during the merge", async () => {
        const { accountId, backup } = await getBackupOfAccount();
        const accountName = accountsStore.getState().accounts[accountId].name;
        const startUpdatingSpy = vi
          .spyOn(accountsActionsInternal, "startUpdatingAccountCommentOnCommentUpdateEvents")
          .mockResolvedValue(undefined);
        const pendingHere = { communityAddress: "board.bso", content: "pending", timestamp: 900 };
        await act(async () => {
          await accountsActions.importAccount(
            JSON.stringify({
              ...backup,
              accountComments: [backup.accountComments[0], pendingHere],
            }),
          );
        });
        const merge = holdMergeBeforeStore();
        try {
          await act(async () => {
            // published on the other device, with one more comment
            const importing = accountsActions.importAccount(
              JSON.stringify({
                ...backup,
                accountComments: [
                  { ...pendingHere, cid: "published-there" },
                  backup.accountComments[1],
                ],
              }),
            );
            await merge.written;
            await accountsActions.deleteComment(0, accountName);
            merge.release();
            await importing;
          });

          const rows = accountsStore
            .getState()
            .accountsComments[accountId].map(({ cid, index }) => [cid, index]);
          expect(rows).toEqual([
            ["published-there", 0],
            ["made-there-2", 1],
          ]);
          const exported = JSON.parse(await accountsActions.exportAccount(accountName));
          expect(exported.accountComments.map(({ cid }: any) => cid)).toEqual(
            rows.map(([cid]) => cid),
          );
        } finally {
          merge.restore();
          startUpdatingSpy.mockRestore();
        }
      });

      test("merges into history already on the device, keeping its rows", async () => {
        const { accountId, backup } = await getBackupOfAccount();
        const startUpdatingSpy = vi
          .spyOn(accountsActionsInternal, "startUpdatingAccountCommentOnCommentUpdateEvents")
          .mockResolvedValue(undefined);
        try {
          const pendingHere = { communityAddress: "board.bso", content: "pending", timestamp: 900 };
          await act(async () => {
            await accountsActions.importAccount(
              JSON.stringify({ ...backup, accountComments: [pendingHere] }),
            );
          });
          expect(accountsStore.getState().accountsComments[accountId][0].cid).toBeUndefined();

          // the comment was published on the other device
          await act(async () => {
            await accountsActions.importAccount(
              JSON.stringify({
                ...backup,
                accountComments: [
                  { ...pendingHere, cid: "published-there" },
                  ...backup.accountComments,
                ],
              }),
            );
          });

          const state = accountsStore.getState();
          const rows = state.accountsComments[accountId].map(({ cid, index }) => [cid, index]);
          expect(rows).toEqual([
            ["published-there", 0],
            ["made-there-1", 1],
            ["made-there-2", 2],
          ]);
          expect(state.commentCidsToAccountsComments["published-there"]).toEqual({
            accountId,
            accountCommentIndex: 0,
          });
          const exported = JSON.parse(
            await accountsActions.exportAccount(state.accounts[accountId].name),
          );
          expect(exported.accountComments.map(({ cid }: any) => cid)).toEqual(
            rows.map(([cid]) => cid),
          );
        } finally {
          startUpdatingSpy.mockRestore();
        }
      });

      test("keeps votes published during the merge", async () => {
        const { accountId, backup } = await getBackupOfAccount();
        const accountName = accountsStore.getState().accounts[accountId].name;
        const merge = holdMergeBeforeStore();
        const publishVote = (commentCid: string) =>
          accountsActions.publishVote(
            {
              communityAddress: "board.bso",
              commentCid,
              vote: -1,
              onChallenge: () => {},
              onChallengeVerification: () => {},
            },
            accountName,
          );
        try {
          await act(async () => {
            const importing = accountsActions.importAccount(JSON.stringify(backup));
            await merge.written;
            // one on a comment the backup has a vote on
            await publishVote("made-there-1");
            await publishVote("voted-here");
            merge.release();
            await importing;
          });

          const accountVotes = accountsStore.getState().accountsVotes[accountId];
          expect(accountVotes["voted-here"].vote).toBe(-1);
          expect(accountVotes["made-there-1"].vote).toBe(-1);
          const exported = JSON.parse(await accountsActions.exportAccount(accountName));
          expect(
            exported.accountVotes.map(({ commentCid, vote }: any) => [commentCid, vote]),
          ).toEqual([
            ["made-there-1", 1],
            ["made-there-1", -1],
            ["voted-here", -1],
          ]);
        } finally {
          merge.restore();
        }
      });

      test("keeps an edit published during the merge", async () => {
        const { accountId, backup } = await getBackupOfAccount();
        const accountName = accountsStore.getState().accounts[accountId].name;
        const merge = holdMergeBeforeStore();
        try {
          await act(async () => {
            const importing = accountsActions.importAccount(JSON.stringify(backup));
            await merge.written;
            // on the comment the backup has an edit of
            await accountsActions.publishCommentEdit(
              {
                communityAddress: "board.bso",
                commentCid: "made-there-1",
                content: "edited here",
                onChallenge: () => {},
                onChallengeVerification: () => {},
              },
              accountName,
            );
            merge.release();
            await importing;
          });

          expect(
            accountsStore.getState().accountsEditsSummaries[accountId]["made-there-1"].content
              .value,
          ).toBe("edited here");
        } finally {
          merge.restore();
        }
      });

      test("applies the merged parts of the history before reporting a failed part", async () => {
        const { accountId, backup } = await getBackupOfAccount();
        const startUpdatingSpy = vi
          .spyOn(accountsActionsInternal, "startUpdatingAccountCommentOnCommentUpdateEvents")
          .mockResolvedValue(undefined);
        const mergeAccountHistory = accountsDatabase.mergeAccountHistory;
        const mergeSpy = vi
          .spyOn(accountsDatabase, "mergeAccountHistory")
          .mockImplementation(async (...args) => ({
            ...(await mergeAccountHistory(...args)),
            changedAccountVotes: {},
            error: Error("votes merge failed"),
          }));
        try {
          await act(async () => {
            await expect(accountsActions.importAccount(JSON.stringify(backup))).rejects.toThrow(
              "votes merge failed",
            );
          });

          expect(
            accountsStore.getState().accountsComments[accountId].map(({ cid }) => cid),
          ).toEqual(["made-there-1", "made-there-2"]);
        } finally {
          mergeSpy.mockRestore();
          startUpdatingSpy.mockRestore();
        }
      });

      test("an edits load started before the merge reads the merged edits", async () => {
        const { accountId, backup } = await getBackupOfAccount();
        const getAccountEdits = accountsDatabase.getAccountEdits;
        let releaseFirstLoad!: () => void;
        const firstLoadReleased = new Promise<void>((resolve) => (releaseFirstLoad = resolve));
        let loads = 0;
        const getAccountEditsSpy = vi
          .spyOn(accountsDatabase, "getAccountEdits")
          .mockImplementation(async (...args) => {
            const edits = await getAccountEdits(...args);
            if (++loads === 1) await firstLoadReleased;
            return edits;
          });
        try {
          await act(async () => {
            const loading = accountsActionsInternal.ensureAccountEditsLoaded(accountId);
            const importing = accountsActions.importAccount(JSON.stringify(backup));
            await new Promise((resolve) => setTimeout(resolve, 50));
            releaseFirstLoad();
            await Promise.all([loading, importing]);
          });

          const state = accountsStore.getState();
          expect(loads).toBe(2);
          expect(state.accountsEditsLoaded[accountId]).toBe(true);
          expect(state.accountsEdits[accountId]["made-there-1"]).toEqual([
            expect.objectContaining({ clientId: "edit-there" }),
          ]);
        } finally {
          releaseFirstLoad();
          getAccountEditsSpy.mockRestore();
        }
      });

      test("a backup with another key still adds an account", async () => {
        const { backup } = await getBackupOfAccount();
        withAnotherSigningKey(backup);
        const accountIdsBefore = accountsStore.getState().accountIds;

        let importedAccount: any;
        await act(async () => {
          importedAccount = await accountsActions.importAccount(JSON.stringify(backup));
        });

        const state = accountsStore.getState();
        expect(state.accountIds).toHaveLength(accountIdsBefore.length + 1);
        expect(importedAccount.name).toBe("Renamed elsewhere");
        expect(state.accounts[importedAccount.id]).toBe(importedAccount);
      });
    });

    test("starts update watchers for only the ten newest imported comments", async () => {
      await act(async () => {
        await accountsActions.createAccount("History");
      });
      const exported = JSON.parse(await accountsActions.exportAccount("History"));
      exported.account.name = "Imported History";
      withAnotherSigningKey(exported);
      exported.accountComments = Array.from({ length: 15 }, (_, index) => ({
        cid: `comment-${index}`,
        communityAddress: "community.bso",
        content: `comment ${index}`,
        timestamp: 1_000 + index,
      }));
      const startUpdatingSpy = vi
        .spyOn(accountsActionsInternal, "startUpdatingAccountCommentOnCommentUpdateEvents")
        .mockResolvedValue(undefined);
      try {
        await act(async () => {
          await accountsActions.importAccount(JSON.stringify(exported));
        });
        expect(startUpdatingSpy).toHaveBeenCalledTimes(10);
        expect(startUpdatingSpy.mock.calls.map(([comment]) => comment.timestamp)).toEqual([
          1_014, 1_013, 1_012, 1_011, 1_010, 1_009, 1_008, 1_007, 1_006, 1_005,
        ]);
      } finally {
        startUpdatingSpy.mockRestore();
      }
    });

    test("deleteCommunity with accountName uses named account", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("DelSubAccount");
      });

      let sub: any;
      await act(async () => {
        sub = await accountsActions.createCommunity({ title: "To delete" }, "DelSubAccount");
      });
      await act(async () => {
        await accountsActions.deleteCommunity(sub.address, "DelSubAccount");
      });
      // no throw = success
    });

    test("deleteCommunity removes the community from the deleting account only and persists it", async () => {
      await act(async () => {
        await accountsActions.createAccount("DelOwner");
        await accountsActions.createAccount("DelOther");
      });
      let sub: any;
      await act(async () => {
        sub = await accountsActions.createCommunity({ title: "To delete" }, "DelOwner");
      });
      const getAccountByName = (name: string) => {
        const { accounts, accountNamesToAccountIds } = accountsStore.getState();
        return accounts[accountNamesToAccountIds[name]];
      };
      const role = { role: "moderator" };
      for (const name of ["DelOwner", "DelOther"]) {
        await act(async () => {
          await accountsActions.setAccount({
            ...getAccountByName(name),
            communities: { [sub.address]: { role }, "unrelated.bso": { role } },
          });
        });
      }

      await act(async () => {
        await accountsActions.deleteCommunity(sub.address, "DelOwner");
      });

      expect(getAccountByName("DelOwner").communities).toEqual({ "unrelated.bso": { role } });
      expect(getAccountByName("DelOther").communities).toEqual({
        [sub.address]: { role },
        "unrelated.bso": { role },
      });

      // the removal survives a reload from the database
      const ownerId = getAccountByName("DelOwner").id;
      const otherId = getAccountByName("DelOther").id;
      await testUtils.resetStores();
      await vi.waitFor(() => expect(accountsStore.getState().accounts[ownerId]).toBeDefined());
      expect(accountsStore.getState().accounts[ownerId].communities).toEqual({
        "unrelated.bso": { role },
      });
      expect(accountsStore.getState().accounts[otherId].communities[sub.address]).toEqual({
        role,
      });
    });

    test("deleteCommunity removes matching identifiers and preserves the other suffix", async () => {
      await act(async () => {
        await accountsActions.createAccount("DelAlias");
      });
      const getAccount = () => {
        const { accounts, accountNamesToAccountIds } = accountsStore.getState();
        return accounts[accountNamesToAccountIds["DelAlias"]];
      };
      const role = { role: "admin" };
      await act(async () => {
        await accountsActions.setAccount({
          ...getAccount(),
          communities: {
            "music.eth": { role },
            "music.bso": { role },
            "music-public-key": { role },
            "musical.bso": { role },
          },
        });
      });
      // the communities store knows the other identifiers of the community being deleted
      communitiesStore.setState((state: any) => ({
        communities: {
          ...state.communities,
          "music.bso": { address: "music.bso", name: "music.bso", publicKey: "music-public-key" },
        },
      }));

      await act(async () => {
        await accountsActions.deleteCommunity("music.bso", "DelAlias");
      });

      expect(getAccount().communities).toEqual({ "music.eth": { role }, "musical.bso": { role } });
      const stored: any = await accountsDatabase.accountsDatabase.getItem(getAccount().id);
      expect(stored.communities).toEqual({ "music.eth": { role }, "musical.bso": { role } });
    });

    test("deleteCommunity does not resurrect an account deleted while the community deletion is pending", async () => {
      await act(async () => {
        await accountsActions.createAccount("DelRace");
      });
      const { accounts, accountNamesToAccountIds } = accountsStore.getState();
      const account = accounts[accountNamesToAccountIds["DelRace"]];
      await act(async () => {
        await accountsActions.setAccount({
          ...account,
          communities: { "race.bso": { role: { role: "admin" } } },
        });
      });
      let resolveDelete: Function = () => {};
      const deleteSpy = vi
        .spyOn(BaseCommunity.prototype, "delete")
        .mockImplementationOnce(() => new Promise<void>((resolve) => (resolveDelete = resolve)));
      // the account's record is removed, but the store has not dropped the account yet
      let resolveRemoveAccount: Function = () => {};
      const removeAccount = accountsDatabase.removeAccount;
      const removeAccountSpy = vi
        .spyOn(accountsDatabase, "removeAccount")
        .mockImplementationOnce(async (accountToRemove: any) => {
          await removeAccount(accountToRemove);
          await new Promise<void>((resolve) => (resolveRemoveAccount = resolve));
        });
      try {
        const deleteCommunityPromise = accountsActions.deleteCommunity("race.bso", "DelRace");
        await vi.waitFor(() => expect(deleteSpy).toHaveBeenCalled());
        const deleteAccountPromise = accountsActions.deleteAccount("DelRace");
        await vi.waitFor(async () =>
          expect(await accountsDatabase.accountsDatabase.getItem(account.id)).toBeNull(),
        );
        resolveDelete();
        await deleteCommunityPromise;
        resolveRemoveAccount();
        await deleteAccountPromise;
      } finally {
        deleteSpy.mockRestore();
        removeAccountSpy.mockRestore();
      }
      expect(await accountsDatabase.accountsDatabase.getItem(account.id)).toBeNull();
      expect(await accountsDatabase.accountsMetadataDatabase.getItem("accountIds")).not.toContain(
        account.id,
      );

      await testUtils.resetStores();
      await vi.waitFor(() => expect(accountsStore.getState().activeAccountId).toBeDefined());
      expect(accountsStore.getState().accounts[account.id]).toBeUndefined();
      expect(accountsStore.getState().accountNamesToAccountIds["DelRace"]).toBeUndefined();
    });

    test("deleteCommunity keeps account data when the deletion fails", async () => {
      await act(async () => {
        await accountsActions.createAccount("DelFails");
      });
      const getAccount = () => {
        const { accounts, accountNamesToAccountIds } = accountsStore.getState();
        return accounts[accountNamesToAccountIds["DelFails"]];
      };
      const role = { role: "admin" };
      await act(async () => {
        await accountsActions.setAccount({
          ...getAccount(),
          communities: { "fails.bso": { role } },
        });
      });
      const deleteSpy = vi
        .spyOn(BaseCommunity.prototype, "delete")
        .mockRejectedValueOnce(new Error("delete failed"));
      try {
        await expect(accountsActions.deleteCommunity("fails.bso", "DelFails")).rejects.toThrow(
          "delete failed",
        );
      } finally {
        deleteSpy.mockRestore();
      }
      expect(getAccount().communities).toEqual({ "fails.bso": { role } });
    });

    test("deleteComment with accountName uses named account (by index)", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("DelCommentAccount");
      });

      await act(async () => {
        await accountsActions.publishComment(
          {
            communityAddress: "sub.bso",
            content: "to delete by name",
            onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
            onChallengeVerification: () => {},
          },
          "DelCommentAccount",
        );
      });

      await new Promise((r) => setTimeout(r, 150));

      await act(async () => {
        await accountsActions.deleteComment(0, "DelCommentAccount");
      });

      const { accountsComments, accountNamesToAccountIds } = accountsStore.getState();
      const delAccountId = accountNamesToAccountIds["DelCommentAccount"];
      const comments = accountsComments[delAccountId] || [];
      expect(comments.length).toBe(0);
    });

    test("deleteComment asserts when account has no comments (line 861)", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("EmptyAccount");
      });

      await act(async () => {
        await accountsActions.setActiveAccount("EmptyAccount");
      });

      await expect(accountsActions.deleteComment(0)).rejects.toThrow(
        "accountsActions.deleteComment no comments for account",
      );
    });

    test("deleteComment with accountName by cid (branches 856, 861)", async () => {
      await act(async () => {
        await accountsActions.createAccount();
        await accountsActions.createAccount("DelByCidAccount");
      });

      await act(async () => {
        await accountsActions.publishComment(
          {
            communityAddress: "sub.bso",
            content: "to delete by cid",
            onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
            onChallengeVerification: () => {},
          },
          "DelByCidAccount",
        );
      });

      await new Promise((r) => setTimeout(r, 150));

      const { accountsComments, commentCidsToAccountsComments, accountNamesToAccountIds } =
        accountsStore.getState();
      const delAccountId = accountNamesToAccountIds["DelByCidAccount"];
      const comments = accountsComments[delAccountId] || [];
      const cid = comments.find((c: any) => c.content === "to delete by cid")?.cid;
      expect(cid).toBeDefined();

      await act(async () => {
        await accountsActions.deleteComment(cid!, "DelByCidAccount");
      });

      const after = accountsStore.getState().accountsComments[delAccountId] || [];
      expect(after.length).toBe(0);
    });

    test("publishCommunityEdit publishes an address change for a remote community", async () => {
      await act(async () => {
        await accountsActions.createAccount();
      });
      const { accounts, activeAccountId } = accountsStore.getState();
      const createCommunityEditSpy = vi.spyOn(
        accounts[activeAccountId!].pkc,
        "createCommunityEdit",
      );
      const onChallengeVerification = vi.fn();

      try {
        await act(async () => {
          await accountsActions.publishCommunityEdit("remote-sub.bso", {
            address: "other-sub.bso",
            title: "edited",
            onChallenge: (ch: any, e: any) => e.publishChallengeAnswers({ "0": "4" }),
            onChallengeVerification,
          });
        });

        await vi.waitFor(() =>
          expect(onChallengeVerification).toHaveBeenCalledWith(
            expect.objectContaining({ challengeSuccess: true }),
            expect.anything(),
            { isRetrying: false },
          ),
        );
        expect(createCommunityEditSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            communityAddress: "remote-sub.bso",
            communityEdit: expect.objectContaining({ address: "other-sub.bso", title: "edited" }),
          }),
        );
      } finally {
        createCommunityEditSpy.mockRestore();
      }
    });

    test("setAccount keeps the eth wallet proof when author.address changes", async () => {
      await act(async () => {
        await accountsActions.createAccount();
      });

      const account = Object.values(accountsStore.getState().accounts)[0];
      // BSIP-22 proofs bind the signer's key address, so a new author.address (e.g. a name) doesn't
      // invalidate them and setAccount must not re-sign or replace the wallet
      const ethWallet = {
        address: "0x5050A4F4b3f9338C3472dcC01A87C76A144b3c9c",
        timestamp: 1790000000,
        signature: { signature: "0xsigned", type: "eip191" },
      };
      await act(async () => {
        await accountsActions.setAccount({
          ...account,
          author: { ...account.author, address: "name.bso", wallets: { eth: ethWallet } },
        });
      });

      const stored = accountsStore.getState().accounts[account.id];
      expect(stored?.author?.address).toBe("name.bso");
      expect(stored?.author?.wallets?.eth).toEqual(ethWallet);
    });
  });

  describe("challenge answers keyed by challenge index", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    test("publishComment passes the CHALLENGE through and maps a deprecated array onto its keys", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      // only the challenges still pending, so the keys are sparse
      const sparseChallenges = {
        "1": { challenge: "1+1=?", type: "text/plain" },
        "3": { challenge: "3+3=?", type: "text/plain" },
      };
      const pkcPublishChallengeAnswers = vi.fn();
      const origCreateComment = account.pkc.createComment.bind(account.pkc);
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const comment = await origCreateComment(opts);
        comment.simulateChallengeEvent = function () {
          this.emit("challenge", { type: "CHALLENGE", challenges: sparseChallenges }, this);
        };
        const origPublishChallengeAnswers = comment.publishChallengeAnswers.bind(comment);
        comment.publishChallengeAnswers = async (options: any) => {
          pkcPublishChallengeAnswers(options);
          return origPublishChallengeAnswers(options);
        };
        return comment;
      });
      let receivedChallenge: any;
      const onChallengeVerification = vi.fn();

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "sparse challenge",
          onChallenge: (challenge: any, comment: any) => {
            receivedChallenge = challenge;
            return comment.publishChallengeAnswers(["2", "6"]);
          },
          onChallengeVerification,
        });
      });

      await vi.waitFor(() => expect(onChallengeVerification).toHaveBeenCalled());
      expect(receivedChallenge.challenges).toBe(sparseChallenges);
      expect(pkcPublishChallengeAnswers).toHaveBeenCalledWith({
        challengeAnswers: { "1": "2", "3": "6" },
      });
      expect(onChallengeVerification.mock.calls[0][0].challengeSuccess).toBe(true);
    });
  });

  describe("terminal challenge verification errors stop the auto-retry", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    const emitTerminalVerification = (publication: any) => {
      publication.simulateChallengeVerificationEvent = function () {
        this.emit("challengeverification", {
          type: "CHALLENGEVERIFICATION",
          challengeSuccess: false,
          challengeErrors: { 1: "This community replaces certain words, refresh and retry" },
        });
      };
    };

    test("publishComment does not republish after a terminal challenge verification error", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const origCreateComment = account.pkc.createComment.bind(account.pkc);
      const createComment = vi
        .spyOn(account.pkc, "createComment")
        .mockImplementation(async (opts: any) => {
          const comment = await origCreateComment(opts);
          emitTerminalVerification(comment);
          return comment;
        });
      const onChallenge = vi.fn((_challenge: any, comment: any) =>
        comment.publishChallengeAnswers({ "0": "4" }),
      );
      const onChallengeVerification = vi.fn();

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "terminal rejection",
          onChallenge,
          onChallengeVerification,
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 400));

      // 2 calls are the normal path: one options-validation call plus the published comment;
      // a third call would mean the terminal rejection was auto-retried
      expect(createComment).toHaveBeenCalledTimes(2);
      expect(onChallenge).toHaveBeenCalledTimes(1);
      expect(onChallengeVerification).toHaveBeenCalledTimes(1);
      expect(onChallengeVerification.mock.calls[0][0].challengeErrors).toBeTruthy();
      expect(onChallengeVerification.mock.calls[0][2]).toEqual({ isRetrying: false });
    });

    test("publishVote does not republish after a terminal challenge verification error", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const origCreateVote = account.pkc.createVote.bind(account.pkc);
      const createVote = vi
        .spyOn(account.pkc, "createVote")
        .mockImplementation(async (opts: any) => {
          const vote = await origCreateVote(opts);
          emitTerminalVerification(vote);
          return vote;
        });
      const onChallenge = vi.fn((_challenge: any, vote: any) =>
        vote.publishChallengeAnswers({ "0": "4" }),
      );
      const onChallengeVerification = vi.fn();

      await act(async () => {
        await accountsActions.publishVote({
          communityAddress: "sub.bso",
          commentCid: "cid",
          vote: 1,
          onChallenge,
          onChallengeVerification,
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 400));

      expect(createVote).toHaveBeenCalledTimes(1);
      expect(onChallenge).toHaveBeenCalledTimes(1);
      expect(onChallengeVerification).toHaveBeenCalledTimes(1);
      expect(onChallengeVerification.mock.calls[0][0].challengeErrors).toBeTruthy();
      expect(onChallengeVerification.mock.calls[0][2]).toEqual({ isRetrying: false });
    });
  });

  describe("publishComment onBeforeRepublish", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    // the first `failures` published comments fail their challenge verification without a terminal
    // error, so each is republished automatically; returns the published comments in order
    const failChallengeVerifications = (account: any, failures: number) => {
      const publishedComments: any[] = [];
      const origCreateComment = account.pkc.createComment.bind(account.pkc);
      const createComment = vi
        .spyOn(account.pkc, "createComment")
        .mockImplementation(async (opts: any) => {
          const comment = await origCreateComment(opts);
          const succeed = comment.simulateChallengeVerificationEvent.bind(comment);
          comment.simulateChallengeVerificationEvent = function () {
            publishedComments.push(this);
            if (publishedComments.length > failures) return succeed();
            // same order as pkc-js: the terminal states are set silently, then emitted after the
            // challengeverification event
            this.state = "stopped";
            this.publishingState = "failed";
            this.emit("challengeverification", {
              type: "CHALLENGEVERIFICATION",
              challengeSuccess: false,
            });
            this.emit("statechange", "stopped");
            this.emit("publishingstatechange", "failed");
          };
          return comment;
        });
      return { publishedComments, createComment };
    };
    const waitFor = async (condition: () => boolean) => {
      const start = Date.now();
      while (!condition() && Date.now() - start < 3000) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(condition()).toBe(true);
    };
    const getAccountComments = (account: any) =>
      accountsStore.getState().accountsComments[account.id] || [];

    test("runs before each automatic republish and publishes the options it returns", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const { publishedComments } = failChallengeVerifications(account, 2);
      let signatures = 0;
      const onBeforeRepublish = vi.fn(async (options: any) => ({
        ...options,
        author: { ...options.author, displayName: `signed ${++signatures}` },
      }));

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "republish signed",
          timestamp: 1,
          author: { displayName: "unsigned" },
          onChallenge: (_challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
          onBeforeRepublish,
        });
      });
      await waitFor(() => getAccountComments(account).some((comment: any) => comment.cid));

      expect(onBeforeRepublish).toHaveBeenCalledTimes(2);
      const [firstOptions] = onBeforeRepublish.mock.calls[0];
      const [secondOptions] = onBeforeRepublish.mock.calls[1];
      // the options about to be republished: the client's own, without callbacks, with a new timestamp
      expect(firstOptions).toEqual({
        communityAddress: "sub.bso",
        content: "republish signed",
        timestamp: expect.any(Number),
        author: { displayName: "unsigned" },
      });
      expect(firstOptions.timestamp).toBeGreaterThan(1);
      // each republish starts from the options the previous one returned
      expect(secondOptions.author.displayName).toBe("signed 1");

      expect(publishedComments.map((comment) => comment.author.displayName)).toEqual([
        "unsigned",
        "signed 1",
        "signed 2",
      ]);
      expect(publishedComments[2].timestamp).toBe(secondOptions.timestamp);
      // the account's own author fields are still merged in, as on the first publish
      expect(publishedComments[2].author.publicKey).toBe(account.signer.address);
      const [accountComment] = getAccountComments(account);
      expect(accountComment.author.displayName).toBe("signed 2");
      expect(accountComment.timestamp).toBe(secondOptions.timestamp);
      expect(accountComment.cid).toBe("republish signed cid");
    });

    test("applies wordfilters to the options it returns", async () => {
      communitiesStore.setState({
        communities: {
          "sub.bso": {
            address: "sub.bso",
            updatedAt: 1,
            challenges: [
              {
                publicOptions: {
                  "wordfilter/v1/rules": JSON.stringify([{ src: "plebbit", dst: "bitcoin" }]),
                },
              },
            ],
          },
        },
      } as any);
      const account = Object.values(accountsStore.getState().accounts)[0];
      const { publishedComments } = failChallengeVerifications(account, 1);

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "first",
          onChallenge: (_challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
          onBeforeRepublish: (options: any) => ({ ...options, content: "plebbit retry" }),
        });
      });
      await waitFor(() => getAccountComments(account).some((comment: any) => comment.cid));

      expect(publishedComments[1].content).toBe("bitcoin retry");
      expect(getAccountComments(account)[0].content).toBe("bitcoin retry");
    });

    test.each([
      ["rejects", async () => Promise.reject(new Error("signing failed")), "signing failed"],
      [
        "throws",
        () => {
          throw new Error("signing failed");
        },
        "signing failed",
      ],
      ["returns no options", () => undefined, "onBeforeRepublish did not return an object"],
    ])(
      "does not republish when onBeforeRepublish %s",
      async (_name, onBeforeRepublish, errorMessage) => {
        const account = Object.values(accountsStore.getState().accounts)[0];
        const { publishedComments, createComment } = failChallengeVerifications(account, 1);
        const onError = vi.fn();
        const onPublishingStateChange = vi.fn();

        await act(async () => {
          await accountsActions.publishComment({
            communityAddress: "sub.bso",
            content: "republish failed",
            onChallenge: (_challenge: any, comment: any) =>
              comment.publishChallengeAnswers({ "0": "4" }),
            onChallengeVerification: () => {},
            onError,
            onPublishingStateChange,
            onBeforeRepublish,
          });
        });
        await waitFor(() => onError.mock.calls.length > 0);
        await new Promise((resolve) => setTimeout(resolve, 100));

        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError.mock.calls[0][0].message).toContain(errorMessage);
        expect(onError.mock.calls[0][1]).toBe(publishedComments[0]);
        expect(onError.mock.calls[0][2]).toEqual({ final: true });
        // one options-validation call plus the first published comment, nothing republished
        expect(createComment).toHaveBeenCalledTimes(2);
        expect(publishedComments).toHaveLength(1);
        expect(onPublishingStateChange).toHaveBeenLastCalledWith("failed", publishedComments[0]);
        expect(
          onPublishingStateChange.mock.calls.filter(([state]) => state === "failed"),
        ).toHaveLength(1);
        const [accountComment] = getAccountComments(account);
        expect(accountComment.cid).toBeUndefined();
        expect(accountComment.error.message).toContain(errorMessage);
        expect(accountComment.state).toBe("stopped");
        expect(accountComment.publishingState).toBe("failed");
      },
    );

    test("is not called for a publish abandoned before its failed verification", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const { publishedComments, createComment } = failChallengeVerifications(account, 1);
      const onBeforeRepublish = vi.fn((options: any) => options);
      const onError = vi.fn();

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "abandoned before verification",
          onChallenge: async (_challenge: any, comment: any) => {
            // the verification is still in flight when the user abandons
            const answered = comment.publishChallengeAnswers({ "0": "4" });
            await accountsActions.deleteComment(0);
            await answered;
          },
          onChallengeVerification: () => {},
          onError,
          onBeforeRepublish,
        });
      });
      await waitFor(() => publishedComments.length === 1);
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(onBeforeRepublish).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
      expect(createComment).toHaveBeenCalledTimes(2);
      expect(getAccountComments(account)).toHaveLength(0);
    });

    test("does not republish or report an error when abandoned while onBeforeRepublish runs", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const { publishedComments, createComment } = failChallengeVerifications(account, 1);
      const onError = vi.fn();
      const onBeforeRepublish = vi.fn(async (options: any) => {
        await accountsActions.deleteComment(0);
        return { ...options, content: "signed too late" };
      });

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "abandoned while signing",
          onChallenge: (_challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
          onError,
          onBeforeRepublish,
        });
      });
      await waitFor(() => onBeforeRepublish.mock.results.length === 1);
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(onError).not.toHaveBeenCalled();
      // nothing is built from the returned options: only the first publish's two calls
      expect(createComment).toHaveBeenCalledTimes(2);
      expect(publishedComments).toHaveLength(1);
      expect(getAccountComments(account)).toHaveLength(0);
    });

    test("deleting during a retry write removes the new pending row and records its deletion", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const { publishedComments } = failChallengeVerifications(account, 1);
      const written = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const add = accountsDatabase.addAccountComment;
      const save = vi
        .spyOn(accountsDatabase, "addAccountComment")
        .mockImplementation(async (...args) => {
          const result = await add(...args);
          if (args[1].content === "replacement") {
            written.resolve();
            await release.promise;
          }
          return result;
        });
      try {
        await act(async () => {
          await accountsActions.publishComment({
            communityAddress: "sub.bso",
            content: "original",
            onChallenge: (_challenge: any, comment: any) =>
              comment.publishChallengeAnswers({ "0": "4" }),
            onChallengeVerification: () => {},
            onBeforeRepublish: (options: any) => ({ ...options, content: "replacement" }),
          });
        });
        await written.promise;
        expect(getAccountComments(account)[0].content).toBe("original");
        await accountsActions.deleteComment(0);
        expect(publishedComments).toHaveLength(1);
        const backup = JSON.parse(await accountsDatabase.getExportedAccountJson(account.id));
        expect(backup.accountComments).toEqual([]);
        expect(backup.account.syncMetadata.deletedComments).toEqual([
          expect.stringMatching(/^pending:/),
        ]);
      } finally {
        release.resolve();
        save.mockRestore();
      }
    });

    test("publishComment rejects a non-function onBeforeRepublish", async () => {
      await expect(
        accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "invalid republish callback",
          onBeforeRepublish: true,
          onChallenge: () => {},
          onChallengeVerification: () => {},
        }),
      ).rejects.toThrow("publishComment publishCommentOptions.onBeforeRepublish not a function");
    });

    test("without onBeforeRepublish republishes the same options with a new timestamp", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const { publishedComments, createComment } = failChallengeVerifications(account, 1);

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "republish unchanged",
          timestamp: 1,
          author: { displayName: "unsigned" },
          onChallenge: (_challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });
      await waitFor(() => getAccountComments(account).some((comment: any) => comment.cid));

      // options validation, the first published comment, the republished comment, then the clone
      // that updates the verified comment
      expect(createComment).toHaveBeenCalledTimes(4);
      expect(publishedComments).toHaveLength(2);
      const firstOptions = createComment.mock.calls[1][0] as any;
      const republishedOptions = createComment.mock.calls[2][0] as any;
      expect(firstOptions.timestamp).toBe(1);
      expect(republishedOptions.timestamp).toBeGreaterThan(1);
      expect({ ...republishedOptions, timestamp: 1 }).toEqual(firstOptions);
      expect(getAccountComments(account)[0].author.displayName).toBe("unsigned");
    });
  });

  describe("publish retry loops (challengeSuccess === false && lastChallenge)", () => {
    beforeEach(async () => {
      setPkcJs(createRetryPkcMock());
      await testUtils.resetDatabasesAndStores();
    });

    afterEach(() => {
      setPkcJs(PkcJsMock);
    });

    const expectRetryThenSuccess = async (verificationSpy: ReturnType<typeof vi.fn>) => {
      await vi.waitFor(() => expect(verificationSpy).toHaveBeenCalledTimes(2));
      expect(
        verificationSpy.mock.calls.map(([verification, , info]) => [
          verification.challengeSuccess,
          info,
        ]),
      ).toEqual([
        [false, { isRetrying: true }],
        [true, { isRetrying: false }],
      ]);
    };

    test("a failed verification before any challenge does not start a retry", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const create = account.pkc.createVote.bind(account.pkc);
      const createVote = vi
        .spyOn(account.pkc, "createVote")
        .mockImplementation(async (opts: any) => {
          const vote = await create(opts);
          vote.publish = async () => {
            vote.emit("challengeverification", { challengeSuccess: false });
          };
          return vote;
        });
      const onChallengeVerification = vi.fn();
      await act(async () => {
        await accountsActions.publishVote({
          communityAddress: "sub.bso",
          commentCid: "cid",
          vote: 1,
          onChallenge: vi.fn(),
          onChallengeVerification,
        });
      });
      await vi.waitFor(() =>
        expect(onChallengeVerification).toHaveBeenCalledWith(
          { challengeSuccess: false },
          expect.anything(),
          { isRetrying: false },
        ),
      );
      expect(createVote).toHaveBeenCalledTimes(1);
    });

    test("a failed replacement edit ends the retry and rolls back the original edit", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const create = account.pkc.createCommentEdit.bind(account.pkc);
      const error = Error("cannot create replacement");
      vi.spyOn(account.pkc, "createCommentEdit")
        .mockImplementationOnce(create)
        .mockRejectedValueOnce(error);
      const onChallengeVerification = vi.fn();
      const onError = vi.fn();
      await act(async () => {
        await accountsActions.publishCommentEdit({
          communityAddress: "sub.bso",
          commentCid: "cid",
          spoiler: true,
          onChallenge: (_challenge: any, edit: any) => edit.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification,
          onError,
        });
      });
      await vi.waitFor(() =>
        expect(onError).toHaveBeenCalledWith(error, expect.anything(), { final: true }),
      );
      expect(onChallengeVerification.mock.calls[0][2]).toEqual({ isRetrying: true });
      expect(accountsStore.getState().accountsEdits[account.id]?.["cid"]).toBeUndefined();
    });

    test("publishComment retries on challenge failure", async () => {
      const opts = {
        communityAddress: "sub.bso",
        content: "retry test",
        onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: vi.fn(),
      };

      await act(async () => {
        await accountsActions.publishComment(opts);
      });

      await expectRetryThenSuccess(opts.onChallengeVerification);
      const { accountsComments } = accountsStore.getState();
      const accountId = accountsStore.getState().activeAccountId;
      const comments = accountsComments[accountId!] || [];
      expect(comments.some((c: any) => c.content === "retry test")).toBe(true);
      expect(comments.some((c: any) => c.cid)).toBe(true);
    });

    test("publishComment ignores stale errors from a replaced retry comment", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const createdComments: any[] = [];
      const origCreateComment = account.pkc.createComment.bind(account.pkc);
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const comment = await origCreateComment(opts);
        createdComments.push(comment);
        return comment;
      });

      const onError = vi.fn();
      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "retry stale error",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
          onError,
        });
      });

      const start = Date.now();
      while (createdComments.length < 2 && Date.now() - start < 2000) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      expect(createdComments).toHaveLength(2);
      createdComments[0]?.listeners("error")?.[0]?.(new Error("stale retry error"));
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(onError).not.toHaveBeenCalled();
      const successStart = Date.now();
      while (Date.now() - successStart < 2000) {
        const currentComments = accountsStore.getState().accountsComments[account.id] || [];
        if (currentComments.some((comment: any) => comment.cid === "retry stale error cid")) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      const comments = accountsStore.getState().accountsComments[account.id] || [];
      expect(comments.some((comment: any) => comment.cid === "retry stale error cid")).toBe(true);
    });

    test("publishVote retries on challenge failure", async () => {
      const opts = {
        communityAddress: "sub.bso",
        commentCid: "cid",
        vote: 1,
        onChallenge: (ch: any, v: any) => v.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: vi.fn(),
      };

      await act(async () => {
        await accountsActions.publishVote(opts);
      });

      await expectRetryThenSuccess(opts.onChallengeVerification);
      const { accountsVotes } = accountsStore.getState();
      const accountId = accountsStore.getState().activeAccountId;
      expect(accountsVotes[accountId!]?.["cid"]).toBeDefined();
    });

    test("publishCommentEdit retries on challenge failure", async () => {
      const opts = {
        communityAddress: "sub.bso",
        commentCid: "cid",
        spoiler: true,
        onChallenge: (ch: any, e: any) => e.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: vi.fn(),
      };

      await act(async () => {
        await accountsActions.publishCommentEdit(opts);
      });

      await expectRetryThenSuccess(opts.onChallengeVerification);
      const { accountsEdits } = accountsStore.getState();
      const accountId = accountsStore.getState().activeAccountId;
      const edits = accountsEdits[accountId!]?.["cid"] || [];
      expect(edits.length).toBeGreaterThan(0);
    });

    test("publishCommentEdit awaits rollback before firing onError", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const accountId = accountsStore.getState().activeAccountId!;
      const origCreate = account.pkc.createCommentEdit.bind(account.pkc);
      const deleteAccountEdit = vi.spyOn(accountsDatabase, "deleteAccountEdit");
      vi.spyOn(account.pkc, "createCommentEdit").mockImplementation(async (opts: any) => {
        const publication = await origCreate(opts);
        vi.spyOn(publication, "publishChallengeAnswers").mockImplementation(async () => {
          const error = new Error(
            "Error from /lit/: CommentEditPubsubPublication is attempting to edit a comment while not being the original author of the comment",
          );
          // pkc-js stops the publication and sets publishingState "failed" before emitting an
          // error that ends the publish
          publication.state = "stopped";
          publication.emit("statechange", "stopped");
          publication.publishingState = "failed";
          publication.emit("error", error);
          publication.emit("error", error);
        });
        return publication;
      });

      let resolveOnError!: () => void;
      const onErrorSeen = new Promise<void>((resolve) => {
        resolveOnError = resolve;
      });
      const onError = vi.fn(async () => {
        expect(accountsStore.getState().accountsEdits[accountId]?.["cid"]).toBeUndefined();
        const persistedEdits = await accountsDatabase.getAccountEdits(accountId);
        expect(persistedEdits["cid"]).toBeUndefined();
        resolveOnError();
      });
      await act(async () => {
        await accountsActions.publishCommentEdit({
          communityAddress: "sub.bso",
          commentCid: "cid",
          deleted: true,
          onChallenge: (challenge: any, publication: any) =>
            publication.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
          onError,
        });
      });

      await onErrorSeen;

      expect(deleteAccountEdit).toHaveBeenCalledTimes(1);
      // the same error is reported once
      expect(onError).toHaveBeenCalledTimes(1);
      expect(accountsStore.getState().accountsEdits[accountId]?.["cid"]).toBeUndefined();

      const persistedEdits = await accountsDatabase.getAccountEdits(accountId);
      expect(persistedEdits["cid"]).toBeUndefined();
    });

    test("publishCommentEdit rolls back optimistic edit on terminal challengeverification failure", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const accountId = accountsStore.getState().activeAccountId!;
      const origCreate = account.pkc.createCommentEdit.bind(account.pkc);
      const createCommentEditSpy = vi
        .spyOn(account.pkc, "createCommentEdit")
        .mockImplementation(async (opts: any) => {
          const publication = await origCreate(opts);
          vi.spyOn(publication, "simulateChallengeVerificationEvent").mockImplementation(() => {
            publication.emit("challengeverification", {
              type: "CHALLENGEVERIFICATION",
              challengeRequestId: publication.challengeRequestId,
              challengeAnswerId: publication.challengeAnswerId,
              challengeSuccess: false,
              challengeErrors: {
                lit: "CommentEditPubsubPublication is attempting to edit a comment while not being the original author of the comment",
              },
            });
          });
          return publication;
        });

      const onChallengeVerification = vi.fn();
      await act(async () => {
        await accountsActions.publishCommentEdit({
          communityAddress: "sub.bso",
          commentCid: "cid",
          deleted: true,
          onChallenge: (challenge: any, publication: any) =>
            publication.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification,
        });
      });

      await new Promise((r) => setTimeout(r, 250));

      expect(onChallengeVerification).toHaveBeenCalledWith(
        expect.objectContaining({
          challengeSuccess: false,
          challengeErrors: expect.objectContaining({
            lit: expect.stringContaining("not being the original author"),
          }),
        }),
        expect.anything(),
        { isRetrying: false },
      );
      expect(createCommentEditSpy).toHaveBeenCalledTimes(1);
      expect(accountsStore.getState().accountsEdits[accountId]?.["cid"]).toBeUndefined();

      const persistedEdits = await accountsDatabase.getAccountEdits(accountId);
      expect(persistedEdits["cid"]).toBeUndefined();
    });

    test("publishCommentEdit rollback preserves older identical edits for the same comment", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1000);
      const existingEdit = {
        commentCid: "cid",
        communityAddress: "sub.bso",
        deleted: true,
        timestamp: 1,
        clientId: "existing-edit",
      };
      await accountsDatabase.addAccountEdit(account.id, existingEdit as any);
      accountsStore.setState(({ accountsEdits }) => ({
        accountsEdits: {
          ...accountsEdits,
          [account.id]: {
            ...accountsEdits[account.id],
            cid: [existingEdit],
          },
        },
      }));

      const origCreate = account.pkc.createCommentEdit.bind(account.pkc);
      vi.spyOn(account.pkc, "createCommentEdit").mockImplementation(async (opts: any) => {
        const publication = await origCreate(opts);
        vi.spyOn(publication, "publishChallengeAnswers").mockImplementation(async () => {
          publication.state = "stopped";
          publication.emit("statechange", "stopped");
          publication.publishingState = "failed";
          publication.emit("error", new Error("terminal delete failure"));
        });
        return publication;
      });

      await act(async () => {
        await accountsActions.publishCommentEdit({
          communityAddress: "sub.bso",
          commentCid: "cid",
          deleted: true,
          onChallenge: (challenge: any, publication: any) =>
            publication.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      await new Promise((r) => setTimeout(r, 200));
      nowSpy.mockRestore();

      const remainingStateEdits = accountsStore.getState().accountsEdits[account.id]?.["cid"];
      expect(remainingStateEdits).toHaveLength(1);
      expect(remainingStateEdits?.[0]).toMatchObject(existingEdit);

      const persistedEdits = await accountsDatabase.getAccountEdits(account.id);
      expect(persistedEdits["cid"]).toHaveLength(1);
      expect(persistedEdits["cid"][0]).toMatchObject(existingEdit);
    });

    test("publishCommentEdit keeps optimistic edit when a later error happens after challenge success", async () => {
      setPkcJs(PkcJsMock);
      await testUtils.resetDatabasesAndStores();
      const account = Object.values(accountsStore.getState().accounts)[0];
      const accountId = accountsStore.getState().activeAccountId!;
      const origCreate = account.pkc.createCommentEdit.bind(account.pkc);
      vi.spyOn(account.pkc, "createCommentEdit").mockImplementation(async (opts: any) => {
        const publication = await origCreate(opts);
        const origPublishChallengeAnswers = publication.publishChallengeAnswers.bind(publication);
        vi.spyOn(publication, "publishChallengeAnswers").mockImplementation(async (...args) => {
          await origPublishChallengeAnswers(...args);
          publication.emit("error", new Error("post-success error"));
        });
        return publication;
      });

      let resolveOnError!: () => void;
      const onErrorSeen = new Promise<void>((resolve) => {
        resolveOnError = resolve;
      });
      const onError = vi.fn(() => {
        resolveOnError();
      });

      await act(async () => {
        await accountsActions.publishCommentEdit({
          communityAddress: "sub.bso",
          commentCid: "cid",
          deleted: true,
          onChallenge: (challenge: any, publication: any) =>
            publication.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
          onError,
        });
      });

      await onErrorSeen;

      const storedEdits = accountsStore.getState().accountsEdits[accountId]?.["cid"] || [];
      expect(storedEdits).toHaveLength(1);
      const persistedEdits = await accountsDatabase.getAccountEdits(accountId);
      expect(persistedEdits["cid"]).toHaveLength(1);
      expect(onError).toHaveBeenCalledTimes(1);
    });

    test("publishCommentModeration retries on challenge failure", async () => {
      const opts = {
        communityAddress: "sub.bso",
        commentCid: "cid",
        commentModeration: { locked: true },
        onChallenge: (ch: any, m: any) => m.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: vi.fn(),
      };

      await act(async () => {
        await accountsActions.publishCommentModeration(opts);
      });

      await expectRetryThenSuccess(opts.onChallengeVerification);
      const { accountsEdits } = accountsStore.getState();
      const accountId = accountsStore.getState().activeAccountId;
      const mods = accountsEdits[accountId!]?.["cid"] || [];
      expect(mods.length).toBeGreaterThan(0);
    });

    test("publishCommunityEdit retries on challenge failure", async () => {
      const opts = {
        title: "edited",
        onChallenge: (ch: any, e: any) => e.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: vi.fn(),
      };

      await act(async () => {
        await accountsActions.publishCommunityEdit("remote-sub.bso", opts);
      });

      await expectRetryThenSuccess(opts.onChallengeVerification);
      const accountId = accountsStore.getState().activeAccountId!;
      const storedEdits =
        accountsStore.getState().accountsEdits[accountId]?.["remote-sub.bso"] || [];
      expect(storedEdits).toHaveLength(1);
      expect(storedEdits[0].title).toBeUndefined();
      expect(storedEdits[0].communityEdit?.title).toBe("edited");
      expect(
        accountsStore.getState().accountsEditsSummaries[accountId]?.["remote-sub.bso"]?.title,
      ).toEqual({ timestamp: storedEdits[0].timestamp, value: "edited" });
      const persistedEdits = await accountsDatabase.getAccountEdits(accountId);
      expect(persistedEdits["remote-sub.bso"]).toHaveLength(1);
    });
  });

  describe("community publication payloads", () => {
    beforeEach(async () => {
      setPkcJs(PkcJsMock);
      await testUtils.resetDatabasesAndStores();
    });

    test("publication actions persist and emit current community fields", async () => {
      const waitForStore = async (condition: () => boolean) => {
        const start = Date.now();
        while (Date.now() - start < 2000) {
          await act(async () => {});
          if (condition()) {
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error("timed out waiting for store update");
      };

      let remoteVotePublication: any;
      let remoteCommentEditPublication: any;
      let remoteCommentModerationPublication: any;

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "mixed comment",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });
      await waitForStore(
        () =>
          !!accountsStore.getState().accountsComments[
            accountsStore.getState().activeAccountId!
          ]?.[0]?.cid,
      );

      await act(async () => {
        await accountsActions.publishVote({
          communityAddress: "sub.bso",
          commentCid: "mixed cid",
          vote: 1,
          onChallenge: (ch: any, v: any) => {
            remoteVotePublication = v;
            v.publishChallengeAnswers({ "0": "4" });
          },
          onChallengeVerification: (_verification: any, v: any) => {
            remoteVotePublication = v;
          },
        });
      });
      await waitForStore(() => remoteVotePublication?.communityAddress === "sub.bso");

      await act(async () => {
        await accountsActions.publishCommentEdit({
          communityAddress: "sub.bso",
          commentCid: "mixed cid",
          spoiler: true,
          onChallenge: (ch: any, e: any) => {
            remoteCommentEditPublication = e;
            e.publishChallengeAnswers({ "0": "4" });
          },
          onChallengeVerification: (_verification: any, e: any) => {
            remoteCommentEditPublication = e;
          },
        });
      });
      await waitForStore(() => remoteCommentEditPublication?.communityAddress === "sub.bso");

      await act(async () => {
        await accountsActions.publishCommentModeration({
          communityAddress: "sub.bso",
          commentCid: "mixed cid",
          commentModeration: { locked: true },
          onChallenge: (ch: any, m: any) => {
            remoteCommentModerationPublication = m;
            m.publishChallengeAnswers({ "0": "4" });
          },
          onChallengeVerification: (_verification: any, m: any) => {
            remoteCommentModerationPublication = m;
          },
        });
      });
      await waitForStore(() => remoteCommentModerationPublication?.communityAddress === "sub.bso");

      let remoteCommunityEditPublication: any;
      await act(async () => {
        await accountsActions.publishCommunityEdit("remote-sub.bso", {
          title: "mixed edit",
          onChallenge: (ch: any, e: any) => {
            remoteCommunityEditPublication = e;
            e.publishChallengeAnswers({ "0": "4" });
          },
          onChallengeVerification: (_verification: any, e: any) => {
            remoteCommunityEditPublication = e;
          },
        });
      });
      await waitForStore(
        () => remoteCommunityEditPublication?.communityAddress === "remote-sub.bso",
      );

      const { accountsComments, accountsVotes, accountsEdits, activeAccountId } =
        accountsStore.getState();
      const accountId = activeAccountId!;
      const storedComment = accountsComments[accountId][0];
      const storedVote = accountsVotes[accountId]["mixed cid"];
      const storedEdits = accountsEdits[accountId]["mixed cid"] || [];

      expect(storedComment.communityAddress).toBe("sub.bso");
      expect(storedComment.shortCommunityAddress).toBeDefined();
      expect(storedVote.communityAddress).toBe("sub.bso");
      expect(remoteVotePublication.communityAddress).toBe("sub.bso");
      expect(storedEdits).toHaveLength(2);
      for (const storedEdit of storedEdits) {
        expect(storedEdit.communityAddress).toBe("sub.bso");
      }
      expect(remoteCommentEditPublication.communityAddress).toBe("sub.bso");
      expect(remoteCommentModerationPublication.communityAddress).toBe("sub.bso");
      expect(remoteCommunityEditPublication.communityAddress).toBe("remote-sub.bso");
    });
  });

  describe("abandoned publish-session branches", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    test("publishComment reports the pending comment before persistence completes", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const originalAddAccountComment = accountsDatabase.addAccountComment.bind(accountsDatabase);
      const events: string[] = [];
      let markPersistenceStarted!: () => void;
      let releasePersistence!: () => void;
      const persistenceStarted = new Promise<void>((resolve) => {
        markPersistenceStarted = resolve;
      });
      const persistenceBlocked = new Promise<void>((resolve) => {
        releasePersistence = resolve;
      });

      vi.spyOn(accountsDatabase, "addAccountComment").mockImplementation(async (...args) => {
        events.push("persistence");
        markPersistenceStarted();
        await persistenceBlocked;
        return originalAddAccountComment(...args);
      });
      const createCommentSpy = vi.spyOn(account.pkc, "createComment");
      const onPendingComment = vi.fn(() => {
        events.push("pending");
      });

      const publishPromise = accountsActions.publishComment({
        communityAddress: "sub.bso",
        content: "pending-before-persistence",
        onPendingComment,
        onChallenge: (challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      await persistenceStarted;
      try {
        expect(events).toEqual(["pending", "persistence"]);
        expect(onPendingComment).toHaveBeenCalledTimes(1);
        expect(onPendingComment.mock.calls[0][0]).toBe(0);
        expect(onPendingComment.mock.calls[0][1]).toEqual(
          expect.objectContaining({
            accountId: account.id,
            communityAddress: "sub.bso",
            content: "pending-before-persistence",
            index: 0,
          }),
        );
        expect(
          createCommentSpy.mock.calls.every(
            ([createCommentOptions]) => !("onPendingComment" in createCommentOptions),
          ),
        ).toBe(true);
      } finally {
        releasePersistence();
        await publishPromise;
      }
    });

    test("publishComment reports the shifted index after an earlier deletion", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      await accountsActions.publishComment({
        communityAddress: "sub.bso",
        content: "earlier comment",
        onChallenge: (challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      const originalAddAccountComment = accountsDatabase.addAccountComment.bind(accountsDatabase);
      let markPersistenceStarted!: () => void;
      let releasePersistence!: () => void;
      const persistenceStarted = new Promise<void>((resolve) => {
        markPersistenceStarted = resolve;
      });
      const persistenceBlocked = new Promise<void>((resolve) => {
        releasePersistence = resolve;
      });
      vi.spyOn(accountsDatabase, "addAccountComment").mockImplementation(async (...args) => {
        if (args[1]?.content === "shifted pending comment") {
          markPersistenceStarted();
          await persistenceBlocked;
        }
        return originalAddAccountComment(...args);
      });
      const onPendingCommentIndex = vi.fn();
      const onPendingComment = vi.fn();

      const publishPromise = accountsActions.publishComment({
        communityAddress: "sub.bso",
        content: "shifted pending comment",
        onPendingComment,
        _onPendingCommentIndex: onPendingCommentIndex,
        onChallenge: (challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });
      await persistenceStarted;
      await accountsActions.deleteComment(0);
      releasePersistence();
      const publishedComment = await publishPromise;

      expect(onPendingComment).toHaveBeenNthCalledWith(
        1,
        1,
        expect.objectContaining({ content: "shifted pending comment", index: 1 }),
      );
      expect(onPendingComment).toHaveBeenNthCalledWith(
        2,
        0,
        expect.objectContaining({ content: "shifted pending comment", index: 0 }),
      );
      expect(onPendingCommentIndex).toHaveBeenCalledWith(
        0,
        expect.objectContaining({ content: "shifted pending comment", index: 0 }),
        expect.any(Function),
      );
      expect(publishedComment).toEqual(
        expect.objectContaining({ content: "shifted pending comment", index: 0 }),
      );
      expect(accountsStore.getState().accountsComments[account.id][0]).toEqual(
        expect.objectContaining({ content: "shifted pending comment", index: 0 }),
      );
    });

    test("overlapping publishComment calls save their pending comments on separate rows", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const onPendingComment = vi.fn();
      const publishOptions = (content: string) => ({
        communityAddress: "sub.bso",
        content,
        onPendingComment,
        onChallenge: (challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      const [firstComment, secondComment] = await Promise.all([
        accountsActions.publishComment(publishOptions("first overlapping")),
        accountsActions.publishComment(publishOptions("second overlapping")),
      ]);

      expect([firstComment.index, secondComment.index].sort()).toEqual([0, 1]);
      expect(onPendingComment.mock.calls.map(([index]) => index).sort()).toEqual([0, 1]);
      const pendingComments = accountsStore.getState().accountsComments[account.id];
      expect(pendingComments).toHaveLength(2);
      expect(pendingComments[firstComment.index].content).toBe("first overlapping");
      expect(pendingComments[secondComment.index].content).toBe("second overlapping");

      await vi.waitFor(() =>
        expect(
          accountsStore.getState().accountsComments[account.id].filter((comment) => comment.cid),
        ).toHaveLength(2),
      );
      const publishedComments = accountsStore.getState().accountsComments[account.id];
      expect(publishedComments[firstComment.index].cid).toBe("first overlapping cid");
      expect(publishedComments[secondComment.index].cid).toBe("second overlapping cid");
      const persistedComments = await accountsDatabase.getAccountComments(account.id);
      expect(persistedComments.map((comment: any) => comment.content).sort()).toEqual([
        "first overlapping",
        "second overlapping",
      ]);
    });

    test("publishComment persists when onPendingComment throws", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const callbackError = new Error("pending callback failed");

      await expect(
        accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "persist after pending callback error",
          onPendingComment: () => {
            throw callbackError;
          },
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        }),
      ).resolves.toEqual(
        expect.objectContaining({
          accountId: account.id,
          content: "persist after pending callback error",
          index: 0,
        }),
      );
      expect(accountsStore.getState().accountsComments[account.id][0]).toEqual(
        expect.objectContaining({
          content: "persist after pending callback error",
          index: 0,
        }),
      );
    });

    test("publishComment isolates persisted data from pending callback mutations", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      let pendingSnapshot: any;

      await accountsActions.publishComment({
        communityAddress: "sub.bso",
        content: "original pending content",
        onPendingComment: (_index, pendingComment) => {
          pendingSnapshot = pendingComment;
          pendingComment.content = "mutated callback content";
        },
        onChallenge: (challenge: any, comment: any) =>
          comment.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      expect(pendingSnapshot.content).toBe("mutated callback content");
      expect(accountsStore.getState().accountsComments[account.id][0].content).toBe(
        "original pending content",
      );
      const persistedComments = await accountsDatabase.getAccountComments(account.id);
      expect(persistedComments[0].content).toBe("original pending content");
    });

    test("publishComment persists when async onPendingComment rejects", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];

      await expect(
        accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "persist after async pending callback error",
          onPendingComment: async () => {
            throw new Error("async pending callback failed");
          },
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        }),
      ).resolves.toEqual(
        expect.objectContaining({
          accountId: account.id,
          content: "persist after async pending callback error",
          index: 0,
        }),
      );
      expect(accountsStore.getState().accountsComments[account.id][0]).toEqual(
        expect.objectContaining({
          content: "persist after async pending callback error",
          index: 0,
        }),
      );
    });

    test.each([true, false, 0, ""])(
      "publishComment rejects non-function onPendingComment %j",
      async (onPendingComment) => {
        await expect(
          accountsActions.publishComment({
            communityAddress: "sub.bso",
            content: "invalid pending callback",
            onPendingComment,
            onChallenge: () => {},
            onChallengeVerification: () => {},
          }),
        ).rejects.toThrow("publishComment publishCommentOptions.onPendingComment not a function");
      },
    );

    test("deleteComment abandons pending publish session, no-op mutation when session removed", async () => {
      const rendered = renderHook(() => {
        const { accountsComments, activeAccountId } = accountsStore.getState();
        const comments =
          activeAccountId && accountsComments ? accountsComments?.[activeAccountId] || [] : [];
        return {
          comments,
          publishComment: accountsActions.publishComment,
          deleteComment: accountsActions.deleteComment,
        };
      });
      const waitFor = testUtils.createWaitFor(rendered);

      // publish a comment
      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "to delete",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      await waitFor(() => (rendered.result.current.comments?.length ?? 0) >= 1);

      // delete before challenge completes - abandons session
      await act(async () => {
        await accountsActions.deleteComment(0);
      });

      await waitFor(() => (rendered.result.current.comments?.length ?? 0) === 0);
      expect(rendered.result.current.comments?.length).toBe(0);
    });

    test("deleteComment does not recreate a deleted pending comment after delayed link metadata save", async () => {
      let resolveDimensions: ((value: any) => void) | undefined;
      const utilsMod = await import("./utils");
      vi.spyOn(utilsMod, "fetchCommentLinkDimensions").mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveDimensions = resolve;
          }) as any,
      );

      const rendered = renderHook(() => {
        const { accountsComments, activeAccountId } = accountsStore.getState();
        const comments =
          activeAccountId && accountsComments ? accountsComments?.[activeAccountId] || [] : [];
        return {
          comments,
          publishComment: accountsActions.publishComment,
          deleteComment: accountsActions.deleteComment,
        };
      });
      const waitFor = testUtils.createWaitFor(rendered);

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "link-delete",
          link: "https://example.com/image.png",
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      await waitFor(() => (rendered.result.current.comments?.length ?? 0) >= 1);

      await act(async () => {
        await accountsActions.deleteComment(0);
      });

      await act(async () => {
        resolveDimensions?.({
          linkWidth: 100,
          linkHeight: 50,
          linkHtmlTagName: "img",
        });
      });

      await new Promise((r) => setTimeout(r, 100));
      expect(rendered.result.current.comments?.length).toBe(0);
    });

    test("deleting an earlier comment does not let a later pending publish reuse another session", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const origCreateComment = account.pkc.createComment.bind(account.pkc);
      const createCommentCallCounts: Record<string, number> = {};
      const liveCommentsByContent: Record<string, any> = {};
      const waitForAccountComments = async (
        predicate: (accountComments: any[]) => boolean,
        timeout = 2000,
      ) => {
        const start = Date.now();
        while (Date.now() - start < timeout) {
          await act(async () => {});
          const accountComments = accountsStore.getState().accountsComments[account.id] || [];
          if (predicate(accountComments)) {
            return accountComments;
          }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error("timed out waiting for account comments");
      };

      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const content = opts.content || "";
        createCommentCallCounts[content] = (createCommentCallCounts[content] || 0) + 1;
        const comment = await origCreateComment(opts);

        if (createCommentCallCounts[content] % 2 === 0) {
          liveCommentsByContent[content] = comment;
          if (content === "second-pending") {
            vi.spyOn(comment, "publish").mockImplementation(async () => {
              comment.state = "publishing";
              comment.publishingState = "publishing-challenge-request";
              comment.emit("statechange", "publishing");
              comment.emit("publishingstatechange", "publishing-challenge-request");
            });
          }
        }

        return comment;
      });

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "first-pending",
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });
      await waitForAccountComments((accountComments) => accountComments.length >= 1);

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "second-pending",
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });
      await waitForAccountComments((accountComments) => accountComments.length >= 2);

      await act(async () => {
        await accountsActions.deleteComment(0);
      });
      await waitForAccountComments(
        (accountComments) =>
          accountComments.length === 1 && accountComments[0]?.content === "second-pending",
      );

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "third-pending",
          onChallenge: (challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });
      await waitForAccountComments(
        (accountComments) =>
          accountComments.length >= 2 && accountComments[1]?.content === "third-pending",
      );

      await act(async () => {
        liveCommentsByContent["second-pending"]?.emit(
          "publishingstatechange",
          "waiting-challenge-verification",
        );
      });

      const accountComments = accountsStore.getState().accountsComments[account.id] || [];
      expect(accountComments[0]?.publishingState).toBe("waiting-challenge-verification");
      expect(accountComments[1]?.content).toBe("third-pending");
      expect(accountComments[1]?.publishingState).not.toBe("waiting-challenge-verification");
    });

    test("subscribe already subscribed throws", async () => {
      await act(async () => {
        await accountsActions.subscribe("sub1.bso");
      });
      await expect(accountsActions.subscribe("sub1.bso")).rejects.toThrow("already subscribed");
    });

    test("subscribe initializes undefined subscriptions", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0] as any;
      accountsStore.setState(({ accounts }) => ({
        accounts: {
          ...accounts,
          [account.id]: { ...account, subscriptions: undefined },
        },
      }));

      await act(async () => {
        await accountsActions.subscribe("sub-init.bso");
      });

      expect(accountsStore.getState().accounts[account.id].subscriptions).toContain("sub-init.bso");
    });

    test("unsubscribe already unsubscribed throws", async () => {
      await expect(accountsActions.unsubscribe("never-subscribed.bso")).rejects.toThrow(
        "already unsubscribed",
      );
    });

    test("unsubscribe handles undefined subscriptions", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0] as any;
      accountsStore.setState(({ accounts }) => ({
        accounts: {
          ...accounts,
          [account.id]: { ...account, subscriptions: undefined },
        },
      }));

      await expect(accountsActions.unsubscribe("never-subscribed.bso")).rejects.toThrow(
        "already unsubscribed",
      );
    });

    test("abandonAndStopPublishSession when comment has no stop: skips stop (branch 58)", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const origCreateComment = account.pkc.createComment.bind(account.pkc);
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const c = await origCreateComment(opts);
        (c as any).stop = undefined;
        return c;
      });

      const rendered = renderHook(() => {
        const { accountsComments, activeAccountId } = accountsStore.getState();
        const comments =
          activeAccountId && accountsComments ? accountsComments?.[activeAccountId] || [] : [];
        return { comments };
      });
      const waitFor = testUtils.createWaitFor(rendered);

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "no-stop",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      await waitFor(() => (rendered.result.current.comments?.length ?? 0) >= 1);

      await act(async () => {
        await accountsActions.deleteComment(0);
      });

      await new Promise((r) => setTimeout(r, 50));
      expect(rendered.result.current.comments?.length).toBe(0);
      vi.restoreAllMocks();
    });

    test("abandonAndStopPublishSession when stop throws: logs error (line 62)", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const origCreateComment = account.pkc.createComment.bind(account.pkc);
      let stopThrew = false;
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const c = await origCreateComment(opts);
        vi.spyOn(c, "stop").mockImplementation(() => {
          stopThrew = true;
          throw new Error("stop failed");
        });
        return c;
      });

      const publishPromise = accountsActions.publishComment({
        communityAddress: "sub.bso",
        content: "to-abandon",
        onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
      });

      const pendingStart = Date.now();
      while (
        !(accountsStore.getState().accountsComments[account.id] || []).length &&
        Date.now() - pendingStart < 2000
      ) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }

      await act(async () => {
        await accountsActions.deleteComment(0);
      });

      await new Promise((r) => setTimeout(r, 50));
      expect(stopThrew).toBe(true);
      await publishPromise;
    });

    test("error handler no-op when session abandoned", async () => {
      let commentRef: any;
      const account = Object.values(accountsStore.getState().accounts)[0];
      const origCreate = account.pkc.createComment.bind(account.pkc);
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const c = await origCreate(opts);
        commentRef = c;
        return c;
      });

      const rendered = renderHook(() => {
        const { accountsComments, activeAccountId } = accountsStore.getState();
        const comments =
          activeAccountId && accountsComments ? accountsComments?.[activeAccountId] || [] : [];
        return {
          comments,
          publishComment: accountsActions.publishComment,
          deleteComment: accountsActions.deleteComment,
        };
      });
      const waitFor = testUtils.createWaitFor(rendered);

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "err-test",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      await waitFor(() => (rendered.result.current.comments?.length ?? 0) >= 1);

      // delete immediately - abandons; any subsequent error/publishingstatechange should no-op
      await act(async () => {
        await accountsActions.deleteComment(0);
      });

      commentRef?.listeners("error")?.[0]?.(new Error("abandoned error"));
      commentRef?.listeners("publishingstatechange")?.[0]?.("abandoned");
      await new Promise((r) => setTimeout(r, 50));
      expect(rendered.result.current.comments?.length).toBe(0);
    });

    test("deleteComment handles missing account comments bucket", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      accountsStore.setState(({ accountsComments }) => ({
        accountsComments: {
          ...accountsComments,
          [account.id]: undefined as any,
        },
      }));

      await expect(accountsActions.deleteComment(0)).rejects.toThrow("no comments for account");
    });

    test("publishComment error handler no-op when accountComment not in state yet", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      let commentRef: any;
      const origCreate = account.pkc.createComment.bind(account.pkc);
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const c = await origCreate(opts);
        commentRef = c;
        return c;
      });

      const onError = vi.fn();
      const publishPromise = accountsActions.publishComment({
        communityAddress: "sub.bso",
        content: "err-no-state",
        onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
        onChallengeVerification: () => {},
        onError,
      });

      const pendingStart = Date.now();
      while (
        (!commentRef || !(accountsStore.getState().accountsComments[account.id] || []).length) &&
        Date.now() - pendingStart < 2000
      ) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      accountsStore.setState(({ accountsComments }) => ({
        accountsComments: {
          ...accountsComments,
          [account.id]: [],
        },
      }));
      commentRef?.emit("error", new Error("test error"));

      await new Promise((r) => setTimeout(r, 50));
      expect(onError).toHaveBeenCalled();
      await publishPromise;
    });

    test("publishComment error and onError callback when comment emits error", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const origCreate = account.pkc.createComment.bind(account.pkc);
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const c = await origCreate(opts);
        const origPublish = c.publish.bind(c);
        vi.spyOn(c, "publish").mockImplementation(async () => {
          c.emit("error", new Error("publish error"));
        });
        return c;
      });

      const onError = vi.fn();
      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "err-cb",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
          onError,
        });
      });

      await new Promise((r) => setTimeout(r, 100));
      expect(onError).toHaveBeenCalled();
    });

    test("publishComment onPublishingStateChange callback", async () => {
      const onPublishingStateChange = vi.fn();
      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "state-change",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
          onPublishingStateChange,
        });
      });

      await new Promise((r) => setTimeout(r, 150));
      expect(onPublishingStateChange).toHaveBeenCalled();
    });

    test("publishCommentModeration initializes missing account edits bucket", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      accountsStore.setState(({ accountsEdits }) => ({
        accountsEdits: {
          ...accountsEdits,
          [account.id]: undefined as any,
        },
      }));

      await act(async () => {
        await accountsActions.publishCommentModeration({
          communityAddress: "sub.bso",
          commentCid: "cid",
          commentModeration: { removed: true },
          onChallenge: (challenge: any, moderation: any) =>
            moderation.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        } as any);
      });

      expect(accountsStore.getState().accountsEdits[account.id].cid).toHaveLength(1);
      expect(accountsStore.getState().accountsEditsSummaries[account.id]?.cid).toBeDefined();
    });

    test("publishCommentEdit keeps accountsEditsLoaded false until lazy hydration completes", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      accountsStore.setState(({ accountsEditsLoaded }) => ({
        accountsEditsLoaded: {
          ...accountsEditsLoaded,
          [account.id]: false,
        },
      }));

      await act(async () => {
        await accountsActions.publishCommentEdit({
          communityAddress: "sub.bso",
          commentCid: "cold-history-cid",
          spoiler: true,
          onChallenge: (challenge: any, edit: any) => edit.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        } as any);
      });

      expect(accountsStore.getState().accountsEditsLoaded[account.id]).toBe(false);
    });

    test("publishCommentModeration keeps accountsEditsLoaded false until lazy hydration completes", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      accountsStore.setState(({ accountsEditsLoaded }) => ({
        accountsEditsLoaded: {
          ...accountsEditsLoaded,
          [account.id]: false,
        },
      }));

      await act(async () => {
        await accountsActions.publishCommentModeration({
          communityAddress: "sub.bso",
          commentCid: "cold-history-moderation-cid",
          commentModeration: { removed: true },
          onChallenge: (challenge: any, moderation: any) =>
            moderation.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        } as any);
      });

      expect(accountsStore.getState().accountsEditsLoaded[account.id]).toBe(false);
    });

    test("publishComment with link fetches dimensions and onPublishingStateChange", async () => {
      const utilsMod = await import("./utils");
      vi.spyOn(utilsMod, "fetchCommentLinkDimensions").mockResolvedValue({
        linkWidth: 100,
        linkHeight: 50,
        linkHtmlTagName: "img",
      });

      const onPublishingStateChange = vi.fn();
      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "with link",
          link: "https://example.com/image.png",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
          onPublishingStateChange,
        });
      });

      await new Promise((r) => setTimeout(r, 150));
      expect(onPublishingStateChange).toHaveBeenCalledWith("fetching-link-dimensions");
    });

    test("publishComment with clients.chainProviders triggers chainTicker callback", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const EventEmitter = (await import("events")).default;
      const chainClient = new EventEmitter();
      const origCreate = account.pkc.createComment.bind(account.pkc);
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const c = await origCreate(opts);
        (c as any).clients = {
          chainProviders: {
            eth: { "http://rpc": chainClient },
          },
        };
        setTimeout(() => chainClient.emit("statechange", "connected"), 5);
        return c;
      });

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "chain",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      await new Promise((r) => setTimeout(r, 100));
    });

    test("maybeUpdateAccountComment returns {} when accountComment not in state (stmt 783, 806)", () => {
      const { maybeUpdateAccountComment } = accountsActions;
      const account = Object.values(accountsStore.getState().accounts)[0];
      const emptyAccountsComments = { [account.id]: [] };
      const result = maybeUpdateAccountComment(emptyAccountsComments, account.id, 0, () => {});
      expect(result).toEqual({});
    });

    test("publishComment publishingstatechange when accountComment not in state yet: returns {} (line 788)", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const origCreate = account.pkc.createComment.bind(account.pkc);
      let commentRef: any;
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const c = await origCreate(opts);
        commentRef = c;
        // Clear state after listeners are set up, then emit so listener sees no accountComment
        setTimeout(() => {
          accountsStore.setState(({ accountsComments }) => ({
            accountsComments: { ...accountsComments, [account.id]: [] },
          }));
        }, 50);
        setTimeout(() => c.emit("publishingstatechange", "pending"), 80);
        return c;
      });

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "no-state-pub",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      await new Promise((r) => setTimeout(r, 150));
    });

    test("publishComment clientsOnStateChange when accountComment not in state yet: returns {}", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const EventEmitter = (await import("events")).default;
      const ipfsClient = new EventEmitter();
      const origCreate = account.pkc.createComment.bind(account.pkc);
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const c = await origCreate(opts);
        (c as any).clients = {
          ipfsGateways: { "https://ipfs.io": ipfsClient },
        };
        // Clear state after listeners are set up, then emit so callback sees no accountComment
        setTimeout(() => {
          accountsStore.setState(({ accountsComments }) => ({
            accountsComments: {
              ...accountsComments,
              [account.id]: [],
            },
          }));
        }, 50);
        setTimeout(() => ipfsClient.emit("statechange", "connected"), 80);
        return c;
      });

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "no-state",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      await new Promise((r) => setTimeout(r, 150));
    });

    test("publishComment with clients.ipfsGateways does not disrupt the pending comment state", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const EventEmitter = (await import("events")).default;
      const ipfsClient = new EventEmitter();
      const origCreate = account.pkc.createComment.bind(account.pkc);
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const c = await origCreate(opts);
        (c as any).clients = {
          ipfsGateways: { "https://ipfs.io": ipfsClient },
        };
        setTimeout(() => ipfsClient.emit("statechange", "connected"), 5);
        return c;
      });

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "ipfs",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      await new Promise((r) => setTimeout(r, 100));
      const comments = accountsStore.getState().accountsComments[account.id] || [];
      expect(comments.find((c: any) => c.content === "ipfs")).toBeDefined();
    });

    test("publishComment publish throws: stores error on the pending comment and calls onError", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const origCreate = account.pkc.createComment.bind(account.pkc);
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const c = await origCreate(opts);
        vi.spyOn(c, "publish").mockRejectedValueOnce(new Error("publish failed"));
        return c;
      });

      const onError = vi.fn();
      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "fail",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
          onError,
        });
      });

      await new Promise((r) => setTimeout(r, 100));
      expect(onError).toHaveBeenCalled();
      const comments = accountsStore.getState().accountsComments[account.id] || [];
      expect(comments[0]?.error?.message).toBe("publish failed");
      expect(comments[0]?.errors?.map((error: Error) => error.message)).toEqual(["publish failed"]);
    });

    test("publishComment stores terminal publication state, reports the error that ended it and ignores later errors", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const origCreate = account.pkc.createComment.bind(account.pkc);
      let commentRef: any;
      let resolveCommentCreated!: () => void;
      const commentCreated = new Promise<void>((resolve) => {
        resolveCommentCreated = resolve;
      });
      vi.spyOn(account.pkc, "createComment").mockImplementation(async (opts: any) => {
        const c = await origCreate(opts);
        commentRef = c;
        resolveCommentCreated();
        vi.spyOn(c, "publish").mockResolvedValueOnce(undefined);
        return c;
      });

      const onError = vi.fn();
      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "terminal-state",
          onChallenge: () => {},
          onChallengeVerification: () => {},
          onError,
        });
      });

      await commentCreated;
      // like pkc-js 0.0.154 when the publishingState was already "failed": the publication stops,
      // the teardown is awaited, then the error that ended it is emitted
      const finalError = new Error("final error");
      await act(async () => {
        commentRef.publishingState = "failed";
        commentRef.emit("publishingstatechange", "failed");
        commentRef.state = "stopped";
        commentRef.emit("statechange", "stopped");
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
      commentRef.emit("error", finalError);
      await Promise.resolve();
      commentRef.emit("error", new Error("late error"));
      await new Promise((resolve) => setTimeout(resolve, 25));

      const comments = accountsStore.getState().accountsComments[account.id] || [];
      expect(comments[0]?.state).toBe("stopped");
      expect(comments[0]?.publishingState).toBe("failed");
      expect(comments[0]?.errors).toEqual([finalError]);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith(finalError, commentRef, { final: true });
    });

    test("publishComment saves the cid of a verification that follows an error pkc-js recovered from", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const onError = vi.fn();
      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "verified after a recovered error",
          onChallenge: (_challenge: any, comment: any) => {
            // e.g. over RPC, a challenge answer the server could not publish: pkc-js emits an error
            // without stopping the publication, which can still be answered
            comment.publishingState = "failed";
            comment.emit("error", new Error("challenge answer could not be published"));
            comment.emit("publishingstatechange", "failed");
            comment.publishChallengeAnswers({ "0": "4" });
          },
          onChallengeVerification: () => {},
          onError,
        });
      });

      await vi.waitFor(() =>
        expect(accountsStore.getState().accountsComments[account.id][0].cid).toBe(
          "verified after a recovered error cid",
        ),
      );
      expect(onError).toHaveBeenCalledTimes(1);
      const accountComment = accountsStore.getState().accountsComments[account.id][0];
      expect(accountComment.error).toBeUndefined();
      expect(accountComment.errors).toBeUndefined();
      expect(
        accountsStore.getState().commentCidsToAccountsComments[
          "verified after a recovered error cid"
        ],
      ).toEqual({ accountId: account.id, accountCommentIndex: 0 });
    });

    test("publishComment saves the cid on the shifted row when an earlier comment is deleted meanwhile", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "earlier comment",
          onChallenge: (_challenge: any, comment: any) =>
            comment.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });
      await vi.waitFor(() =>
        expect(accountsStore.getState().accountsComments[account.id][0].cid).toBeDefined(),
      );

      // hold the cid save of the later comment, and let the deletion's database write run after it
      const originalAddAccountComment = accountsDatabase.addAccountComment.bind(accountsDatabase);
      const originalDeleteAccountComment =
        accountsDatabase.deleteAccountComment.bind(accountsDatabase);
      let markCidSaveStarted!: () => void;
      const cidSaveStarted = new Promise<void>((resolve) => (markCidSaveStarted = resolve));
      let releaseCidSave!: () => void;
      const cidSaveReleased = new Promise<void>((resolve) => (releaseCidSave = resolve));
      let markCidSaved!: () => void;
      const cidSaved = new Promise<void>((resolve) => (markCidSaved = resolve));
      const addAccountComment = vi
        .spyOn(accountsDatabase, "addAccountComment")
        .mockImplementation(async (...args) => {
          if (args[1]?.content !== "later comment" || !args[1]?.cid) {
            return originalAddAccountComment(...args);
          }
          markCidSaveStarted();
          await cidSaveReleased;
          const stored = await originalAddAccountComment(...args);
          markCidSaved();
          return stored;
        });
      const deleteAccountComment = vi
        .spyOn(accountsDatabase, "deleteAccountComment")
        .mockImplementation(async (...args) => {
          await cidSaved;
          return originalDeleteAccountComment(...args);
        });
      try {
        await act(async () => {
          await accountsActions.publishComment({
            communityAddress: "sub.bso",
            content: "later comment",
            onChallenge: (_challenge: any, comment: any) =>
              comment.publishChallengeAnswers({ "0": "4" }),
            onChallengeVerification: () => {},
          });
        });
        await cidSaveStarted;
        const deletePromise = accountsActions.deleteComment(0);
        releaseCidSave();
        await act(async () => {
          await deletePromise;
        });

        await vi.waitFor(() =>
          expect(accountsStore.getState().accountsComments[account.id][0].cid).toBe(
            "later comment cid",
          ),
        );
        expect(accountsStore.getState().accountsComments[account.id]).toHaveLength(1);
        expect(accountsStore.getState().commentCidsToAccountsComments["later comment cid"]).toEqual(
          { accountId: account.id, accountCommentIndex: 0 },
        );
        const persistedComments = await accountsDatabase.getAccountComments(account.id);
        expect(persistedComments.map((comment: any) => comment.cid)).toEqual(["later comment cid"]);
      } finally {
        addAccountComment.mockRestore();
        deleteAccountComment.mockRestore();
      }
    });

    test("publishComment startUpdatingAccountCommentOnCommentUpdateEvents error: catch logs (line 760)", async () => {
      vi.spyOn(
        accountsActionsInternal,
        "startUpdatingAccountCommentOnCommentUpdateEvents",
      ).mockRejectedValueOnce(new Error("startUpdating failed"));

      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "cid",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      await new Promise((r) => setTimeout(r, 200));
      vi.restoreAllMocks();
    });

    test("enabled account export logs identify the account without serializing its backup", async () => {
      const namespace = "bitsocial-react-hooks:accounts:stores";
      const previousDebug = globalThis.localStorage?.getItem("debug") || process.env.DEBUG || "";
      const entries: string[] = [];
      const unsubscribe = Logger.addListener((entry) => {
        if (
          entry.namespace === namespace &&
          entry.msg.startsWith("accountsActions.exportAccount")
        ) {
          entries.push(entry.msg);
        }
      });
      try {
        Logger.enable(namespace);
        const { account } = JSON.parse(await accountsActions.exportAccount());
        expect(account.signer.privateKey).toBeTruthy();
        expect(entries).toHaveLength(1);
        expect(entries[0]).toContain(account.id);
        expect(entries[0]).not.toContain(account.signer.privateKey);
        expect(entries[0]).not.toContain("pkcOptions");
      } finally {
        unsubscribe();
        Logger.enable(previousDebug);
      }
    });

    test("importAccount startUpdatingAccountCommentOnCommentUpdateEvents error: catch runs", async () => {
      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "for-import",
          onChallenge: (ch: any, c: any) => c.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });

      await new Promise((r) => setTimeout(r, 150));
      const exported = await accountsActions.exportAccount();
      await testUtils.resetDatabasesAndStores();

      vi.spyOn(
        accountsActionsInternal,
        "startUpdatingAccountCommentOnCommentUpdateEvents",
      ).mockRejectedValueOnce(new Error("startUpdating failed"));

      await act(async () => {
        await accountsActions.importAccount(exported);
      });

      await new Promise((r) => setTimeout(r, 50));
      const { accounts } = accountsStore.getState();
      expect(Object.keys(accounts).length).toBeGreaterThan(0);
    });

    test("publishCommentEdit publish throws: onError called", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const origCreate = account.pkc.createCommentEdit.bind(account.pkc);
      vi.spyOn(account.pkc, "createCommentEdit").mockImplementation(async (opts: any) => {
        const e = await origCreate(opts);
        vi.spyOn(e, "publish").mockRejectedValueOnce(new Error("publish failed"));
        return e;
      });

      const onError = vi.fn();
      await act(async () => {
        await accountsActions.publishCommentEdit({
          communityAddress: "sub.bso",
          commentCid: "cid",
          spoiler: true,
          onChallenge: (ch: any, e: any) => e.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
          onError,
        });
      });

      await new Promise((r) => setTimeout(r, 50));
      expect(onError).toHaveBeenCalled();
    });

    test("publishCommentModeration publish throws: onError called", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const accountId = accountsStore.getState().activeAccountId!;
      const origCreate = account.pkc.createCommentModeration.bind(account.pkc);
      vi.spyOn(account.pkc, "createCommentModeration").mockImplementation(async (opts: any) => {
        const m = await origCreate(opts);
        vi.spyOn(m, "publish").mockRejectedValueOnce(new Error("publish failed"));
        return m;
      });

      const onError = vi.fn();
      await act(async () => {
        await accountsActions.publishCommentModeration({
          communityAddress: "sub.bso",
          commentCid: "cid",
          commentModeration: { locked: true },
          onChallenge: (ch: any, m: any) => m.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
          onError,
        });
      });

      await new Promise((r) => setTimeout(r, 50));
      expect(onError).toHaveBeenCalled();
      expect(accountsStore.getState().accountsEdits[accountId]?.["cid"]).toBeUndefined();
      expect(accountsStore.getState().accountsEditsSummaries[accountId]?.["cid"]).toBeUndefined();
      const persistedEdits = await accountsDatabase.getAccountEdits(accountId);
      expect(persistedEdits["cid"]).toBeUndefined();
    });

    test("publishCommentModeration rolls back optimistic edit on terminal challengeverification failure", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const accountId = accountsStore.getState().activeAccountId!;
      const origCreate = account.pkc.createCommentModeration.bind(account.pkc);
      vi.spyOn(account.pkc, "createCommentModeration").mockImplementation(async (opts: any) => {
        const publication = await origCreate(opts);
        vi.spyOn(publication, "simulateChallengeVerificationEvent").mockImplementation(() => {
          publication.emit("challengeverification", {
            type: "CHALLENGEVERIFICATION",
            challengeRequestId: publication.challengeRequestId,
            challengeAnswerId: publication.challengeAnswerId,
            challengeSuccess: false,
            challengeErrors: {
              lit: "CommentModerationPubsubPublication failed permanently",
            },
          });
        });
        return publication;
      });

      const onChallengeVerification = vi.fn();
      await act(async () => {
        await accountsActions.publishCommentModeration({
          communityAddress: "sub.bso",
          commentCid: "cid",
          commentModeration: { approved: true },
          onChallenge: (ch: any, publication: any) =>
            publication.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification,
        });
      });

      await new Promise((r) => setTimeout(r, 250));

      expect(onChallengeVerification).toHaveBeenCalledWith(
        expect.objectContaining({
          challengeSuccess: false,
          challengeErrors: expect.objectContaining({
            lit: expect.stringContaining("failed permanently"),
          }),
        }),
        expect.anything(),
        { isRetrying: false },
      );
      expect(accountsStore.getState().accountsEdits[accountId]?.["cid"]).toBeUndefined();
      expect(accountsStore.getState().accountsEditsSummaries[accountId]?.["cid"]).toBeUndefined();
      const persistedEdits = await accountsDatabase.getAccountEdits(accountId);
      expect(persistedEdits["cid"]).toBeUndefined();
    });

    test("publishCommunityEdit publish throws: onError called", async () => {
      const account = Object.values(accountsStore.getState().accounts)[0];
      const origCreate = account.pkc.createCommunityEdit.bind(account.pkc);
      vi.spyOn(account.pkc, "createCommunityEdit").mockImplementation(async (opts: any) => {
        const e = await origCreate(opts);
        vi.spyOn(e, "publish").mockRejectedValueOnce(new Error("publish failed"));
        return e;
      });

      const onError = vi.fn();
      await act(async () => {
        await accountsActions.publishCommunityEdit("remote-sub.bso", {
          title: "edited",
          onChallenge: (ch: any, e: any) => e.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
          onError,
        });
      });

      await new Promise((r) => setTimeout(r, 50));
      expect(onError).toHaveBeenCalled();
      const accountId = accountsStore.getState().activeAccountId!;
      expect(accountsStore.getState().accountsEdits[accountId]?.["remote-sub.bso"]).toBeUndefined();
      expect(
        accountsStore.getState().accountsEditsSummaries[accountId]?.["remote-sub.bso"],
      ).toBeUndefined();
      const persistedEdits = await accountsDatabase.getAccountEdits(accountId);
      expect(persistedEdits["remote-sub.bso"]).toBeUndefined();
    });
  });

  describe("abandonVote", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    // the challenge is never answered, so the vote stays abandonable
    const publishUnansweredVote = async (commentCid: string, vote: number) => {
      const votes: any[] = [];
      await act(async () => {
        await accountsActions.publishVote({
          communityAddress: "sub.bso",
          commentCid,
          vote,
          onChallenge: (_challenge: any, publication: any) => votes.push(publication),
          onChallengeVerification: () => {},
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      return votes;
    };

    test("stops the publication and neutralizes a vote the comment did not have before", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      const [vote] = await publishUnansweredVote("abandon cid", 1);
      const stop = vi.spyOn(vote, "stop");
      expect(accountsStore.getState().accountsVotes[accountId]["abandon cid"].vote).toBe(1);

      await act(async () => {
        await accountsActions.abandonVote("abandon cid");
      });

      expect(stop).toHaveBeenCalledOnce();
      const accountVote = accountsStore.getState().accountsVotes[accountId]["abandon cid"];
      expect(accountVote.vote).toBe(0);
      expect(accountVote._optimisticVoteTransitions).toBeUndefined();
      const persistedVotes = await accountsDatabase.getAccountVotes(accountId);
      expect(persistedVotes["abandon cid"].vote).toBe(0);
    });

    test("abandoning a vote restores the target selected by the community wordfilter", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      communitiesStore.setState({
        communities: {
          "sub.bso": {
            address: "sub.bso",
            updatedAt: 1,
            challenges: [
              {
                publicOptions: {
                  "wordfilter/v1/rules": JSON.stringify([{ src: "original", dst: "filtered" }]),
                  "wordfilter/v1/fieldNames": JSON.stringify(["vote.commentCid"]),
                },
              },
            ],
          },
        },
      } as any);
      const createVote = vi.spyOn(accountsStore.getState().accounts[accountId].pkc, "createVote");
      await publishUnansweredVote("original cid", 1);
      expect(createVote).toHaveBeenCalledWith(
        expect.objectContaining({ commentCid: "filtered cid" }),
      );
      expect(accountsStore.getState().accountsVotes[accountId]["filtered cid"]?.vote).toBe(1);
      // Two independent sessions cannot both roll back the same optimistic vote.
      await expect(
        accountsActions.publishVote({
          communityAddress: "sub.bso",
          commentCid: "filtered cid",
          vote: -1,
          onChallenge: () => {},
          onChallengeVerification: () => {},
        }),
      ).rejects.toThrow("vote target");
      // Changing the rules cannot retarget a second vote in the same pending session.
      communitiesStore.setState({
        communities: { "sub.bso": { address: "sub.bso", updatedAt: 2, challenges: [] } },
      } as any);
      await expect(publishUnansweredVote("original cid", -1)).rejects.toThrow("vote target");
      expect(createVote).toHaveBeenCalledOnce();
      await accountsActions.abandonVote("original cid");
      const votes = accountsStore.getState().accountsVotes[accountId];
      expect(votes["original cid"]).toBeUndefined();
      expect(votes["filtered cid"].vote).toBe(0);
      expect((await accountsDatabase.getAccountVotes(accountId))["filtered cid"].vote).toBe(0);
    });

    test("a slow stop cannot overwrite a new vote or make it inherit an abandoned vote", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      const [first] = await publishUnansweredVote("slow stop cid", 1);
      let release!: () => void;
      const stop = vi
        .spyOn(first, "stop")
        .mockReturnValue(new Promise<void>((resolve) => (release = resolve)));
      const abandoning = accountsActions.abandonVote("slow stop cid");
      await vi.waitFor(() => expect(stop).toHaveBeenCalled());
      await publishUnansweredVote("slow stop cid", -1);
      release();
      await abandoning;
      expect(accountsStore.getState().accountsVotes[accountId]["slow stop cid"].vote).toBe(-1);
      await accountsActions.abandonVote("slow stop cid");
      expect(accountsStore.getState().accountsVotes[accountId]["slow stop cid"].vote).toBe(0);
      expect((await accountsDatabase.getAccountVotes(accountId))["slow stop cid"].vote).toBe(0);
    });

    test("restores the vote the comment had before the abandoned publication", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      await act(async () => {
        await accountsActions.publishVote({
          communityAddress: "sub.bso",
          commentCid: "restore cid",
          vote: 1,
          onChallenge: (_challenge: any, publication: any) =>
            publication.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      const publishedVote = accountsStore.getState().accountsVotes[accountId]["restore cid"];
      expect(publishedVote.vote).toBe(1);

      await publishUnansweredVote("restore cid", -1);
      expect(accountsStore.getState().accountsVotes[accountId]["restore cid"].vote).toBe(-1);

      await act(async () => {
        await accountsActions.abandonVote("restore cid");
      });

      expect(accountsStore.getState().accountsVotes[accountId]["restore cid"]).toEqual(
        publishedVote,
      );
      const persistedVotes = await accountsDatabase.getAccountVotes(accountId);
      expect(persistedVotes["restore cid"].vote).toBe(1);
    });

    test("keeps abandoning the publication still waiting on its challenge after another one of the burst is verified", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      const [firstVote] = await publishUnansweredVote("burst cid", 1);
      const [secondVote] = await publishUnansweredVote("burst cid", -1);
      const secondStop = vi.spyOn(secondVote, "stop");

      await act(async () => {
        await firstVote.publishChallengeAnswers({ "0": "4" });
      });
      await new Promise((resolve) => setTimeout(resolve, 200));

      await act(async () => {
        await accountsActions.abandonVote("burst cid");
      });

      expect(secondStop).toHaveBeenCalledOnce();
      // the verified first vote is restored, not the neutral vote from before the burst
      expect(accountsStore.getState().accountsVotes[accountId]["burst cid"].vote).toBe(1);
    });

    // resolves account.pkc.createVote() only once the returned release() is called
    const gateCreateVote = () => {
      const account = accountsStore.getState().accounts[accountsStore.getState().activeAccountId!];
      const originalCreateVote = account.pkc.createVote.bind(account.pkc);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const createVote = vi
        .spyOn(account.pkc, "createVote")
        .mockImplementation(async (...args: any[]) => {
          await gate;
          return originalCreateVote(...args);
        });
      return { createVote, release };
    };

    test("does not publish or write a vote abandoned while it was still being created", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      const { createVote, release } = gateCreateVote();
      const onChallenge = vi.fn();
      const publishPromise = accountsActions.publishVote({
        communityAddress: "sub.bso",
        commentCid: "creating cid",
        vote: 1,
        onChallenge,
        onChallengeVerification: () => {},
      });
      await vi.waitFor(() => expect(createVote).toHaveBeenCalled());

      await act(async () => {
        await accountsActions.abandonVote("creating cid");
      });
      release();
      await publishPromise;
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(onChallenge).not.toHaveBeenCalled();
      expect(accountsStore.getState().accountsVotes[accountId]?.["creating cid"]).toBeUndefined();
    });

    test("does not publish or write a vote abandoned while the community's wordfilters load", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      const account = accountsStore.getState().accounts[accountId];
      const createVote = vi.spyOn(account.pkc, "createVote");
      const onChallenge = vi.fn();
      const publishPromise = accountsActions.publishVote({
        communityAddress: "wordfilters loading.bso",
        commentCid: "loading cid",
        vote: 1,
        onChallenge,
        onChallengeVerification: () => {},
      });

      await act(async () => {
        await accountsActions.abandonVote("loading cid");
      });
      await publishPromise;
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(createVote).not.toHaveBeenCalled();
      expect(onChallenge).not.toHaveBeenCalled();
      expect(accountsStore.getState().accountsVotes[accountId]?.["loading cid"]).toBeUndefined();
    });

    test("ends the session of a vote whose community's wordfilters fail to load", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      const account = accountsStore.getState().accounts[accountId];
      vi.spyOn(account.pkc, "createCommunity").mockRejectedValueOnce(
        Error("community failed to load"),
      );
      await expect(
        accountsActions.publishVote({
          communityAddress: "wordfilters failing.bso",
          commentCid: "failing cid",
          vote: 1,
          onChallenge: () => {},
          onChallengeVerification: () => {},
        }),
      ).rejects.toThrow("community failed to load");

      // a later vote on the comment starts its own session, so abandoning it reverts it
      const [vote] = await publishUnansweredVote("failing cid", -1);
      const stop = vi.spyOn(vote, "stop");
      await act(async () => {
        await accountsActions.abandonVote("failing cid");
      });
      expect(stop).toHaveBeenCalledOnce();
      expect(accountsStore.getState().accountsVotes[accountId]["failing cid"].vote).toBe(0);
    });

    test("keeps the session for a vote still being created when the rest of the burst is verified", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      const [firstVote] = await publishUnansweredVote("creating burst cid", 1);
      const { createVote, release } = gateCreateVote();
      const votes: any[] = [];
      const publishPromise = accountsActions.publishVote({
        communityAddress: "sub.bso",
        commentCid: "creating burst cid",
        vote: -1,
        onChallenge: (_challenge: any, publication: any) => votes.push(publication),
        onChallengeVerification: () => {},
      });
      await vi.waitFor(() => expect(createVote).toHaveBeenCalled());

      await act(async () => {
        await firstVote.publishChallengeAnswers({ "0": "4" });
      });
      await new Promise((resolve) => setTimeout(resolve, 200));
      release();
      await publishPromise;
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(accountsStore.getState().accountsVotes[accountId]["creating burst cid"].vote).toBe(-1);
      const secondStop = vi.spyOn(votes[0], "stop");

      await act(async () => {
        await accountsActions.abandonVote("creating burst cid");
      });

      expect(secondStop).toHaveBeenCalledOnce();
      expect(accountsStore.getState().accountsVotes[accountId]["creating burst cid"].vote).toBe(1);
    });

    test("does not revert a vote that already passed challenge verification", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      await act(async () => {
        await accountsActions.publishVote({
          communityAddress: "sub.bso",
          commentCid: "verified cid",
          vote: 1,
          onChallenge: (_challenge: any, publication: any) =>
            publication.publishChallengeAnswers({ "0": "4" }),
          onChallengeVerification: () => {},
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 200));

      await act(async () => {
        await accountsActions.abandonVote("verified cid");
      });

      expect(accountsStore.getState().accountsVotes[accountId]["verified cid"].vote).toBe(1);
    });

    test("does nothing when the comment has no vote publication waiting on a challenge", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      const addAccountVote = vi.spyOn(accountsDatabase, "addAccountVote");

      await act(async () => {
        await accountsActions.abandonVote("never voted cid");
      });

      expect(addAccountVote).not.toHaveBeenCalled();
      expect(
        accountsStore.getState().accountsVotes[accountId]?.["never voted cid"],
      ).toBeUndefined();
    });
  });

  describe("failed vote publications", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    const getAccountVote = (commentCid: string) => {
      const { accountsVotes, activeAccountId } = accountsStore.getState();
      return accountsVotes[activeAccountId!]?.[commentCid];
    };

    // lets each created vote be changed before it is published
    const mockCreateVote = (changeVote: (vote: any) => void) => {
      const account = accountsStore.getState().accounts[accountsStore.getState().activeAccountId!];
      const originalCreateVote = account.pkc.createVote.bind(account.pkc);
      return vi.spyOn(account.pkc, "createVote").mockImplementation(async (...args: any[]) => {
        const vote = await originalCreateVote(...args);
        changeVote(vote);
        return vote;
      });
    };

    const rejectWithChallengeErrors = (vote: any) => {
      vote.simulateChallengeVerificationEvent = function () {
        this.state = "stopped";
        this.emit("challengeverification", {
          type: "CHALLENGEVERIFICATION",
          challengeSuccess: false,
          challengeErrors: { 0: "wrong answer" },
        });
      };
    };

    const publishVote = async (commentCid: string, vote: number, onError = vi.fn()) => {
      const votes: any[] = [];
      await act(async () => {
        await accountsActions.publishVote({
          communityAddress: "sub.bso",
          commentCid,
          vote,
          onChallenge: (_challenge: any, publication: any) => {
            votes.push(publication);
            publication.publishChallengeAnswers({ "0": "4" });
          },
          onChallengeVerification: () => {},
          onError,
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      return votes;
    };

    test("restores the verified vote after a later vote is rejected", async () => {
      const accountId = accountsStore.getState().activeAccountId!;
      await publishVote("rejected cid", 1);
      const verifiedVote = getAccountVote("rejected cid");
      expect(verifiedVote.vote).toBe(1);

      mockCreateVote(rejectWithChallengeErrors);
      await publishVote("rejected cid", -1);

      await vi.waitFor(() => expect(getAccountVote("rejected cid")).toEqual(verifiedVote));
      const persistedVotes = await accountsDatabase.getAccountVotes(accountId);
      expect(persistedVotes["rejected cid"].vote).toBe(1);
    });

    test("neutralizes a rejected vote the comment did not have before", async () => {
      mockCreateVote(rejectWithChallengeErrors);
      await publishVote("rejected first vote cid", 1);

      await vi.waitFor(() => expect(getAccountVote("rejected first vote cid").vote).toBe(0));
      expect(getAccountVote("rejected first vote cid")._optimisticVoteTransitions).toBeUndefined();
    });

    test("restores the verified vote of a burst whose later vote was rejected first", async () => {
      const votes: any[] = [];
      await act(async () => {
        await accountsActions.publishVote({
          communityAddress: "sub.bso",
          commentCid: "burst rejected cid",
          vote: 1,
          onChallenge: (_challenge: any, publication: any) => votes.push(publication),
          onChallengeVerification: () => {},
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      const [firstVote] = votes;

      mockCreateVote(rejectWithChallengeErrors);
      await publishVote("burst rejected cid", -1);
      // the first vote is still waiting on its challenge, so the burst is not over yet
      expect(getAccountVote("burst rejected cid").vote).toBe(-1);

      await act(async () => {
        await firstVote.publishChallengeAnswers({ "0": "4" });
      });
      await vi.waitFor(() => expect(getAccountVote("burst rejected cid").vote).toBe(1));
    });

    test("restores the account vote when publish() rejects", async () => {
      mockCreateVote((vote) => {
        vi.spyOn(vote, "publish").mockRejectedValue(new Error("community not found"));
      });
      const onError = vi.fn();
      await publishVote("publish rejected cid", 1, onError);

      await vi.waitFor(() => expect(getAccountVote("publish rejected cid").vote).toBe(0));
      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({ message: "community not found" }),
        expect.anything(),
        { final: true },
      );
    });

    test("restores the account vote after an error that stopped the publication", async () => {
      mockCreateVote((vote) => {
        vi.spyOn(vote, "publish").mockImplementation(async () => {
          vote.state = "stopped";
          vote.publishingState = "failed";
          vote.emit("error", new Error("all pubsub providers failed"));
        });
      });
      const onError = vi.fn();
      await publishVote("stopped error cid", 1, onError);

      await vi.waitFor(() => expect(getAccountVote("stopped error cid").vote).toBe(0));
      expect(onError).toHaveBeenCalledTimes(1);
    });

    test("keeps the vote after an error that did not stop the publication", async () => {
      mockCreateVote((vote) => {
        const publishChallengeAnswers = vote.publishChallengeAnswers.bind(vote);
        vote.publishChallengeAnswers = async (...args: any[]) => {
          // e.g. over RPC, a challenge answer the server could not publish: the publication goes on
          vote.emit("error", new Error("challenge answer could not be published"));
          return publishChallengeAnswers(...args);
        };
      });
      const onError = vi.fn();
      await publishVote("non-terminal error cid", 1, onError);
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(onError).toHaveBeenCalledTimes(1);
      expect(getAccountVote("non-terminal error cid").vote).toBe(1);
    });

    test("restores the account vote when the retry of a failed vote cannot be created", async () => {
      const account = accountsStore.getState().accounts[accountsStore.getState().activeAccountId!];
      const originalCreateVote = account.pkc.createVote.bind(account.pkc);
      let createdVotes = 0;
      vi.spyOn(account.pkc, "createVote").mockImplementation(async (...args: any[]) => {
        if (++createdVotes > 1) throw new Error("retry vote not created");
        const vote = await originalCreateVote(...args);
        // a failed verification without challenge errors is retried
        vote.simulateChallengeVerificationEvent = function () {
          this.emit("challengeverification", {
            type: "CHALLENGEVERIFICATION",
            challengeSuccess: false,
          });
        };
        return vote;
      });
      const onError = vi.fn();
      await publishVote("retry not created cid", 1, onError);

      await vi.waitFor(() => expect(getAccountVote("retry not created cid").vote).toBe(0));
      expect(createdVotes).toBe(2);
      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({ message: "retry vote not created" }),
        expect.anything(),
        { final: true },
      );
    });

    test("restores a rejected vote when a later vote of the burst cannot be created", async () => {
      const account = accountsStore.getState().accounts[accountsStore.getState().activeAccountId!];
      const originalCreateVote = account.pkc.createVote.bind(account.pkc);
      let releaseSecondVote!: () => void;
      const secondVoteGate = new Promise<void>((resolve) => (releaseSecondVote = resolve));
      let createdVotes = 0;
      vi.spyOn(account.pkc, "createVote").mockImplementation(async (...args: any[]) => {
        if (++createdVotes > 1) {
          await secondVoteGate;
          throw new Error("second vote not created");
        }
        const vote = await originalCreateVote(...args);
        rejectWithChallengeErrors(vote);
        return vote;
      });
      const votes: any[] = [];
      await act(async () => {
        await accountsActions.publishVote({
          communityAddress: "sub.bso",
          commentCid: "burst not created cid",
          vote: 1,
          onChallenge: (_challenge: any, publication: any) => votes.push(publication),
          onChallengeVerification: () => {},
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      const [firstVote] = votes;
      expect(getAccountVote("burst not created cid").vote).toBe(1);

      const secondPublish = accountsActions.publishVote({
        communityAddress: "sub.bso",
        commentCid: "burst not created cid",
        vote: -1,
        onChallenge: () => {},
        onChallengeVerification: () => {},
      });
      await vi.waitFor(() => expect(createdVotes).toBe(2));
      // the first vote is rejected while the second one is still being created
      await act(async () => {
        await firstVote.publishChallengeAnswers({ "0": "4" });
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(getAccountVote("burst not created cid").vote).toBe(1);

      releaseSecondVote();
      await expect(secondPublish).rejects.toThrow("second vote not created");
      await vi.waitFor(() => expect(getAccountVote("burst not created cid").vote).toBe(0));
    });
  });

  describe("final and recoverable publish errors", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    // like pkc-js for a failure that ends the publish, e.g. no response: the publication stops,
    // the teardown is awaited, then the error is emitted with publishingState "failed", then the
    // publishingState change
    const emitPublishFailure = async (publication: any, error: Error) => {
      publication.state = "stopped";
      publication.emit("statechange", "stopped");
      await new Promise((resolve) => setTimeout(resolve, 10));
      const previousPublishingState = publication.publishingState;
      publication.publishingState = "failed";
      publication.emit("error", error);
      // only a change is reported
      if (previousPublishingState !== "failed") {
        publication.emit("publishingstatechange", "failed");
      }
    };

    // lets each created publication of a type be changed before it is published
    const mockCreatePublication = (createMethod: string, change: (publication: any) => void) => {
      const account = accountsStore.getState().accounts[accountsStore.getState().activeAccountId!];
      const create = account.pkc[createMethod].bind(account.pkc);
      vi.spyOn(account.pkc, createMethod).mockImplementation(async (...args: any[]) => {
        const publication = await create(...args);
        change(publication);
        return publication;
      });
    };

    const getStoredEdits = (editTarget: string) => {
      const { accountsEdits, activeAccountId } = accountsStore.getState();
      return accountsEdits[activeAccountId!]?.[editTarget] || [];
    };
    const getAccountComment = (index: number) => {
      const { accountsComments, activeAccountId } = accountsStore.getState();
      return accountsComments[activeAccountId!][index];
    };

    const publishActions = [
      {
        name: "publishComment",
        createMethod: "createComment",
        editTarget: undefined,
        publish: (options: any) =>
          accountsActions.publishComment({
            communityAddress: "sub.bso",
            content: "finality content",
            ...options,
          }),
      },
      {
        name: "publishVote",
        createMethod: "createVote",
        editTarget: undefined,
        publish: (options: any) =>
          accountsActions.publishVote({
            communityAddress: "sub.bso",
            commentCid: "finality vote cid",
            vote: 1,
            ...options,
          }),
      },
      {
        name: "publishCommentEdit",
        createMethod: "createCommentEdit",
        editTarget: "finality edit cid",
        publish: (options: any) =>
          accountsActions.publishCommentEdit({
            communityAddress: "sub.bso",
            commentCid: "finality edit cid",
            spoiler: true,
            ...options,
          }),
      },
      {
        name: "publishCommentModeration",
        createMethod: "createCommentModeration",
        editTarget: "finality moderation cid",
        publish: (options: any) =>
          accountsActions.publishCommentModeration({
            communityAddress: "sub.bso",
            commentCid: "finality moderation cid",
            commentModeration: { locked: true },
            ...options,
          }),
      },
      {
        name: "publishCommunityEdit",
        createMethod: "createCommunityEdit",
        editTarget: "sub.bso",
        publish: (options: any) =>
          accountsActions.publishCommunityEdit("sub.bso", { title: "finality title", ...options }),
      },
    ];

    test.each(publishActions)(
      "$name reports an error pkc-js recovers from as not final and keeps publishing",
      async ({ createMethod, publish, editTarget }) => {
        const recoverableError = Object.assign(Error("could not decrypt the challenge"), {
          code: "ERR_PUBLICATION_FAILED_TO_DECRYPT_CHALLENGE",
        });
        const publishedPublications: any[] = [];
        mockCreatePublication(createMethod, (publication) => {
          const simulateChallengeEvent = publication.simulateChallengeEvent.bind(publication);
          // a challenge it cannot decrypt arrives first, then one it can
          publication.simulateChallengeEvent = () => {
            publishedPublications.push(publication);
            publication.simulateRecoverableErrorEvent(recoverableError);
            simulateChallengeEvent();
          };
        });
        const onError = vi.fn();
        const onChallengeVerification = vi.fn();
        await act(async () => {
          await publish({
            onChallenge: (_challenge: any, publication: any) =>
              publication.publishChallengeAnswers({ "0": "4" }),
            onChallengeVerification,
            onError,
          });
        });

        await vi.waitFor(() => expect(onChallengeVerification).toHaveBeenCalled());
        expect(onChallengeVerification.mock.calls[0][0].challengeSuccess).toBe(true);
        if (editTarget) {
          // the edit the community accepted is kept
          await new Promise((resolve) => setTimeout(resolve, 50));
          expect(getStoredEdits(editTarget)).toHaveLength(1);
        }
        expect(publishedPublications.length).toBe(1);
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(recoverableError, publishedPublications[0], {
          final: false,
        });
      },
    );

    test.each(publishActions)(
      "$name reports an error that ended the publication as final",
      async ({ createMethod, publish, editTarget }) => {
        const finalError = Object.assign(Error("no response"), {
          code: "ERR_PUBSUB_DID_NOT_RECEIVE_RESPONSE_AFTER_PUBLISHING_CHALLENGE_REQUEST",
        });
        const failedPublications: any[] = [];
        mockCreatePublication(createMethod, (publication) => {
          publication.simulateChallengeEvent = () => {
            failedPublications.push(publication);
            emitPublishFailure(publication, finalError);
          };
        });
        const onError = vi.fn();
        await act(async () => {
          await publish({ onChallenge: () => {}, onChallengeVerification: () => {}, onError });
        });

        await vi.waitFor(() => expect(onError).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(finalError, failedPublications[0], { final: true });
        if (editTarget) {
          expect(getStoredEdits(editTarget)).toHaveLength(0);
        }
      },
    );

    test.each(publishActions)(
      "$name reports a rejected publish() as final",
      async ({ name, createMethod, publish, editTarget }) => {
        // e.g. signing or the RPC publish call failed: pkc-js leaves state "publishing" and emits no error
        const preflightError = Error("signing failed");
        const rejectedPublications: any[] = [];
        mockCreatePublication(createMethod, (publication) => {
          publication.publish = () => {
            rejectedPublications.push(publication);
            return publication.simulatePreflightPublishError(preflightError);
          };
        });
        const onError = vi.fn();
        await act(async () => {
          await publish({ onChallenge: () => {}, onChallengeVerification: () => {}, onError });
        });

        await vi.waitFor(() => expect(onError).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(preflightError, rejectedPublications[0], {
          final: true,
        });
        expect(rejectedPublications[0].state).toBe("publishing");
        if (editTarget) {
          expect(getStoredEdits(editTarget)).toHaveLength(0);
        }
        if (name === "publishComment") {
          // the account comment ends failed although the publication was left publishing
          expect(getAccountComment(0)).toMatchObject({
            state: "stopped",
            publishingState: "failed",
            error: preflightError,
          });
        }
      },
    );

    test.each(publishActions)(
      "$name reports a rejected publish() after pkc-js stopped the publication failed",
      async ({ createMethod, publish, editTarget }) => {
        // like pkc-js when the community fails to load: the community's failure is reported as
        // publishingState "failed" while publishing, then the publication stops and publish()
        // rejects, without a second publishingState change or an error event
        const communityError = Error("community failed to load");
        const rejectedPublications: any[] = [];
        mockCreatePublication(createMethod, (publication) => {
          publication.publish = async () => {
            rejectedPublications.push(publication);
            publication.state = "publishing";
            publication.emit("statechange", "publishing");
            publication.publishingState = "failed";
            publication.emit("publishingstatechange", "failed");
            await new Promise((resolve) => setTimeout(resolve, 10));
            publication.state = "stopped";
            publication.emit("statechange", "stopped");
            throw communityError;
          };
        });
        const onError = vi.fn();
        await act(async () => {
          await publish({ onChallenge: () => {}, onChallengeVerification: () => {}, onError });
        });

        await vi.waitFor(() => expect(onError).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(communityError, rejectedPublications[0], {
          final: true,
        });
        if (editTarget) {
          expect(getStoredEdits(editTarget)).toHaveLength(0);
        }
      },
    );

    test.each(publishActions)(
      "$name reports an author wallet proof pkc-js refused before sending as final",
      async ({ name, createMethod, publish, editTarget }) => {
        // like pkc-js 0.0.155 and later when an author.wallets entry has an invalid BSIP-22 proof:
        // after loading the community it stops the publication and publish() rejects, without a
        // publishingState change or an error event, and nothing is sent
        const walletError = Object.assign(Error("invalid author wallet proof"), {
          code: "ERR_AUTHOR_WALLET_PROOF_IS_INVALID",
        });
        const rejectedPublications: any[] = [];
        mockCreatePublication(createMethod, (publication) => {
          publication.publish = async () => {
            rejectedPublications.push(publication);
            publication.state = "publishing";
            publication.emit("statechange", "publishing");
            await new Promise((resolve) => setTimeout(resolve, 10));
            publication.state = "stopped";
            publication.emit("statechange", "stopped");
            throw walletError;
          };
        });
        const onError = vi.fn();
        await act(async () => {
          await publish({ onChallenge: () => {}, onChallengeVerification: () => {}, onError });
        });

        await vi.waitFor(() => expect(onError).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(walletError, rejectedPublications[0], {
          final: true,
        });
        if (editTarget) {
          expect(getStoredEdits(editTarget)).toHaveLength(0);
        }
        if (name === "publishComment") {
          expect(getAccountComment(0)).toMatchObject({
            state: "stopped",
            publishingState: "failed",
            error: walletError,
          });
        }
      },
    );

    test.each(publishActions)(
      "$name reports an error a stopped publication emitted in its teardown as not final",
      async ({ createMethod, publish, editTarget }) => {
        // like pkc-js when a pubsub provider is down: the failing publish stops the publication, its
        // teardown emits the failed pubsub unsubscribe, then the error that ended the publish
        const unsubscribeError = Error("pubsub unsubscribe failed");
        const finalError = Object.assign(Error("all pubsub providers threw"), {
          code: "ERR_ALL_PUBSUB_PROVIDERS_THROW_ERRORS",
        });
        const failedPublications: any[] = [];
        mockCreatePublication(createMethod, (publication) => {
          publication.simulateChallengeEvent = async () => {
            failedPublications.push(publication);
            publication.state = "stopped";
            publication.emit("statechange", "stopped");
            publication.emit("error", unsubscribeError);
            await new Promise((resolve) => setTimeout(resolve, 10));
            publication.publishingState = "failed";
            publication.emit("error", finalError);
            publication.emit("publishingstatechange", "failed");
          };
        });
        const onError = vi.fn();
        await act(async () => {
          await publish({ onChallenge: () => {}, onChallengeVerification: () => {}, onError });
        });

        await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(2));
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(onError.mock.calls).toEqual([
          [unsubscribeError, failedPublications[0], { final: false }],
          [finalError, failedPublications[0], { final: true }],
        ]);
        if (editTarget) {
          expect(getStoredEdits(editTarget)).toHaveLength(0);
        }
      },
    );

    test.each(publishActions)(
      "$name reports the error an RPC server ended the publish with as final",
      async ({ createMethod, publish }) => {
        // over RPC, a publish() that threw on the server ends the publish with the server's
        // publishingState, which is "stopped" when signing failed there
        const serverError = Object.assign(Error("signing failed on the RPC server"), {
          details: { publishThrowError: true, newState: "stopped", newPublishingState: "stopped" },
        });
        const failedPublications: any[] = [];
        mockCreatePublication(createMethod, (publication) => {
          publication.publish = async () => {
            failedPublications.push(publication);
            publication.state = "publishing";
            publication.emit("statechange", "publishing");
            await new Promise((resolve) => setTimeout(resolve, 10));
            publication.state = "stopped";
            publication.emit("statechange", "stopped");
            publication.publishingState = "stopped";
            publication.emit("error", serverError);
          };
        });
        const onError = vi.fn();
        await act(async () => {
          await publish({ onChallenge: () => {}, onChallengeVerification: () => {}, onError });
        });

        await vi.waitFor(() => expect(onError).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(serverError, failedPublications[0], { final: true });
      },
    );

    test.each(publishActions)(
      "$name reports once an error pkc-js both emits and rejects publish() with",
      async ({ createMethod, publish }) => {
        const finalError = Object.assign(Error("all pubsub providers threw"), {
          code: "ERR_ALL_PUBSUB_PROVIDERS_THROW_ERRORS",
        });
        mockCreatePublication(createMethod, (publication) => {
          publication.publish = async () => {
            publication.state = "publishing";
            publication.emit("statechange", "publishing");
            await new Promise((resolve) => setTimeout(resolve, 10));
            await emitPublishFailure(publication, finalError);
            throw finalError;
          };
        });
        const onError = vi.fn();
        await act(async () => {
          await publish({ onChallenge: () => {}, onChallengeVerification: () => {}, onError });
        });

        await vi.waitFor(() => expect(onError).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError.mock.calls[0][2]).toEqual({ final: true });
      },
    );

    test("publishComment keeps the comment publishing after an error pkc-js recovers from", async () => {
      mockCreatePublication("createComment", (comment) => {
        const simulateChallengeEvent = comment.simulateChallengeEvent.bind(comment);
        comment.simulateChallengeEvent = () => {
          comment.simulateRecoverableErrorEvent(Error("could not decrypt the challenge"));
          simulateChallengeEvent();
        };
      });
      const onChallenge = vi.fn();
      await act(async () => {
        await accountsActions.publishComment({
          communityAddress: "sub.bso",
          content: "still publishing",
          // the challenge is not answered, so the exchange stays open
          onChallenge,
          onChallengeVerification: () => {},
          onError: () => {},
        });
      });

      await vi.waitFor(() => expect(onChallenge).toHaveBeenCalled());
      // the error is recorded, but the comment is still publishing
      expect(getAccountComment(0)).toMatchObject({
        state: "publishing",
        publishingState: "waiting-challenge-answers",
        error: expect.objectContaining({ message: "could not decrypt the challenge" }),
      });
    });

    test.each(publishActions.filter(({ name }) => name !== "publishComment"))(
      "$name reports a late error of a publication it republished as not final, with that publication",
      async ({ name, createMethod, publish, editTarget }) => {
        const publications: any[] = [];
        mockCreatePublication(createMethod, (publication) => {
          publications.push(publication);
          if (publications.length > 1) return;
          // a failed verification without challenge errors is retried with a new publication
          publication.simulateChallengeVerificationEvent = () => {
            publication.state = "stopped";
            publication.publishingState = "failed";
            publication.emit("challengeverification", {
              type: "CHALLENGEVERIFICATION",
              challengeSuccess: false,
            });
            publication.emit("statechange", "stopped");
            publication.emit("publishingstatechange", "failed");
          };
        });
        const onError = vi.fn();
        await act(async () => {
          await publish({
            // answer only the first publication, so its retry waits for answers
            onChallenge: (_challenge: any, publication: any) =>
              publications.length === 1 && publication.publishChallengeAnswers({ "0": "4" }),
            onChallengeVerification: () => {},
            onError,
          });
        });
        await vi.waitFor(() => expect(publications.length).toBe(2));
        await new Promise((resolve) => setTimeout(resolve, 50));

        // e.g. over RPC, an error the server emitted after the first publication's verification
        const lateError = Error("late error of the first publication");
        publications[0].emit("error", lateError);
        await vi.waitFor(() => expect(onError).toHaveBeenCalled());
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(onError.mock.calls[0][1]).toBe(publications[0]);
        expect(onError).toHaveBeenCalledWith(lateError, publications[0], { final: false });
        // the retry still publishes
        if (editTarget) {
          expect(getStoredEdits(editTarget)).toHaveLength(1);
        }
        if (name === "publishVote") {
          const { accountsVotes, activeAccountId } = accountsStore.getState();
          expect(accountsVotes[activeAccountId!]["finality vote cid"].vote).toBe(1);
        }
      },
    );
  });

  describe("domain names with uppercase letters", () => {
    beforeEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    const getActiveAccount = () => {
      const { accounts, activeAccountId } = accountsStore.getState();
      return accounts[activeAccountId!];
    };

    test("setAccount rejects an author domain name with an uppercase letter", async () => {
      const account = getActiveAccount();
      for (const author of [
        { ...account.author, address: "MyName.bso" },
        { ...account.author, name: "Bot.bso" },
      ]) {
        await expect(accountsActions.setAccount({ ...account, author })).rejects.toMatchObject({
          code: "ERR_AUTHOR_NAME_NOT_NORMALIZED",
        });
      }
      expect(getActiveAccount().author).toEqual(account.author);
    });

    test.each([
      ["bÖt.bso", "böt.bso"],
      ["bo\u00adt.bso", "bot.bso"],
    ])(
      "suggests the normalized spelling of %s and preserves the account",
      async (name, normalizedName) => {
        const account = getActiveAccount();
        await expect(
          accountsActions.setAccount({ ...account, author: { ...account.author, name } }),
        ).rejects.toMatchObject({
          code: "ERR_AUTHOR_NAME_NOT_NORMALIZED",
          details: { normalizedName },
          message: expect.stringContaining(normalizedName),
        });
        expect(getActiveAccount().author).toEqual(account.author);
      },
    );

    test.each([
      [{ roles: { "BoT.bso": { role: "moderator" } } }, "ERR_ROLE_ADDRESS_NAME_NOT_NORMALIZED"],
      [
        { settings: { challenges: [{ exclude: [{ names: ["BoT.bso"] }] }] } },
        "ERR_CHALLENGE_EXCLUDE_NAME_NOT_NORMALIZED",
      ],
      [
        {
          settings: {
            challenges: [{ name: "blacklist", options: { addresses: "alice.bso, BoT.bso" } }],
          },
        },
        "ERR_CHALLENGE_ADDRESS_LIST_NAME_NOT_NORMALIZED",
      ],
    ])("offers a spelling correction for names in community settings", async (edit, code) => {
      await expect(
        accountsActions.publishCommunityEdit("board.bso", {
          ...(edit as object),
          onChallenge: vi.fn(),
          onChallengeVerification: vi.fn(),
        } as any),
      ).rejects.toMatchObject({ code, details: { normalizedName: "bot.bso" } });
    });

    test("setAccount accepts lowercase names, public keys and a previously saved name", async () => {
      const account = getActiveAccount();
      await act(async () => {
        await accountsActions.setAccount({
          ...account,
          author: { ...account.author, address: "myname.bso" },
        });
      });
      expect(getActiveAccount().author.address).toBe("myname.bso");

      // public keys are case-sensitive and have no "."
      await act(async () => {
        await accountsActions.setAccount({
          ...account,
          author: { ...account.author, address: "12D3KooWUpperCaseKey" },
        });
      });
      expect(getActiveAccount().author.address).toBe(account.signer.address);

      // a name saved before the check existed doesn't block other account edits
      const savedAccount = {
        ...getActiveAccount(),
        author: { ...account.author, name: "Old.bso" },
      };
      accountsStore.setState(({ accounts }) => ({
        accounts: { ...accounts, [account.id]: savedAccount },
      }));
      await act(async () => {
        await accountsActions.setAccount({ ...savedAccount, mediaIpfsGatewayUrl: "https://a.b" });
      });
      expect(getActiveAccount().mediaIpfsGatewayUrl).toBe("https://a.b");
    });

    test("createCommunity rejects a community domain name with an uppercase letter", async () => {
      for (const createCommunityOptions of [{ name: "MyBoard.bso" }, { address: "MyBoard.bso" }]) {
        await expect(
          accountsActions.createCommunity(createCommunityOptions as any),
        ).rejects.toMatchObject({ code: "ERR_COMMUNITY_NAME_NOT_NORMALIZED" });
      }
    });

    test("publishCommunityEdit rejects a community domain name with an uppercase letter", async () => {
      const onChallenge = vi.fn();
      for (const edit of [{ address: "MyBoard.bso" }, { name: "MyBoard.bso" }]) {
        await expect(
          accountsActions.publishCommunityEdit("sub.bso", {
            ...edit,
            onChallenge,
            onChallengeVerification: () => {},
          } as any),
        ).rejects.toMatchObject({ code: "ERR_COMMUNITY_NAME_NOT_NORMALIZED" });
      }
      expect(onChallenge).not.toHaveBeenCalled();
    });
  });
});
