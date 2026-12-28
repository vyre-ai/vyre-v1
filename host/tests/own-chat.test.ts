import assert from "node:assert/strict";
import test from "node:test";
import { peekReads } from "../src/seams/answer-reads.ts";
import { ownChat } from "../src/seams/own-chat.ts";

const none = { callAs: async () => undefined, madeIn: () => undefined };
const gone = ownChat(() => async () => { throw new Error("not yours any more"); }, () => true, {}, none);
const looked = () => async (_cap: string, input: unknown) => {
  const id = input !== null && typeof input === "object" && "threadId" in input && typeof input.threadId === "string" ? input.threadId : "thr_a";
  return { thread: { threadId: id, starter: "usr_mia" } };
};
const mine = ownChat(looked, () => true, {}, none);
const wasShared = ownChat(looked, () => false, {}, none);

test("a chat that can no longer be looked up counts as read, so words leaving it are asked about", async () => {
  await gone.note("agt_a", "usr_mia", "thr_gone");
  assert.deepEqual(peekReads("thr_gone", "agt_a", "usr_mia").map((r) => r.id), ["thr_gone"]);
  assert.equal(await gone.othersRead("usr_mia", "thr_gone"), false, "nobody is known to read it, so a yes keeps nothing out of it");
});

test("a chat of one person with their agent stays free", async () => {
  await mine.note("agt_a", "usr_mia", "thr_mine");
  assert.deepEqual(peekReads("thr_mine", "agt_a", "usr_mia"), []);
});

test("a chat somebody was taken out of counts as read, though one person is left", async () => {
  await wasShared.note("agt_a", "usr_mia", "thr_was_shared");
  assert.deepEqual(peekReads("thr_was_shared", "agt_a", "usr_mia").map((r) => r.id), ["thr_was_shared"]);
});
