// What an agent is handed at the start of an answer goes to everybody who reads the chat. A project, a job or a goal that one of them may not open is not named to it there: the agent keeps the id, and opening it itself counts as a read, which the answer is held to.
import test from "node:test";
import assert from "node:assert/strict";
import { createContextBuilder } from "../context.ts";
import type { StoredMessage, TurnInput } from "../../../agent/src/turn-engine/types.ts";

const input: TurnInput = {
  threadId: "thr_1",
  turnId: "trn_1",
  agent: { id: "agt_a", mode: "lead" },
  history: [],
  listeners: [],
  asker: "usr_olivia",
  trigger: { id: "msg_1", threadId: "thr_1", threadSeq: 1, author: { kind: "person", id: "usr_olivia" }, mentions: [], depth: 0, body: "go" } as StoredMessage,
};
type Thing = { type: string; id: string | null };
const task = {
  id: "tsk_1",
  kind: "work",
  state: "todo",
  title: "Zebrafish letter",
  assigned: { kind: "agent", id: "agt_a" },
  workingNotes: { brief: "Offer WOMBAT 362k", done_means: '["PELICAN signed"]', "goal.id": "gol_1" },
};

async function told(o: { thread: Record<string, unknown>; closed: readonly string[] | "broken"; over?: string; goal?: Record<string, unknown> }) {
  const asked: Array<{ threadId: string; asker: string; things: readonly Thing[] }> = [];
  const answers: Record<string, unknown> = {
    "agents.get": { agent: { agentId: "agt_a", name: "Ada" } },
    "threads.get": { thread: { kind: "chat", members: [{ kind: "person", id: "usr_olivia" }, { kind: "person", id: "usr_noah" }], agents: [], ...o.thread } },
    "projects.get": { project: { projectId: "prj_1", title: "Zebrafish merger" } },
    "projects.teammates.list": { teammates: [{ agentId: "agt_b", name: "Zebrafish scout", role: "QUOKKA" }] },
    "tasks.get": { task },
    "goals.get": { goal: { id: "gol_1", projectId: "prj_1", ...o.goal } },
    "goals.brief": { text: "HERON by Friday" },
  };
  const call = async (cap: string): Promise<unknown> => {
    if (answers[cap] === undefined) throw new Error(`no ${cap}`);
    return answers[cap];
  };
  const closedHere = async (threadId: string, asker: string, things: readonly Thing[]): Promise<readonly Thing[]> => {
    asked.push({ threadId, asker, things });
    if (o.closed === "broken") throw new Error("not known");
    return things.filter((t) => o.closed.includes(`${t.type}:${t.id}`));
  };
  const { sections } = await createContextBuilder({ call, now: () => 1, projectOver: () => o.over, closedHere }).build(input);
  return { asked, all: sections.map((s) => s.text).join("\n"), of: (id: string) => sections.find((s) => s.id === id)?.text ?? "" };
}
const WORDS = /Zebrafish|WOMBAT|PELICAN|HERON|QUOKKA/;
const inProject = { scopeType: "project", scopeId: "prj_1" };
const onJob = { scopeType: "task", scopeId: "tsk_1" };

test("a project everybody here may open is named, with its teammates", async () => {
  const got = await told({ thread: inProject, closed: [] });
  assert.match(got.of("here"), /about project prj_1 "Zebrafish merger"/);
  assert.match(got.all, /Zebrafish scout/);
  assert.ok(got.asked.every((a) => a.threadId === "thr_1" && a.asker === "usr_olivia"));
});

test("a project closed to somebody here is not named, nor are its teammates; also when it can not be known", async () => {
  for (const closed of [["project:prj_1"], "broken"] as const) {
    const got = await told({ thread: inProject, closed });
    assert.match(got.of("here"), /about project prj_1/);
    assert.doesNotMatch(got.all, WORDS);
  }
  assert.doesNotMatch((await told({ thread: { projectId: "prj_1" }, closed: ["project:prj_1"] })).all, WORDS);
});

test("the project above a job or a folder is left out whole: nothing else in the chat says it is there", async () => {
  const thread = { folderId: "fld_1" };
  assert.match((await told({ thread, over: "prj_1", closed: [] })).of("here"), /Zebrafish merger/);
  const got = await told({ thread, over: "prj_1", closed: ["project:prj_1"] });
  assert.doesNotMatch(got.all, WORDS);
  assert.ok(!got.all.includes("prj_1"));
});

test("a job closed to somebody here keeps its id and its next step, and loses its words", async () => {
  const open = await told({ thread: onJob, closed: [] });
  assert.match(open.of("task"), /Zebrafish letter[\s\S]*WOMBAT[\s\S]*PELICAN/);
  assert.match(open.of("goal"), /HERON/);
  const got = await told({ thread: onJob, closed: ["task:tsk_1", "project:prj_1"] });
  assert.doesNotMatch(got.all, WORDS);
  assert.match(got.of("task"), /taskId tsk_1/);
  assert.match(got.of("task"), /it is your turn/);
  assert.match(got.of("task"), /tasks_get \{taskId/);
});

test("a goal is as open as its project, else as its own chat; one in neither is closed", async () => {
  const thread = { scopeType: "goal", scopeId: "gol_1" };
  assert.match((await told({ thread, closed: [] })).of("goal"), /HERON/);
  for (const [goal, closed] of [
    [{}, ["project:prj_1"]],
    [{ projectId: undefined, threadId: "thr_9" }, ["thread:thr_9"]],
    [{ projectId: undefined }, ["*:null"]],
  ] as const) {
    const got = await told({ thread, goal, closed });
    assert.doesNotMatch(got.all, WORDS);
    assert.match(got.of("goal"), /You lead it[\s\S]*goals_brief \{goalId "gol_1"\}/);
  }
});
