// An agent that starts the goal it just wrote read nothing. Anything else the answer shows counts as read.
import assert from "node:assert/strict";
import test from "node:test";
import { ownGoals } from "../src/seams/own-goal.ts";

const by = { thread: "thr_1", agent: "agt_1", asker: "usr_mia" };
const finish = { kind: "number", target: 1000, source: { kind: "records", type: "deal" } };
const draft = { id: "gol_1", title: "Count deals", finish, permissions: [], status: "draft", progress: { tasksDone: 0, tasks: 0, target: 1000 }, checkins: 0, updatedAt: 1 };
const started = { ...draft, status: "planning", rootTaskId: "tsk_1", folderId: "fld_1", threadId: "thr_g", nextCheckinAt: 9, updatedAt: 2, progress: { tasksDone: 0, tasks: 3, target: 1000 } };
/** Does the answer count as read, when the agent wrote `first`? */
const counts = (goal: object, who = by, first: object = draft): boolean => {
  const goals = ownGoals();
  goals.wrote(by, first);
  return goals.news(who, goal) === null;
};

test("the agent's own goal, started, shows it nothing new", () => {
  assert.equal(counts(started), false);
  assert.equal(counts({ ...started, progress: { ...started.progress, error: "You do not have access to that." } }), false, "why a list in Vyre could not be read");
});

test("a goal that counts a list in Vyre: that list was read, and nothing else", () => {
  const goals = ownGoals();
  goals.wrote(by, draft);
  assert.deepEqual(goals.news(by, started), []);
  const counted = { ...started, progress: { ...started.progress, value: 2, start: 2, readAt: 5, percent: 0 } };
  assert.deepEqual(goals.news(by, counted), [{ type: "record_type", id: "deal" }]);
});

test("whatever else it shows counts as read", () => {
  for (const more of [
    { title: "310k" },
    { outcome: "310k" },
    { finish: { ...finish, target: 310 } },
    { permissions: [{ label: "310k" }] },
    { statusReason: "310k" },
    { blocked: { why: "310k" } },
    { somethingNew: 1 },
    { progress: { ...started.progress, somethingNew: 1 } },
  ])
    assert.equal(counts({ ...started, ...more }), true, JSON.stringify(more));
  const outside = { ...finish, source: { kind: "sheet" } };
  for (const read of [{ error: "310k" }, { value: 310 }]) {
    const answer = { ...started, finish: outside, progress: { ...started.progress, ...read } };
    assert.equal(counts(answer, by, { ...draft, finish: outside }), true, `from outside Vyre: ${JSON.stringify(read)}`);
  }
});

test("it is known only of the goal this agent wrote here, for this person", () => {
  for (const who of [{ thread: "thr_2" }, { agent: "agt_2" }, { asker: "usr_noah" }]) assert.equal(counts(started, { ...by, ...who }), true, JSON.stringify(who));
  assert.equal(counts({ ...started, id: "gol_2" }), true, "another goal");
  assert.equal(ownGoals().news(by, started), null, "after a restart nothing is known");
  assert.equal(ownGoals().news(by, {}), null, "no goal at all");
});

test("only so many are remembered, and the oldest goes first", () => {
  const goals = ownGoals(2);
  const ids = ["gol_1", "gol_2", "gol_3"];
  for (const id of ids) goals.wrote(by, { ...draft, id });
  assert.deepEqual(ids.map((id) => goals.news(by, { ...started, id }) !== null), [false, true, true]);
});
