// The answer being written stays on screen until its saved message is there, and is never there twice.
import test from "node:test";
import assert from "node:assert/strict";
import { createLive, rowsOf } from "./turns.ts";
import type { LiveNow } from "./queries.ts";

function rig(read: () => Promise<unknown> = () => Promise.resolve()) {
  let now: LiveNow | null = null;
  const timers: (() => void)[] = [];
  const live = createLive(() => "Dex", (l) => (now = l), read, (_ms, fn) => timers.push(fn));
  const frame = (f: Record<string, unknown>): void => live.frame({ turnId: "tu_1", agentId: "agt_dex", ...f }, "th_1");
  return { live, frame, timers, words: () => (now as LiveNow | null)?.words ?? "" };
}
const settle = () => new Promise((r) => setImmediate(r));

test("an ended answer stays until the saved message with its id is in the chat, however long the read takes to hold it", async () => {
  const r = rig();
  r.frame({ type: "start" });
  r.frame({ type: "text", text: "Zebra yes." });
  r.frame({ type: "end", messageId: "msg_9" });
  await settle(); // the chat was read again, and did not hold the answer yet
  r.live.saved([{ id: "msg_8", by: "u", text: "hello" }]);
  assert.equal(r.words(), "Zebra yes.");
  r.live.saved([{ id: "msg_8", by: "u", text: "hello" }, { id: "msg_9", by: "agt_dex", text: "Zebra yes." }]);
  assert.equal(r.words(), "");
});

test("a turn that made no message is let go once the chat is read, and one whose message never shows is let go in the end", async () => {
  const r = rig();
  r.frame({ type: "start" });
  r.frame({ type: "text", text: "half" });
  r.frame({ type: "end", messageId: null });
  await settle();
  assert.equal(r.words(), "");
  r.frame({ type: "start" });
  r.frame({ type: "text", text: "lost" });
  r.frame({ type: "end", messageId: "msg_gone" });
  await settle();
  assert.equal(r.words(), "lost");
  for (const t of r.timers) t();
  assert.equal(r.words(), "");
});

test("a saved answer that arrives before the end of its turn is not drawn a second time; the same words said earlier do not hide a new answer", () => {
  const r = rig();
  r.live.saved([{ id: "msg_1", by: "agt_dex", text: "Done." }]);
  r.frame({ type: "start" });
  r.frame({ type: "text", text: "Done." });
  assert.equal(r.words(), "Done.");
  r.live.saved([{ id: "msg_1", by: "agt_dex", text: "Done." }, { id: "msg_2", by: "agt_dex", text: "Done." }]);
  assert.equal(r.words(), "");
});

test("a second turn does not take the place of an answer that is not saved yet, and follows it in the same drawing", async () => {
  const r = rig();
  r.frame({ type: "start" });
  r.frame({ type: "text", text: "One." });
  r.frame({ type: "end", messageId: "msg_1" });
  r.frame({ turnId: "tu_2", type: "start" });
  assert.equal(r.words(), "One.");
  r.frame({ turnId: "tu_2", type: "text", text: "Two" });
  r.frame({ turnId: "tu_2", type: "end", messageId: "msg_2" });
  await settle();
  assert.equal(r.words(), "One.", "the second ending does not push the first out");
  r.live.saved([{ id: "msg_1", by: "agt_dex", text: "One." }]);
  assert.equal(r.words(), "");
});

test("another turn's words that are on screen stay there when a turn that was not shown ends", () => {
  const r = rig(() => new Promise(() => {}));
  r.frame({ type: "start" });
  r.frame({ type: "text", text: "first" });
  r.frame({ turnId: "tu_2", type: "start" });
  r.frame({ turnId: "tu_2", type: "text", text: "second" });
  r.frame({ turnId: "tu_2", type: "end", messageId: "msg_2" });
  assert.equal(r.words(), "first");
});

test("with no end heard, the line goes when the server no longer says that agent is writing", () => {
  let now: LiveNow | null = null;
  const live = createLive(() => "Dex", (l) => (now = l), () => Promise.resolve(), () => 0);
  live.frame({ type: "start", turnId: "tu_1", agentId: "agt_dex" }, "th_1");
  // nothing was said of this agent yet, so an empty answer is older than the turn and takes nothing away
  live.read([]);
  assert.ok(now);
  live.read([{ by: "agt_dex", text: "Dex is writing" }]);
  live.read([]);
  assert.equal(now, null);
});

const two = () => {
  let now: LiveNow | null = null;
  const live = createLive((id) => id, (l) => (now = l), () => Promise.resolve(), () => 0);
  const say = (by: string, f: Record<string, unknown>): void => live.frame({ turnId: "tu_" + by, agentId: by, ...f }, "th_1");
  return { live, say, rows: () => rowsOf(now).map((r) => r.by + ": " + (r.words ?? r.text)) };
};

test("two agents at work are both shown, each with its own words, in the order they started", () => {
  const r = two();
  r.say("book", { type: "start" });
  r.say("pixel", { type: "start" });
  r.say("pixel", { type: "text", text: "Blue." });
  assert.deepEqual(r.rows(), ["book: book is writing", "pixel: Blue."]);
});

test("one of two ends: its answer keeps its place until it is saved, and the other goes on beside it", async () => {
  const r = two();
  r.say("book", { type: "start" });
  r.say("book", { type: "text", text: "Sum." });
  r.say("pixel", { type: "start" });
  r.say("pixel", { type: "text", text: "Bl" });
  r.say("book", { type: "end", messageId: "msg_1" });
  await settle();
  r.say("pixel", { type: "text", text: "Blue." });
  assert.deepEqual(r.rows(), ["book: Sum.", "pixel: Blue."]);
  r.live.saved([{ id: "msg_1", by: "book", text: "Sum." }]);
  assert.deepEqual(r.rows(), ["pixel: Blue."]);
});

test("without the stream everyone the server says is writing is shown, and only the one it leaves out goes", () => {
  const r = two();
  const [book, pixel] = [{ by: "book", text: "book is writing" }, { by: "pixel", text: "pixel is writing" }];
  r.live.read([book, pixel]);
  assert.equal(r.rows().length, 2);
  r.say("book", { type: "start" });
  r.say("pixel", { type: "text", text: "Blue." });
  r.live.read([pixel]);
  assert.deepEqual(r.rows(), ["pixel: Blue."]);
});

test("an answer whose end was never heard goes when the server no longer says that agent is writing, also after its next one ended", async () => {
  const r = two();
  r.say("book", { turnId: "tu_1", type: "start" });
  r.say("book", { turnId: "tu_1", type: "text", text: "old" });
  r.live.read([{ by: "book", text: "book is writing" }]);
  r.say("book", { turnId: "tu_2", type: "start" });
  r.say("book", { turnId: "tu_2", type: "text", text: "new" });
  r.say("book", { turnId: "tu_2", type: "end", messageId: "msg_2" });
  r.live.saved([{ id: "msg_2", by: "book", text: "new" }]);
  await settle();
  r.live.read([]);
  assert.deepEqual(r.rows(), []);
});

test("an answer that started after the server was last asked is not taken away by an older reading", () => {
  const r = two();
  r.say("book", { turnId: "tu_1", type: "start" });
  r.live.read([{ by: "book", text: "book is writing" }]);
  r.say("book", { turnId: "tu_2", type: "start" });
  r.say("book", { turnId: "tu_2", type: "text", text: "new" });
  r.live.read([]);
  assert.deepEqual(r.rows(), ["book: new"]);
});

test("a next turn that starts before the end of the last one is heard stays", async () => {
  const r = two();
  r.say("book", { turnId: "tu_1", type: "start" });
  r.say("book", { turnId: "tu_2", type: "start" });
  r.say("book", { turnId: "tu_2", type: "text", text: "new" });
  r.say("book", { turnId: "tu_1", type: "end" });
  await settle();
  assert.deepEqual(r.rows(), ["book: new"]);
});
