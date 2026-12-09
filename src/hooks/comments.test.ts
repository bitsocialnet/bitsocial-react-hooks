import { vi } from "vitest";
import { act } from "@testing-library/react";
import testUtils, { renderHook } from "../lib/test-utils";
import {
  useComment,
  useComments,
  useCrosspost,
  useValidateComment,
  validateComment,
  setPkcJs,
} from "..";
import { getCommentFreshness, preferFresher } from "./comments";
import * as accountsHooks from "./accounts";
import commentsStore from "../stores/comments";
import communitiesPagesStore from "../stores/communities-pages";
import accountsStore from "../stores/accounts";
import PkcJsMock, { PKC, Comment, Pages, simulateLoadingTime } from "../lib/pkc-js/pkc-js-mock";
import repliesPagesStore from "../stores/replies-pages";
import { validateCommentWithPkc } from "../lib/validate-comment";
import localForageLru from "../lib/localforage-lru";
import { getPkcAddressFromPublicKey } from "../lib/pkc-address";
import PkcJs from "../lib/pkc-js";

// the checks themselves are tested in lib/validate-comment.test.ts, which needs a node environment
vi.mock("../lib/validate-comment", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/validate-comment")>()),
  validateCommentWithPkc: vi.fn(async () => ({ valid: true })),
}));

describe("comments", () => {
  beforeAll(async () => {
    // set pkc-js mock and reset dbs
    setPkcJs(PkcJsMock);
    await testUtils.resetDatabasesAndStores();

    testUtils.silenceReactWarnings();
  });
  afterAll(() => {
    testUtils.restoreAll();
  });
  afterEach(async () => {
    await testUtils.resetDatabasesAndStores();
  });

  test("useComment and useComments expose cached gallery items without transforming them", async () => {
    const cid = "gallery cached comment";
    const gallery = [
      {
        url: "https://example.com/image.png",
        htmlTagName: "img" as const,
        alt: "Image",
        futureField: "preserved",
      },
    ];
    commentsStore.setState({
      comments: { [cid]: { cid, timestamp: 100, updatedAt: 100, gallery } },
    });
    const rendered = renderHook(() => ({
      single: useComment({ commentCid: cid, onlyIfCached: true, autoUpdate: false }),
      multiple: useComments({ commentCids: [cid], onlyIfCached: true, autoUpdate: false }),
    }));
    const waitFor = testUtils.createWaitFor(rendered);
    await waitFor(() => Boolean(rendered.result.current.single.gallery));
    expect(rendered.result.current.single.gallery).toEqual(gallery);
    expect(rendered.result.current.multiple.comments[0]?.gallery).toEqual(gallery);
  });

  describe("no comments in database", () => {
    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("get comments one at a time", async () => {
      // on first render, the account is undefined because it's not yet loaded from database
      const rendered = renderHook<any, any>((commentCid) => useComment({ commentCid }));
      const waitFor = testUtils.createWaitFor(rendered);
      expect(rendered.result.current.cid).toBe(undefined);

      rendered.rerender("comment cid 1");
      await waitFor(() => typeof rendered.result.current.cid === "string");
      expect(rendered.result.current.cid).toBe("comment cid 1");

      // wait for comment.on('update') to fetch the ipns
      await waitFor(
        () =>
          typeof rendered.result.current.cid === "string" &&
          typeof rendered.result.current.upvoteCount === "number",
      );
      expect(rendered.result.current.cid).toBe("comment cid 1");
      expect(rendered.result.current.upvoteCount).toBe(3);

      rendered.rerender("comment cid 2");
      // wait for addCommentToStore action
      await waitFor(() => typeof rendered.result.current.cid === "string");
      expect(rendered.result.current.cid).toBe("comment cid 2");

      // wait for comment.on('update') to fetch the ipns
      await waitFor(
        () =>
          typeof rendered.result.current.cid === "string" &&
          typeof rendered.result.current.upvoteCount === "number",
      );
      expect(rendered.result.current.cid).toBe("comment cid 2");
      expect(rendered.result.current.upvoteCount).toBe(3);

      // get comment 1 again, no need to wait for any updates
      rendered.rerender("comment cid 1");
      expect(rendered.result.current.cid).toBe("comment cid 1");
      expect(rendered.result.current.upvoteCount).toBe(3);

      // make sure comments are still in database
      const getComment = PKC.prototype.getComment;
      const simulateUpdateEvent = Comment.prototype.simulateUpdateEvent;
      // mock getComment on the PKC class
      PKC.prototype.getComment = (options) => {
        throw Error(
          `pkc.getComment called with comment cid '${options?.cid}' should not be called when getting comments from database`,
        );
      };
      // don't simulate 'update' event during this test to see if the updates were saved to database
      let throwOnCommentUpdateEvent = false;
      Comment.prototype.simulateUpdateEvent = () => {
        if (throwOnCommentUpdateEvent) {
          throw Error("no comment update events should be emitted when comment already in store");
        }
      };

      // reset stores to force using the db
      expect(commentsStore.getState().comments).not.toEqual({});
      await testUtils.resetStores();
      expect(commentsStore.getState().comments).toEqual({});

      // on first render, the account is undefined because it's not yet loaded from database
      const rendered2 = renderHook<any, any>((commentCid) => useComment({ commentCid }));
      const waitFor2 = testUtils.createWaitFor(rendered2);
      expect(rendered2.result.current.cid).toBe(undefined);

      rendered2.rerender("comment cid 1");
      await waitFor2(() => typeof rendered2.result.current.cid === "string");
      expect(rendered2.result.current.cid).toBe("comment cid 1");
      expect(rendered2.result.current.upvoteCount).toBe(3);

      rendered2.rerender("comment cid 2");
      // wait for addCommentToStore action
      await waitFor2(() => typeof rendered2.result.current.cid === "string");
      expect(rendered2.result.current.cid).toBe("comment cid 2");
      expect(rendered2.result.current.upvoteCount).toBe(3);

      // get comment 1 again from store, should not trigger any comment updates
      throwOnCommentUpdateEvent = true;
      rendered2.rerender("comment cid 1");
      expect(rendered2.result.current.cid).toBe("comment cid 1");
      expect(rendered2.result.current.upvoteCount).toBe(3);

      // restore mock
      Comment.prototype.simulateUpdateEvent = simulateUpdateEvent;
      PKC.prototype.getComment = getComment;
    });

    test("optimistically includes the active account vote in comment counts", async () => {
      const commentCid = "instant vote comment cid";
      const rendered = renderHook(() => useComment({ commentCid, onlyIfCached: true }));
      const waitFor = testUtils.createWaitFor(rendered);

      await waitFor(() => Boolean(accountsStore.getState().activeAccountId));
      const accountId = accountsStore.getState().activeAccountId;
      act(() => {
        commentsStore.setState((state: any) => ({
          comments: {
            ...state.comments,
            [commentCid]: {
              cid: commentCid,
              timestamp: 100,
              updatedAt: 100,
              upvoteCount: 3,
              downvoteCount: 1,
            },
          },
        }));
        accountsStore.setState((state: any) => ({
          accountsVotes: {
            ...state.accountsVotes,
            [accountId]: {
              ...state.accountsVotes[accountId],
              [commentCid]: {
                commentCid,
                vote: 1,
                timestamp: 101,
                _optimisticVoteBase: 0,
                _optimisticVoteObservedAt: 100,
                _optimisticVoteTransitions: [{ vote: 1, timestamp: 101 }],
              },
            },
          },
        }));
      });
      await waitFor(() => rendered.result.current.upvoteCount === 4);
      expect(rendered.result.current.downvoteCount).toBe(1);
    });

    test("useComment forwards community identifiers to pkc.createComment", async () => {
      const commentCid = "comment cid with community ref";
      const community = {
        name: "community-ref.bso",
        publicKey: "community-ref-public-key",
      };
      const createCommentSpy = vi.spyOn(PKC.prototype, "createComment");

      const rendered = renderHook<any, any>((options) => useComment(options));
      try {
        const waitFor = testUtils.createWaitFor(rendered);
        rendered.rerender({ commentCid, community });

        await waitFor(() => rendered.result.current.cid === commentCid);
        await waitFor(() => commentsStore.getState().comments[commentCid]?.upvoteCount === 3);

        expect(createCommentSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            cid: commentCid,
            communityName: community.name,
            communityPublicKey: community.publicKey,
          }),
        );
      } finally {
        createCommentSpy.mockRestore();
        rendered.unmount();
      }
    });

    test("useCrosspost seeds the embedded record and reports community verification", async () => {
      const crosspost = {
        cid: "crossposted-comment-cid",
        comment: {
          content: "embedded crosspost content",
          timestamp: Math.floor(Date.now() / 1000),
          author: { address: "embedded-author" },
          signature: { publicKey: "embedded-author-public-key" },
        },
      };
      const createCommentSpy = vi.spyOn(PKC.prototype, "createComment");
      const rendered = renderHook(() => useCrosspost({ crosspost, autoUpdate: false }));
      const waitFor = testUtils.createWaitFor(rendered);

      try {
        expect(rendered.result.current.cid).toBe(crosspost.cid);
        expect(rendered.result.current.content).toBe("embedded crosspost content");
        expect(rendered.result.current.isCommunityVerified).toBe(false);
        await waitFor(() => createCommentSpy.mock.calls.length > 0);
        expect(createCommentSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            cid: crosspost.cid,
            raw: { comment: crosspost.comment },
          }),
        );

        act(() => {
          commentsStore.setState((state: any) => ({
            comments: {
              ...state.comments,
              [crosspost.cid]: {
                ...state.comments[crosspost.cid],
                raw: { comment: crosspost.comment, commentUpdate: { cid: crosspost.cid } },
              },
            },
          }));
        });
        await waitFor(() => rendered.result.current.isCommunityVerified === true);
      } finally {
        createCommentSpy.mockRestore();
        rendered.unmount();
      }
    });

    test("useCrosspost derives the author and community addresses from the embedded record before it loads", async () => {
      const publicKey = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=";
      const authorAddress = getPkcAddressFromPublicKey(publicKey);
      const crosspost = {
        cid: "crossposted-comment-address-cid",
        comment: {
          content: "embedded crosspost content",
          timestamp: Math.floor(Date.now() / 1000),
          author: { displayName: "Alice" },
          communityPublicKey: "12D3KooWEmbeddedCommunityPublicKey",
          signature: { publicKey },
        },
      };
      const rendered = renderHook(() => useCrosspost({ crosspost, autoUpdate: false }));
      try {
        const { author, communityAddress, shortCommunityAddress } = rendered.result.current;
        expect(author.displayName).toBe("Alice");
        expect(author.address).toBe(authorAddress);
        expect(author.publicKey).toBe(authorAddress);
        expect(author.shortAddress).toBe(PkcJs.PKC.getShortAddress({ address: authorAddress }));
        expect(communityAddress).toBe("12D3KooWEmbeddedCommunityPublicKey");
        expect(shortCommunityAddress).toBe(
          PkcJs.PKC.getShortAddress({ address: "12D3KooWEmbeddedCommunityPublicKey" }),
        );

        // a name signed by the author and a community name are the addresses
        const namedCrosspost = {
          cid: "crossposted-named-comment-cid",
          comment: {
            ...crosspost.comment,
            author: { name: "alice.bso" },
            communityName: "memes.bso",
          },
        };
        const named = renderHook(() =>
          useCrosspost({ crosspost: namedCrosspost, autoUpdate: false }),
        );
        expect(named.result.current.author.address).toBe("alice.bso");
        expect(named.result.current.author.publicKey).toBe(authorAddress);
        expect(named.result.current.communityAddress).toBe("memes.bso");

        // a signing key that is not 32 bytes gives no key address, and a signed name is still used
        const badKeyCrosspost = {
          cid: "crossposted-bad-key-comment-cid",
          comment: { ...namedCrosspost.comment, signature: { publicKey: "AQ" } },
        };
        const badKey = renderHook(() =>
          useCrosspost({ crosspost: badKeyCrosspost, autoUpdate: false }),
        );
        expect(badKey.result.current.author.address).toBe("alice.bso");
        expect(badKey.result.current.author.publicKey).toBeUndefined();
        badKey.unmount();
        named.unmount();
      } finally {
        rendered.unmount();
      }
    });

    test("useCrosspost accepts no crosspost and validates its options", () => {
      const rendered = renderHook(() => useCrosspost());
      expect(rendered.result.current.cid).toBeUndefined();
      expect(rendered.result.current.isCommunityVerified).toBe(false);
      rendered.unmount();

      expect(() => renderHook(() => useCrosspost("invalid" as any))).toThrow(
        "useCrosspost options argument 'invalid' not an object",
      );
    });

    test("useComment merges initial data into a pending cached comment", () => {
      const commentCid = "pending-comment-with-initial-data";
      commentsStore.setState((state: any) => ({
        comments: {
          ...state.comments,
          [commentCid]: {
            cid: commentCid,
            raw: { commentUpdate: { cid: commentCid } },
          },
        },
      }));

      const rendered = renderHook(() =>
        useComment({
          commentCid,
          initialComment: {
            content: "initial cached content",
          },
          onlyIfCached: true,
        }),
      );

      expect(rendered.result.current.content).toBe("initial cached content");
      expect(rendered.result.current.raw).toEqual({
        commentUpdate: { cid: commentCid },
      });
      rendered.unmount();
    });

    test("useComment forwards page comment community identifiers to pkc.createComment", async () => {
      const commentCid = "comment cid with page community ref";
      const pageComment = {
        cid: commentCid,
        timestamp: 1,
        communityName: "page-community-ref.bso",
        communityPublicKey: "page-community-ref-public-key",
      };
      communitiesPagesStore.setState({
        comments: {
          [commentCid]: pageComment,
        },
      });
      const createCommentSpy = vi.spyOn(PKC.prototype, "createComment");

      const rendered = renderHook<any, any>((cid) => useComment({ commentCid: cid }));
      try {
        const waitFor = testUtils.createWaitFor(rendered);
        rendered.rerender(commentCid);

        await waitFor(() => rendered.result.current.cid === commentCid);

        expect(createCommentSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            cid: commentCid,
            communityName: pageComment.communityName,
            communityPublicKey: pageComment.communityPublicKey,
          }),
        );
        await waitFor(() => commentsStore.getState().comments[commentCid]?.upvoteCount === 3);
      } finally {
        createCommentSpy.mockRestore();
        rendered.unmount();
        await testUtils.resetDatabasesAndStores();
      }
    });

    test(`onlyIfCached: true doesn't add to store`, async () => {
      let rendered;
      rendered = renderHook<any, any>((options: any) => useComment(options));
      testUtils.createWaitFor(rendered);

      rendered.rerender({ commentCid: "comment cid 1", onlyIfCached: true });
      // TODO: find better way to wait
      await new Promise((r) => setTimeout(r, 20));
      // comment not added to store
      expect(commentsStore.getState().comments).toEqual({});

      rendered = renderHook<any, any>((options: any) => useComments(options));
      testUtils.createWaitFor(rendered);

      rendered.rerender({ commentCids: ["comment cid 1", "comment cid 2"], onlyIfCached: true });
      expect(rendered.result.current.comments.length).toBe(2);
      // TODO: find better way to wait
      await new Promise((r) => setTimeout(r, 20));
      // comment not added to store
      expect(commentsStore.getState().comments).toEqual({});
    });

    test("get multiple comments at once", async () => {
      const rendered = renderHook<any, any>((commentCids) => useComments({ commentCids }));
      const waitFor = testUtils.createWaitFor(rendered);
      expect(rendered.result.current.comments).toEqual([]);

      rendered.rerender(["comment cid 1", "comment cid 2", "comment cid 3"]);
      expect(rendered.result.current.comments).toEqual([undefined, undefined, undefined]);
      await waitFor(
        () =>
          typeof rendered.result.current.comments[0].cid === "string" &&
          typeof rendered.result.current.comments[1].cid === "string" &&
          typeof rendered.result.current.comments[2].cid === "string",
      );
      expect(rendered.result.current.comments[0].cid).toBe("comment cid 1");
      expect(rendered.result.current.comments[1].cid).toBe("comment cid 2");
      expect(rendered.result.current.comments[2].cid).toBe("comment cid 3");

      // wait for comment.on('update') to fetch the ipns
      await waitFor(
        () =>
          typeof rendered.result.current.comments[0].upvoteCount === "number" &&
          typeof rendered.result.current.comments[1].upvoteCount === "number" &&
          typeof rendered.result.current.comments[2].upvoteCount === "number",
      );
      expect(rendered.result.current.comments[0].upvoteCount).toBe(3);
      expect(rendered.result.current.comments[1].upvoteCount).toBe(3);
      expect(rendered.result.current.comments[2].upvoteCount).toBe(3);
    });

    test("useComments reacts immediately to an active account vote", async () => {
      const commentCid = "instant vote comments cid";
      const rendered = renderHook(() =>
        useComments({ commentCids: [commentCid], onlyIfCached: true }),
      );
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => Boolean(accountsStore.getState().activeAccountId));
      const accountId = accountsStore.getState().activeAccountId;

      act(() => {
        commentsStore.setState({
          comments: {
            [commentCid]: {
              cid: commentCid,
              timestamp: 100,
              updatedAt: 100,
              upvoteCount: 3,
              downvoteCount: 1,
            },
          },
        });
        accountsStore.setState((state: any) => ({
          accountsVotes: {
            ...state.accountsVotes,
            [accountId]: {
              ...state.accountsVotes[accountId],
              [commentCid]: {
                commentCid,
                vote: -1,
                _optimisticVoteBase: 1,
                _optimisticVoteObservedAt: 100,
                _optimisticVoteTransitions: [{ vote: -1, timestamp: 101 }],
              },
            },
          },
        }));
      });

      await waitFor(
        () =>
          rendered.result.current.comments[0]?.upvoteCount === 2 &&
          rendered.result.current.comments[0]?.downvoteCount === 2,
      );
    });

    test("useComment and useComments mirror moderation flags into commentModeration", async () => {
      commentsStore.setState({
        comments: {
          "comment cid moderation 1": {
            cid: "comment cid moderation 1",
            timestamp: 1,
            updatedAt: 1,
            purged: true,
          },
          "comment cid moderation 2": {
            cid: "comment cid moderation 2",
            timestamp: 1,
            updatedAt: 1,
            removed: true,
          },
        },
      });

      const renderedSingle = renderHook(() =>
        useComment({ commentCid: "comment cid moderation 1" }),
      );
      const renderedMany = renderHook(() =>
        useComments({ commentCids: ["comment cid moderation 1", "comment cid moderation 2"] }),
      );
      const waitForSingle = testUtils.createWaitFor(renderedSingle);
      const waitForMany = testUtils.createWaitFor(renderedMany);

      await waitForSingle(() => renderedSingle.result.current.commentModeration?.purged === true);
      await waitForMany(
        () => renderedMany.result.current.comments[1]?.commentModeration?.removed === true,
      );

      expect(renderedSingle.result.current.purged).toBe(true);
      expect(renderedSingle.result.current.commentModeration?.purged).toBe(true);
      expect(renderedMany.result.current.comments[0]?.purged).toBe(true);
      expect(renderedMany.result.current.comments[0]?.commentModeration?.purged).toBe(true);
      expect(renderedMany.result.current.comments[1]?.removed).toBe(true);
      expect(renderedMany.result.current.comments[1]?.commentModeration?.removed).toBe(true);
    });

    test("addCommentToStore catch path logs error", async () => {
      const origCreateComment = PKC.prototype.createComment;
      (PKC.prototype as any).createComment = () =>
        Promise.reject(new Error("createComment failed"));
      const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const rendered = renderHook<any, any>((cid) => useComment({ commentCid: cid }));
      rendered.rerender("comment cid 999");
      await testUtils
        .createWaitFor(rendered)(() => rendered.result.current.errors?.length > 0, {
          timeout: 2000,
        })
        .catch(() => {});
      (PKC.prototype as any).createComment = origCreateComment;
      logSpy.mockRestore();
    });

    test("addCommentToStore catch path for useComments", async () => {
      const origCreateComment = PKC.prototype.createComment;
      (PKC.prototype as any).createComment = () =>
        Promise.reject(new Error("createComment failed"));
      const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const rendered = renderHook<any, any>((cids) => useComments({ commentCids: cids }));
      rendered.rerender(["comment cid 998", "comment cid 999"]);
      await testUtils.createWaitFor(rendered)(() => rendered.result.current.state === "failed");
      expect(rendered.result.current.comments).toEqual([undefined, undefined]);
      expect(rendered.result.current.state).toBe("failed");
      (PKC.prototype as any).createComment = origCreateComment;
      logSpy.mockRestore();
    });

    test("useComments with no options returns empty comments (branch 164)", async () => {
      const rendered = renderHook<any, any>(() => useComments());
      await act(async () => {});
      expect(rendered.result.current.comments).toEqual([]);
      expect(rendered.result.current.state).toBe("succeeded");
    });

    test("useComment with autoUpdate false and no commentCid stays uninitialized", async () => {
      const rendered = renderHook<any, any>(() => useComment({ autoUpdate: false }));
      await act(async () => {});
      expect(rendered.result.current.cid).toBeUndefined();
      expect(rendered.result.current.state).toBe("initializing");
    });

    test("useComments with empty string in commentCids hits commentCid||'' branch (164,168)", async () => {
      const rendered = renderHook<any, any>(() =>
        useComments({ commentCids: ["comment cid 1", ""] }),
      );
      await act(async () => {});
      expect(rendered.result.current.comments).toHaveLength(2);
      expect(rendered.result.current.comments[0]?.cid).toBe("comment cid 1");
      expect(rendered.result.current.comments[1]?.cid).toBe("");
    });

    test("useComments keeps fetching-ipfs state while entries are still cid-only placeholders", async () => {
      const account = { id: "mock-placeholder-comments-account", pkc: {} };
      const commentCids = ["comment cid placeholder 1", "comment cid placeholder 2"];
      const useAccountSpy = vi.spyOn(accountsHooks, "useAccount").mockReturnValue(account as any);

      try {
        commentsStore.setState((state: any) => ({
          ...state,
          comments: {
            ...state.comments,
            [commentCids[0]]: { cid: commentCids[0] },
            [commentCids[1]]: { cid: commentCids[1] },
          },
        }));

        const rendered = renderHook<any, any>(() =>
          useComments({ commentCids, autoUpdate: false, onlyIfCached: true }),
        );
        const waitFor = testUtils.createWaitFor(rendered);

        await waitFor(() => rendered.result.current.comments[0]?.cid === commentCids[0]);
        expect(rendered.result.current.state).toBe("fetching-ipfs");

        act(() => {
          commentsStore.setState((state: any) => ({
            ...state,
            comments: {
              ...state.comments,
              [commentCids[0]]: {
                cid: commentCids[0],
                timestamp: 1,
                updatedAt: 1,
                upvoteCount: 3,
              },
              [commentCids[1]]: {
                cid: commentCids[1],
                timestamp: 1,
                updatedAt: 1,
                upvoteCount: 4,
              },
            },
          }));
        });

        await waitFor(() => rendered.result.current.state === "succeeded");
        expect(rendered.result.current.state).toBe("succeeded");
      } finally {
        useAccountSpy.mockRestore();
      }
    });

    test("useComments effect returns early when account is undefined (branch 176)", async () => {
      vi.spyOn(accountsHooks, "useAccount").mockReturnValue(undefined as any);
      const rendered = renderHook<any, any>(() => useComments({ commentCids: ["comment cid 1"] }));
      await act(async () => {});
      expect(rendered.result.current.comments).toEqual([undefined]);
      vi.mocked(accountsHooks.useAccount).mockRestore();
    });

    test("useComment refresh rejects before initialization", async () => {
      const rendered = renderHook<any, any>(() => useComment({ autoUpdate: false }));
      await expect(rendered.result.current.refresh()).rejects.toThrow(
        "useComment cannot refresh comment not initialized yet",
      );
    });

    test("useComments refresh rejects when account is unavailable", async () => {
      vi.spyOn(accountsHooks, "useAccount").mockReturnValue(undefined as any);
      const rendered = renderHook<any, any>(() => useComments({ commentCids: ["comment cid 1"] }));
      await expect(rendered.result.current.refresh()).rejects.toThrow(
        "useComments cannot refresh comments not initialized yet",
      );
      vi.mocked(accountsHooks.useAccount).mockRestore();
    });

    test("useComment when communitiesPagesComment and repliesPagesComment are absent (branches 88, 94)", async () => {
      const rendered = renderHook<any, any>((commentCid) => useComment({ commentCid }));
      const waitFor = testUtils.createWaitFor(rendered);
      rendered.rerender("comment cid 1");
      await waitFor(() => typeof rendered.result.current.cid === "string");
      expect(rendered.result.current.cid).toBe("comment cid 1");
      // No communitiesPagesStore or repliesPagesStore entries - uses commentFromStore only
      expect(commentsStore.getState().comments["comment cid 1"]).toBeDefined();
    });

    test("get comment from community pages", async () => {
      // on first render, the account is undefined because it's not yet loaded from database
      const rendered = renderHook<any, any>((commentCid) => useComment({ commentCid }));
      const waitFor = testUtils.createWaitFor(rendered);
      expect(rendered.result.current.cid).toBe(undefined);

      rendered.rerender("comment cid 1");
      await waitFor(() => typeof rendered.result.current.cid === "string");
      expect(rendered.result.current.cid).toBe("comment cid 1");
      expect(rendered.result.current.replyCount).toBe(undefined);

      // mock getting a community page with an updated comment
      const communitiesPagesComment = {
        ...rendered.result.current,
        replyCount: 100,
        updatedAt: Math.round(Date.now() / 1000) + 60, // 1 minute in the future to make sure it's more recent
      };
      act(() => {
        communitiesPagesStore.setState((_state: any) => ({
          comments: { "comment cid 1": communitiesPagesComment },
        }));
      });

      // using the community page comment
      await waitFor(() => rendered.result.current.replyCount === 100);
      expect(rendered.result.current.replyCount).toBe(100);
    });

    test("get comments from community pages", async () => {
      const rendered = renderHook<any, any>((commentCids) => useComments({ commentCids }));
      const waitFor = testUtils.createWaitFor(rendered);
      expect(rendered.result.current.comments).toEqual([]);

      rendered.rerender(["comment cid 1", "comment cid 2", "comment cid 3"]);
      expect(rendered.result.current.comments).toEqual([undefined, undefined, undefined]);
      await waitFor(
        () =>
          typeof rendered.result.current.comments[0].cid === "string" &&
          typeof rendered.result.current.comments[1].cid === "string" &&
          typeof rendered.result.current.comments[2].cid === "string",
      );
      expect(rendered.result.current.comments[0].cid).toBe("comment cid 1");
      expect(rendered.result.current.comments[1].cid).toBe("comment cid 2");
      expect(rendered.result.current.comments[2].cid).toBe("comment cid 3");
      expect(rendered.result.current.comments[1].replyCount).toBe(undefined);

      // mock getting a community page with an updated comment
      const communitiesPagesComment = {
        ...rendered.result.current.comments[1],
        replyCount: 100,
        updatedAt: Math.round(Date.now() / 1000) + 60,
      };
      act(() => {
        communitiesPagesStore.setState((_state: any) => ({
          comments: { "comment cid 2": communitiesPagesComment },
        }));
      });

      // using the community page comment
      await waitFor(() => rendered.result.current.comments[1].replyCount === 100);
      expect(rendered.result.current.comments[1].replyCount).toBe(100);
    });

    test("useComment returns page-store pending comment when it has no updatedAt (timestamp-only freshness fallback)", async () => {
      const rendered = renderHook<any, any>((options: any) => useComment(options));
      const waitFor = testUtils.createWaitFor(rendered);

      const pendingCommentCid = "comment cid 99";
      const pendingTimestamp = Math.round(Date.now() / 1000) - 60;
      const pendingComment = {
        cid: pendingCommentCid,
        timestamp: pendingTimestamp,
        replyCount: 42,
        communityAddress: "community address 1",
      };
      act(() => {
        communitiesPagesStore.setState((_state: any) => ({
          comments: { [pendingCommentCid]: pendingComment },
        }));
      });

      rendered.rerender({ commentCid: pendingCommentCid, onlyIfCached: true });
      await waitFor(() => rendered.result.current.cid === pendingCommentCid);
      expect(rendered.result.current.cid).toBe(pendingCommentCid);
      expect(rendered.result.current.replyCount).toBe(42);
      expect(rendered.result.current.timestamp).toBe(pendingTimestamp);
      expect(rendered.result.current.updatedAt).toBeUndefined();
    });

    test.each([true, false])(
      "useComment keeps local pending content visible with autoUpdate %s",
      async (autoUpdate) => {
        const cid = "account-comment-fallback-cid";
        const account = Object.values(accountsStore.getState().accounts)[0];
        const accountComment = {
          cid,
          timestamp: Math.floor(Date.now() / 1000) - 60,
          content: "from account",
          pendingApproval: true,
          communityAddress: "sub",
        };
        act(() => {
          accountsStore.setState((s: any) => ({
            accountsComments: {
              ...s.accountsComments,
              [account.id]: [accountComment],
            },
            commentCidsToAccountsComments: {
              ...s.commentCidsToAccountsComments,
              [cid]: { accountId: account.id, accountCommentIndex: 0 },
            },
          }));
        });
        const rendered = renderHook<any, any>(() =>
          useComment({ commentCid: cid, onlyIfCached: true, autoUpdate }),
        );
        const waitFor = testUtils.createWaitFor(rendered);
        await waitFor(() => rendered.result.current.cid === cid);
        expect(rendered.result.current.content).toBe("from account");
        expect(rendered.result.current.timestamp).toBe(accountComment.timestamp);
        expect(rendered.result.current.pendingApproval).toBe(true);
        expect(rendered.result.current.updatedAt).toBeUndefined();
      },
    );

    test("useComment reconciles canonical publication metadata after a non-updating snapshot settles", async () => {
      const cid = "canonical-author-reconciliation-cid";
      const timestamp = Math.round(Date.now() / 1000) - 60;
      const canonicalComment = {
        cid,
        timestamp,
        updatedAt: timestamp + 1,
        content: "original content",
        upvoteCount: 1,
        author: { address: "bitsocialist.bso", shortAddress: undefined as string | undefined },
      };
      act(() => {
        commentsStore.setState((state: any) => ({
          comments: { ...state.comments, [cid]: canonicalComment },
        }));
      });

      const rendered = renderHook(() =>
        useComment({ commentCid: cid, onlyIfCached: true, autoUpdate: false }),
      );
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.state === "succeeded");
      expect(rendered.result.current.author?.shortAddress).toBeUndefined();

      act(() => {
        commentsStore.setState((state: any) => ({
          comments: {
            ...state.comments,
            [cid]: {
              ...canonicalComment,
              content: "later content",
              upvoteCount: 2,
              replyCount: 2,
              number: 1,
            },
          },
        }));
      });

      expect(rendered.result.current.number).toBe(1);
      expect(rendered.result.current.content).toBe("original content");
      expect(rendered.result.current.upvoteCount).toBe(1);
      expect(rendered.result.current.replyCount).toBe(0);

      act(() => {
        commentsStore.setState((state: any) => ({
          comments: {
            ...state.comments,
            [cid]: {
              ...state.comments[cid],
              content: "still later content",
              upvoteCount: 3,
              replyCount: 3,
              postNumber: 2,
            },
          },
        }));
      });

      expect(rendered.result.current.number).toBe(1);
      expect(rendered.result.current.postNumber).toBe(2);
      expect(rendered.result.current.content).toBe("original content");
      expect(rendered.result.current.upvoteCount).toBe(1);
      expect(rendered.result.current.replyCount).toBe(0);

      act(() => {
        commentsStore.setState((state: any) => ({
          comments: {
            ...state.comments,
            [cid]: {
              ...state.comments[cid],
              content: "latest content",
              upvoteCount: 4,
              replyCount: 4,
              author: { ...state.comments[cid].author, shortAddress: "bitsocialist.bso" },
            },
          },
        }));
      });

      expect(rendered.result.current.author?.shortAddress).toBe("bitsocialist.bso");
      expect(rendered.result.current.number).toBe(1);
      expect(rendered.result.current.postNumber).toBe(2);
      expect(rendered.result.current.content).toBe("original content");
      expect(rendered.result.current.upvoteCount).toBe(1);
      expect(rendered.result.current.replyCount).toBe(0);
    });

    test("useComment succeeds with replyCount 0 when comment newer than 5 min (lines 123-125)", async () => {
      const freshCid = "fresh-comment-5min";
      const freshTimestamp = Math.round(Date.now() / 1000) - 60;
      const freshComment = {
        cid: freshCid,
        timestamp: freshTimestamp,
        communityAddress: "sub",
      };
      act(() => {
        commentsStore.setState((s: any) => ({
          comments: { ...s.comments, [freshCid]: freshComment },
        }));
      });
      const rendered = renderHook<any, any>(() =>
        useComment({ commentCid: freshCid, onlyIfCached: true }),
      );
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.cid === freshCid);
      expect(rendered.result.current.state).toBe("succeeded");
      expect(rendered.result.current.replyCount).toBe(0);
    });

    test("preserve existing fresher comment precedence (no regression)", async () => {
      const rendered = renderHook<any, any>((commentCid) => useComment({ commentCid }));
      const waitFor = testUtils.createWaitFor(rendered);

      rendered.rerender("comment cid 1");
      await waitFor(() => typeof rendered.result.current.cid === "string");
      await waitFor(
        () =>
          typeof rendered.result.current.cid === "string" &&
          typeof rendered.result.current.upvoteCount === "number",
      );
      const mainStoreUpvoteCount = rendered.result.current.upvoteCount;
      const mainStoreUpdatedAt = rendered.result.current.updatedAt;

      const olderTimestamp = Math.round(Date.now() / 1000) - 3600;
      const pageStoreComment = {
        ...rendered.result.current,
        replyCount: 999,
        timestamp: olderTimestamp,
        updatedAt: undefined,
      };
      act(() => {
        communitiesPagesStore.setState((_state: any) => ({
          comments: { "comment cid 1": pageStoreComment },
        }));
      });

      await new Promise((r) => setTimeout(r, 50));
      expect(rendered.result.current.cid).toBe("comment cid 1");
      expect(rendered.result.current.upvoteCount).toBe(mainStoreUpvoteCount);
      expect(rendered.result.current.updatedAt).toBe(mainStoreUpdatedAt);
      expect(rendered.result.current.replyCount).not.toBe(999);
    });

    test("has updating state", async () => {
      const rendered = renderHook<any, any>((commentCid) => useComment({ commentCid }));
      const waitFor = testUtils.createWaitFor(rendered);
      rendered.rerender("comment cid");

      await waitFor(
        () =>
          rendered.result.current.state === "fetching-ipfs" ||
          rendered.result.current.state === "fetching-update-ipns" ||
          rendered.result.current.state === "succeeded",
      );

      await waitFor(
        () =>
          rendered.result.current.state === "fetching-update-ipns" ||
          rendered.result.current.state === "succeeded",
      );

      await waitFor(() => rendered.result.current.state === "succeeded");
      expect(rendered.result.current.state).toBe("succeeded");
    });

    test("has error events", async () => {
      // mock update to save comment instance
      const commentUpdate = Comment.prototype.update;
      const updatingComments: any = [];
      Comment.prototype.update = function () {
        updatingComments.push(this);
        return commentUpdate.bind(this)();
      };

      const rendered = renderHook<any, any>((commentCid) => useComment({ commentCid }));
      const waitFor = testUtils.createWaitFor(rendered);
      rendered.rerender("comment cid");

      // emit error event
      await waitFor(() => updatingComments.length > 0);
      updatingComments[0].emit("error", Error("error 1"));

      // first error
      await waitFor(() => rendered.result.current.error.message === "error 1");
      expect(rendered.result.current.error.message).toBe("error 1");
      expect(rendered.result.current.errors[0].message).toBe("error 1");
      expect(rendered.result.current.errors.length).toBe(1);

      // second error
      updatingComments[0].emit("error", Error("error 2"));
      await waitFor(() => rendered.result.current.error.message === "error 2");
      expect(rendered.result.current.error.message).toBe("error 2");
      expect(rendered.result.current.errors[0].message).toBe("error 1");
      expect(rendered.result.current.errors[1].message).toBe("error 2");
      expect(rendered.result.current.errors.length).toBe(2);

      // restore mock
      Comment.prototype.update = commentUpdate;
    });

    test("useComment logs stopCommentAutoUpdate cleanup errors", async () => {
      const stopCommentAutoUpdate = vi.fn().mockRejectedValue(new Error("stop cleanup failed"));
      commentsStore.setState((state: any) => ({
        ...state,
        comments: {
          ...state.comments,
          "comment cid cleanup": { cid: "comment cid cleanup", timestamp: 1, updatedAt: 1 },
        },
        startCommentAutoUpdate: vi.fn().mockResolvedValue(undefined),
        stopCommentAutoUpdate,
      }));

      const rendered = renderHook<any, any>(() =>
        useComment({ commentCid: "comment cid cleanup" }),
      );
      await act(async () => {});
      rendered.unmount();
      await new Promise((r) => setTimeout(r, 0));

      expect(stopCommentAutoUpdate).toHaveBeenCalled();
    });

    test("pkc.createComment throws adds useComment().error", async () => {
      // mock update to save comment instance
      const createComment = PKC.prototype.createComment;
      PKC.prototype.createComment = async function () {
        throw Error("pkc.createComment error");
      };

      const rendered = renderHook<any, any>((commentCid) => useComment({ commentCid }));
      const waitFor = testUtils.createWaitFor(rendered);
      rendered.rerender("comment cid");

      // first error
      await waitFor(() => rendered.result.current.error.message === "pkc.createComment error");
      expect(rendered.result.current.error.message).toBe("pkc.createComment error");
      expect(rendered.result.current.errors[0].message).toBe("pkc.createComment error");
      expect(rendered.result.current.errors.length).toBe(1);
      // the comment never reached the store, but its load ended, so it isn't still initializing
      expect(rendered.result.current.state).toBe("failed");

      // restore mock
      PKC.prototype.createComment = createComment;
    });

    test("useComment with autoUpdate false does not freeze the CID-only comment when its CommentIpfs loads", async () => {
      // pkc-js reports "succeeded" together with the loaded CommentIpfs, before any CommentUpdate.
      const simulateFetchCommentIpfsUpdateEvent =
        Comment.prototype.simulateFetchCommentIpfsUpdateEvent;
      Comment.prototype.simulateFetchCommentIpfsUpdateEvent = async function (this: any) {
        const commentIpfs = await new PKC().getComment({ cid: this.cid || "" });
        if (!this.updating) {
          return;
        }
        this.content = "loaded comment ipfs content";
        this.timestamp = commentIpfs.timestamp;
        this.updatingState = "succeeded";
        this.emit("update", this);
        this.emit("updatingstatechange", "succeeded");
        simulateLoadingTime().then(() => this.simulateUpdateEvent());
      };

      try {
        const rendered = renderHook<any, any>(() =>
          useComment({ commentCid: "comment cid ipfs succeeded", autoUpdate: false }),
        );
        const waitFor = testUtils.createWaitFor(rendered);

        await waitFor(() => rendered.result.current.upvoteCount === 3);
        expect(rendered.result.current.content).toBe("loaded comment ipfs content");
        expect(rendered.result.current.timestamp).toBe(1670000000);
        expect(rendered.result.current.state).toBe("succeeded");
      } finally {
        Comment.prototype.simulateFetchCommentIpfsUpdateEvent = simulateFetchCommentIpfsUpdateEvent;
      }
    });

    test.each(["removed", "deleted"] as const)(
      "useComment with autoUpdate false receives the first %s update for a recent comment before freezing",
      async (moderationField) => {
        const cid = "recent-comment-first-update";
        const timestamp = Math.floor(Date.now() / 1000) - 60;
        const comment = { cid, timestamp, content: "original content" };
        act(() => {
          commentsStore.setState({ comments: { [cid]: comment } });
        });
        const rendered = renderHook(() =>
          useComment({ commentCid: cid, onlyIfCached: true, autoUpdate: false }),
        );

        try {
          expect(rendered.result.current.state).toBe("succeeded");
          expect(rendered.result.current.updatedAt).toBeUndefined();
          const firstUpdate = {
            ...comment,
            updatedAt: timestamp + 1,
            [moderationField]: true,
            replyCount: 1,
          };
          act(() => {
            commentsStore.setState({ comments: { [cid]: firstUpdate } });
          });
          expect(rendered.result.current.updatedAt).toBe(firstUpdate.updatedAt);
          expect(rendered.result.current[moderationField]).toBe(true);

          act(() => {
            commentsStore.setState({
              comments: {
                [cid]: {
                  ...firstUpdate,
                  updatedAt: timestamp + 2,
                  [moderationField]: false,
                  replyCount: 2,
                },
              },
            });
          });
          expect(rendered.result.current.updatedAt).toBe(firstUpdate.updatedAt);
          expect(rendered.result.current[moderationField]).toBe(true);
          expect(rendered.result.current.replyCount).toBe(1);
        } finally {
          rendered.unmount();
        }
      },
    );

    test("useComment with autoUpdate false can refresh manually", async () => {
      const rendered = renderHook<any, any>(() =>
        useComment({ commentCid: "comment cid refresh", autoUpdate: false }),
      );
      const waitFor = testUtils.createWaitFor(rendered);

      await waitFor(() => rendered.result.current.upvoteCount === 3);
      expect(rendered.result.current.state).toBe("succeeded");

      await act(async () => {
        await rendered.result.current.refresh();
      });

      await waitFor(() => rendered.result.current.upvoteCount === 5);
      expect(rendered.result.current.state).toBe("succeeded");
    });

    test("useComment with autoUpdate true refreshes through the store without freezing", async () => {
      const commentCid = "comment cid live refresh";
      const account = { id: "mock-live-account", pkc: {} };
      const refreshComment = vi.fn().mockResolvedValue({
        cid: commentCid,
        timestamp: 1,
        updatedAt: 2,
        upvoteCount: 5,
      });
      const useAccountSpy = vi.spyOn(accountsHooks, "useAccount").mockReturnValue(account as any);
      try {
        commentsStore.setState((state: any) => ({
          ...state,
          comments: {
            ...state.comments,
            [commentCid]: { cid: commentCid, timestamp: 1, updatedAt: 1, upvoteCount: 3 },
          },
          refreshComment,
        }));

        const rendered = renderHook<any, any>(() => useComment({ commentCid, onlyIfCached: true }));

        expect(rendered.result.current.upvoteCount).toBe(3);
        await act(async () => {
          await rendered.result.current.refresh();
        });
        expect(refreshComment).toHaveBeenCalledWith(commentCid, account);
      } finally {
        useAccountSpy.mockRestore();
      }
    });

    test("useComment refresh forwards community identifiers to the store", async () => {
      const commentCid = "comment cid refresh community ref";
      const community = {
        name: "refresh-community-ref.bso",
        publicKey: "refresh-community-ref-public-key",
      };
      const account = { id: "mock-refresh-community-account", pkc: {} };
      const refreshComment = vi.fn().mockResolvedValue({
        cid: commentCid,
        timestamp: 1,
        updatedAt: 2,
        upvoteCount: 5,
      });
      const useAccountSpy = vi.spyOn(accountsHooks, "useAccount").mockReturnValue(account as any);
      try {
        commentsStore.setState((state: any) => ({
          ...state,
          comments: {
            ...state.comments,
            [commentCid]: { cid: commentCid, timestamp: 1, updatedAt: 1, upvoteCount: 3 },
          },
          refreshComment,
        }));

        const rendered = renderHook<any, any>(() =>
          useComment({ commentCid, community, onlyIfCached: true, autoUpdate: false }),
        );

        await act(async () => {
          await rendered.result.current.refresh();
        });
        expect(refreshComment).toHaveBeenCalledWith(
          commentCid,
          account,
          expect.objectContaining({
            cid: commentCid,
            communityName: community.name,
            communityPublicKey: community.publicKey,
          }),
        );
      } finally {
        useAccountSpy.mockRestore();
      }
    });

    test("useComment with autoUpdate false keeps the frozen snapshot when refresh fails", async () => {
      const commentCid = "comment cid refresh failure";
      const account = { id: "mock-frozen-account", pkc: {} };
      const useAccountSpy = vi.spyOn(accountsHooks, "useAccount").mockReturnValue(account as any);
      try {
        commentsStore.setState((state: any) => ({
          ...state,
          comments: {
            ...state.comments,
            [commentCid]: {
              cid: commentCid,
              timestamp: 1,
              updatedAt: 1,
              upvoteCount: 3,
            },
          },
          refreshComment: vi.fn().mockRejectedValue(new Error("refresh failed")),
        }));

        const rendered = renderHook<any, any>(() =>
          useComment({ commentCid, autoUpdate: false, onlyIfCached: true }),
        );
        expect(rendered.result.current.upvoteCount).toBe(3);
        await expect(rendered.result.current.refresh()).rejects.toThrow("refresh failed");
        expect(rendered.result.current.upvoteCount).toBe(3);
      } finally {
        useAccountSpy.mockRestore();
      }
    });

    test("useComment with autoUpdate false ignores stale refresh completions after commentCid changes", async () => {
      const previousCommentCid = "comment cid stale previous";
      const nextCommentCid = "comment cid stale next";
      const account = { id: "mock-stale-comment-account", pkc: {} };
      let resolveRefresh!: (comment: Comment) => void;
      const refreshComment = vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveRefresh = resolve;
          }),
      );
      const useAccountSpy = vi.spyOn(accountsHooks, "useAccount").mockReturnValue(account as any);
      try {
        commentsStore.setState((state: any) => ({
          ...state,
          comments: {
            ...state.comments,
            [previousCommentCid]: {
              cid: previousCommentCid,
              timestamp: 1,
              updatedAt: 1,
              upvoteCount: 3,
            },
          },
          refreshComment,
        }));

        const rendered = renderHook<any, any>((commentCid) =>
          useComment({ commentCid, autoUpdate: false, onlyIfCached: true }),
        );
        const waitFor = testUtils.createWaitFor(rendered);

        rendered.rerender(previousCommentCid);
        await waitFor(() => rendered.result.current.upvoteCount === 3);

        const pendingRefresh = rendered.result.current.refresh();
        rendered.rerender(nextCommentCid);
        await act(async () => {
          resolveRefresh({
            cid: previousCommentCid,
            timestamp: 1,
            updatedAt: 2,
            upvoteCount: 5,
          } as Comment);
          await pendingRefresh;
        });

        act(() => {
          commentsStore.setState((state: any) => ({
            ...state,
            comments: {
              ...state.comments,
              [nextCommentCid]: {
                cid: nextCommentCid,
                timestamp: 1,
                updatedAt: 1,
                upvoteCount: 2,
              },
            },
          }));
        });

        await waitFor(() => rendered.result.current.cid === nextCommentCid);
        expect(rendered.result.current.upvoteCount).toBe(2);

        act(() => {
          commentsStore.setState((state: any) => ({
            ...state,
            comments: {
              ...state.comments,
              [nextCommentCid]: {
                cid: nextCommentCid,
                timestamp: 1,
                updatedAt: 2,
                upvoteCount: 7,
              },
            },
          }));
        });

        await new Promise((r) => setTimeout(r, 0));
        expect(rendered.result.current.upvoteCount).toBe(2);
      } finally {
        useAccountSpy.mockRestore();
      }
    });

    test("useComment with autoUpdate true rethrows refresh errors without freezing", async () => {
      const commentCid = "comment cid live refresh failure";
      const account = { id: "mock-live-failure-account", pkc: {} };
      const refreshComment = vi.fn().mockRejectedValue(new Error("refresh failed"));
      const useAccountSpy = vi.spyOn(accountsHooks, "useAccount").mockReturnValue(account as any);
      try {
        commentsStore.setState((state: any) => ({
          ...state,
          comments: {
            ...state.comments,
            [commentCid]: {
              cid: commentCid,
              timestamp: 1,
              updatedAt: 1,
              upvoteCount: 3,
            },
          },
          refreshComment,
        }));

        const rendered = renderHook<any, any>(() => useComment({ commentCid, onlyIfCached: true }));
        await expect(rendered.result.current.refresh()).rejects.toThrow("refresh failed");
        expect(refreshComment).toHaveBeenCalledWith(commentCid, account);
      } finally {
        useAccountSpy.mockRestore();
      }
    });

    test("useComment with autoUpdate false stays frozen while another hook keeps the same comment updating", async () => {
      const commentUpdate = Comment.prototype.update;
      const updatingComments: any[] = [];
      Comment.prototype.update = function () {
        updatingComments.push(this);
        return commentUpdate.bind(this)();
      };

      const renderedFrozen = renderHook<any, any>(() =>
        useComment({ commentCid: "comment cid frozen", autoUpdate: false }),
      );
      const waitForFrozen = testUtils.createWaitFor(renderedFrozen);
      const renderedLive = renderHook<any, any>(() =>
        useComment({ commentCid: "comment cid frozen" }),
      );
      const waitForLive = testUtils.createWaitFor(renderedLive);

      await waitForFrozen(() => renderedFrozen.result.current.upvoteCount === 3);
      await waitForLive(() => renderedLive.result.current.upvoteCount === 3);

      await act(async () => {
        await updatingComments[0].stop();
        await updatingComments[0].update();
      });

      await waitForLive(() => renderedLive.result.current.upvoteCount === 5);
      expect(renderedFrozen.result.current.upvoteCount).toBe(3);
      expect(renderedLive.result.current.upvoteCount).toBe(5);

      renderedFrozen.unmount();
      renderedLive.unmount();
      Comment.prototype.update = commentUpdate;
    });

    test("useComment with autoUpdate false does not briefly reuse the previous frozen comment after commentCid changes", async () => {
      const rendered = renderHook<any, any>((commentCid) =>
        useComment({ commentCid, autoUpdate: false }),
      );
      const waitFor = testUtils.createWaitFor(rendered);

      rendered.rerender("comment cid previous");
      await waitFor(() => rendered.result.current.upvoteCount === 3);
      expect(rendered.result.current.cid).toBe("comment cid previous");

      rendered.rerender("comment cid next");
      expect(rendered.result.current.cid).not.toBe("comment cid previous");

      await waitFor(() => rendered.result.current.upvoteCount === 3);
      expect(rendered.result.current.cid).toBe("comment cid next");
    });

    test("useComments with autoUpdate false can refresh manually", async () => {
      const rendered = renderHook<any, any>(() =>
        useComments({
          commentCids: ["comment cid refresh 1", "comment cid refresh 2"],
          autoUpdate: false,
        }),
      );
      const waitFor = testUtils.createWaitFor(rendered, { timeout: 4000 });

      await waitFor(
        () =>
          rendered.result.current.comments[0]?.upvoteCount === 3 &&
          rendered.result.current.comments[1]?.upvoteCount === 3,
      );

      await act(async () => {
        await rendered.result.current.refresh();
      });

      await waitFor(
        () =>
          rendered.result.current.comments[0]?.upvoteCount === 5 &&
          rendered.result.current.comments[1]?.upvoteCount === 5,
      );
      expect(rendered.result.current.state).toBe("succeeded");
    });

    test("useComments with autoUpdate true refreshes through the store without freezing", async () => {
      const commentCids = ["comment cid live refresh 1", "comment cid live refresh 2"];
      const account = { id: "mock-live-comments-account", pkc: {} };
      const refreshComment = vi
        .fn()
        .mockResolvedValueOnce({
          cid: commentCids[0],
          timestamp: 1,
          updatedAt: 2,
          upvoteCount: 5,
        })
        .mockResolvedValueOnce({
          cid: commentCids[1],
          timestamp: 1,
          updatedAt: 2,
          upvoteCount: 5,
        });
      const useAccountSpy = vi.spyOn(accountsHooks, "useAccount").mockReturnValue(account as any);
      try {
        commentsStore.setState((state: any) => ({
          ...state,
          comments: {
            ...state.comments,
            [commentCids[0]]: { cid: commentCids[0], timestamp: 1, updatedAt: 1, upvoteCount: 3 },
            [commentCids[1]]: { cid: commentCids[1], timestamp: 1, updatedAt: 1, upvoteCount: 3 },
          },
          refreshComment,
        }));

        const rendered = renderHook<any, any>(() =>
          useComments({ commentCids, onlyIfCached: true }),
        );

        expect(rendered.result.current.comments[0]?.upvoteCount).toBe(3);
        expect(rendered.result.current.comments[1]?.upvoteCount).toBe(3);
        await act(async () => {
          await rendered.result.current.refresh();
        });
        expect(refreshComment).toHaveBeenNthCalledWith(1, commentCids[0], account);
        expect(refreshComment).toHaveBeenNthCalledWith(2, commentCids[1], account);
      } finally {
        useAccountSpy.mockRestore();
      }
    });

    test("useComments with autoUpdate false refresh handles empty-string comment ids", async () => {
      const commentCids = ["comment cid refresh empty", ""];
      const account = { id: "mock-empty-comments-account", pkc: {} };
      const refreshComment = vi
        .fn()
        .mockResolvedValueOnce({
          cid: commentCids[0],
          timestamp: 1,
          updatedAt: 2,
          upvoteCount: 5,
        })
        .mockResolvedValueOnce({
          cid: "",
          timestamp: 1,
          updatedAt: 2,
          upvoteCount: 5,
        });
      const useAccountSpy = vi.spyOn(accountsHooks, "useAccount").mockReturnValue(account as any);
      try {
        commentsStore.setState((state: any) => ({
          ...state,
          comments: {
            ...state.comments,
            [commentCids[0]]: { cid: commentCids[0], timestamp: 1, updatedAt: 1, upvoteCount: 3 },
            "": { cid: "", timestamp: 1, updatedAt: 1, upvoteCount: 3 },
          },
          refreshComment,
        }));

        const rendered = renderHook<any, any>(() =>
          useComments({ commentCids, autoUpdate: false, onlyIfCached: true }),
        );

        await act(async () => {
          await rendered.result.current.refresh();
        });
        expect(rendered.result.current.comments[0]?.upvoteCount).toBe(5);
        expect(rendered.result.current.comments[1]?.upvoteCount).toBe(5);
        expect(rendered.result.current.comments[1]?.cid).toBe("");
      } finally {
        useAccountSpy.mockRestore();
      }
    });

    test.each(["removed", "deleted"] as const)(
      "useComments with autoUpdate false receives every recent comment's first %s update before freezing",
      async (moderationField) => {
        const commentCids = ["recent-batch-first-update", "recent-batch-second-update"];
        const timestamp = Math.floor(Date.now() / 1000) - 60;
        const comments = commentCids.map((cid) => ({
          cid,
          timestamp,
          content: "original content",
        }));
        act(() => {
          commentsStore.setState({
            comments: Object.fromEntries(comments.map((comment) => [comment.cid, comment])),
          });
        });
        const rendered = renderHook(() =>
          useComments({ commentCids, onlyIfCached: true, autoUpdate: false }),
        );

        try {
          expect(rendered.result.current.state).toBe("succeeded");
          expect(
            rendered.result.current.comments.every((comment) => comment?.updatedAt === undefined),
          ).toBe(true);

          for (const comment of comments) {
            act(() => {
              commentsStore.setState((state: any) => ({
                comments: {
                  ...state.comments,
                  [comment.cid]: {
                    ...comment,
                    updatedAt: timestamp + 1,
                    [moderationField]: true,
                    replyCount: 1,
                  },
                },
              }));
            });
            const updatedComment = rendered.result.current.comments.find(
              (entry) => entry?.cid === comment.cid,
            );
            expect(updatedComment?.updatedAt).toBe(timestamp + 1);
            expect(updatedComment?.[moderationField]).toBe(true);
          }

          act(() => {
            commentsStore.setState({
              comments: Object.fromEntries(
                comments.map((comment) => [
                  comment.cid,
                  { ...comment, updatedAt: timestamp + 2, [moderationField]: false, replyCount: 2 },
                ]),
              ),
            });
          });
          for (const comment of rendered.result.current.comments) {
            expect(comment?.updatedAt).toBe(timestamp + 1);
            expect(comment?.[moderationField]).toBe(true);
            expect(comment?.replyCount).toBe(1);
          }
        } finally {
          rendered.unmount();
        }
      },
    );

    test("useComments with autoUpdate false stays frozen while another hook keeps the same comments updating", async () => {
      const commentUpdate = Comment.prototype.update;
      const updatingComments = new Map<string, any>();
      Comment.prototype.update = function () {
        updatingComments.set(this.cid, this);
        return commentUpdate.bind(this)();
      };

      const commentCids = ["comment cid frozen 1", "comment cid frozen 2"];
      const renderedFrozen = renderHook<any, any>(() =>
        useComments({ commentCids, autoUpdate: false }),
      );
      const waitForFrozen = testUtils.createWaitFor(renderedFrozen);
      const renderedLive = renderHook<any, any>(() => useComments({ commentCids }));
      const waitForLive = testUtils.createWaitFor(renderedLive);

      await waitForFrozen(
        () =>
          renderedFrozen.result.current.comments[0]?.upvoteCount === 3 &&
          renderedFrozen.result.current.comments[1]?.upvoteCount === 3,
      );
      await waitForLive(
        () =>
          renderedLive.result.current.comments[0]?.upvoteCount === 3 &&
          renderedLive.result.current.comments[1]?.upvoteCount === 3,
      );

      await act(async () => {
        for (const commentCid of commentCids) {
          const comment = updatingComments.get(commentCid);
          await comment.stop();
          await comment.update();
        }
      });

      await waitForLive(
        () =>
          renderedLive.result.current.comments[0]?.upvoteCount === 5 &&
          renderedLive.result.current.comments[1]?.upvoteCount === 5,
      );
      expect(renderedFrozen.result.current.comments[0]?.upvoteCount).toBe(3);
      expect(renderedFrozen.result.current.comments[1]?.upvoteCount).toBe(3);

      renderedFrozen.unmount();
      renderedLive.unmount();
      Comment.prototype.update = commentUpdate;
    });

    test("useComments with autoUpdate false ignores stale refresh completions after the comments key changes", async () => {
      const previousCommentCid = "comment cid stale comments previous";
      const nextCommentCid = "comment cid stale comments next";
      const account = { id: "mock-stale-comments-account", pkc: {} };
      let resolveRefresh!: (comment: Comment) => void;
      const refreshComment = vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveRefresh = resolve;
          }),
      );
      const useAccountSpy = vi.spyOn(accountsHooks, "useAccount").mockReturnValue(account as any);
      try {
        commentsStore.setState((state: any) => ({
          ...state,
          comments: {
            ...state.comments,
            [previousCommentCid]: {
              cid: previousCommentCid,
              timestamp: 1,
              updatedAt: 1,
              upvoteCount: 3,
            },
          },
          refreshComment,
        }));

        const rendered = renderHook<any, any>((commentCids) =>
          useComments({ commentCids, autoUpdate: false, onlyIfCached: true }),
        );
        const waitFor = testUtils.createWaitFor(rendered);

        rendered.rerender([previousCommentCid]);
        await waitFor(() => rendered.result.current.comments[0]?.upvoteCount === 3);

        const pendingRefresh = rendered.result.current.refresh();
        rendered.rerender([nextCommentCid]);
        await act(async () => {
          resolveRefresh({
            cid: previousCommentCid,
            timestamp: 1,
            updatedAt: 2,
            upvoteCount: 5,
          } as Comment);
          await pendingRefresh;
        });

        act(() => {
          commentsStore.setState((state: any) => ({
            ...state,
            comments: {
              ...state.comments,
              [nextCommentCid]: {
                cid: nextCommentCid,
                timestamp: 1,
                updatedAt: 1,
                upvoteCount: 2,
              },
            },
          }));
        });

        await waitFor(() => rendered.result.current.comments[0]?.cid === nextCommentCid);
        expect(rendered.result.current.comments[0]?.upvoteCount).toBe(2);

        act(() => {
          commentsStore.setState((state: any) => ({
            ...state,
            comments: {
              ...state.comments,
              [nextCommentCid]: {
                cid: nextCommentCid,
                timestamp: 1,
                updatedAt: 2,
                upvoteCount: 7,
              },
            },
          }));
        });

        await new Promise((r) => setTimeout(r, 0));
        expect(rendered.result.current.comments[0]?.upvoteCount).toBe(2);
      } finally {
        useAccountSpy.mockRestore();
      }
    });

    test("useComments resets frozen state when different cid selections share the same Array#toString()", async () => {
      const combinedCommentCid = "comment cid key collision,1";
      const splitCommentCids = ["comment cid key collision", "1"];
      const account = { id: "mock-key-collision-account", pkc: {} };
      const useAccountSpy = vi.spyOn(accountsHooks, "useAccount").mockReturnValue(account as any);

      try {
        commentsStore.setState((state: any) => ({
          ...state,
          comments: {
            ...state.comments,
            [combinedCommentCid]: {
              cid: combinedCommentCid,
              timestamp: 1,
              updatedAt: 1,
              upvoteCount: 3,
            },
            [splitCommentCids[0]]: {
              cid: splitCommentCids[0],
              timestamp: 1,
              updatedAt: 1,
              upvoteCount: 4,
            },
            [splitCommentCids[1]]: {
              cid: splitCommentCids[1],
              timestamp: 1,
              updatedAt: 1,
              upvoteCount: 5,
            },
          },
        }));

        const rendered = renderHook<any, any>((commentCids) =>
          useComments({ commentCids, autoUpdate: false, onlyIfCached: true }),
        );
        const waitFor = testUtils.createWaitFor(rendered);

        rendered.rerender([combinedCommentCid]);
        await waitFor(() => rendered.result.current.comments[0]?.cid === combinedCommentCid);
        expect(rendered.result.current.comments).toHaveLength(1);

        rendered.rerender(splitCommentCids);
        await waitFor(() => rendered.result.current.comments[1]?.cid === splitCommentCids[1]);
        expect(
          rendered.result.current.comments.map((comment: Comment | undefined) => comment?.cid),
        ).toEqual(splitCommentCids);
      } finally {
        useAccountSpy.mockRestore();
      }
    });

    test("useComments logs stopCommentAutoUpdate cleanup errors", async () => {
      const stopCommentAutoUpdate = vi.fn().mockRejectedValue(new Error("stop cleanup failed"));
      commentsStore.setState((state: any) => ({
        ...state,
        comments: {
          ...state.comments,
          "comment cid cleanup 1": { cid: "comment cid cleanup 1", timestamp: 1, updatedAt: 1 },
          "comment cid cleanup 2": { cid: "comment cid cleanup 2", timestamp: 1, updatedAt: 1 },
        },
        startCommentAutoUpdate: vi.fn().mockResolvedValue(undefined),
        stopCommentAutoUpdate,
      }));

      const rendered = renderHook<any, any>(() =>
        useComments({ commentCids: ["comment cid cleanup 1", "comment cid cleanup 2"] }),
      );
      await act(async () => {});
      rendered.unmount();
      await new Promise((r) => setTimeout(r, 0));

      expect(stopCommentAutoUpdate).toHaveBeenCalledTimes(2);
    });
  });

  describe("comment cached on an earlier visit", () => {
    const cacheComment = (commentCid: string) =>
      localForageLru.createInstance({ name: "bitsocialReactHooks-comments" }).setItem(commentCid, {
        cid: commentCid,
        timestamp: 1,
        updatedAt: 2,
        upvoteCount: 1,
        content: "cached content",
        communityAddress: "community address 1",
      });

    let createComment: typeof PKC.prototype.createComment;
    let commentUpdate: typeof Comment.prototype.update;
    let updatingComments: any[];
    let releaseOpeningUpdates: () => void;

    beforeEach(() => {
      // pkc-js keeps a cached comment's CommentUpdate, which the mock would drop
      createComment = PKC.prototype.createComment;
      PKC.prototype.createComment = async function (this: any, options: any) {
        const comment = await createComment.call(this, options);
        if (typeof options?.updatedAt === "number") {
          comment.updatedAt = options.updatedAt;
        }
        return comment;
      };
      // hold the update requested on open, so the cached copy can be seen first
      const openingUpdates = new Promise<void>((resolve) => {
        releaseOpeningUpdates = resolve;
      });
      commentUpdate = Comment.prototype.update;
      updatingComments = [];
      Comment.prototype.update = async function (this: any) {
        updatingComments.push(this);
        await openingUpdates;
        return commentUpdate.call(this);
      };
    });
    afterEach(() => {
      PKC.prototype.createComment = createComment;
      Comment.prototype.update = commentUpdate;
    });

    test("useComment with autoUpdate false shows the cached copy, then freezes on the update requested on open", async () => {
      const commentCid = "comment cid cached frozen";
      await cacheComment(commentCid);
      const rendered = renderHook<any, any>(() => useComment({ commentCid, autoUpdate: false }));
      const waitFor = testUtils.createWaitFor(rendered);

      await waitFor(() => rendered.result.current.upvoteCount === 1);
      expect(rendered.result.current.content).toBe("cached content");
      expect(rendered.result.current.upvoteCount).toBe(1);

      releaseOpeningUpdates();
      await waitFor(() => rendered.result.current.upvoteCount === 3);
      expect(rendered.result.current.upvoteCount).toBe(3);

      // updates after the one requested on open stay frozen
      await act(async () => {
        await updatingComments[0].stop();
        await updatingComments[0].update();
      });
      await waitFor(() => commentsStore.getState().comments[commentCid]?.upvoteCount === 5);
      expect(commentsStore.getState().comments[commentCid]?.upvoteCount).toBe(5);
      expect(rendered.result.current.upvoteCount).toBe(3);
    });

    test("useComment shows the cached copy until the update requested on open replaces it", async () => {
      const commentCid = "comment cid cached auto update";
      await cacheComment(commentCid);
      const renderedUpvoteCounts: (number | undefined)[] = [];
      const rendered = renderHook<any, any>(() => {
        const comment = useComment({ commentCid });
        renderedUpvoteCounts.push(comment.upvoteCount);
        return comment;
      });
      const waitFor = testUtils.createWaitFor(rendered);

      await waitFor(() => rendered.result.current.upvoteCount === 1);
      releaseOpeningUpdates();
      await waitFor(() => rendered.result.current.upvoteCount === 3);
      expect(rendered.result.current.upvoteCount).toBe(3);

      // the CommentIpfs a CID-only comment loads first must not replace the cached CommentUpdate
      const shownFromCache = renderedUpvoteCounts.indexOf(1);
      expect(renderedUpvoteCounts.slice(shownFromCache)).not.toContain(undefined);
    });

    test("useComment with autoUpdate false keeps the update requested on open when an auto-updating hook on the comment unmounts", async () => {
      // e.g. a link prefetch subscribes on hover, then unmounts as the frozen page opens
      const commentCid = "comment cid cached prefetched";
      await cacheComment(commentCid);
      const renderedLive = renderHook<any, any>(() => useComment({ commentCid }));
      const rendered = renderHook<any, any>(() => useComment({ commentCid, autoUpdate: false }));
      const waitFor = testUtils.createWaitFor(rendered);

      await waitFor(() => rendered.result.current.upvoteCount === 1);
      expect(rendered.result.current.upvoteCount).toBe(1);

      // unmount after the update starts and before it finishes, which a stop() would abort
      await act(async () => {
        releaseOpeningUpdates();
        await new Promise((resolve) => setTimeout(resolve, 0));
        renderedLive.unmount();
      });
      await waitFor(() => rendered.result.current.upvoteCount === 3);
      expect(rendered.result.current.upvoteCount).toBe(3);
      await waitFor(() => updatingComments[0].updatingState === "stopped");
      expect(updatingComments[0].updatingState).toBe("stopped");
    });

    test("useComments with autoUpdate false shows the cached copies, then freezes on the updates requested on open", async () => {
      const commentCids = ["comment cid cached frozen 1", "comment cid cached frozen 2"];
      await Promise.all(commentCids.map(cacheComment));
      const rendered = renderHook<any, any>(() => useComments({ commentCids, autoUpdate: false }));
      const waitFor = testUtils.createWaitFor(rendered);
      const upvoteCounts = () =>
        rendered.result.current.comments.map((comment: any) => comment?.upvoteCount);

      await waitFor(() => upvoteCounts().every((upvoteCount: number) => upvoteCount === 1));
      expect(upvoteCounts()).toEqual([1, 1]);

      releaseOpeningUpdates();
      await waitFor(() => upvoteCounts().every((upvoteCount: number) => upvoteCount === 3));
      expect(upvoteCounts()).toEqual([3, 3]);

      await act(async () => {
        for (const comment of updatingComments.slice(0, commentCids.length)) {
          await comment.stop();
          await comment.update();
        }
      });
      const storeUpvoteCounts = () =>
        commentCids.map((commentCid) => commentsStore.getState().comments[commentCid]?.upvoteCount);
      await waitFor(() => storeUpvoteCounts().every((upvoteCount) => upvoteCount === 5));
      expect(storeUpvoteCounts()).toEqual([5, 5]);
      expect(upvoteCounts()).toEqual([3, 3]);
    });
  });

  describe("comment whose updates keep failing", () => {
    let commentUpdate: typeof Comment.prototype.update;
    let updatingComments: any[];

    beforeEach(() => {
      // e.g. its community is unreachable: every update cycle ends in a retriable error
      commentUpdate = Comment.prototype.update;
      updatingComments = [];
      Comment.prototype.update = async function (this: any) {
        updatingComments.push(this);
        this.state = "updating";
        this.updatingState = "fetching-ipfs";
        this.emit("updatingstatechange", "fetching-ipfs");
      };
    });
    afterEach(() => {
      Comment.prototype.update = commentUpdate;
    });

    const failUpdateCycle = (comment: any) =>
      act(() => {
        comment.emit("error", Error("gateway timeout"));
        comment.updatingState = "waiting-retry";
        comment.emit("updatingstatechange", "waiting-retry");
      });

    test("useComment with autoUpdate false keeps the update requested on open retrying only while mounted", async () => {
      const commentCid = "comment cid failing updates frozen";
      const rendered = renderHook<any, any>(() => useComment({ commentCid, autoUpdate: false }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => updatingComments.length > 0);
      const liveComment = updatingComments[0];
      const stop = vi.spyOn(liveComment, "stop");

      failUpdateCycle(liveComment);
      failUpdateCycle(liveComment);
      expect(stop).not.toHaveBeenCalled();
      expect(commentsStore.getState().openingUpdatesPending[commentCid]).toBe(true);

      rendered.unmount();
      failUpdateCycle(liveComment);
      expect(stop).toHaveBeenCalledTimes(1);
      expect(commentsStore.getState().openingUpdatesPending[commentCid]).toBeUndefined();
    });

    test("useComments with autoUpdate false keeps the updates requested on open retrying only while mounted", async () => {
      const commentCids = [
        "comment cid failing updates frozen 1",
        "comment cid failing updates frozen 2",
      ];
      const rendered = renderHook<any, any>(() => useComments({ commentCids, autoUpdate: false }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => updatingComments.length === commentCids.length);
      const stops = updatingComments.map((comment) => vi.spyOn(comment, "stop"));

      updatingComments.forEach(failUpdateCycle);
      stops.forEach((stop) => expect(stop).not.toHaveBeenCalled());

      rendered.unmount();
      updatingComments.forEach(failUpdateCycle);
      stops.forEach((stop) => expect(stop).toHaveBeenCalledTimes(1));
    });

    const succeedUpdateCycle = (comment: any) =>
      act(() => {
        comment.timestamp = 1;
        comment.updatedAt = Math.floor(Date.now() / 1000);
        comment.upvoteCount = 3;
        comment.updatingState = "succeeded";
        comment.emit("update", comment);
        comment.emit("updatingstatechange", "succeeded");
      });

    test.each([
      [
        "useComment",
        (commentCid: string) => {
          const comment = useComment({ commentCid, autoUpdate: false });
          return { upvoteCount: comment.upvoteCount, refresh: comment.refresh };
        },
      ],
      [
        "useComments",
        (commentCid: string) => {
          const { comments, refresh } = useComments({
            commentCids: [commentCid],
            autoUpdate: false,
          });
          return { upvoteCount: comments[0]?.upvoteCount, refresh };
        },
      ],
    ])(
      "%s with autoUpdate false stops a failed refresh at its next retry once frozen",
      async (hookName, useFrozenComment) => {
        const commentCid = `comment cid failing refresh ${hookName}`;
        const rendered = renderHook<any, any>(() => useFrozenComment(commentCid));
        const waitFor = testUtils.createWaitFor(rendered);
        await waitFor(() => updatingComments.length === 1);
        succeedUpdateCycle(updatingComments[0]);
        await waitFor(() => rendered.result.current.upvoteCount === 3);
        await act(async () => {});

        let refreshing: Promise<void> | undefined;
        act(() => {
          refreshing = rendered.result.current.refresh();
          refreshing?.catch(() => {});
        });
        await waitFor(() => updatingComments.length === 2);
        const refreshedComment = updatingComments[1];
        const stop = vi.spyOn(refreshedComment, "stop");

        failUpdateCycle(refreshedComment);
        await expect(refreshing).rejects.toThrow("gateway timeout");
        failUpdateCycle(refreshedComment);
        // the frozen hook no longer waits for an update, so nothing uses the retries
        expect(stop).toHaveBeenCalledTimes(1);
        rendered.unmount();
      },
    );
  });

  describe("comment whose load failed", () => {
    let commentUpdate: typeof Comment.prototype.update;
    let updatingComments: any[];

    beforeEach(() => {
      commentUpdate = Comment.prototype.update;
      updatingComments = [];
      Comment.prototype.update = async function (this: any) {
        updatingComments.push(this);
        this.state = "updating";
        this.updatingState = "fetching-ipfs";
        this.emit("updatingstatechange", "fetching-ipfs");
      };
    });
    afterEach(() => {
      Comment.prototype.update = commentUpdate;
    });

    // a non-retriable error, e.g. a CommentIpfs or CommentUpdate with an invalid signature
    const failLoad = (comment: any) =>
      act(() => {
        comment.emit("error", Error("invalid signature"));
        comment.updatingState = "failed";
        comment.emit("updatingstatechange", "failed");
      });
    // a retriable error, e.g. a gateway timeout, retried until it loads
    const failLoadAttempt = (comment: any) =>
      act(() => {
        comment.emit("error", Error("gateway timeout"));
        comment.updatingState = "waiting-retry";
        comment.emit("updatingstatechange", "waiting-retry");
      });
    const loadCommentIpfs = (comment: any, timestamp: number) =>
      act(() => {
        comment.timestamp = timestamp;
        comment.content = "comment ipfs content";
        comment.updatingState = "succeeded";
        comment.emit("update", comment);
        comment.emit("updatingstatechange", "succeeded");
      });
    const loadCommentUpdate = (comment: any) =>
      act(() => {
        comment.updatedAt = Math.floor(Date.now() / 1000);
        comment.replyCount = 0;
        comment.updatingState = "succeeded";
        comment.emit("update", comment);
        comment.emit("updatingstatechange", "succeeded");
      });

    test("useComment reports failed when the CommentIpfs fails to load, also once the comment stops", async () => {
      const commentCid = "comment cid failed comment ipfs";
      const rendered = renderHook<any, any>(() => useComment({ commentCid }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => updatingComments.length > 0);
      const liveComment = updatingComments[0];

      failLoad(liveComment);
      await waitFor(() => rendered.result.current.state === "failed");
      expect(rendered.result.current.state).toBe("failed");
      expect(rendered.result.current.error?.message).toBe("invalid signature");

      // pkc-js stops a comment whose CommentIpfs failed, which reports "stopped"
      await act(async () => {
        await liveComment.stop();
      });
      expect(rendered.result.current.updatingState).toBe("stopped");
      expect(rendered.result.current.state).toBe("failed");
    });

    test("useComment with autoUpdate false reports failed when the update requested on open fails", async () => {
      const commentCid = "comment cid failed frozen";
      const rendered = renderHook<any, any>(() => useComment({ commentCid, autoUpdate: false }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => updatingComments.length > 0);
      const liveComment = updatingComments[0];
      const stop = vi.spyOn(liveComment, "stop");

      failLoad(liveComment);
      // the store stops the failed one-shot update
      await waitFor(() => stop.mock.calls.length > 0);
      await act(async () => {});
      expect(stop).toHaveBeenCalled();
      expect(rendered.result.current.state).toBe("failed");
    });

    test("useComment reports failed when the CommentUpdate fails to load, until one loads", async () => {
      const commentCid = "comment cid failed comment update";
      const rendered = renderHook<any, any>(() => useComment({ commentCid }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => updatingComments.length > 0);
      const liveComment = updatingComments[0];

      loadCommentIpfs(liveComment, 1);
      await waitFor(() => rendered.result.current.state === "fetching-update-ipns");
      expect(rendered.result.current.state).toBe("fetching-update-ipns");

      failLoad(liveComment);
      await waitFor(() => rendered.result.current.state === "failed");
      expect(rendered.result.current.state).toBe("failed");
      expect(rendered.result.current.content).toBe("comment ipfs content");

      // pkc-js tries again at the community's next update, which doesn't flicker back to loading
      act(() => {
        liveComment.updatingState = "fetching-community-ipns";
        liveComment.emit("updatingstatechange", "fetching-community-ipns");
      });
      await act(async () => {});
      expect(rendered.result.current.state).toBe("failed");

      loadCommentUpdate(liveComment);
      await waitFor(() => rendered.result.current.state === "succeeded");
      expect(rendered.result.current.state).toBe("succeeded");
    });

    test("useComment reports failed for a recent comment whose update failed, instead of succeeded", async () => {
      const commentCid = "comment cid failed recent comment";
      const rendered = renderHook<any, any>(() => useComment({ commentCid }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => updatingComments.length > 0);
      const liveComment = updatingComments[0];

      loadCommentIpfs(liveComment, Math.floor(Date.now() / 1000) - 60);
      await waitFor(() => rendered.result.current.state === "succeeded");
      expect(rendered.result.current.state).toBe("succeeded");

      failLoad(liveComment);
      await waitFor(() => rendered.result.current.state === "failed");
      expect(rendered.result.current.state).toBe("failed");
      // no reply count loading skeleton either
      expect(rendered.result.current.replyCount).toBe(0);
    });

    test("useComment stays succeeded when an update of a loaded comment fails", async () => {
      const commentCid = "comment cid failed refresh";
      const rendered = renderHook<any, any>(() => useComment({ commentCid }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => updatingComments.length > 0);
      const liveComment = updatingComments[0];

      loadCommentIpfs(liveComment, 1);
      loadCommentUpdate(liveComment);
      await waitFor(() => rendered.result.current.state === "succeeded");
      expect(rendered.result.current.state).toBe("succeeded");

      failLoad(liveComment);
      await waitFor(() => rendered.result.current.error?.message === "invalid signature");
      expect(rendered.result.current.error?.message).toBe("invalid signature");
      expect(commentsStore.getState().loadFailed[commentCid]).toBe(true);
      expect(rendered.result.current.state).toBe("succeeded");
    });

    test("useComment keeps loading while retriable failures are retried", async () => {
      const commentCid = "comment cid retried";
      const rendered = renderHook<any, any>(() => useComment({ commentCid }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => updatingComments.length > 0);
      const liveComment = updatingComments[0];

      failLoadAttempt(liveComment);
      await waitFor(() => rendered.result.current.state === "waiting-retry");
      expect(rendered.result.current.state).toBe("waiting-retry");

      loadCommentIpfs(liveComment, 1);
      failLoadAttempt(liveComment);
      await act(async () => {});
      expect(rendered.result.current.state).toBe("fetching-update-ipns");
    });

    test.each([true, false])(
      "useComment doesn't report a failed load of the account's own published comment, with autoUpdate %s",
      async (autoUpdate) => {
        const commentCid = `comment cid own published failed load ${autoUpdate}`;
        const account = Object.values(accountsStore.getState().accounts)[0];
        const accountComment = {
          cid: commentCid,
          index: 0,
          timestamp: Math.floor(Date.now() / 1000) - 60 * 60,
          content: "own published comment",
          communityAddress: "community address 1",
        };
        act(() => {
          accountsStore.setState((state: any) => ({
            accountsComments: { ...state.accountsComments, [account.id]: [accountComment] },
            commentCidsToAccountsComments: {
              ...state.commentCidsToAccountsComments,
              [commentCid]: { accountId: account.id, accountCommentIndex: 0 },
            },
          }));
        });
        const rendered = renderHook<any, any>(() => useComment({ commentCid, autoUpdate }));
        const waitFor = testUtils.createWaitFor(rendered);
        await waitFor(() => updatingComments.length > 0);

        // the store's load of its CommentIpfs failed, but the account has the comment
        failLoad(updatingComments[0]);
        await waitFor(() => rendered.result.current.error?.message === "invalid signature");
        expect(rendered.result.current.error?.message).toBe("invalid signature");
        expect(commentsStore.getState().loadFailed[commentCid]).toBe(true);
        expect(rendered.result.current.index).toBe(0);
        expect(rendered.result.current.content).toBe("own published comment");
        // "failed" with an index means its publication failed
        expect(rendered.result.current.state).toBe("fetching-update-ipns");
      },
    );

    test("useComments reports failed once no comment is loading and one of them failed", async () => {
      const commentCids = ["comment cid comments loaded", "comment cid comments failed"];
      const rendered = renderHook<any, any>(() => useComments({ commentCids }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => updatingComments.length >= commentCids.length);
      const [loadedComment, failedComment] = commentCids.map((commentCid) =>
        updatingComments.find((comment) => comment.cid === commentCid),
      );

      failLoad(failedComment);
      await act(async () => {});
      // the other comment may still load
      expect(rendered.result.current.state).toBe("fetching-ipfs");

      // errors stay empty while the result isn't failed
      expect(rendered.result.current.errors).toEqual([]);

      loadCommentIpfs(loadedComment, 1);
      loadCommentUpdate(loadedComment);
      await waitFor(() => rendered.result.current.state === "failed");
      expect(rendered.result.current.state).toBe("failed");
      expect(rendered.result.current.comments[0]?.updatedAt).toBeDefined();
      // the reason of the failed comment
      expect(rendered.result.current.error?.message).toBe("invalid signature");
      expect(rendered.result.current.errors.map((error: Error) => error.message)).toEqual([
        "invalid signature",
      ]);
    });

    test("useComments leaves out the errors of a comment that failed a refresh but has a CommentUpdate", async () => {
      const commentCids = [
        "comment cid comments errors failed",
        "comment cid comments errors loaded",
      ];
      const rendered = renderHook<any, any>(() => useComments({ commentCids }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => updatingComments.length >= commentCids.length);
      const [failedComment, loadedComment] = commentCids.map((commentCid) =>
        updatingComments.find((comment) => comment.cid === commentCid),
      );

      loadCommentIpfs(loadedComment, 1);
      loadCommentUpdate(loadedComment);
      failLoad(failedComment);
      // a later update of the loaded comment fails, which leaves it succeeded
      act(() => {
        loadedComment.emit("error", Error("refresh failed"));
        loadedComment.updatingState = "failed";
        loadedComment.emit("updatingstatechange", "failed");
      });
      await waitFor(() => rendered.result.current.state === "failed");
      expect(rendered.result.current.state).toBe("failed");
      expect(commentsStore.getState().loadFailed[commentCids[1]]).toBe(true);
      expect(rendered.result.current.comments[1]?.updatedAt).toBeDefined();
      expect(rendered.result.current.errors.map((error: Error) => error.message)).toEqual([
        "invalid signature",
      ]);
      expect(rendered.result.current.error?.message).toBe("invalid signature");
    });

    test("useComments reports failed without errors when the failed comment emitted none", async () => {
      const commentCid = "comment cid comments failed without error";
      const rendered = renderHook<any, any>(() => useComments({ commentCids: [commentCid] }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => updatingComments.length > 0);
      act(() => {
        updatingComments[0].updatingState = "failed";
        updatingComments[0].emit("updatingstatechange", "failed");
      });
      await waitFor(() => rendered.result.current.state === "failed");
      expect(rendered.result.current.state).toBe("failed");
      expect(rendered.result.current.error).toBeUndefined();
      expect(rendered.result.current.errors).toEqual([]);
    });
  });

  describe("getCommentFreshness and preferFresher", () => {
    test("getCommentFreshness returns 0 for undefined", () => {
      expect(getCommentFreshness(undefined)).toBe(0);
    });

    test("getCommentFreshness uses timestamp and updatedAt", () => {
      expect(getCommentFreshness({ timestamp: 100 } as Comment)).toBe(100);
      expect(getCommentFreshness({ updatedAt: 200 } as Comment)).toBe(200);
      expect(getCommentFreshness({ timestamp: 100, updatedAt: 200 } as Comment)).toBe(200);
    });

    test("preferFresher returns current when candidate is undefined", () => {
      const current = { cid: "c1", timestamp: 1 } as Comment;
      expect(preferFresher(current, undefined)).toBe(current);
    });

    test("preferFresher returns candidate when current is undefined", () => {
      const candidate = { cid: "c2", timestamp: 2 } as Comment;
      expect(preferFresher(undefined, candidate)).toBe(candidate);
    });

    test("preferFresher returns fresher comment", () => {
      const older = { cid: "c1", timestamp: 1 } as Comment;
      const newer = { cid: "c2", timestamp: 2 } as Comment;
      expect(preferFresher(older, newer)).toBe(newer);
      expect(preferFresher(newer, older)).toBe(newer);
    });

    test("preferFresher returns current when current is fresher", () => {
      const current = { cid: "c1", timestamp: 2, updatedAt: 3 } as Comment;
      const candidate = { cid: "c2", timestamp: 1 } as Comment;
      expect(preferFresher(current, candidate)).toBe(current);
    });
  });

  describe("useComment preferFresher with repliesPagesComment (branches 88, 94)", () => {
    test("uses repliesPagesComment when fresher than store (branch 94)", async () => {
      setPkcJs(PkcJsMock);
      await testUtils.resetDatabasesAndStores();

      const cid = "prefer-replies-cid";
      const storeComment = { cid, timestamp: 100 } as Comment;
      const repliesComment = { cid, timestamp: 200, replyCount: 50 } as Comment;
      commentsStore.setState((s) => ({ comments: { ...s.comments, [cid]: storeComment } }));
      repliesPagesStore.setState((s) => ({ comments: { ...s.comments, [cid]: repliesComment } }));

      const rendered = renderHook<any, any>(() => useComment({ commentCid: cid }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.timestamp === 200);
      expect(rendered.result.current.replyCount).toBe(50);
    });

    test("uses commentFromStore when fresher than repliesPagesComment", async () => {
      setPkcJs(PkcJsMock);
      await testUtils.resetDatabasesAndStores();

      const cid = "prefer-fresher-cid";
      const storeComment = { cid, timestamp: 200, updatedAt: 300 } as Comment;
      const repliesComment = { cid, timestamp: 100 } as Comment;
      commentsStore.setState((s) => ({ comments: { ...s.comments, [cid]: storeComment } }));
      repliesPagesStore.setState((s) => ({ comments: { ...s.comments, [cid]: repliesComment } }));

      const rendered = renderHook<any, any>(() => useComment({ commentCid: cid }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.timestamp === 200);
      expect(rendered.result.current.updatedAt).toBe(300);
    });
  });

  describe("useComments preferFresher loop", () => {
    test("preferFresher skips when candidate is undefined (branch 169)", async () => {
      setPkcJs(PkcJsMock);
      await testUtils.resetDatabasesAndStores();

      const cid1 = "comments-no-candidate-c1";
      const cid2 = "comments-no-candidate-c2";
      commentsStore.setState((s) => ({
        comments: {
          ...s.comments,
          [cid1]: { cid: cid1, timestamp: 1 } as Comment,
          [cid2]: { cid: cid2, timestamp: 2 } as Comment,
        },
      }));
      // Only cid1 has communitiesPages data; cid2 has no candidate
      communitiesPagesStore.setState((s) => ({
        comments: {
          ...s.comments,
          [cid1]: { cid: cid1, timestamp: 10 } as Comment,
        },
      }));

      const rendered = renderHook<any, any>(() => useComments({ commentCids: [cid1, cid2] }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.comments.length === 2);
      expect(rendered.result.current.comments[0].timestamp).toBe(10);
      expect(rendered.result.current.comments[1].timestamp).toBe(2);
    });

    test("preferFresher merges communitiesPagesComments when fresher", async () => {
      setPkcJs(PkcJsMock);
      await testUtils.resetDatabasesAndStores();

      const cid1 = "comments-prefer-c1";
      const cid2 = "comments-prefer-c2";
      commentsStore.setState((s) => ({
        comments: {
          ...s.comments,
          [cid1]: { cid: cid1, timestamp: 1 } as Comment,
          [cid2]: { cid: cid2, timestamp: 2 } as Comment,
        },
      }));
      communitiesPagesStore.setState((s) => ({
        comments: {
          ...s.comments,
          [cid1]: { cid: cid1, timestamp: 10 } as Comment,
          [cid2]: { cid: cid2, timestamp: 20 } as Comment,
        },
      }));

      const rendered = renderHook<any, any>(() => useComments({ commentCids: [cid1, cid2] }));
      const waitFor = testUtils.createWaitFor(rendered);
      await waitFor(() => rendered.result.current.comments.length === 2);
      expect(rendered.result.current.comments[0].timestamp).toBe(10);
      expect(rendered.result.current.comments[1].timestamp).toBe(20);
    });
  });

  describe("validateComment", () => {
    afterEach(() => {
      vi.mocked(validateCommentWithPkc).mockClear();
    });

    test("validates with one offline pkc instance, before accounts are initialized", async () => {
      const comment = { cid: "comment cid 1", raw: { comment: {}, commentUpdate: {} } };
      const options = {
        validateReplies: false,
        community: { address: "community address 1", signature: { publicKey: "key" } },
      };
      const PKC = Object.assign(vi.fn(PkcJsMock), PkcJsMock);
      setPkcJs(PKC);
      const initializedAccountsState = accountsStore.getState();
      // the accounts store's state before it initializes
      accountsStore.setState({
        accounts: {},
        accountIds: [],
        activeAccountId: undefined,
        accountNamesToAccountIds: {},
      });
      try {
        expect(
          await Promise.all([
            validateComment(comment),
            validateComment(comment, options),
            validateComment(comment, null as any),
          ]),
        ).toEqual([{ valid: true }, { valid: true }, { valid: true }]);
      } finally {
        accountsStore.setState(initializedAccountsState);
        setPkcJs(PkcJsMock);
      }

      expect(PKC).toHaveBeenCalledTimes(1);
      expect(PKC).toHaveBeenCalledWith({
        ipfsGatewayUrls: [],
        pubsubKuboRpcClientsOptions: [],
        httpRoutersOptions: [],
        resolveAuthorNames: false,
        noData: true,
      });
      const offlinePkc = await PKC.mock.results[0].value;
      expect(validateCommentWithPkc).toHaveBeenNthCalledWith(1, comment, {}, offlinePkc);
      expect(validateCommentWithPkc).toHaveBeenNthCalledWith(2, comment, options, offlinePkc);
      expect(validateCommentWithPkc).toHaveBeenNthCalledWith(3, comment, {}, offlinePkc);
    });
  });

  describe("useValidateComment", () => {
    let rendered, waitFor;

    beforeEach(() => {
      rendered = renderHook<any, any>((options) => useValidateComment(options));
      waitFor = testUtils.createWaitFor(rendered);
    });
    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("doesn't report the previous comment's verdict for a new comment", async () => {
      const { accounts, activeAccountId } = accountsStore.getState();
      const pkc = accounts[activeAccountId || ""].pkc as any;
      const origValidate = pkc.validateComment;
      let releaseSlowComment = () => {};
      pkc.validateComment = (comment: any) => {
        if (comment.cid === "valid comment cid") {
          return Promise.resolve();
        }
        if (comment.cid === "invalid comment cid") {
          return Promise.reject(Error("invalid signature"));
        }
        return new Promise<void>((resolve) => (releaseSlowComment = resolve));
      };
      try {
        rendered.rerender({ comment: { cid: "valid comment cid", communityAddress: "c1" } });
        await waitFor(() => rendered.result.current.state === "succeeded");

        // a new comment starts unvalidated
        rendered.rerender({ comment: { cid: "slow comment cid", communityAddress: "c2" } });
        expect(rendered.result.current.state).toBe("initializing");

        // the slower validation of the previous comment doesn't overwrite the current verdict
        rendered.rerender({ comment: { cid: "invalid comment cid", communityAddress: "c3" } });
        await waitFor(() => rendered.result.current.state === "failed");
        await act(async () => {
          releaseSlowComment();
        });
        expect(rendered.result.current.state).toBe("failed");
        expect(rendered.result.current.valid).toBe(false);
      } finally {
        pkc.validateComment = origValidate;
      }
    });

    test("is valid", async () => {
      expect(rendered.result.current.valid).toBe(false);
      expect(rendered.result.current.state).toBe("initializing");

      // the first render is always true, to avoid rerenders when true
      const comment = { cid: "comment cid 1", communityAddress: "community address 1" };
      rendered.rerender({ comment });
      expect(rendered.result.current.valid).toBe(true);
      expect(rendered.result.current.state).toBe("initializing"); // valid true but still initializing
      await waitFor(() => rendered.result.current.state === "succeeded");
      expect(rendered.result.current.state).toBe("succeeded");
      expect(rendered.result.current.valid).toBe(true);

      rendered.rerender({ comment: undefined });
      expect(rendered.result.current.valid).toBe(false);
      expect(rendered.result.current.state).toBe("initializing");

      rendered.rerender({ comment, validateReplies: false });
      expect(rendered.result.current.valid).toBe(true);
      expect(rendered.result.current.state).toBe("initializing"); // valid true but still initializing
      await waitFor(() => rendered.result.current.state === "succeeded");
      expect(rendered.result.current.state).toBe("succeeded");
      expect(rendered.result.current.valid).toBe(true);

      rendered.rerender({ comment: undefined });
      expect(rendered.result.current.valid).toBe(false);
      expect(rendered.result.current.state).toBe("initializing");

      rendered.rerender({ comment, validateReplies: true });
      expect(rendered.result.current.valid).toBe(true);
      expect(rendered.result.current.state).toBe("initializing"); // valid true but still initializing
      await waitFor(() => rendered.result.current.state === "succeeded");
      expect(rendered.result.current.state).toBe("succeeded");
      expect(rendered.result.current.valid).toBe(true);

      // validateReplies: null defaults to true (branch 210)
      rendered.rerender({ comment, validateReplies: null });
      expect(rendered.result.current.valid).toBe(true);
      await waitFor(() => rendered.result.current.state === "succeeded");
      expect(rendered.result.current.valid).toBe(true);

      // validateReplies: undefined defaults to true (branch 210)
      rendered.rerender({ comment, validateReplies: undefined });
      expect(rendered.result.current.valid).toBe(true);
      await waitFor(() => rendered.result.current.state === "succeeded");
    });

    test("is invalid", async () => {
      const validateComment = Pages.prototype.validateComment;
      PKC.prototype.validateComment = async function () {
        throw Error(
          "this is not an error, pkc.validateComment was mocked by a test to throw invalid",
        );
      };

      // silence invalid comments logs
      const originalLog = console.log;
      console.log = (...args) => {
        if (/this is not an error/.test(args[1]?.error)) {
          return;
        }
        originalLog.call(console, ...args);
      };

      expect(rendered.result.current.valid).toBe(false);
      expect(rendered.result.current.state).toBe("initializing");

      // the first render is always true, to avoid rerenders when true
      const comment = { cid: "comment cid 1", communityAddress: "community address 1" };
      rendered.rerender({ comment });
      expect(rendered.result.current.valid).toBe(true);
      expect(rendered.result.current.state).toBe("initializing");

      await waitFor(() => rendered.result.current.valid === false);
      expect(rendered.result.current.valid).toBe(false);
      expect(rendered.result.current.state).toBe("failed");

      PKC.prototype.validateComment = validateComment;
      console.log = originalLog;
    });
  });
});
