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
// a Goals folder Vyre wrote down, an older one with another name, a file and a binned folder in the written-down one: none of them holds a goal here
const written = "fld_abcdefghjkmnp7";
const older = "fld_abcdefghjkmnp8";
const fileInIt = "fil_abcdefghjkmnp9";
const binned = "fld_abcdefghjkmnq2";
let helpers: string[] = [];
let members: string[] = [];
let memberOf = "prj_x";
let helperKind = "person";
const otherGoal = "gol_abcdefghjkmnp8";
let owner = "usr_bea";
let writers: string[] = [];
const rows = (_table: string, sql: string, arg: string): Record<string, unknown>[] => {
  if (sql.includes("FROM chat_message")) return arg === goal ? writers.map((v) => ({ v })) : [];
  if (sql.startsWith("SELECT owner")) return arg === goal ? [{ v: owner }] : [];
  if (sql.includes("FROM goals_root")) return arg === written ? [{ v: "prj_x" }] : [];
  if (sql.includes("JOIN projects_project")) return arg === older ? [{ v: "prj_x" }] : [];
  if (sql.includes("FROM files_file")) return arg === fileInIt ? [{ v: written }] : [];
  if (sql.startsWith("SELECT parent_id AS v FROM files_folder")) return arg === binned ? [{ v: written }] : [];
  if (sql.startsWith("WITH RECURSIVE down")) return arg === goalsFolder ? [{ id: goal }] : [];
  if (sql.includes("FROM access_requests")) return arg === "arq_onfolder" ? [{ v: goalFolder }] : [];
  if (sql.includes("FROM access_grants")) return arg === "gnt_onfolder" ? [{ v: goalFolder }] : [];
  if (sql.includes("FROM files_folder WHERE parent_id")) return arg === goalsFolder ? [{ id: goal }] : [];
  if (sql.includes("WHERE folder_id")) return arg === goalFolder ? [{ id: goal }] : [];
  if (sql.includes("FROM tasks_meta")) return arg === subTask ? [{ v: planTask }] : [];
  if (sql.includes("role AS v")) return arg === planTask ? [{ v: "plan" }] : arg === ownCard ? [{ v: "budget" }] : [];
  if (sql.startsWith("SELECT helpers")) return arg === goal ? [{ v: JSON.stringify(helpers.map((id) => ({ kind: helperKind, id }))) }] : [];
  if (sql.includes("FROM projects_member")) return members.includes(arg) ? [{ v: memberOf }] : [];
  if (sql.includes("FROM goals_goal")) return arg === goal || arg === otherGoal ? [{ v: "prj_x" }] : [];
  if (sql.includes("FROM goals_thread")) return arg === goalChat ? [{ v: goal }] : [];
  if (sql.includes("FROM goals_task")) return arg === planTask || arg === ownCard ? [{ v: goal }] : [];
  return [];
};
const fileInGoal = "fil_abcdefghjkmnq2";
const above = (r: { id: string }) => (r.id === fileInGoal ? [{ kind: "folder" as const, id: goalFolder }] : []);
const guard = (levels: readonly string[], sees = true) => createGoalGuard({ over: { rows, above, projectsOver: () => [] }, may: (_person, level) => levels.includes(level), sees: () => sees, leftTo: () => false });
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
});
test("a project's Goals folder stays the project's when no goal lies in it: renamed, older, a file in it, and a folder coming back into it", () => {
  const shut: Array<[string, unknown]> = [["files.folder.rename", { folderId: written }], ["files.folder.rename", { folderId: older }], ["files.delete", { fileId: fileInIt }], ["files.folder.restore", { folderId: binned }]];
  for (const [cap, input] of shut) {
    const what = `${cap} ${JSON.stringify(input)}`;
    for (const seed of [person, forThem]) assert.equal(guard(["view"]).check({ cap, input, seed }), "read_only", what);
    assert.equal(guard([]).check({ cap, input, seed: person }), "hidden", what);
    assert.equal(guard(["view", "manage"]).check({ cap, input, seed: person }), null, what);
  }
});
test("sharing, giving away and putting something new in are changes: the goal's folder, the folder above it and the goal's chat", () => {
  const shut: Array<[string, unknown]> = [["files.create", { folderId: goalsFolder }], ["files.folder.create", { parentId: goalsFolder }], ["files.folder.settings", { folderId: goalsFolder }]];
  for (const resource of [{ type: "folder", id: goalFolder }, { type: "folder", id: goalsFolder }, { type: "thread", id: goalChat }]) for (const cap of ["access.share", "access.unshare", "access.audience_set", "access.make_owner"]) shut.push([cap, { resource }]);
  shut.push(["access.unshare", { grantId: "gnt_onfolder" }], ["access.grants.update", { grantId: "gnt_onfolder", level: "view" }], ["access.unshare", { source: `goal:${goal}` }], ["access.requests.approve", { requestId: "arq_onfolder" }]);
  for (const seed of [person, forThem]) for (const [cap, input] of shut) assert.equal(guard(["view"]).check({ cap, input, seed }), "read_only", `${cap} ${JSON.stringify(input)}`);
  for (const [cap, input] of shut) assert.equal(guard(["view", "manage"]).check({ cap, input, seed: person }), null, cap);
  // asking for access changes nothing
  assert.equal(guard(["view"]).check({ cap: "access.request", input: { resource: { type: "folder", id: goalFolder } }, seed: person }), null);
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

test("a helper's post may carry a file that lies in the goal's folder; somebody else who only sees the project may not", () => {
  [helpers, members] = [["usr_bea"], ["usr_bea"]];
  const call = { cap: "chat.post", input: { threadId: goalChat, body: "x", fileId: fileInIt }, seed: person };
  assert.equal(guard(["view"]).check(call), null);
  helpers = [];
  assert.equal(guard(["view"]).check(call), "read_only");
});

test("the goal's own agent is asked for the person its turn is for: for one who may not change the goal it shares, gives away, renames or removes nothing", () => {
  const shut: Array<[string, unknown]> = [["files.folder.settings", { folderId: goalFolder }], ["files.share", { fileId: fileInIt }], ["files.agent_access.set", { folderId: goalFolder }], ["files.folder.rename", { folderId: goalFolder }]];
  for (const resource of [{ type: "folder", id: goalFolder }, { type: "thread", id: goalChat }]) for (const cap of ["access.share", "access.audience_set", "access.make_owner"]) shut.push([cap, { resource }]);
  for (const [cap, input] of shut) {
    assert.equal(guard(["view"]).check({ cap, input, seed: itsOwn }), "read_only", `${cap} ${JSON.stringify(input)}`);
    assert.equal(guard(["view", "manage"]).check({ cap, input, seed: itsOwn }), null, cap);
  }
});
test("a helper is let by for posting only: no other command in that chat, no other goal named with it, not from another project, and only a person", () => {
  [helpers, members] = [["usr_bea"], ["usr_bea"]];
  const view = guard(["view"]);
  const say = (cap: string, input: unknown): string | null => view.check({ cap, input, seed: person });
  const post = { threadId: goalChat, body: "x" };
  assert.equal(say("chat.post", post), null);
  assert.equal(say("threads.rename", post), "read_only");
  assert.equal(say("chat.post", { ...post, attachments: [otherGoal] }), "read_only");
  memberOf = "prj_other";
  assert.equal(say("chat.post", post), "read_only");
  [memberOf, helperKind] = ["prj_x", "agent"];
  assert.equal(say("chat.post", post), "read_only");
  helperKind = "person";
});
test("what the goal does for itself counts only when asked from inside a goal call, and only its own agent goes on in its chat", () => {
  const view = guard(["view"]);
  const call = { cap: "files.copy", input: { toFolderId: goalFolder } };
  assert.equal(view.check({ ...call, seed: { ...person, depth: 1, callerCap: "goals.message" } as CtxSeed }), null);
  assert.equal(view.check({ ...call, seed: { ...person, depth: 0, callerCap: "goals.message" } as CtxSeed }), "read_only");
  assert.equal(view.check({ cap: "goals.pause", input: { goalId: goal }, seed: { ...person, thread: goalChat } as CtxSeed }), "read_only");
});

test("the goal's own agent lets nobody in or out for a person who may not change the goal, and renames or removes nothing of it", () => {
  const inside: Array<[string, unknown]> = [["threads.members.remove", { threadId: goalChat }], ["files.share", { fileId: fileInGoal }], ["files.folder.move", { folderId: goalFolder }], ["files.folder.delete", { folderId: goalFolder }]];
  for (const [cap, input] of inside) {
    assert.equal(guard(["view"]).check({ cap, input, seed: itsOwn }), "read_only", cap);
    assert.equal(guard(["view", "manage"]).check({ cap, input, seed: itsOwn }), null, cap);
  }
  const add = { cap: "threads.members.add", input: { threadId: goalChat }, seed: itsOwn };
  assert.equal(guard(["view"]).check({ ...add, opens: true }), "read_only");
  assert.equal(guard(["view", "manage"]).check({ ...add, opens: true }), null);
  assert.equal(guard(["view"]).check(add), null, "a call that lets nobody in is the goal agent's own work");
});

test("the goal agent working for somebody who does not own the goal is held like that person", () => {
  [owner, helpers, members] = ["usr_cal", [], []];
  for (const [cap, input] of calls) {
    assert.equal(guard(["view"]).check({ cap, input, seed: itsOwn }), "read_only", cap);
    assert.equal(guard([]).check({ cap, input, seed: itsOwn }), "hidden", cap);
  }
  assert.equal(guard([]).shut(goal, itsOwn), true);
  owner = "usr_bea";
});

test("a folder the person can not see is left to its handler, which answers as for one that is not there", () => {
  for (const cap of ["access.share", "access.unshare", "access.folder_narrow"]) assert.equal(guard([], false).check({ cap, input: { folderId: goalsFolder }, seed: person }), null, cap);
});

test("the goal's own agent asks before what can not be taken back or acts later, once somebody who may not change the project has written in its chat", () => {
  const asks = (cap: string, grave = false, levels = ["view"]): boolean => guard(levels).asksFirst({ cap, seed: itsOwn, grave });
  writers = ["usr_noah"];
  assert.ok(asks("files.delete", true));
  for (const cap of ["automations.create", "agents.routine.save", "tasks.create", "files.share", "hooks.set", "threads.set_mode", "access.share"]) assert.ok(asks(cap), cap);
  for (const cap of ["calendar.create_event", "calendar.update_event", "journeys.start"]) assert.ok(asks(cap), `${cap} sends something out`);
  assert.equal(asks("files.create"), false, "ordinary work goes on");
  assert.equal(asks("files.delete", true, ["view", "manage"]), false, "the writer may change the project");
  writers = ["usr_bea"];
  assert.equal(asks("files.delete", true), false, "only the person it works for has written");
  writers = [];
});
