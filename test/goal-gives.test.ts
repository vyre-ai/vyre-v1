// A goal's agent is asked for a yes only when something would be given. What the owner allowed goes to the goal's own chats, while it runs, without a question: all of it read from what is stored, never from the call.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { moduleWhens } from "../host/src/daemon/gate-hook.ts";
import { RUNS } from "../host/src/daemon/goal-gives.ts";
import { LIVE } from "../modules/goals/projections.ts";

const agent = { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana" } as never;
const step = { principal: { kind: "service", id: "svc_0123456789abcdef0123456789abcdef" } } as never;
const person = { principal: { kind: "person", id: "usr_dana" } } as never;

/** gol_a: usr_dana allowed it something. gol_none: nothing. */
function world(status = "active", owner = "usr_dana") {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE gate_grants (kind TEXT, person TEXT, subject_id TEXT);
    CREATE TABLE goals_goal (id TEXT, owner TEXT, status TEXT);
    CREATE TABLE goals_thread (thread_id TEXT, goal_id TEXT);
    INSERT INTO gate_grants VALUES ('goal_def', 'usr_dana', 'gol_a'), ('goal_def', 'usr_dana', 'gol_gone');
    INSERT INTO goals_goal VALUES ('gol_none', 'usr_dana', 'draft');
    INSERT INTO goals_thread VALUES ('thr_a', 'gol_a'), ('thr_a2', 'gol_a'), ('thr_none', 'gol_none'), ('thr_gone', 'gol_gone');`);
  db.prepare("INSERT INTO goals_goal VALUES ('gol_a', ?, ?)").run(owner, status);
  const all = (sql: string, ...args: string[]) => db.prepare(sql).all(...args);
  const asks = moduleWhens(new Map(), () => ({ all }) as never, async () => null)["gate.goal_gives"]!;
  return (over: Record<string, unknown> = {}, seed = agent) => asks({ goalId: "gol_a", person: "usr_dana", threads: ["thr_a"], until: 1, ...over }, seed);
}

test("a goal its owner allowed nothing asks nobody, also while it is only starting", () => {
  assert.equal(world()({ goalId: "gol_none", threads: ["thr_none"] }), false);
});

test("what the owner allowed goes to the goal's own chats without a question", () => {
  const asks = world();
  assert.equal(asks(), false);
  assert.equal(asks({ threads: ["thr_a", "thr_a2"] }), false);
  assert.equal(asks({}, step), false);
});

test("a new permission asks, and so does a chat that is not the goal's own", () => {
  const asks = world();
  const set = [{ act: "send", target: "*" }];
  assert.equal(asks({ set }), true);
  assert.equal(asks({ set: [] }), true);
  assert.equal(asks({ threads: ["thr_a", "thr_none"] }), true, "a chat of another goal");
  assert.equal(asks({ threads: ["thr_elsewhere"] }), true);
  assert.equal(asks({ set }, person), false, "a person's own press never waits");
});

test("after a goal went to another owner, what the old one allowed does not go along", () => {
  const asks = world("active", "usr_leo");
  assert.equal(asks({ person: "usr_dana" }), true, "the old owner is named");
  assert.equal(asks({ person: "usr_leo" }), false, "the new owner allowed nothing, so nothing is carried");
});

test("a goal that does not run carries nothing over unasked, and ending is always free", () => {
  for (const status of ["draft", "paused", "done", "missed", "stopped"]) {
    assert.equal(world(status)(), true, status);
    assert.equal(world(status)({ threads: [] }), false, status);
  }
  for (const status of LIVE) assert.equal(world(status)(), false, status);
  assert.deepEqual([...RUNS].sort(), [...LIVE].sort());
});

test("what can not be read asks", () => {
  for (const db of [null, { all: () => [] }]) {
    const asks = moduleWhens(new Map(), () => db as never, async () => null)["gate.goal_gives"]!;
    assert.equal(asks({ goalId: "gol_a", person: "usr_dana", threads: ["thr_a"], until: 1 }, agent), true);
  }
  assert.equal(world()({ goalId: undefined }), true);
  assert.equal(world()({ goalId: "gol_gone", threads: ["thr_gone"] }), true, "permissions and a chat are left of a goal that is not there");
});
