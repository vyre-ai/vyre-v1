// Who works on a goal reads its chat, or the next one when it was deleted. So an admin outside that chat brings nobody in: not as the lead, the owner or a helper, and not by pressing Resume.
import test from "node:test";
import assert from "node:assert/strict";
import { ALINA, LEAD, OWNER, labGoal as anyGoal, world } from "../fixtures/world.ts";
import type { Caller, World } from "../fixtures/world.ts";

const admin: Caller = { id: "usr_admin", kind: "person", origin: "user" };
// an admin reads a goal of a project they may open; one with no project is private (project-goal-access.test.ts)
const labGoal = (more: Record<string, unknown> = {}) => anyGoal({ projectId: "prj_mine", ...more });
/** The goal's chat opens for its owner alone, and the owner is as `status` says. Everything else an admin asks for works, so only the goal's own rule can say no. */
const closed = (status = "active"): World =>
  world({
    count: 10,
    fakes: {
      "threads.get": (i, who) => {
        if (who.id !== OWNER) throw new Error("There is no thread by that name that you can see.");
        return { thread: { threadId: i["threadId"] } };
      },
      "access.principals.get": () => ({ principal: { id: OWNER, status } }),
    },
  });
const get = async (w: World, goalId: string) => (await w.call("goals.get", { goalId })).goal;
const root = (w: World) => [...w.state.tasks.values()].find((t) => t.workingNotes["goal.root"] === "1")!;
const startedBy = (w: World): string[] => w.state.calls.filter((c) => c.cap === "chat.start").map((c) => c.by);
const NAMED = {
  lead: { leadAgentId: "agt_other" },
  owner: { owner: "usr_admin" },
  "helper person": { helpers: [{ kind: "person", id: "usr_admin" }] },
  "helper agent": { helpers: [{ kind: "agent", id: "agt_other" }] },
};

for (const gone of [false, true])
  for (const [what, patch] of Object.entries(NAMED))
    test(`an admin outside the chat names no ${what} ${gone ? "after the chat was deleted" : "while the chat is there"}`, async () => {
      const w = closed();
      const { goal } = await w.call("goals.create", labGoal());
      if (gone) await w.chatErased(goal.threadId);
      const was = await get(w, goal.id);
      await assert.rejects(w.call("goals.update", { goalId: goal.id, ...patch }, admin), /only its owner|Only the owner/);
      assert.deepEqual(await get(w, goal.id), was);
      assert.deepEqual(root(w).assigned, { kind: "agent", id: LEAD }, "the main task stays where it was");
    });

test("an admin who presses Resume makes no chat: the clock makes it as the owner", async () => {
  const w = closed();
  const { goal } = await w.call("goals.create", labGoal());
  await w.call("goals.pause", { goalId: goal.id });
  await w.chatErased(goal.threadId);
  await w.call("goals.resume", { goalId: goal.id }, admin);
  assert.deepEqual(startedBy(w), [OWNER], "only the first chat so far");
  await w.sweep();
  assert.deepEqual(startedBy(w), [OWNER, OWNER]);
});

test("an admin still takes a helper off, and hands on the goal of somebody who left", async () => {
  const w = closed();
  const { goal } = await w.call("goals.create", labGoal({ helpers: [{ kind: "person", id: ALINA }] }));
  await w.call("goals.update", { goalId: goal.id, helpers: [] }, admin);
  assert.deepEqual((await get(w, goal.id)).helpers, []);
  const left = closed("suspended");
  const theirs = (await left.call("goals.create", labGoal())).goal;
  await left.call("goals.update", { goalId: theirs.id, owner: "usr_admin" }, admin);
  assert.equal((await left.call("goals.get", { goalId: theirs.id }, admin)).goal.owner, "usr_admin");
});

test("a draft is no way in either, with its chat or after that was deleted", async () => {
  const w = closed();
  const { goal } = await w.call("goals.create", labGoal({ start: false }));
  assert.equal(goal.status, "draft");
  const refused = () => assert.rejects(w.call("goals.update", { goalId: goal.id, ...NAMED["helper person"] }, admin), /only its owner/);
  await refused();
  await w.chatErased(goal.threadId);
  await refused();
});

test("a main task that can not go to the new lead is said in the goal's activity", async () => {
  const w = world({
    count: 10,
    fakes: {
      "tasks.assign": () => {
        throw new Error("There is no task by that name that you can see.");
      },
    },
  });
  const { goal } = await w.call("goals.create", labGoal());
  await w.call("goals.update", { goalId: goal.id, leadAgentId: "agt_other" });
  const said = w.db.all("SELECT text FROM goals_activity WHERE goal_id = ? AND kind = 'error'", goal.id) as Array<{ text: string }>;
  assert.match(said.map((r) => r.text).join("\n"), /The main task stays with/);
});

test("an admin who is in the chat, but may not give the main task away, names no new lead", async () => {
  const w = world({
    count: 10,
    fakes: {
      "tasks.assign": () => {
        throw new Error("There is no task by that name that you can see.");
      },
    },
  });
  const { goal } = await w.call("goals.create", labGoal());
  await assert.rejects(w.call("goals.update", { goalId: goal.id, ...NAMED.lead }, admin), /Only the owner/);
  assert.equal((await get(w, goal.id)).leadAgentId, LEAD);
});
