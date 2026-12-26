// A yes on the question "may the agent start this paused goal again" counts when the goal's owner gave it, for the goal as the question showed it.
import test from "node:test";
import assert from "node:assert/strict";
import { goalTerms } from "../../../lib/goal-terms.ts";
import { ALINA, LEAD, OWNER, labGoal, world } from "../fixtures/world.ts";
import type { Caller } from "../fixtures/world.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const agent: Caller = { id: LEAD, kind: "agent", actingFor: OWNER };
/** The held start as the Gate runs it after a yes. */
const after = (approvedBy: string): Caller => ({ ...agent, depth: 1, callerCap: "gate.release", approvedBy });
const paused = async (): Promise<{ w: Any; id: string; shown: Any }> => {
  const w = world({ count: 10 });
  const { goal } = await w.call("goals.create", labGoal());
  if (goal.status === "draft") await w.call("goals.confirm", { goalId: goal.id });
  await w.call("goals.pause", { goalId: goal.id });
  const terms = await goalTerms(await w.call("goals.get", { goalId: goal.id }, agent));
  return { w, id: goal.id, shown: { ...terms, may: ["Send anything to anyone"] } };
};
const status = async (w: Any, id: string): Promise<string> => (await w.call("goals.get", { goalId: id })).goal.status;
const because = (reason: string) => (e: Any): boolean => e.error?.details?.reason === reason;

test("the owner's yes starts the paused goal again", async () => {
  const { w, id, shown } = await paused();
  assert.equal(await status(w, id), "paused");
  await w.call("goals.resume", { goalId: id, shown }, after(OWNER));
  assert.notEqual(await status(w, id), "paused");
});

test("somebody else's yes leaves it paused, and says so in words that fit", async () => {
  const { w, id, shown } = await paused();
  await assert.rejects(w.call("goals.resume", { goalId: id, shown }, after(ALINA)), (e: Any) => {
    assert.match(String(e.error?.message ?? e.message), /still paused/);
    return because("owner_only")(e);
  });
  assert.equal(await status(w, id), "paused");
});

test("a yes to a goal that changed since, or that names no goal, starts nothing", async () => {
  const { w, id, shown } = await paused();
  await assert.rejects(w.call("goals.resume", { goalId: id }, after(OWNER)), because("goal_changed"));
  await w.call("goals.update", { goalId: id, title: "Another goal" });
  await assert.rejects(w.call("goals.resume", { goalId: id, shown }, after(OWNER)), because("goal_changed"));
  assert.equal(await status(w, id), "paused");
});

test("a permission that changed while the question waited is not given by the old yes", async () => {
  const { w, id, shown } = await paused();
  await w.call("goals.update", { goalId: id, permissions: [{ act: "send", target: "boss@lab.test", label: "One more letter" }] });
  await assert.rejects(w.call("goals.resume", { goalId: id, shown }, after(OWNER)), because("goal_changed"));
  assert.equal(await status(w, id), "paused");
});

test("the owner's own press needs no terms", async () => {
  const { w, id } = await paused();
  await w.call("goals.resume", { goalId: id });
  assert.notEqual(await status(w, id), "paused");
});
