// A send, post, payment or delete that waits in the person own Chrome is a card with two buttons, not one quiet line.
import test from "node:test";
import assert from "node:assert/strict";
import type { SurfaceCtx } from "../surface.ts";
import { chromeActs } from "./chrome-card-live.ts";
import { chromeMessage, createChrome } from "./chrome-card.ts";
import type { CardState } from "./view.ts";

const base = { id: "m1", day: "Today", at: "10:00" };
// each run is its own held item: what was pressed is remembered per item
let n = 0;
const blockOf = (more: object = {}) => ({ type: "chrome_held", data: { heldId: `hld_${(++n).toString(16)}`, agentId: "agt_mira", site: "mail.example.com", kind: "send", summary: "Reply to Sam", card: { to: "sam@example.com", from: "me@example.com", subject: "Friday", message: "Friday works." }, state: "waiting", ...more } });

async function run(more: object, yes?: boolean, answer: object = { done: true }) {
  const sent: [string, Record<string, unknown>][] = [];
  const state = { holds: {} } as unknown as CardState;
  const ctx = {
    data: { act: async (name: string, input: unknown) => {
      const map = chromeActs[name] as { cap: string; input: (i: unknown) => Record<string, unknown> };
      sent.push([map.cap, map.input(input)]);
      return answer;
    } },
  } as unknown as SurfaceCtx;
  const ask = chromeMessage(blockOf(more), base, "agt_mira")!;
  const chrome = createChrome(ctx, state, () => undefined);
  chrome.read(ask);
  if (yes !== undefined) await chrome.press("thr_1", ask, yes);
  return { ask, sent, id: ask.chrome!.heldId, hold: state.holds[ask.task!]! };
}

test("a waiting send shows who it goes to, what it says, and Send or Don\x27t send", async () => {
  const r = await run({});
  assert.deepEqual([r.hold.question, r.hold.yes, r.ask.no], ["Send this?", "Send", "Don\x27t send"]);
  assert.deepEqual([r.hold.to, r.hold.subject, r.hold.body, r.hold.closed], [["sam@example.com"], "Friday", "Friday works.", undefined]);
});

test("a payment says Pay", async () => {
  const r = await run({ kind: "payment" });
  assert.deepEqual([r.hold.question, r.hold.yes, r.ask.no], ["Make this payment?", "Pay", "Don\x27t pay"]);
});

test("Send presses it in Chrome once, under its own key", async () => {
  const r = await run({}, true);
  assert.deepEqual(r.sent, [["browser.chrome.act", { action: "send", agentId: "agt_mira", heldId: r.id, threadId: "thr_1", idempotencyKey: `chrsend:${r.id}` }]]);
  assert.deepEqual([r.hold.closed, r.hold.result], [true, "Sent."]);
});

test("Don\x27t send drops it and says so in the chat", async () => {
  const r = await run({}, false);
  assert.deepEqual(r.sent, [["browser.chrome.act", { action: "drop", agentId: "agt_mira", heldId: r.id, threadId: "thr_1", summary: "Reply to Sam", idempotencyKey: `chrdrop:${r.id}` }]]);
  assert.equal(r.hold.result, "Not sent.");
});

test("one already done is not said to have been sent now", async () => {
  const r = await run({}, true, { done: false, already: true });
  assert.equal(r.hold.result, "This was already answered.");
});

test("Chrome not pressing it leaves the card waiting", async () => {
  await assert.rejects(run({}, true, { done: false }), /did not send/);
});

for (const [state, line] of [["sent", "Sent."], ["dropped", "Not sent."], ["expired", "Not sent. It waited too long."]])
  test(`a ${state} one is one line`, async () => {
    const r = await run({ state });
    assert.deepEqual([r.hold.closed, r.hold.result], [true, line]);
  });
