// The answer being written stays on screen until its saved message is there, and is never there twice.
import test from "node:test";
import assert from "node:assert/strict";
import { createLive } from "./turns.ts";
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
  live.read(null);
  assert.ok(now);
  live.read({ by: "agt_dex", text: "Dex is writing" });
  live.read(null);
  assert.equal(now, null);
});
