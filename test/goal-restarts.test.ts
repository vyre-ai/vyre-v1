// An agent asks to start its owner's paused goal again. What the owner allowed comes back with it, so the owner is asked once, on a card that names those permissions, and that yes covers this one start only.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { moduleWhens, pinnedDeploy } from "../host/src/daemon/gate-hook.ts";
import { goalMay } from "../host/src/daemon/goal-gives.ts";

const agent = { principal: { kind: "agent", id: "agt_a" }, actingFor: "usr_dana" };
const yes = { ...agent, callerCap: "goals.resume", callerModule: "goals", approvedBy: "usr_dana" };

/** gol_a: usr_dana allowed it to send to anyone. gol_none: nothing. Both are paused unless said. */
function world(status = "paused", owner = "usr_dana", outside: string[] = []) {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE gate_grants (kind TEXT, person TEXT, subject_id TEXT, act TEXT, target TEXT);
    CREATE TABLE goals_goal (id TEXT, owner TEXT, status TEXT);
    CREATE TABLE goals_thread (thread_id TEXT, goal_id TEXT);
    INSERT INTO gate_grants VALUES ('goal_def', 'usr_dana', 'gol_a', 'send', '*');
    INSERT INTO goals_goal VALUES ('gol_none', 'usr_dana', 'paused');
    INSERT INTO goals_thread VALUES ('thr_a', 'gol_a'), ('thr_none', 'gol_none');`);
  db.prepare("INSERT INTO goals_goal VALUES ('gol_a', ?, ?)").run(owner, status);
  const read = { all: (sql: string, ...args: string[]) => db.prepare(sql).all(...args) } as never;
  const whens = moduleWhens(new Map(), () => read, async (cap) => (cap === "gate.text.outside" ? { outside } : null));
  return {
    read,
    restart: (goalId: unknown = "gol_a", seed: object = agent) => whens["gate.goal_restarts"]!({ goalId }, seed as never),
    gives: (over: object = {}, seed: object = yes) => whens["gate.goal_gives"]!({ goalId: "gol_a", person: "usr_dana", threads: ["thr_a"], until: 1, ...over }, seed as never),
  };
}

test("an agent that starts its owner's paused goal again asks when permissions come back with it", async () => {
  assert.equal(await world().restart(), true);
  assert.equal(await world().restart("gol_none"), false, "nothing was allowed, so nothing comes back");
  assert.equal(await world("active").restart(), false, "the goals module says no by itself, no card for that");
  assert.equal(await world("paused", "usr_leo").restart(), false, "somebody else's goal");
  assert.equal(await world().restart("gol_a", { principal: { kind: "person", id: "usr_dana" } }), false, "a person's own press never waits");
  assert.equal(await world().restart(undefined), true, "what can not be read asks");
});

test("after a stranger's words the owner is asked even when nothing comes back with it", async () => {
  const inChat = { ...agent, thread: "thr_none" };
  assert.equal(await world("paused", "usr_dana", ["thr_none"]).restart("gol_none", inChat), true);
  assert.equal(await world().restart("gol_none", inChat), false, "nobody else's words were read");
  assert.equal(await world("paused", "usr_dana", ["thr_none"]).restart("gol_none", { principal: { kind: "person", id: "usr_dana" }, thread: "thr_none" }), false, "a person's own press never waits");
});

test("the owner's yes to the start is not asked for a second time", () => {
  assert.equal(world().gives(), false);
});

test("that yes covers this start only", () => {
  const set = [{ act: "send", target: "*" }];
  assert.equal(world().gives({ set }), true, "a new permission");
  assert.equal(world().gives({ threads: ["thr_a", "thr_none"] }), true, "a chat of another goal");
  assert.equal(world().gives({}, { ...yes, approvedBy: "usr_leo" }), true, "somebody else's yes");
  assert.equal(world().gives({}, { ...yes, approvedBy: undefined }), true, "no yes at all");
  assert.equal(world().gives({}, { ...yes, callerCap: "goals.update" }), true, "a yes to another act");
  assert.equal(world().gives({}, { ...yes, callerModule: "mail" }), true, "another module");
  assert.equal(world("paused", "usr_leo").gives(), true, "the goal has another owner now");
  for (const status of ["draft", "done", "missed", "stopped"]) assert.equal(world(status).gives(), true, status);
});

test("the card carries the goal and what it may do once it runs again", async () => {
  const goal = { goal: { id: "gol_a", title: "Win the lab", finish: { line: "Signed" }, deadline: 1, budget: {} } };
  const pin = pinnedDeploy(() => async () => goal, undefined, (id) => goalMay(world().read, id));
  const pinned = async (cap: string): Promise<{ shown?: { title?: string; may?: string[] } }> => (await pin(cap, { goalId: "gol_a" }, { principal: agent.principal, actingFor: "usr_dana" } as never)) as never;
  const shown = (await pinned("goals.resume")).shown;
  assert.equal(shown?.title, "Win the lab");
  assert.deepEqual(shown?.may, ["Send anything to anyone"]);
  assert.equal((await pinned("goals.confirm")).shown?.may, undefined, "a first start gives no standing permission");
  assert.deepEqual(goalMay(world("paused", "usr_leo").read, "gol_a"), [], "what a former owner allowed is not named as the new one's");
});
