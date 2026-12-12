import Logger, { type LogEntry } from "@pkcprotocol/pkc-logger";
import { withLogTags } from "./log-tags";

test("a hooks line carries only known protocol identifiers on the default, unbuffered root", () => {
  const log = Logger({ namespace: "bitsocial-react-hooks:test-tags" });
  const entries: LogEntry[] = [];
  const unsubscribe = log.addListener((entry) => entries.push(entry));
  Logger.enable(log.namespace!);
  try {
    const tagged = withLogTags(log, { publicKey: "board-key", cid: "reply", parentCid: "parent" });
    tagged("reply updated");
    withLogTags(log, { publicKey: "", cid: "other" })("comment updated");
    const withoutKey = withLogTags(log, { publicKey: undefined, cid: 1 });
    expect(withoutKey).toBe(log);
    withoutKey("community has only a name");
    expect(entries.map(({ tags }) => tags)).toEqual([
      { publicKey: "board-key", cid: "reply", parentCid: "parent" },
      { cid: "other" },
      {},
    ]);
    expect(tagged.getLogs().entries).toEqual([]);
  } finally {
    unsubscribe();
    Logger.disable();
  }
});
