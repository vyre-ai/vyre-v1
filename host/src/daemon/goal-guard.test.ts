// Who may not change a project can not change its goals, also through an agent working for them (goal-guard.ts). The running server is asked in test/project-goal.seeing.live.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import type { CtxSeed } from "../invoke.ts";
import { createGoalGuard } from "./goal-guard.ts";

const ID = "0123456789abcdef0123456789abcdef";
const goal = `gol_abcdefghjkmnp1`;
const goalChat = `thr_${ID}`;
const planTask = "tsk_abcdefghjkmnp2";
const ownCard = "tsk_abcdefghjkmnp3";
const subTask = "tsk_abcdefghjkmnp4";
const goalFolder = "fld_abcdefghjkmnp5";
const goalsFolder = "fld_abcdefghjkmnp6";
let helpers: string[] = [];
let members: string[] = [];
let owner = "usr_bea";
const rows = (_table: string, sql: string, arg: string): Record<string, unknown>[] => {
  if (sql.startsWith("WITH RECURSIVE down")) return arg === goalsFolder ? [{ id: goal }] : [];
  if (sql.includes("WHERE folder_id")) return arg === goalFolder ? [{ id: goal }] : [];
  if (sql.includes("FROM tasks_meta")) return arg === subTask ? [{ v: planTask }] : [];
  if (sql.includes("role AS v")) return arg === planTask ? [{ v: "plan" }] : arg === ownCard ? [{ v: "budget" }] : [];
  if (sql.startsWith("SELECT owner")) return arg === goal ? [{ v: owner }] : [];
  if (sql.startsWith("SELECT resource_id")) return arg === "req_1" ? [{ v: goalFolder }] : [];
  if (sql.startsWith("SELECT resourceId")) return arg === "grt_1" ? [{ v: goalFolder }] : [];
  if (sql.startsWith("SELECT helpers")) return arg === goal ? [{ v: JSON.stringify(helpers.map((id) => ({ kind: "person", id }))) }] : [];
  if (sql.includes("FROM projects_member")) return members.includes(arg) ? [{ v: "prj_x" }] : [];
  if (sql.includes("FROM goals_goal")) return arg === goal ? [{ v: "prj_x" }] : [];
  if (sql.includes("FROM goals_thread")) return arg === goalChat ? [{ v: goal }] : [];
  if (sql.includes("FROM goals_task")) return arg === planTask || arg === ownCard ? [{ v: goal }] : [];
  return [];
};
const guard = (levels: readonly string[]) => createGoalGuard({ over: { rows, above: () => [], projectsOver: () => [] }, may: (_person, level) => levels.includes(level) });
const person = { principal: { id: "usr_bea", kind: "person" } } as unknown as CtxSeed;
const forThem = { principal: { id: "agt_juno", kind: "agent" }, actingFor: "usr_bea", thread: `thr_${"f".repeat(32)}` } as unknown as CtxSeed;
const itsOwn = { ...forThem, thread: goalChat } as CtxSeed;
const calls: Array<[string, unknown]> = [["goals.pause", { goalId: goal }], ["chat.post", { threadId: goalChat, body: "x" }], ["tasks.update", { taskId: planTask }], ["tasks.create", { parentTaskId: planTask }]];

test("a person, and an agent for them, who may see the project and not change it, are refused every change of its goal", () => {
  for (const seed of [person, forThem]) for (const [cap, input] of calls) assert.equal(guard(["view"]).check({ cap, input, seed }), "read_only", cap);
});
test("who may not open the project is told it is not there; who may change it goes on", () => {
  for (const [cap, input] of calls) {
    assert.equal(guard([]).check({ cap, input, seed: forThem }), "hidden", cap);
    assert.equal(guard(["view", "manage"]).check({ cap, input, seed: person }), null, cap);
  }
});
test("the goal's own agent in its chat, a person's own marks and doing their own step are not held back", () => {
  assert.equal(guard([]).check({ cap: "goals.checkin.post", input: { goalId: goal }, seed: itsOwn }), null);
  assert.equal(guard([]).check({ cap: "threads.mark_read", input: { threadId: goalChat }, seed: person }), null);
  for (const action of ["start", "complete"]) assert.equal(guard(["view"]).check({ cap: "tasks.act", input: { taskId: planTask, action }, seed: person }), null, action);
});
test("a card the goal put up, cancelling a step, a task under a step and the goal's folder are changes of the goal; a read is turned away only when the project may not be opened", () => {
  const view = guard(["view"]);
  assert.equal(view.check({ cap: "tasks.act", input: { taskId: ownCard, action: "complete" }, seed: person }), "read_only");
  assert.equal(view.check({ cap: "tasks.act", input: { taskId: planTask, action: "cancel" }, seed: person }), "read_only");
  for (const id of [subTask, goalFolder]) {
    assert.equal(view.check({ cap: "tasks.update", input: { id }, seed: person }), "read_only", id);
    assert.equal(view.check({ cap: "tasks.get", input: { id }, seed: person, reads: true }), null, id);
    assert.equal(guard([]).check({ cap: "tasks.get", input: { id }, seed: person, reads: true }), "hidden", id);
  }
});
test("the folder the goal folders sit in can not be renamed, moved or removed by who may not change the project", () => {
  for (const cap of ["files.folder.rename", "files.folder.move", "files.folder.delete", "folders.delete"]) {
    assert.equal(guard(["view"]).check({ cap, input: { folderId: goalsFolder }, seed: person }), "read_only", cap);
    assert.equal(guard(["view", "manage"]).check({ cap, input: { folderId: goalsFolder }, seed: person }), null, cap);
  }
  assert.equal(guard(["view"]).check({ cap: "files.create", input: { folderId: goalsFolder }, seed: person }), null);
});
test("a call that names more things than can be looked through is refused", () => {
  const ids = Array.from({ length: 2001 }, (_, i) => `thr_${i.toString(16).padStart(32, "0")}`);
  assert.equal(guard(["view", "manage"]).check({ cap: "chat.post", input: { ids }, seed: person }), "read_only");
});
test("lists and search leave a goal out for who may not open its project, also for their agent; the goal\x27s own agent still sees it", () => {
  for (const id of [goal, goalChat, planTask]) {
    for (const seed of [person, forThem]) assert.equal(guard([]).shut(id, seed), true, id);
    assert.equal(guard(["view"]).shut(id, person), false, id);
    assert.equal(guard([]).shut(id, itsOwn), false, id);
  }
});

test("a helper who is on the project posts and adds files in the goal's chat, and nothing else; so does their agent", () => {
  [helpers, members] = [["usr_bea"], ["usr_bea"]];
  const view = guard(["view"]);
  const file = "fil_abcdefghjkmnp7";
  for (const seed of [person, forThem]) {
    assert.equal(view.check({ cap: "chat.post", input: { threadId: goalChat, body: "x", attachments: [file] }, seed }), null);
    for (const [cap, input] of calls.filter(([c]) => c !== "chat.post")) assert.equal(view.check({ cap, input, seed }), "read_only", cap);
    // a post that carries the goal, a task of it or its folder is more than a post
    for (const id of [goal, planTask, goalFolder]) assert.equal(view.check({ cap: "chat.post", input: { threadId: goalChat, attachments: [id] }, seed }), "read_only", id);
    assert.equal(view.check({ cap: "files.create", input: { folderId: goalFolder }, seed }), "read_only");
    assert.equal(guard([]).check({ cap: "chat.post", input: { threadId: goalChat, body: "x" }, seed }), "hidden");
  }
});
test("taken off the project, or no longer a helper, the goal's chat is closed to them at that moment", () => {
  const view = guard(["view"]);
  const post = (): string | null => view.check({ cap: "chat.post", input: { threadId: goalChat, body: "x" }, seed: person });
  [helpers, members] = [["usr_bea"], ["usr_bea"]];
  assert.equal(post(), null);
  members = [];
  assert.equal(post(), "read_only");
  [helpers, members] = [[], ["usr_bea"]];
  assert.equal(post(), "read_only");
});
test("the goal's own agent, asked by a helper in the goal's chat, does for them what they may do themselves and no more; for the owner it goes on", () => {
  [helpers, members] = [["usr_bea"], ["usr_bea"]];
  const view = guard(["view"]);
  const more: Array<[string, unknown]> = [
    ...calls.filter(([c]) => c !== "chat.post"),
    ["threads.members.add", { threadId: goalChat, personId: "usr_mia" }],
    ["access.share", { resource: { type: "folder", id: goalFolder }, subject: { kind: "person", id: "usr_bea" }, level: "edit" }],
    ["access.requests.approve", { requestId: "req_1" }],
    ["access.revoke", { grantId: "grt_1" }],
    ["access.revoke_source", { source: `goal:${goal}` }],
  ];
  try {
    owner = "usr_olivia";
    for (const [cap, input] of more) for (const seed of [itsOwn, person]) assert.equal(view.check({ cap, input, seed }), "read_only", cap);
    assert.equal(view.check({ cap: "chat.post", input: { threadId: goalChat, body: "x" }, seed: itsOwn }), null);
    assert.equal(view.check({ cap: "access.request", input: { resource: { type: "folder", id: goalFolder } }, seed: person }), null);
    assert.equal(guard([]).shut(goal, itsOwn), true);
    for (const [cap, input] of more) assert.equal(view.check({ cap, input, seed: { ...itsOwn, actingFor: "usr_olivia" } as CtxSeed }), null, cap);
  } finally {
    owner = "usr_bea";
  }
});
