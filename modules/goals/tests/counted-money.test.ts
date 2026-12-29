// One number for the money of a goal: the page, the pause and the budget door say the same. The door counts everything spent in the goal's project.
import test from "node:test";
import assert from "node:assert/strict";
import { getGoal } from "../projections.ts";
import { LEAD, labGoal, world } from "../fixtures/world.ts";
import type { World } from "../fixtures/world.ts";

const goalIn = async (w: World, budget: Record<string, number> = { spendMicros: 1_000_000 }) => {
  const { goal } = await w.call("goals.create", labGoal({ projectId: "prj_lab8", budget }));
  return { id: String(goal.id), threadId: String(goal.threadId) };
};
const shown = async (w: World, goalId: string): Promise<number> => (await w.call("goals.get", { goalId })).goal.spentMicros;
const turn = (w: World, threadId: string, turnId: string, costMicros: number) => w.turn("turn.completed", { turnId, threadId, agentId: LEAD, costMicros });
const minute = async (w: World): Promise<void> => {
  w.tick(60_000);
  await w.sweep();
};

test("money spent in the project outside the goal's own chat shows on the goal and pauses it", async () => {
  const w = world({ count: 10 });
  const g = await goalIn(w);
  w.state.projectSpent["prj_lab8"] = 400_000;
  await minute(w);
  assert.equal(await shown(w, g.id), 400_000);
  assert.notEqual(getGoal(w.db, g.id)!.status, "paused");
  w.state.projectSpent["prj_lab8"] = 1_100_000;
  await minute(w);
  const now = getGoal(w.db, g.id)!;
  assert.equal(now.status, "paused");
  assert.match(now.statusReason!, /\$1\.10 of \$1\.00/);
  await minute(w);
  assert.equal(w.state.posts.filter((p) => /^Paused: the budget is used/.test(p.body)).length, 1, "said once");
  assert.equal([...w.state.tasks.values()].filter((t) => /^Budget used/.test(t.title)).length, 1, "asked once");
});

test("a turn the project's count already holds is not added a second time", async () => {
  const w = world({ count: 10 });
  const g = await goalIn(w);
  w.state.projectSpent["prj_lab8"] = 600_000; // the steps of a turn that still runs
  await minute(w);
  await turn(w, g.threadId, "t1", 600_000);
  assert.equal(await shown(w, g.id), 600_000);
  assert.notEqual(getGoal(w.db, g.id)!.status, "paused");
});

test("two goals with a budget in one project each go by their own turns", async () => {
  const w = world({ count: 10 });
  const a = await goalIn(w);
  w.state.projectSpent["prj_lab8"] = 300_000;
  await minute(w);
  assert.equal(await shown(w, a.id), 300_000);
  const b = await goalIn(w);
  w.state.projectSpent["prj_lab8"] = 5_000_000;
  await turn(w, a.threadId, "t1", 20_000);
  await minute(w);
  assert.equal(await shown(w, a.id), 20_000);
  assert.equal(await shown(w, b.id), 0);
  assert.notEqual(getGoal(w.db, b.id)!.status, "paused");
});

test("a change made while the money is being read is not lost", async () => {
  const w = world({ count: 10 });
  const g = await goalIn(w);
  w.state.projectSpent["prj_lab8"] = 300_000;
  w.state.whileCounting = () => w.db.run("UPDATE goals_goal SET title = 'New name' WHERE id = ?", g.id);
  await minute(w);
  assert.equal(getGoal(w.db, g.id)!.title, "New name");
  assert.equal(await shown(w, g.id), 300_000);
});

test("when the count cannot be read the last one stands, and what is spent after the end is not the goal's", async () => {
  const w = world({ count: 10 });
  const g = await goalIn(w);
  w.state.projectSpent["prj_lab8"] = 300_000;
  await minute(w);
  delete w.state.projectSpent["prj_lab8"];
  await minute(w);
  assert.equal(await shown(w, g.id), 300_000);
  await w.call("goals.stop", { goalId: g.id });
  w.state.projectSpent["prj_lab8"] = 900_000;
  await turn(w, g.threadId, "t9", 1_000);
  await minute(w);
  assert.equal(await shown(w, g.id), 300_000);
});
