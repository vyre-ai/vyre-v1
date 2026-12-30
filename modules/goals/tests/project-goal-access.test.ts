// A goal goes into a project only for somebody who may change it: seeing the project is not enough, on a new goal or a changed one, asked by the person or by an agent for them.
import test from "node:test";
import assert from "node:assert/strict";
import { labGoal, lead, world } from "../fixtures/world.ts";

test("a goal cannot be put into a project its person may only see", async () => {
  const w = world();
  w.state.seenOnly.add("prj_seen");
  const refused = /Only somebody who can change this project/;
  await assert.rejects(w.call("goals.create", labGoal({ projectId: "prj_seen" })), refused);
  await assert.rejects(w.call("goals.create", labGoal({ projectId: "prj_seen" }), lead), refused);
  const { goal } = await w.call("goals.create", labGoal());
  await assert.rejects(w.call("goals.update", { goalId: goal.id, projectId: "prj_seen" }), refused);
  assert.ok((await w.call("goals.create", labGoal({ projectId: "prj_mine" }))).goal.id);
});

// changing a goal of a project is refused at the server's door (host/src/daemon/goal-guard.ts, test/project-goal.access.live.test.ts); seeing one is asked here
test("a goal of a project is not there for who may not open the project, its owner too; its own agent in its chat still has it", async () => {
  const w = world();
  const { goal } = await w.call("goals.create", labGoal({ projectId: "prj_mine" }));
  w.state.theirs.add("prj_mine");
  await assert.rejects(w.call("goals.get", { goalId: goal.id }), /does not exist/);
  await assert.rejects(w.call("goals.get", { goalId: goal.id }, lead), /does not exist/);
  // its timed check-ins are the lead at work in the goal's own chat
  assert.equal((await w.call("goals.get", { goalId: goal.id }, { ...lead, thread: goal.threadId })).goal.id, goal.id);
});
