import PkcJsMock from "./pkc-js-mock";
import PkcJsMockContent from "./pkc-js-mock-content";

describe("PkcJsMock", () => {
  test("Comment.state and Comment.updatingState", async () => {
    const pkc = await PkcJsMock();
    const comment = await pkc.createComment({ cid: "comment cid" });

    // initial state is stopped
    expect(comment.state).toBe("stopped");
    expect(comment.updatingState).toBe("stopped");

    const onStatechange = vi.fn(() => comment.state);
    const onUpdatingstatechange = vi.fn(() => comment.updatingState);

    comment.on("statechange", onStatechange);
    comment.on("updatingstatechange", onUpdatingstatechange);

    // wait for succeeded
    const succeededPromise = new Promise((resolve) =>
      comment.on("updatingstatechange", (state: string) => {
        state === "succeeded" && resolve(state);
      }),
    );

    // start updating state
    await comment.update();
    expect(comment.state).toBe("updating");

    await succeededPromise;
    expect(onStatechange.mock.calls[0]).toEqual(["updating"]);
    expect(onStatechange.mock.results[0].value).toEqual("updating");
    expect(onStatechange.mock.calls.length).toBe(1);
    expect(onUpdatingstatechange.mock.calls[0]).toEqual(["fetching-ipfs"]);
    expect(onUpdatingstatechange.mock.calls[1]).toEqual(["fetching-update-ipns"]);
    expect(onUpdatingstatechange.mock.calls[2]).toEqual(["succeeded"]);
    expect(onUpdatingstatechange.mock.calls.length).toBe(3);
    expect(onUpdatingstatechange.mock.results[0].value).toEqual("fetching-ipfs");
    expect(onUpdatingstatechange.mock.results[1].value).toEqual("fetching-update-ipns");
    expect(onUpdatingstatechange.mock.results[2].value).toEqual("succeeded");
  });

  test("Community.state and Community.updatingState", async () => {
    const pkc = await PkcJsMock();
    const community = await pkc.createCommunity({ address: "community address" });

    // initial state is stopped
    expect(community.state).toBe("stopped");
    expect(community.updatingState).toBe("stopped");

    const onStatechange = vi.fn(() => community.state);
    const onUpdatingstatechange = vi.fn(() => community.updatingState);

    community.on("statechange", onStatechange);
    community.on("updatingstatechange", onUpdatingstatechange);

    // wait for succeeded twice (2 updates)
    let succeededCount = 0;
    const succeededPromise = new Promise((resolve) =>
      community.on("updatingstatechange", (state: string) => {
        state === "succeeded" && ++succeededCount === 2 && resolve(state);
      }),
    );

    // start updating state
    await community.update();
    expect(community.state).toBe("updating");

    await succeededPromise;
    expect(onStatechange.mock.calls[0]).toEqual(["updating"]);
    expect(onStatechange.mock.results[0].value).toEqual("updating");
    expect(onStatechange.mock.calls.length).toBe(1);
    expect(onUpdatingstatechange.mock.calls[0]).toEqual(["fetching-ipns"]);
    expect(onUpdatingstatechange.mock.calls[1]).toEqual(["succeeded"]);
    expect(onUpdatingstatechange.mock.calls[2]).toEqual(["fetching-ipns"]);
    expect(onUpdatingstatechange.mock.calls[3]).toEqual(["succeeded"]);
    expect(onUpdatingstatechange.mock.calls.length).toBe(4);
    expect(onUpdatingstatechange.mock.results[0].value).toEqual("fetching-ipns");
    expect(onUpdatingstatechange.mock.results[1].value).toEqual("succeeded");
    expect(onUpdatingstatechange.mock.results[2].value).toEqual("fetching-ipns");
    expect(onUpdatingstatechange.mock.results[3].value).toEqual("succeeded");
  });

  test("Comment.publishingState", async () => {
    const pkc = await PkcJsMock();
    const comment = await pkc.createComment({
      content: "content",
      communityAddress: "community address",
    });

    // initial state is stopped
    expect(comment.state).toBe("stopped");
    expect(comment.publishingState).toBe("stopped");

    const onStatechange = vi.fn(() => comment.state);
    const onPublishingstatechange = vi.fn(() => comment.publishingState);

    comment.on("statechange", onStatechange);
    comment.on("publishingstatechange", onPublishingstatechange);

    // wait for succeeded
    const succeededPromise = new Promise((resolve) =>
      comment.on("publishingstatechange", (state: string) => {
        state === "succeeded" && resolve(state);
      }),
    );

    // start publishing state
    comment.on("challenge", () =>
      comment.publishChallengeAnswers({ challengeAnswers: { "0": "4" } }),
    );
    await comment.publish();
    expect(comment.state).toBe("publishing");

    await succeededPromise;
    expect(onStatechange.mock.calls[0]).toEqual(["publishing"]);
    expect(onStatechange.mock.calls.length).toBe(1);
    expect(onStatechange.mock.results[0].value).toEqual("publishing");
    expect(onPublishingstatechange.mock.calls[0]).toEqual(["publishing-challenge-request"]);
    expect(onPublishingstatechange.mock.calls[1]).toEqual(["waiting-challenge-answers"]);
    expect(onPublishingstatechange.mock.calls[2]).toEqual(["publishing-challenge-answer"]);
    expect(onPublishingstatechange.mock.calls[3]).toEqual(["waiting-challenge-verification"]);
    expect(onPublishingstatechange.mock.calls[4]).toEqual(["succeeded"]);
    expect(onPublishingstatechange.mock.calls.length).toBe(5);
    expect(onPublishingstatechange.mock.results[0].value).toEqual("publishing-challenge-request");
    expect(onPublishingstatechange.mock.results[1].value).toEqual("waiting-challenge-answers");
    expect(onPublishingstatechange.mock.results[2].value).toEqual("publishing-challenge-answer");
    expect(onPublishingstatechange.mock.results[3].value).toEqual("waiting-challenge-verification");
    expect(onPublishingstatechange.mock.results[4].value).toEqual("succeeded");
  });

  test("Publication.stop() emits/sets expected stopped publishing state", async () => {
    const pkc = await PkcJsMock();
    const comment = await pkc.createComment({
      content: "content",
      communityAddress: "community address",
    });

    expect(comment.state).toBe("stopped");
    expect(comment.publishingState).toBe("stopped");

    const onStatechange = vi.fn(() => comment.state);
    const onPublishingstatechange = vi.fn(() => comment.publishingState);

    comment.on("statechange", onStatechange);
    comment.on("publishingstatechange", onPublishingstatechange);

    // start publishing (don't answer challenge)
    comment.publish();
    await new Promise((r) => setTimeout(r, 20));
    expect(comment.state).toBe("publishing");
    expect(comment.publishingState).not.toBe("stopped");

    // stop mid-publish
    comment.stop();
    expect(comment.state).toBe("stopped");
    expect(comment.publishingState).toBe("stopped");
    expect(onStatechange.mock.calls.some((c) => c[0] === "stopped")).toBe(true);
    expect(onPublishingstatechange.mock.calls.some((c) => c[0] === "stopped")).toBe(true);
  });

  test("Publication.publish() rejects a second call on the same instance, like pkc-js", async () => {
    const pkc = await PkcJsMock();
    const comment = await pkc.createComment({
      content: "content",
      communityAddress: "community address",
    });
    await comment.publish();
    comment.stop();

    await expect(comment.publish()).rejects.toMatchObject({
      code: "ERR_PUBLICATION_PUBLISH_ALREADY_CALLED",
    });
    expect(comment.state).toBe("stopped");

    // a new instance publishes, also one created from a copy of the spent one
    const retry = await pkc.createComment({ ...comment });
    await retry.publish();
    expect(retry.state).toBe("publishing");
  });

  test("Publication.simulateRecoverableErrorEvent() keeps the publication publishing, like pkc-js", async () => {
    const pkc = await PkcJsMock();
    const vote = await pkc.createVote({ commentCid: "cid", vote: 1 });
    const events: string[] = [];
    vote.on("error", () => events.push(`error ${vote.state} ${vote.publishingState}`));
    vote.on("publishingstatechange", (publishingState: string) =>
      events.push(`publishingstatechange ${publishingState}`),
    );
    const challenge = new Promise((resolve) => vote.once("challenge", resolve));
    await vote.publish();
    events.length = 0;

    vote.simulateRecoverableErrorEvent(Error("could not decrypt the challenge"));
    expect(events).toEqual(["error publishing failed", "publishingstatechange failed"]);
    expect(vote.state).toBe("publishing");
    // the exchange goes on
    await challenge;
  });

  test("Publication.simulatePreflightPublishError() rejects without an error event and leaves the publication publishing", async () => {
    const pkc = await PkcJsMock();
    const commentEdit = await pkc.createCommentEdit({ commentCid: "cid", content: "edit" });
    const onError = vi.fn();
    commentEdit.on("error", onError);

    await expect(
      commentEdit.simulatePreflightPublishError(Error("signing failed")),
    ).rejects.toThrow("signing failed");
    expect(commentEdit.state).toBe("publishing");
    expect(onError).not.toHaveBeenCalled();
  });

  test("Community create/edit preserves intentional falsy values", async () => {
    const pkc = await PkcJsMock();
    const community = await pkc.createCommunity({
      address: "community address",
      customFlag: false,
      customCount: 0,
      customLabel: "",
      suggested: true,
      title: "title",
    });

    expect((community as any).customFlag).toBe(false);
    expect((community as any).customCount).toBe(0);
    expect((community as any).customLabel).toBe("");

    await community.edit({ suggested: false, title: "" });
    expect(community.suggested).toBe(false);
    expect(community.title).toBe("");
  });
});

describe("PkcJsMockContent", () => {
  test("a verified mock name resolves to the generated signer", async () => {
    const pkc = await PkcJsMockContent();
    const { author } = await pkc.getComment({ cid: "mock-3-reply" });
    expect(author.nameResolved).toBe(true);
    expect(await pkc.resolveAuthorName({ name: author.name })).toEqual({
      resolvedAuthorName: author.publicKey,
    });
  });

  test("Publication.stop() emits/sets expected stopped updating state", async () => {
    const pkc = await PkcJsMockContent();
    const comment = await pkc.createComment({ cid: "mock-content-comment-cid" });

    const onStatechange = vi.fn(() => comment.state);
    const onUpdatingstatechange = vi.fn(() => comment.updatingState);

    comment.on("statechange", onStatechange);
    comment.on("updatingstatechange", onUpdatingstatechange);

    await comment.update();
    comment.stop();

    expect(comment.state).toBe("stopped");
    expect(comment.updatingState).toBe("stopped");
    expect(onStatechange.mock.calls.some((call) => call[0] === "stopped")).toBe(true);
    expect(onUpdatingstatechange.mock.calls.some((call) => call[0] === "stopped")).toBe(true);
  });

  test("Comment.update() right after stop() keeps a single update loop", async () => {
    const pkc = await PkcJsMockContent();
    const comment = await pkc.createComment({
      cid: "mock-content-restarted-comment-cid",
      communityAddress: "community address",
    });
    const simulateUpdateEvent = vi
      .spyOn(comment, "simulateUpdateEvent")
      .mockImplementation(async () => {});
    vi.useFakeTimers();
    try {
      // one loop iteration waits 3 loading times of 100ms
      await comment.update();
      comment.stop();
      await comment.update();
      await vi.advanceTimersByTimeAsync(350);
      expect(simulateUpdateEvent).toHaveBeenCalledTimes(1);
      comment.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
