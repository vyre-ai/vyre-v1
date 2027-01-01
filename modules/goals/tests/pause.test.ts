// What the screens read about a pause: who pressed it, since when, and whether the reader may press it. A paused goal starts nothing new.
import test from "node:test";
import assert from "node:assert/strict";
import { LEAD, OWNER, labGoal, step, world } from "../fixtures/world.ts";

const agent = { id: LEAD, kind: "agent", actingFor: OWNER } as const;

test("a paused goal says who paused it and since when; carrying on forgets both", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("a", "Remind Lab 7")] }));
  assert.equal((await w.call("goals.get", { goalId: goal.id })).goal.pausedAt, undefined);
  w.tick(5_000);
  const paused = (await w.call("goals.pause", { goalId: goal.id })).goal;
  assert.equal(paused.pausedBy, OWNER);
  assert.equal(typeof paused.pausedAt, "number");
  assert.equal(paused.pausedAt, paused.updatedAt);
  assert.equal(paused.statusReason, "Paused.");
  assert.equal(w.state.events.filter((e) => e.name === "goal.status_changed").at(-1)?.payload["quiet"], true);
  const read = (await w.call("goals.get", { goalId: goal.id })).goal;
  assert.equal(read.pausedBy, OWNER, "kept in the row, not only in the answer");
  const on = (await w.call("goals.resume", { goalId: goal.id })).goal;
  assert.equal(on.pausedBy, undefined);
  assert.equal(on.pausedAt, undefined);
});

test("a pause made by a used-up budget names no person", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ budget: { turns: 1 }, plan: [step("a", "Remind Lab 7")] }));
  await w.turn("turn.completed", { turnId: "trn_a", threadId: goal.threadId, agentId: LEAD });
  const g = (await w.call("goals.get", { goalId: goal.id })).goal;
  assert.equal(g.status, "paused");
  assert.equal(g.pausedBy, undefined);
  assert.equal(typeof g.pausedAt, "number");
});

test("only somebody who may control the goal is told they may", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("a", "Remind Lab 7")] }));
  assert.equal((await w.call("goals.get", { goalId: goal.id })).goal.mayControl, true);
  assert.equal((await w.call("goals.get", { goalId: goal.id }, agent)).goal.mayControl, false, "the lead is not the owner");
  assert.equal((await w.call("goals.get", { goalId: goal.id })).goal.mayCount, true, "the owner sets the number");
  assert.equal((await w.call("goals.get", { goalId: goal.id }, agent)).goal.mayCount, false, "nobody else does");
});

test("an admin may pause a running goal, and is not offered the start of somebody else's draft", async () => {
  const w = world({ count: 10 });
  const admin = { id: "usr_admin", kind: "person", origin: "user" } as const;
  const draft = (await w.call("goals.create", labGoal({ projectId: "prj_mine", plan: [step("a", "Remind Lab 7")] }), agent)).goal;
  assert.equal(draft.status, "draft");
  assert.equal((await w.call("goals.get", { goalId: draft.id })).goal.mayControl, true, "its owner may");
  assert.equal((await w.call("goals.get", { goalId: draft.id }, admin)).goal.mayControl, false);
  await assert.rejects(w.call("goals.confirm", { goalId: draft.id }, admin), /Only the owner starts a goal/);
  await w.call("goals.confirm", { goalId: draft.id });
  assert.equal((await w.call("goals.get", { goalId: draft.id }, admin)).goal.mayControl, true);
});

test("a paused goal wakes nobody, however long it waits, and carrying on wakes the lead again", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("a", "Remind Lab 7")] }));
  const onItsWay = w.named("goal.woken").at(-1)!.payload as { wakeId: string; attempt: number };
  await w.call("goals.pause", { goalId: goal.id });
  const woken = w.named("goal.woken").length;
  w.tick(3 * 24 * 3_600_000);
  await w.sweep();
  assert.equal(w.named("goal.woken").length, woken);
  const host = { id: "svc_host", kind: "service" } as const;
  assert.equal((await w.call("goals.go", { goalId: goal.id }, host)).go, false, "its tasks do not wake their agents");
  const claim = await w.call("goals.wake_claim", { goalId: goal.id, wakeId: onItsWay.wakeId, attempt: onItsWay.attempt }, host);
  assert.equal(claim.claimed, false, "a wake sent just before the pause is not run");
  await w.call("goals.resume", { goalId: goal.id });
  await w.sweep();
  assert.ok(w.named("goal.woken").length > woken);
});

test("a goal paused before its cards waited is told of once by the check-in, one paused by a budget never", async () => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal({ plan: [step("a", "Remind Lab 7")] }));
  await w.call("goals.pause", { goalId: goal.id });
  const spent = (await w.call("goals.create", labGoal({ budget: { turns: 1 }, plan: [step("a", "Remind Lab 7")] }))).goal;
  await w.turn("turn.completed", { turnId: "trn_a", threadId: spent.threadId, agentId: LEAD });
  const told = () => w.named("goal.status_changed").filter((e) => e.payload["quiet"] === true);
  const before = told().length;
  await w.sweep();
  const said = told().slice(before);
  assert.deepEqual(said.map((e) => e.payload["goalId"]), [goal.id]);
  assert.equal(said[0]!.key, `${goal.id}:quiet:${(await w.call("goals.get", { goalId: goal.id })).goal.pausedAt}`);
});
