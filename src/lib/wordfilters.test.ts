import { applyCommunityWordfilters } from "./wordfilters";

const challenge = (rules: unknown, fieldNames?: unknown) => ({
  publicOptions: {
    "wordfilter/v1/rules": JSON.stringify(rules),
    ...(fieldNames === undefined
      ? undefined
      : { "wordfilter/v1/fieldNames": JSON.stringify(fieldNames) }),
  },
});

describe("applyCommunityWordfilters", () => {
  test("replaces literal text case-insensitively in the default comment fields", () => {
    const publication = {
      content: "PLEBBIT and plebbit",
      title: "Plebbit post",
      author: { displayName: "plebbit user", address: "author" },
    };
    expect(
      applyCommunityWordfilters("comment", publication, [
        challenge([{ src: "plebbit", dst: "bitcoin" }]),
      ]),
    ).toEqual({
      content: "bitcoin and bitcoin",
      title: "bitcoin post",
      author: { displayName: "bitcoin user", address: "author" },
    });
    expect(publication.content).toBe("PLEBBIT and plebbit");
  });

  test("default fields cover a comment edit's content, reason, and displayName", () => {
    expect(
      applyCommunityWordfilters(
        "commentEdit",
        {
          content: "plebbit content",
          reason: "plebbit reason",
          author: { displayName: "plebbit" },
        },
        [challenge([{ src: "plebbit", dst: "bitcoin" }])],
      ),
    ).toEqual({
      content: "bitcoin content",
      reason: "bitcoin reason",
      author: { displayName: "bitcoin" },
    });
  });

  test("default fields cover a vote's displayName and nothing else", () => {
    expect(
      applyCommunityWordfilters(
        "vote",
        { vote: 1, content: "plebbit", author: { displayName: "plebbit" } },
        [challenge([{ src: "plebbit", dst: "bitcoin" }])],
      ),
    ).toEqual({ vote: 1, content: "plebbit", author: { displayName: "bitcoin" } });
  });

  test("a path for another publication type is simply absent and skipped", () => {
    const publication = { content: "plebbit" };
    expect(
      applyCommunityWordfilters("vote", publication, [
        challenge([{ src: "plebbit", dst: "bitcoin" }], ["comment.content"]),
      ]),
    ).toBe(publication);
  });

  test("configured moderation and community edit paths filter the nested wire fields", () => {
    expect(
      applyCommunityWordfilters(
        "commentModeration",
        { commentCid: "cid", commentModeration: { removed: true, reason: "plebbit spam" } },
        [
          challenge(
            [{ src: "plebbit", dst: "bitcoin" }],
            ["commentModeration.commentModeration.reason"],
          ),
        ],
      ),
    ).toEqual({ commentCid: "cid", commentModeration: { removed: true, reason: "bitcoin spam" } });

    expect(
      applyCommunityWordfilters(
        "communityEdit",
        { communityEdit: { title: "plebbit board", description: "all about plebbit" } },
        [
          challenge(
            [{ src: "plebbit", dst: "bitcoin" }],
            ["communityEdit.communityEdit.title", "communityEdit.communityEdit.description"],
          ),
        ],
      ),
    ).toEqual({ communityEdit: { title: "bitcoin board", description: "all about bitcoin" } });
  });

  test("moderator text is opt-in: defaults leave a moderation reason alone", () => {
    const publication = { commentModeration: { reason: "plebbit" } };
    expect(
      applyCommunityWordfilters("commentModeration", publication, [
        challenge([{ src: "plebbit", dst: "bitcoin" }]),
      ]),
    ).toBe(publication);
  });

  test("merges challenge rules in order and applies them until stable", () => {
    expect(
      applyCommunityWordfilters("comment", { content: "a" }, [
        challenge([{ src: "a", dst: "b" }]),
        challenge([{ src: "b", dst: "c" }]),
      ]).content,
    ).toBe("c");
  });

  test("uses configured fields and treats replacement dollar syntax literally", () => {
    expect(
      applyCommunityWordfilters("comment", { content: "plebbit", title: "plebbit" }, [
        challenge([{ src: "plebbit", dst: "$&coin" }], ["comment.content"]),
      ]),
    ).toEqual({ content: "$&coin", title: "plebbit" });
  });

  test("filters configured string paths, including array elements and references, without mutating input", () => {
    const publication = {
      flairs: [{ text: "old" }, { text: "old" }],
      author: { flair: { text: "old" } },
      quotedCids: ["old"],
      link: "https://old.example",
      content: "old",
    };
    const result = applyCommunityWordfilters("comment", publication, [
      challenge(
        [{ src: "old", dst: "new" }],
        [
          "comment.flairs.0.text",
          "comment.author.flair.text",
          "comment.quotedCids.0",
          "comment.link",
        ],
      ),
    ]);
    expect(result).toEqual({
      flairs: [{ text: "new" }, { text: "old" }],
      author: { flair: { text: "new" } },
      quotedCids: ["new"],
      link: "https://new.example",
      content: "old",
    });
    expect(publication.flairs[0].text).toBe("old");
    expect(publication.author.flair.text).toBe("old");
    expect(publication.quotedCids).toEqual(["old"]);
  });

  test("ignores malformed options, non-string fields, non-publication options and unsafe paths", () => {
    const publication = {
      content: 1,
      title: "plebbit",
      communityAddress: "plebbit.bso",
      signer: { privateKey: "plebbit-private-key" },
      challengeRequest: { challengeAnswers: { 0: "plebbit" } },
      author: Object.create({ inherited: "plebbit" }),
      flairs: Object.assign(["plebbit"], { "01": "plebbit" }),
      ...JSON.parse(
        '{"__proto__":{"title":"plebbit"},"constructor":"plebbit","prototype":"plebbit"}',
      ),
    };
    expect(
      applyCommunityWordfilters("comment", publication, [
        { publicOptions: { "wordfilter/v1/rules": "{" } },
        challenge(
          [{ src: "plebbit", dst: "bitcoin" }],
          [
            "comment.content",
            "comment.author.inherited",
            "comment.flairs.01",
            "comment.communityAddress",
            "comment.signer.privateKey",
            "comment.challengeRequest.challengeAnswers.0",
            "comment.__proto__.title",
            "comment.constructor",
            "comment.prototype",
            "communityAddress",
          ],
        ),
      ]),
    ).toBe(publication);
  });

  test("requires a pass with no matches even when a pass restores its input", () => {
    expect(() =>
      applyCommunityWordfilters("comment", { content: "aab" }, [
        challenge([
          { src: "aa", dst: "ab" },
          { src: "bb", dst: "ab" },
        ]),
      ]),
    ).toThrow("wordfilter rules did not stabilise");
  });

  test("caps replacements at 80,000 UTF-8 bytes", () => {
    const filter = (prefix: string) =>
      applyCommunityWordfilters("comment", { content: prefix + "x" }, [
        challenge([{ src: "x", dst: "😀" }]),
      ]);
    const prefix = "é".repeat(39_998);
    expect(filter(prefix).content).toBe(prefix + "😀");
    expect(() => filter(prefix + "!")).toThrow("wordfilter output exceeded the maximum length");
  });

  test("rejects malformed text but skips an entire malformed challenge and keeps the others", () => {
    const valid = challenge([{ src: "old", dst: "new" }]);
    expect(() => applyCommunityWordfilters("comment", { content: "\ud800" }, [valid])).toThrow(
      "well-formed Unicode",
    );
    expect(
      applyCommunityWordfilters("comment", { content: "old" }, [
        challenge([
          { src: "old", dst: "bad" },
          { src: "\ud800", dst: "" },
        ]),
        challenge([{ src: "old", dst: "\udfff" }]),
        valid,
      ]).content,
    ).toBe("new");
  });

  test("matches under Unicode simple case folding, like the community does", () => {
    // the Kelvin sign folds to k: the community rejects it under a kat rule, so the client must replace it
    expect(
      applyCommunityWordfilters("comment", { content: "Kat" }, [
        challenge([{ src: "kat", dst: "dog" }]),
      ]).content,
    ).toBe("dog");
  });

  test("settles within the contract's 32 passes and throws past them", () => {
    // each pass removes one b, and one more pass confirms the text is stable
    // Repeating a path in one field set must not apply its rules twice per pass.
    const rules = [challenge([{ src: "ab", dst: "a" }], ["comment.content", "comment.content"])];
    expect(
      applyCommunityWordfilters("comment", { content: "a" + "b".repeat(31) }, rules).content,
    ).toBe("a");
    expect(() =>
      applyCommunityWordfilters("comment", { content: "a" + "b".repeat(32) }, rules),
    ).toThrow("wordfilter rules did not stabilise");
  });

  test("throws when merged rules grow the text past the output cap", () => {
    expect(() =>
      applyCommunityWordfilters("comment", { content: "foo" }, [
        challenge([{ src: "foo", dst: "bar" }]),
        challenge([{ src: "bar", dst: "foofoo" }]),
      ]),
    ).toThrow("wordfilter output exceeded the maximum length");
  });

  test("skips the whole configuration when the community publishes over 256 rules in total", () => {
    const rules = (from: number, count: number) =>
      Array.from({ length: count }, (_, index) => ({ src: `w${from + index}`, dst: "x" }));
    const publication = { content: "w0" };
    expect(
      applyCommunityWordfilters("comment", publication, [
        challenge(rules(0, 200)),
        challenge(rules(200, 56)),
      ]).content,
    ).toBe("x");
    expect(
      applyCommunityWordfilters("comment", publication, [
        challenge(rules(0, 200)),
        challenge(rules(200, 57)),
      ]),
    ).toBe(publication);
  });
});
