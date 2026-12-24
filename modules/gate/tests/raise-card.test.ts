// The approval of an agent's press on a budget card says what it does: the goal and the exact amount, read from the goal's own pending raise (b3 X-2, the lead's addition). The approval then runs the same move, which raises
// exactly that amount and nothing if the pending raise changed (modules/goals/tests/goals.test.ts X-2).
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { as, bot, parkInput } from "../fixtures/seed.ts";
import { holdShort } from "../../../lib/hold-words.ts";

test("the hold of an agent's press on a budget card names the goal and the exact amount", async () => {
  const h = harness();
  h.callee("goals.pending_raise", (i: { taskId: string }) => (i.taskId === "tsk_card" ? { goal: "Ship the brief", toMicros: 200_000 } : {}));
  await h.call("gate.park", parkInput({ decisionId: "d_card", capName: "tasks.transition", input: { taskId: "tsk_card", to: "done" }, act: "authority" }), as(bot));
  const t = h.callsTo("tasks.create")[0]!.input as { title: string; summary: string };
  assert.match(t.title, /raise Ship the brief's budget to \$0\.20/);
  assert.match(t.summary, /raise Ship the brief's budget to \$0\.20/);
});

test("a task that is not the goal's card keeps the plain words, and a goal that cannot be read does not break the hold", async () => {
  const h = harness();
  h.callee("goals.pending_raise", () => ({}));
  await h.call("gate.park", parkInput({ decisionId: "d_plain", capName: "tasks.transition", input: { taskId: "tsk_other", to: "done" }, act: "authority" }), as(bot));
  const t = h.callsTo("tasks.create")[0]!.input as { title: string };
  assert.ok(!/budget/.test(t.title.replace("raise a goal's budget by closing its budget card", "")) || /closing its budget card/.test(t.title), t.title);
  const g = harness();
  g.callee("goals.pending_raise", () => {
    throw new Error("unreadable");
  });
  await g.call("gate.park", parkInput({ decisionId: "d_down", capName: "tasks.transition", input: { taskId: "tsk_card", to: "done" }, act: "authority" }), as(bot));
  assert.equal(g.callsTo("tasks.create").length, 1);
});

test("holdShort says the goal and the amount with two decimals", () => {
  assert.equal(holdShort("tasks.transition", { taskId: "tsk_1", to: "done" }, { raise: { goal: "Brief", toMicros: 123_456 } }), "raise Brief's budget to $0.12");
  assert.match(holdShort("tasks.transition", { taskId: "tsk_1", to: "done" }), /budget card/);
});
