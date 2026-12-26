// Deleting an agent for good when it leads a goal: the goal keeps its history, stops, wakes nobody, says what it needs, and goes on only with another lead.
import test from "node:test";
import assert from "node:assert/strict";
import { LEAD, OWNER, host, labGoal, step, world } from "../fixtures/world.ts";
import type { World } from "../fixtures/world.ts";
import { hostCalls } from "../impl.ts";

const NEEDS = "Its lead agent was deleted for good. Give it another lead to go on.";
const agent = { id: LEAD, kind: "agent", actingFor: OWNER } as const;
const erase = (w: World, agentId: string = LEAD, dry = false) =>
  hostCalls["goals.erase_agent"](w.ctx(host) as never, { agentId, dry });
const get = async (w: World, goalId: string) => (await w.call("goals.get", { goalId })).goal;
const lines = (w: World, goalId: string): string[] =>
  (w.db.all("SELECT text FROM goals_activity WHERE goal_id = ? AND kind = 'agent_deleted'", goalId) as Array<{ text: string }>).map((r) => r.text);

test("a running goal whose lead is deleted for good pauses, says what it needs and wakes nobody", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("a", "Remind Lab 7")] }));
  assert.deepEqual(erase(w, LEAD, true).named?.map((n) => n.id), [goal.id]);
  assert.notEqual((await get(w, goal.id)).status, "paused", "counting changes nothing");
  erase(w);
  const g = await get(w, goal.id);
  assert.equal(g.status, "paused");
  assert.equal(g.statusReason, NEEDS);
  assert.equal(g.leadAgentId, LEAD, "the id stays, it reads as a deleted agent");
  const woken = w.woken().length;
  w.tick(3 * 24 * 3_600_000);
  await w.sweep();
  w.at(g.deadline + 60_000);
  await w.sweep();
  assert.equal((await get(w, goal.id)).status, "missed");
  assert.equal(w.woken().length, woken, "not on the clock, and not for the last word when the goal ends");
});

test("deleting is safe to run again: the line is written once", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal());
  erase(w);
  const before = await get(w, goal.id);
  w.tick(5_000);
  erase(w);
  assert.equal(lines(w, goal.id).length, 1);
  assert.deepEqual(await get(w, goal.id), before);
});

test("it can not go on without a lead, and goes on with another one", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("a", "Remind Lab 7")] }));
  erase(w);
  await assert.rejects(w.call("goals.resume", { goalId: goal.id }), /Give it another lead/);
  assert.equal((await get(w, goal.id)).status, "paused");
  await w.call("goals.update", { goalId: goal.id, leadAgentId: "agt_other" });
  assert.equal((await get(w, goal.id)).statusReason, "It has a new lead. Resume it to go on.");
  const woken = w.woken().length;
  await w.call("goals.resume", { goalId: goal.id });
  await w.sweep();
  assert.ok(w.woken().length > woken);
  assert.equal(w.woken().at(-1)!.payload["leadAgentId"], "agt_other");
});

test("a draft can not start and a missed goal can not be extended without a lead", async () => {
  const w = world({ count: 10 });
  const draft = (await w.call("goals.create", labGoal(), agent)).goal;
  const late = (await w.call("goals.create", labGoal())).goal;
  w.at(late.deadline + 60_000);
  await w.sweep();
  assert.equal((await get(w, late.id)).status, "missed");
  erase(w);
  assert.equal((await get(w, draft.id)).status, "draft");
  assert.equal((await get(w, late.id)).status, "missed", "an ended goal stays as it ended");
  await assert.rejects(w.call("goals.confirm", { goalId: draft.id }), /Give it another lead/);
  await assert.rejects(w.call("goals.extend", { goalId: late.id, deadline: w.state.now + 86_400_000 }), /Give it another lead/);
  assert.equal((await get(w, late.id)).deadline, late.deadline);
});

test("a goal its budget had paused does not start again without a lead when the budget goes up", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ budget: { turns: 1 } }));
  await w.turn("turn.completed", { turnId: "trn_a", threadId: goal.threadId, agentId: LEAD });
  erase(w);
  await w.call("goals.update", { goalId: goal.id, budget: { turns: 50 } });
  const g = await get(w, goal.id);
  assert.equal(g.status, "paused");
  assert.equal(g.statusReason, NEEDS);
});

test("a goal it only helped on goes on, without it", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ helpers: [{ kind: "agent", id: "agt_helper" }, { kind: "person", id: "usr_bo" }] }));
  const was = (await get(w, goal.id)).status;
  erase(w, "agt_helper");
  const g = await get(w, goal.id);
  assert.equal(g.status, was);
  assert.deepEqual(g.helpers.map((h: { id: string }) => h.id), ["usr_bo"]);
  assert.deepEqual(lines(w, goal.id), ["An agent that helped on this goal was deleted for good."]);
});
