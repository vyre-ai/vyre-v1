// What a project board is handed: only what the person looking may read.
import test from "node:test";
import assert from "node:assert/strict";
import { createLiveProvider } from "../provider/live.ts";
import { fakeClient, tick } from "../provider/fake-client.ts";
import { createTestClock } from "../clock.ts";
import { boardMaps, type BoardFacts } from "./board-read.ts";

const DAY = 86_400_000;
const settle = async (): Promise<void> => { for (let i = 0; i < 8; i++) await tick(); };

const goalRow = {
  id: "gol_1", title: "Book 10 demo calls", status: "active", owner: "usr_adam", leadAgentId: "agt_mira", helpers: [], budget: { spendMicros: 50_000_000 }, rhythm: { every: "day" }, zone: "UTC", permissions: [],
  finish: { kind: "number", line: "Book 10 demo calls", target: 10, unit: "calls" }, deadline: 40 * DAY, progress: { value: 3, target: 10 }, spentMicros: 4_000_000, createdAt: DAY, projectId: "prj_1",
};
const answers = (): Record<string, unknown> => ({
  "goals.list": { goals: [{ id: "gol_1", status: "active", updatedAt: 5 }] },
  "goals.get": { goal: goalRow, activity: [], tasks: [{ taskId: "tsk_1", title: "Write the list", state: "doing", blocked: false, assigned: { kind: "agent", id: "agt_mira" } }], waiting: [{ taskId: "tsk_2", kind: "approval", title: "Send the first mail", assigned: { kind: "person", id: "usr_adam" }, since: DAY }] },
  "projects.get": { project: { projectId: "prj_1", title: "Outreach" } },
  "threads.list_with_state": { threads: [
    { threadId: "thr_1", title: "Lead list", line: "Mira is writing 20 names", lineKind: "working", working: true, agents: [{ agentId: "agt_mira", mode: "lead" }] },
    { threadId: "thr_2", title: "Mail", line: "Waiting for your OK", lineKind: "asked", agents: [] },
  ] },
  "forum.feed": { posts: [{ postId: "p1", by: { kind: "person", id: "usr_adam" }, body: "How far are we?", createdAt: 2 * DAY, replies: 1 }] },
  "agents.list": { agents: [{ agentId: "agt_mira", name: "Mira" }] },
  "engine.spend.by_project": { projectId: "prj_1", name: "Outreach", totalMicros: 7_500_000, byTool: [], byDay: [], byThread: [] },
});

const world = (change: (a: Record<string, unknown>) => void = () => {}) => {
  const client = fakeClient();
  client.answers = answers();
  change(client.answers);
  client.session = { read: () => [{ id: "usr_adam", name: "Adam", kind: "person" }], subscribe: () => () => {} };
  const clock = createTestClock();
  const data = createLiveProvider(client, boardMaps, clock);
  return { client, clock, data };
};
const facts = async (w: ReturnType<typeof world>): Promise<BoardFacts | null> => (await w.data.get("board.facts", { projectId: "prj_1" })) as BoardFacts | null;

test("the facts name the goal and its number, who is at work, what waits for a person, the latest posts and the money", async () => {
  const f = (await facts(world()))!;
  assert.equal(f.project, "Outreach");
  assert.deepEqual([f.goal?.got, f.goal?.of, f.goal?.unit], [3, 10, "calls"]);
  assert.deepEqual(f.working, [{ who: "Mira", on: "Lead list", line: "Mira is writing 20 names" }]);
  assert.deepEqual(f.waiting, [{ what: "Send the first mail", who: "Adam" }, { what: "Waiting for your OK", on: "Mail" }]);
  assert.deepEqual(f.tasks, [{ title: "Write the list", state: "Mira is working on it", who: "Mira" }]);
  assert.deepEqual(f.posts, [{ who: "Adam", text: "How far are we?", at: 2 * DAY, replies: 1 }]);
  assert.deepEqual(f.money, { thisMonth: 7.5, budget: 50, spentOfBudget: 4 });
});

test("no id and nothing the board did not ask for is handed over", async () => {
  const text = JSON.stringify(await facts(world()));
  assert.doesNotMatch(text, /(usr|agt|thr|tsk|gol|prj)_/);
});

const refuse = (cap: string, code: string) => (w: ReturnType<typeof world>): void => {
  const call = w.client.call;
  w.client.call = async (c, i) => { if (c === cap) throw Object.assign(new Error("no"), { code }); return call(c, i); };
};

test("somebody who may not see the money gets the board without it, also not the budget", async () => {
  const w = world();
  refuse("engine.spend.by_project", "permission.no_grant")(w);
  const f = (await facts(createLive(w)))!;
  assert.equal(f.money, undefined);
  assert.doesNotMatch(JSON.stringify(f), /50|7\.5/);
});

test("somebody who may not see the project gets nothing at all", async () => {
  for (const code of ["validation.not_found", "permission.no_grant"]) {
    const w = world();
    refuse("projects.get", code)(w);
    assert.equal(await facts(createLive(w)), null);
  }
});

const createLive = (w: ReturnType<typeof world>): ReturnType<typeof world> => ({ ...w, data: createLiveProvider(w.client, boardMaps, w.clock) });
