import testUtils, { renderHook } from "../../lib/test-utils";
import {
  useCalculatedNotifications,
  useCalculatedAccountsNotifications,
  useAccountWithCalculatedProperties,
  useAccountsWithCalculatedProperties,
} from "./utils";
import { setPkcJs } from "../..";
import PkcJsMock from "../../lib/pkc-js/pkc-js-mock";

describe("accounts utils", () => {
  beforeAll(async () => {
    setPkcJs(PkcJsMock);
    await testUtils.resetDatabasesAndStores();
  });

  describe("useCalculatedNotifications", () => {
    test("returns empty when account undefined", () => {
      const { result } = renderHook(() => useCalculatedNotifications(undefined, { id1: {} }));
      expect(result.current).toEqual([]);
    });

    test("returns empty when accountCommentsReplies undefined", () => {
      const { result } = renderHook(() =>
        useCalculatedNotifications({ id: "id1" } as any, undefined),
      );
      expect(result.current).toEqual([]);
    });

    test("filters by blockedAddresses and blockedCids", () => {
      const account = {
        id: "id1",
        blockedAddresses: { "blocked.bso": true },
        blockedCids: { "blocked-cid": true },
      } as any;
      const accountCommentsReplies = {
        reply1: {
          cid: "reply1",
          communityAddress: "blocked.bso",
          parentCid: "p1",
          postCid: "post1",
          timestamp: 1,
        },
        reply2: {
          cid: "blocked-cid",
          communityAddress: "ok.bso",
          parentCid: "p2",
          postCid: "post2",
          timestamp: 2,
        },
        reply3: {
          cid: "reply3",
          communityAddress: "ok.bso",
          parentCid: "blocked-cid",
          postCid: "post3",
          timestamp: 3,
        },
        reply4: {
          cid: "reply4",
          communityAddress: "ok.bso",
          parentCid: "p4",
          postCid: "blocked-cid",
          timestamp: 4,
        },
        reply5: {
          cid: "reply5",
          communityAddress: "ok.bso",
          parentCid: "p5",
          postCid: "post5",
          author: { address: "blocked.bso" },
          timestamp: 5,
        },
        reply6: {
          cid: "reply6",
          communityAddress: "ok.bso",
          parentCid: "p6",
          postCid: "post6",
          timestamp: 6,
        },
      } as any;
      const { result } = renderHook(() =>
        useCalculatedNotifications(account, accountCommentsReplies),
      );
      expect(result.current.length).toBe(1);
      expect(result.current[0].cid).toBe("reply6");
    });

    test("applies local reply notification blocks to signed names and signing keys", () => {
      const account = { id: "account", blockedAddresses: { "muted.bso": true, "muted-key": true } };
      const authors = [
        { publicKey: "key", name: "muted.bso" },
        { publicKey: "key", name: "muted.bso", nameResolved: false },
        { publicKey: "key", name: "muted.bso", nameResolved: true },
        { publicKey: "muted-key", name: "other.bso" },
        { publicKey: "visible-key", name: "visible.bso", address: "muted.bso" },
      ];
      const replies = Object.fromEntries(
        authors.map((author, index) => [
          `reply-${index}`,
          { cid: `reply-${index}`, timestamp: index + 1, author },
        ]),
      );
      const { result } = renderHook(() => useCalculatedNotifications(account, replies as any));
      expect(result.current.map((notification) => notification.cid)).toEqual(["reply-4"]);
    });

    test("excludes notifications present in accountDeletedNotifications", () => {
      const account = {
        id: "id1",
        blockedAddresses: {},
        blockedCids: {},
      } as any;
      const accountCommentsReplies = {
        reply1: {
          cid: "reply1",
          communityAddress: "ok.bso",
          parentCid: "p1",
          postCid: "post1",
          timestamp: 1,
          markedAsRead: false,
        },
        reply2: {
          cid: "reply2",
          communityAddress: "ok.bso",
          parentCid: "p2",
          postCid: "post2",
          timestamp: 2,
          markedAsRead: false,
        },
      } as any;
      const { result } = renderHook(() =>
        useCalculatedNotifications(account, accountCommentsReplies, { reply2: true }),
      );
      expect(result.current.map((n) => n.cid)).toEqual(["reply1"]);
    });
  });

  describe("moderation notifications", () => {
    const account = {
      id: "id1",
      blockedAddresses: { "blocked.bso": true },
      blockedCids: {},
    } as any;
    const accountCommentsReplies = {
      reply1: { cid: "reply1", communityAddress: "ok.bso", timestamp: 20, markedAsRead: true },
    } as any;
    const accountComments = [
      {
        cid: "post1",
        index: 0,
        accountId: "id1",
        title: "approved post",
        communityAddress: "ok.bso",
        timestamp: 1,
        moderationNotifications: {
          commentApproved: { timestamp: 30, markedAsRead: false },
          commentRemoved: { timestamp: 35, markedAsRead: false, reason: "rule 1" },
        },
      },
      {
        cid: "reply2",
        index: 1,
        accountId: "id1",
        postCid: "post2",
        parentCid: "post2",
        communityAddress: "ok.bso",
        timestamp: 2,
        moderationNotifications: {
          commentDisapproved: { timestamp: 10, markedAsRead: false, reason: "spam" },
        },
      },
      {
        cid: "post3",
        index: 2,
        accountId: "id1",
        communityAddress: "blocked.bso",
        timestamp: 3,
        moderationNotifications: { commentApproved: { timestamp: 40, markedAsRead: false } },
      },
      { cid: "post4", index: 3, accountId: "id1", communityAddress: "ok.bso", timestamp: 4 },
    ] as any;

    test("merges reply and moderation notifications newest first, without blocked or deleted ones", () => {
      const { result, rerender } = renderHook(
        ({ accountComments, accountDeletedNotifications }: any) =>
          useCalculatedNotifications(
            account,
            accountCommentsReplies,
            accountDeletedNotifications,
            accountComments,
          ),
        { initialProps: { accountComments, accountDeletedNotifications: undefined } },
      );
      expect(result.current.map((notification) => [notification.type, notification.cid])).toEqual([
        ["commentRemoved", "post1"],
        ["commentApproved", "post1"],
        ["reply", "reply1"],
        ["commentDisapproved", "reply2"],
      ]);
      expect(result.current[0].comment.title).toBe("approved post");
      expect(result.current[0].reason).toBe("rule 1");
      expect(result.current[0].markedAsRead).toBe(false);
      expect(result.current[3].reason).toBe("spam");
      expect(result.current[3].postCid).toBe("post2");
      expect(result.current[3].parentCid).toBe("post2");

      // updates to the account's other comments keep the same array
      const notifications = result.current;
      const updatedOtherComment = [...accountComments];
      updatedOtherComment[3] = { ...accountComments[3], upvoteCount: 1 };
      rerender({ accountComments: updatedOtherComment, accountDeletedNotifications: undefined });
      expect(result.current).toBe(notifications);

      // an update to a moderated comment shows in its notifications' comment
      const updatedModeratedComment = [...updatedOtherComment];
      updatedModeratedComment[0] = { ...accountComments[0], upvoteCount: 5, removed: false };
      rerender({
        accountComments: updatedModeratedComment,
        accountDeletedNotifications: undefined,
      });
      expect(result.current).not.toBe(notifications);
      const post1Notifications = result.current.filter(
        (notification) => notification.cid === "post1",
      );
      expect(post1Notifications.map((notification) => notification.comment.upvoteCount)).toEqual([
        5, 5,
      ]);
      expect(post1Notifications[0].comment.removed).toBe(false);
      expect(result.current[3]).toBe(notifications[3]);

      // the reply with the same cid as a moderation notification is not hidden by its deletion
      rerender({
        accountComments,
        accountDeletedNotifications: { "commentApproved:post1": true },
      });
      expect(result.current.map((notification) => [notification.type, notification.cid])).toEqual([
        ["commentRemoved", "post1"],
        ["reply", "reply1"],
        ["commentDisapproved", "reply2"],
      ]);
    });

    test("useCalculatedAccountsNotifications includes moderation notifications from accountsComments", () => {
      const accounts = { id1: account } as any;
      const accountsCommentsReplies = { id1: accountCommentsReplies } as any;
      const { result, rerender } = renderHook(
        ({ accountsComments }: any) =>
          useCalculatedAccountsNotifications(
            accounts,
            accountsCommentsReplies,
            undefined,
            accountsComments,
          ),
        { initialProps: { accountsComments: { id1: accountComments } } },
      );
      expect(result.current.id1.map((notification) => notification.type)).toEqual([
        "commentRemoved",
        "commentApproved",
        "reply",
        "commentDisapproved",
      ]);
      const accountsNotifications = result.current;
      rerender({ accountsComments: { id1: [...accountComments] } });
      expect(result.current).toBe(accountsNotifications);
    });

    test("unreadNotificationCount counts unread moderation notifications", () => {
      const { result } = renderHook(() =>
        useAccountWithCalculatedProperties(
          account,
          accountComments,
          accountCommentsReplies,
          undefined,
        ),
      );
      expect(result.current?.unreadNotificationCount).toBe(3);
    });
  });

  describe("useCalculatedAccountsNotifications", () => {
    test("returns empty when accountsCommentsReplies undefined", () => {
      const { result } = renderHook(() =>
        useCalculatedAccountsNotifications({ id1: {} } as any, undefined),
      );
      expect(result.current).toEqual({});
    });

    test("keeps undeleted replies until the account's block list arrives", () => {
      const replies = {
        id1: {
          visible: { cid: "visible", timestamp: 1 },
          deleted: { cid: "deleted", timestamp: 2 },
        },
      };
      const deletions = { id1: { deleted: true } } as const;
      const { result, rerender } = renderHook(
        (accounts) => useCalculatedAccountsNotifications(accounts, replies, deletions),
        { initialProps: {} },
      );
      expect(result.current.id1.map((item) => item.cid)).toEqual(["visible"]);

      rerender({ id1: { blockedCids: { visible: true } } });
      expect(result.current.id1).toEqual([]);
    });

    test("returns notifications per account when accounts and accountsCommentsReplies provided", () => {
      const accounts = {
        id1: { id: "id1", blockedAddresses: {}, blockedCids: {} },
      } as any;
      const accountsCommentsReplies = {
        id1: {
          reply1: {
            cid: "reply1",
            communityAddress: "s1",
            parentCid: "p1",
            postCid: "post1",
            timestamp: 1,
          },
        },
      } as any;
      const { result } = renderHook(() =>
        useCalculatedAccountsNotifications(accounts, accountsCommentsReplies),
      );
      expect(Object.keys(result.current)).toContain("id1");
      expect(result.current.id1.length).toBe(1);
    });
  });

  describe("useAccountWithCalculatedProperties", () => {
    test("groups local posts and replies by address and replaces counts on update", () => {
      const account = { id: "a" };
      const post = {
        accountId: "a",
        index: 0,
        communityAddress: "one",
        upvoteCount: 5,
        downvoteCount: 1,
      };
      const reply = { ...post, index: 1, parentCid: "post", upvoteCount: 1, downvoteCount: 3 };
      const other = { ...post, index: 2, communityAddress: "two" };
      const pending = { accountId: "a", index: 3, communityAddress: "pending" };
      const unknown = { ...post, index: 4, communityAddress: undefined };
      let comments = [post, reply, other, pending, unknown];
      const { result, rerender } = renderHook(() =>
        useAccountWithCalculatedProperties(account, comments, {}),
      );
      const first = result.current!;
      expect(first.karma).toMatchObject({ score: 10, postScore: 12, replyScore: -2 });
      expect(Object.keys(first.karmaByCommunity)).toEqual(["one", "two", "pending"]);
      expect(first.karmaByCommunity.one).toEqual({
        postUpvoteCount: 5,
        postDownvoteCount: 1,
        postScore: 4,
        replyUpvoteCount: 1,
        replyDownvoteCount: 3,
        replyScore: -2,
        upvoteCount: 6,
        downvoteCount: 4,
        score: 2,
      });
      expect(first.karmaByCommunity.two.score).toBe(4);
      expect(first.karmaByCommunity.pending.score).toBe(0);
      comments = [{ ...post, upvoteCount: 8 }, reply, other, pending, unknown];
      rerender();
      expect(result.current?.karmaByCommunity.one.score).toBe(5);
      expect(result.current?.karma.score).toBe(13);
      expect(first.karmaByCommunity.one.score).toBe(2);
    });

    test("returns undefined when account undefined", () => {
      const { result } = renderHook(() => useAccountWithCalculatedProperties(undefined, [], {}));
      expect(result.current).toBeUndefined();
    });

    test("adds shortAddress when account has author.address", async () => {
      const account = {
        id: "id1",
        author: { address: "0x1234567890abcdef1234567890abcdef12345678" },
      } as any;
      const { result } = renderHook(() => useAccountWithCalculatedProperties(account, [], {}));
      await new Promise((r) => setTimeout(r, 150));
      expect(result.current?.author?.shortAddress).toBeDefined();
    });

    test("returns account without shortAddress when author.address missing", () => {
      const account = { id: "id1", author: { address: undefined } } as any;
      const { result } = renderHook(() => useAccountWithCalculatedProperties(account, [], {}));
      expect(result.current?.id).toBe("id1");
      expect(result.current?.author?.shortAddress).toBeUndefined();
    });
  });

  describe("useAccountsWithCalculatedProperties", () => {
    test("keeps karma per account and safely handles arbitrary community keys", () => {
      const accounts = { a: { id: "a" }, b: { id: "b" } };
      const comments = {
        a: [{ accountId: "a", index: 0, communityAddress: "__proto__", upvoteCount: 2 }],
        b: [],
      };
      const { result } = renderHook(() =>
        useAccountsWithCalculatedProperties(accounts, comments, {}),
      );
      expect(result.current?.a.karmaByCommunity?.["__proto__"].score).toBe(2);
      expect(result.current?.b.karmaByCommunity).toEqual({});
    });

    test("returns undefined when accounts undefined", () => {
      const { result } = renderHook(() => useAccountsWithCalculatedProperties(undefined, {}, {}));
      expect(result.current).toBeUndefined();
    });

    test("returns accounts when accountsComments undefined", () => {
      const accounts = {
        id1: {
          id: "id1",
          name: "Account 1",
          author: { address: "0x1234567890abcdef1234567890abcdef12345678" },
        },
      } as any;
      const { result } = renderHook(() =>
        useAccountsWithCalculatedProperties(accounts, undefined, {}),
      );
      expect(result.current).toBeDefined();
      expect(result.current?.id1?.name).toBe("Account 1");
    });

    test("adds shortAddress when account has author and shortAddresses populated", async () => {
      const accounts = {
        id1: {
          id: "id1",
          name: "Account 1",
          author: { address: "0x1234567890abcdef1234567890abcdef12345678" },
        },
      } as any;
      const accountsComments = { id1: [] };
      const accountsCommentsReplies = { id1: {} };
      const { result } = renderHook(() =>
        useAccountsWithCalculatedProperties(accounts, accountsComments, accountsCommentsReplies),
      );
      await new Promise((r) => setTimeout(r, 200));
      expect(result.current?.id1?.author?.shortAddress).toBeDefined();
    });

    test("preserves existing shortAddress when no new shortAddress is available", () => {
      const accounts = {
        id1: {
          id: "id1",
          name: "Account 1",
          author: { shortAddress: "existing-short" },
        },
      } as any;
      const accountsComments = { id1: [] };
      const accountsCommentsReplies = { id1: {} };
      const { result } = renderHook(() =>
        useAccountsWithCalculatedProperties(accounts, accountsComments, accountsCommentsReplies),
      );
      expect(result.current?.id1?.author?.shortAddress).toBe("existing-short");
    });

    test("skips shortAddress when account has no author", () => {
      const accounts = {
        id1: { id: "id1", name: "Account 1", author: undefined },
      } as any;
      const accountsComments = { id1: [] };
      const accountsCommentsReplies = {};
      const { result } = renderHook(() =>
        useAccountsWithCalculatedProperties(accounts, accountsComments, accountsCommentsReplies),
      );
      expect(result.current?.id1?.id).toBe("id1");
      expect(result.current?.id1?.author).toBeUndefined();
    });

    test("getAccountCalculatedProperties with undefined notifications uses empty array", () => {
      const accounts = { id1: { id: "id1", author: { address: "0x123" } } } as any;
      const accountsComments = { id1: [] };
      const accountsCommentsReplies = {};
      const { result } = renderHook(() =>
        useAccountsWithCalculatedProperties(accounts, accountsComments, accountsCommentsReplies),
      );
      expect(result.current?.id1?.unreadNotificationCount).toBe(0);
    });
  });
});
