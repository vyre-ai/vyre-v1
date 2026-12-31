// The No on the slim bar waits a moment, then goes out. When it can not go out the person is told, and the request is there again.
import test from "node:test";
import assert from "node:assert/strict";
import { createRefusal } from "./ask-refusal.ts";
import type { RoomState } from "./view.ts";

const settle = (): Promise<void> => new Promise((r) => setImmediate(r));

function open(send: () => Promise<void>) {
  const state = { view: { thread: { id: "th_1" }, messages: [{ k: "ask", id: "a1" }] } } as unknown as RoomState;
  const timers: (() => void)[] = [];
  let sent = 0;
  const refusal = createRefusal({ state, now: () => 0, later: (_ms, fn) => (timers.push(fn), () => undefined), repaint: () => undefined, send: () => (sent++, send()) });
  return { state, refusal, timers, sent: () => sent };
}

test("a No that could not be sent says so, and the request can be answered again", async () => {
  const r = open(() => Promise.reject(new Error("offline")));
  r.refusal.start("a1");
  assert.deepEqual([r.sent(), r.state.askNo], [0, { id: "a1" }]);
  r.timers[0]!();
  await settle();
  assert.equal(r.sent(), 1);
  assert.match(r.state.notice ?? "", /No could not be sent/);
  assert.equal(r.state.askNo, undefined);
});

test("in another chat by then, the failure is not shown there", async () => {
  const r = open(() => Promise.reject(new Error("offline")));
  r.refusal.start("a1");
  r.refusal.flush();
  r.state.view = { thread: { id: "th_2" }, messages: [] } as unknown as RoomState["view"];
  await settle();
  assert.equal(r.state.notice, undefined);
});
