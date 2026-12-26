// A stuck goal asks its owner something. A check-in that can not run at the same time must not take that question off the goal's page.
import test from "node:test";
import assert from "node:assert/strict";
import { LEAD, OWNER, host, labGoal, lead, step, world } from "../fixtures/world.ts";
import { getGoal, heldWake } from "../projections.ts";

const REASON = "The calendar stopped answering.";

/** A goal that got stuck while its first wake-up was out, and whose agent then has no AI account. */
async function stuckAndHeld() {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("a", "Remind Lab 7")] }));
  const e = w.woken()[0]!;
  await w.call("goals.wake_claim", { goalId: goal.id, wakeId: e.payload.wakeId, attempt: e.payload.attempt }, host);
  await w.call("goals.mark_stuck", { goalId: goal.id, reason: REASON, options: ["Sign in again"] }, lead);
  await w.turn("turn.failed", { turnId: "trn_a", threadId: goal.threadId, agentId: LEAD, code: "no_account" });
  assert.ok(heldWake(w.db, goal.id), "the check-in is held");
  const card = [...w.state.tasks.values()].find((t) => t.title.startsWith("Stuck:"))!;
  const now = () => getGoal(w.db, goal.id)!;
  const answered = async () => {
    card.state = "done";
    await w.task("task.transitioned", card.id, { to: "done", movedBy: { id: OWNER, kind: "person" } });
  };
  return { w, goal, now, answered };
}

test("a stuck goal whose check-in can not run stays stuck, with its question", async () => {
  const s = await stuckAndHeld();
  assert.equal(s.now().status, "stuck");
  assert.equal(s.now().statusReason, REASON);
});

test("the owner answers, and the goal then says what still stops the check-in", async () => {
  const s = await stuckAndHeld();
  await s.answered();
  assert.equal(s.now().status, "waiting");
  assert.match(s.now().statusReason ?? "", /^Not being worked: /);
  const lines = (s.w.db.all("SELECT text FROM goals_activity WHERE goal_id = ?", s.goal.id) as Array<{ text: string }>).map((r) => r.text);
  assert.ok(lines.some((l) => l.includes("answered the question.")), "the answer is written down");
  assert.ok(!lines.some((l) => l.includes("Active again")), "it does not say the goal is active");
});

test("the check-in runs after the answer: the goal goes on, and is not stuck again", async () => {
  const s = await stuckAndHeld();
  await s.answered();
  await s.w.call("goals.report", { goalId: s.goal.id, wakeId: heldWake(s.w.db, s.goal.id)?.id, summary: "Checked." }, lead);
  assert.equal(s.now().status, "active");
});

/** The open questions about a stuck goal, as the owner sees them. */
const questions = (w: ReturnType<typeof world>) => [...w.state.tasks.values()].filter((t) => t.title.startsWith("Stuck:") && t.state !== "done" && t.state !== "canceled");

for (const answeredInPause of [true, false])
  test(`a goal paused while stuck asks again when it gets stuck on something new (${answeredInPause ? "answered" : "not answered"} during the pause)`, async () => {
    const w = world({ count: 10 });
    const { goal } = await w.call("goals.create", labGoal({ plan: [step("a", "Remind Lab 7")] }));
    await w.call("goals.mark_stuck", { goalId: goal.id, reason: REASON, options: ["Sign in again"] }, lead);
    const first = questions(w)[0]!;
    await w.call("goals.pause", { goalId: goal.id });
    if (answeredInPause) {
      first.state = "done";
      await w.task("task.transitioned", first.id, { to: "done", movedBy: { id: OWNER, kind: "person" } });
    }
    await w.call("goals.resume", { goalId: goal.id });
    assert.equal(questions(w).length, 0, "the old question is closed when the goal goes on");
    await w.call("goals.mark_stuck", { goalId: goal.id, reason: "The printer is out of paper.", options: ["Add paper"] }, lead);
    const open = questions(w);
    assert.equal(open.length, 1, "the owner is asked, once");
    assert.notEqual(open[0]!.id, first.id);
    assert.match(open[0]!.summary ?? "", /out of paper[\s\S]*Add paper/);
  });
