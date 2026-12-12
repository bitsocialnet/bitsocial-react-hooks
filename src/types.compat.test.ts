// @vitest-environment node
import type * as TypeScript from "typescript";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ts = createRequire(import.meta.url)("typescript") as typeof TypeScript;

// Vitest transpiles TypeScript without checking assignments. Compile a consumer against the
// actual declarations and return its type errors.
const compileConsumer = (fileName: string, consumer: string) => {
  const consumerPath = fileURLToPath(new URL(`./${fileName}`, import.meta.url));
  const options: TypeScript.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    types: [],
  };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host);
  host.readFile = (path) => (path === consumerPath ? consumer : readFile(path));
  const program = ts.createProgram([consumerPath], options, host);
  return ts
    .getPreEmitDiagnostics(program)
    .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
};

// Adding an optional named field must not silently make Comment incompatible with existing
// consumers whose target shapes have only optional fields.
test("open protocol types remain assignable to consumers selecting optional fields and arrays", () => {
  const consumer = `
    import type { Account, Comment, PublishCommentOptions, CreateCommentOptions, UseAccountResult, UseAccountsResult } from "./types";
    declare const account: Account;
    declare const active: UseAccountResult;
    declare const all: UseAccountsResult;
    const byAuthor: { author?: { address?: string } } = account;
    const byId: { id?: string }[] = all.accounts;
    const score: number | undefined = active.karmaByCommunity?.["board"]?.replyScore;
    // @ts-expect-error scores are numeric
    const invalid: string | undefined = active.karmaByCommunity?.["board"]?.postScore;
    declare const comment: Comment;
    declare const comments: Comment[];
    const byCid: { cid?: string } = comment;
    const byContent: { content?: string } = comment;
    const byDeleted: { deleted?: boolean } = comment;
    const cidList: { cid?: string }[] = comments;
    const contentList: { content?: string }[] = comments;
    const deletedList: { deleted?: boolean }[] = comments;
    declare const publishOptions: PublishCommentOptions;
    declare const createOptions: CreateCommentOptions;
    const publishTarget: { communityAddress?: string; content?: string } = publishOptions;
    const createTarget: { communityAddress?: string; content?: string } = createOptions;
  `;
  expect(compileConsumer("comment-consumer.ts", consumer)).toEqual([]);
});

test("publishChallengeAnswers takes answers keyed by challenge index and requires answers", () => {
  const consumer = `
    import type { ChallengeAnswersByIndex, UsePublishCommentResult } from "./types";
    declare const result: UsePublishCommentResult;
    const answers: ChallengeAnswersByIndex = { "0": "4", "3": "blue" };
    result.publishChallengeAnswers(answers);
    result.publishChallengeAnswers({ challengeAnswers: answers });
    // deprecated, still accepted
    result.publishChallengeAnswers(["4"]);
    result.publishChallengeAnswers({ challengeAnswers: ["4"] });
    // @ts-expect-error answers are required
    result.publishChallengeAnswers();
    // @ts-expect-error answers are strings
    result.publishChallengeAnswers({ "0": 4 });
  `;
  expect(compileConsumer("challenge-consumer.ts", consumer)).toEqual([]);
});

test("publish onError keeps one- and two-argument callbacks and takes the final flag", () => {
  const consumer = `
    import type {
      Comment,
      Options,
      PublishErrorInfo,
      UsePublishCommentOptions,
      UsePublishCommunityEditOptions,
      UsePublishVoteOptions,
    } from "./types";
    const errorOnly: UsePublishCommentOptions = { onError: (error: Error) => {} };
    const withPublication: UsePublishVoteOptions = {
      onError: (error: Error, vote?: Comment) => {},
    };
    const inferred: UsePublishCommentOptions = {
      onError: (error, comment, info) => {
        const final: boolean | undefined = info?.final;
      },
    };
    const annotated: UsePublishCommunityEditOptions = {
      onError: (error: Error, communityEdit: Comment | undefined, info: PublishErrorInfo) => {
        const final: boolean = info.final;
      },
    };
    // the publish options stay assignable to the options every hook takes
    const options: Options = annotated;
    const info: PublishErrorInfo = { final: false };
    // @ts-expect-error final is a boolean
    const wrongInfo: PublishErrorInfo = { final: "yes" };
  `;
  expect(compileConsumer("publish-error-consumer.ts", consumer)).toEqual([]);
});

test("useNotifications supports bulk markAsRead, event handlers, and individual notification actions", () => {
  const consumer = `
    import type { Comment, Notification, NotificationTarget, UseNotificationsResult } from "./types";
    declare const result: UseNotificationsResult;
    declare const notification: Notification;
    declare const comment: Comment;
    interface ConsumerNotification {
      cid?: string;
      content?: string;
      markedAsRead?: boolean;
    }
    declare const customNotification: ConsumerNotification;
    interface MouseEventLike {
      preventDefault(): void;
      target: unknown;
      nativeEvent: unknown;
    }

    // existing zero-arg and React onClick={markAsRead} usage stay assignable
    const markAll: () => Promise<void> = result.markAsRead;
    const onMarkAllClick: (event: MouseEventLike) => void = result.markAsRead;
    const onDeleteAllClick: (event: MouseEventLike) => void = result.deleteAllNotifications;
    void markAll();
    void onMarkAllClick;
    void onDeleteAllClick;

    const targetFromObj: NotificationTarget = notification;
    const targetFromCid: NotificationTarget = "reply-cid";
    void result.markAsRead();
    void result.markAsRead(targetFromObj);
    void result.markAsRead(targetFromCid);
    void result.markAsRead(comment);
    void result.markAsRead(customNotification);
    void result.markAsUnread(notification);
    void result.markAsUnread("reply-cid");
    void result.markAsUnread(customNotification);
    void result.deleteNotification(notification);
    void result.deleteNotification("reply-cid");
    void result.deleteNotification(customNotification);
    void result.deleteAllNotifications();

    // returned notifications have a type to tell replies from moderation notifications
    const notificationType: "reply" | "commentApproved" | "commentDisapproved" | "commentRemoved" =
      notification.type;
    void notificationType;
    for (const returnedNotification of result.notifications) {
      if (returnedNotification.type !== "reply") {
        void result.markAsRead(returnedNotification);
      }
    }

    // @ts-expect-error markAsUnread requires a notification or cid
    void result.markAsUnread();
    // @ts-expect-error deleteNotification requires a notification or cid
    void result.deleteNotification();
    // @ts-expect-error numeric target is invalid
    void result.markAsRead(123);
    // @ts-expect-error numeric target is invalid
    void result.markAsUnread(123);
    // @ts-expect-error numeric target is invalid
    void result.deleteNotification(123);
  `;
  expect(compileConsumer("notifications-consumer.ts", consumer)).toEqual([]);
});
