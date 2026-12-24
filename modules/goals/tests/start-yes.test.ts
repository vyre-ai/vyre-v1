// A yes on the question "may the agent start this goal" counts when the goal's owner gave it, for the goal as the question showed it.
import test from "node:test";
import assert from "node:assert/strict";
import { goalTerms } from "../../../lib/goal-terms.ts";
import { ALINA, LEAD, OWNER, labGoal, world } from "../fixtures/world.ts";
import type { Caller } from "../fixtures/world.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const agent: Caller = { id: LEAD, kind: "agent", actingFor: OWNER };
/** The held start as the Gate runs it after a yes. */
const after = (approvedBy: string, over: Partial<Caller> = {}): Caller => ({
  ...agent,
  depth: 1,
  callerCap: "gate.release",
  approvedBy,
  ...over,
});
const drafted = async (): Promise<{ w: Any; id: string; shown: Any }> => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal(), agent);
  assert.equal(goal.status, "draft");
  const terms = await goalTerms(await w.call("goals.get", { goalId: goal.id }, agent));
  return { w, id: goal.id, shown: terms };
};
const status = async (w: Any, id: string): Promise<string> => (await w.call("goals.get", { goalId: id })).goal.status;

test("the owner's yes starts the goal as it was shown, and grants no standing permission", async () => {
  const { w, id, shown } = await drafted();
  const { goal } = await w.call("goals.confirm", { goalId: id, shown }, after(OWNER));
  assert.notEqual(goal.status, "draft");
  assert.ok(goal.permissions.length > 0 && goal.permissions.every((p: Any) => p.granted === false));
});

test("somebody else's yes leaves the goal a draft, also when the held call runs as the owner", async () => {
  const runs: Partial<Caller>[] = [{}, { id: OWNER, kind: "person", actingFor: undefined, origin: "mcp" }];
  for (const over of runs) {
    const { w, id, shown } = await drafted();
    await assert.rejects(
      w.call("goals.confirm", { goalId: id, shown }, after(ALINA, over)),
      (e: Any) => e.error?.details?.reason === "owner_only",
    );
    assert.equal(await status(w, id), "draft");
  }
});

test("a yes to a goal that changed since it was shown starts nothing", async () => {
  const changes: Any[] = [
    { title: "Another goal" },
    { deadline: Date.UTC(2027, 5, 1) },
    { budget: { spendMicros: 900_000_000 } },
    { outcome: "Something else" },
    { plan: [{ key: "z", title: "A new step", brief: "Do it", why: "new" }] },
  ];
  for (const change of changes) {
    const { w, id, shown } = await drafted();
    await w.call("goals.update", { goalId: id, ...change });
    await assert.rejects(
      w.call("goals.confirm", { goalId: id, shown }, after(OWNER)),
      (e: Any) => e.error?.details?.reason === "goal_changed",
      JSON.stringify(change),
    );
    assert.equal(await status(w, id), "draft");
  }
});

test("a yes that names no goal terms, or those of another goal, starts nothing", async () => {
  const { w, id } = await drafted();
  const changed = (e: Any): boolean => e.error?.details?.reason === "goal_changed";
  await assert.rejects(w.call("goals.confirm", { goalId: id }, after(OWNER)), changed);
  const second = (await w.call("goals.create", labGoal(), agent)).goal;
  const terms = await goalTerms(await w.call("goals.get", { goalId: second.id }, agent));
  await assert.rejects(w.call("goals.confirm", { goalId: id, shown: terms }, after(OWNER)), changed);
  assert.equal(await status(w, id), "draft");
});

test("the owner's own press needs no terms", async () => {
  const { w, id } = await drafted();
  assert.notEqual((await w.call("goals.confirm", { goalId: id })).goal.status, "draft");
});
