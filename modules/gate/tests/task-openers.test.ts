// Who a task card forgets: a group or role the task is given to, somebody who joins one, a read that breaks, and the places a task is read through (guard, 27 Dec).
import test from "node:test";
import assert from "node:assert/strict";
import { moreReaders, taskReaders } from "../handlers/task-readers.ts";
import type { GateCtx } from "../projections.ts";

type Answer = Record<string, unknown>;
interface Space {
  /** who is in the group grp_1 and the role rol_1 */
  seat?: string[];
  /** who can open the project, the record, the task and the run */
  project?: string[];
  record?: string[];
  task?: string[];
  run?: string[];
  /** reads that break, by name, and for whom when not for everybody */
  breaks?: { cap: string; who?: string };
}

// a read made as somebody else answers with the code inside `error`
const no = () => {
  throw Object.assign(new Error("not theirs"), { error: { code: "permission.no_grant" } });
};

function space(o: Space): GateCtx {
  const ids = ["usr_me", "usr_a", "usr_b"];
  const opens = (list: string[] | undefined, who: string, answer: Answer): Answer => ((list ?? []).includes(who) ? answer : no());
  const answer = (who: string, cap: string): Answer => {
    if (o.breaks?.cap === cap && (o.breaks.who === undefined || o.breaks.who === who)) throw Object.assign(new Error("busy"), { code: "internal.unavailable" });
    // a guest is told only of themselves and the owner
    if (cap === "access.principals.list") return { principals: (who === "usr_guest" ? ["usr_guest", "usr_me"] : ids).map((id) => ({ id })) };
    if (cap === "access.principals.get") return { principal: { name: "Sam" } };
    if (cap === "access.groups.get") return { group: { name: "Sales" } };
    if (cap === "access.roles.get") return { role: { name: "Member" } };
    if (cap === "access.shares_of") return { shares: [] };
    if (cap === "threads.get") return who === "usr_me" || who === "usr_guest" ? { thread: { kind: "chat" } } : no();
    if (cap === "projects.get") return opens(o.project, who, { project: { id: "prj_1" } });
    if (cap === "schema.types.list") return { types: [{ key: "deal" }] };
    if (cap === "records.get") return who === "space" ? { record: { version: 1, fields: { name: "Acme" } } } : opens(o.record, who, { record: { version: 1 } });
    if (cap === "tasks.get") return who === "space" ? { task: { source: { kind: "chat", id: "thr_1" } } } : opens(o.task, who, { task: {} });
    if (cap === "runs.get") return opens(o.run, who, { run: {} });
    return no();
  };
  return {
    call: async (cap: string) => answer("space", cap),
    readAs: async (w: { principal: { id: string } }, cap: string) => answer(w.principal.id, cap),
    inSeat: (seat: { kind: string; id: string }, id: string) => (seat.id === "rol_owner" ? id === "usr_me" : (o.seat ?? []).includes(id)),
  } as unknown as GateCtx;
}

async function askedThenYes(cap: string, input: unknown, before: Space, after: Space, asker = "usr_me", threadId: string | undefined = "thr_1") {
  const card = (await taskReaders(space(before), cap, input, threadId, asker))!;
  const now = await taskReaders(space(after), cap, input, threadId, asker);
  return { card, more: moreReaders({ readers: card.names, openers: card.openers }, now) };
}

test("a task given to a group or a role names it on the card", async () => {
  for (const [kind, id, said] of [["group", "grp_1", "the group Sales"], ["role", "rol_1", "people with the role Member"]] as const) {
    for (const input of [{ taskId: "tsk_1", to: { kind, id } }, { taskId: "tsk_1", to: { kind, id }, slot: "reviewer" }]) {
      const card = await taskReaders(space({ task: ["usr_me"] }), "tasks.assign", input, "thr_1", "usr_me");
      assert.ok(card!.names.includes(said), `${kind}: ${card!.names.join(", ")}`);
    }
    const made = await taskReaders(space({}), "tasks.create", { assigned: { kind, id } }, "thr_1", "usr_me");
    assert.ok(made!.names.includes(said), made!.names.join(", "));
  }
});

test("somebody who joins the group or role while the card waits is noticed", async () => {
  for (const [kind, id] of [["group", "grp_1"], ["role", "rol_1"]] as const) {
    assert.equal((await askedThenYes("tasks.create", { assigned: { kind, id } }, { seat: ["usr_a"] }, { seat: ["usr_a", "usr_b"] })).more, true, `new task, ${kind}`);
    assert.equal((await askedThenYes("tasks.assign", { taskId: "tsk_1", to: { kind, id } }, { seat: ["usr_a"], task: ["usr_me"] }, { seat: ["usr_a", "usr_b"], task: ["usr_me"] })).more, true, `handed, ${kind}`);
    assert.equal((await askedThenYes("tasks.create", { assigned: { kind, id } }, { seat: ["usr_a"] }, { seat: ["usr_a"] })).more, false, "nobody new, the yes goes on");
  }
});

test("a read that breaks at the yes is not taken for nobody", async () => {
  const input = { fields: { project: "prj_1" } };
  const before = { project: ["usr_a"] };
  for (const breaks of [{ cap: "access.principals.list" }, { cap: "threads.get" }, { cap: "threads.get", who: "usr_b" }, { cap: "projects.get", who: "usr_b" }]) {
    await assert.rejects(askedThenYes("tasks.create", input, before, { project: ["usr_a", "usr_b"], breaks }), /busy|listed/, `${breaks.cap} ${breaks.who ?? "everybody"}`);
  }
});

test("who can open the task itself, the place it moves to and the run it came from are all counted", async () => {
  const note = { taskId: "tsk_1", note: "x" };
  assert.equal((await askedThenYes("tasks.note", note, { task: ["usr_me"] }, { task: ["usr_me", "usr_b"] })).more, true, "the task");
  const move = { taskId: "tsk_1", fields: { project: "prj_1" } };
  assert.equal((await askedThenYes("tasks.update", move, { project: ["usr_a"], task: ["usr_me"] }, { project: ["usr_a", "usr_b"], task: ["usr_me"] })).more, true, "the place");
  const fromRun = { source: { kind: "run", id: "run_1" }, fields: { project: "prj_1" } };
  assert.equal((await askedThenYes("tasks.create", fromRun, { project: [], run: ["usr_a"] }, { project: [], run: ["usr_a", "usr_b"] }, "usr_me", undefined)).more, true, "the run");
});

test("a guest who asks does not get a shorter list of who can read", async () => {
  const card = (await taskReaders(space({ project: ["usr_a", "usr_b"] }), "tasks.create", { fields: { project: "prj_1" } }, "thr_1", "usr_guest"))!;
  assert.ok(card.openers!.includes("usr_a") && card.openers!.includes("usr_b"), card.openers!.join(", "));
});
