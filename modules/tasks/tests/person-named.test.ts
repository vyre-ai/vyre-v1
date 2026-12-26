// An agent names a colleague the way people_status does ("bob-r123"), never by an id. A task takes that name for the person it stands for, before it asks what they may open.
import test from "node:test";
import assert from "node:assert/strict";
import { handleOf } from "../../../lib/person-handle.ts";
import { harness, codeOf, reasonOf } from "../fixtures/db.ts";
import { alice, as, bob, bot, cara, newTask } from "../fixtures/seed.ts";
import { noteRead, takeReads } from "../../../host/src/seams/answer-reads.ts";

const PEOPLE = [
  { id: alice.id, name: "Alice Stone" },
  { id: bob.id, name: "Bob Reyes" },
  { id: cara.id, name: "Cara Lund" },
  { id: "usr_sam_one", name: "Sam Hill" },
  { id: "usr_sam_two", name: "Sam Wood" },
];
const short = (id: string): string => handleOf(PEOPLE.find((p) => p.id === id)!.name, id);
const person = (id: string) => ({ kind: "person" as const, id });

let n = 0;
/** `closed`: the people who may not open what the agent has read. The list of people comes in pages of two. */
function world(closed: readonly string[] = []) {
  const known = new Set(PEOPLE.map((p) => p.id));
  const h = harness({
    closed: (who, r) => !known.has(who) && who !== bot.id ? true : closed.includes(who) && r.id === "rec_h",
    everyone: () => [...known],
  });
  h.callee("access.principals.list", (i: { cursor?: string; kind?: string; status?: string }) => {
    assert.equal(i.kind, "person");
    assert.equal(i.status, "active");
    const at = Number(i.cursor ?? 0);
    return { principals: PEOPLE.slice(at, at + 2), ...(at + 2 < PEOPLE.length ? { next: String(at + 2) } : {}) };
  });
  h.callee("access.principals.get", () => ({ principal: { name: "Someone", owner: alice.id } }));
  h.callee("chat.start", (i: { scopeId: string }) => ({ thread: { threadId: `thr_${i.scopeId.slice(4)}` } }));
  h.callee("chat.post", () => ({ message: {} }));
  for (const c of ["threads.members.add", "threads.members.remove", "threads.add_agent", "threads.remove_agent"]) h.callee(c, () => ({}));
  const chat = `thr_handle${++n}`;
  h.callee("threads.get", () => ({ thread: { kind: "chat", members: [person(alice.id)] } }));
  const agent = { id: bot.id, kind: "agent" as const, actingFor: alice.id, thread: chat };
  noteRead({ thread: chat, agent: bot.id, asker: alice.id, resource: { type: "record", id: "rec_h" } });
  takeReads(chat, bot.id, alice.id);
  return { h, agent };
}

test("an agent gives a colleague a task by the short name it was told", async () => {
  const { h, agent } = world();
  const { task } = await h.call("tasks.create", newTask({ assigned: person(short(bob.id)) }), agent);
  assert.deepEqual(task.assigned, bob);
});

test("a reviewer and an approver are named the same way", async () => {
  const { h, agent } = world();
  const { task } = await h.call("tasks.create", newTask({ assigned: bot, reviewer: person(short(bob.id)), approver: person("Cara Lund") }), agent);
  assert.deepEqual([task.reviewer, task.approver], [bob, cara]);
});

test("the short name of somebody who may not open what the agent read is still refused", async () => {
  const { h, agent } = world([bob.id]);
  await assert.rejects(
    h.call("tasks.create", newTask({ assigned: person(short(bob.id)) }), agent),
    (e) => codeOf(e) === "validation.precondition_failed" && reasonOf(e) === "not_open_to_everyone",
  );
});

test("a name that fits nobody, or two people, makes no task and says so", async () => {
  const { h, agent } = world();
  for (const id of ["zed-9999", "Sam"])
    await assert.rejects(h.call("tasks.create", newTask({ assigned: person(id) }), agent), (e) => reasonOf(e) === "person_unclear");
  assert.equal(h.db.all("SELECT id FROM tasks_meta").length, 0);
});

test("the person doing the work can not be named as its reviewer under another name", async () => {
  const { h, agent } = world();
  await assert.rejects(h.call("tasks.create", newTask({ assigned: bob, reviewer: person(short(bob.id)) }), agent), (e) => reasonOf(e) === "self_review");
});

test("a plan and a change of who is on a task take the short name too", async () => {
  const { h, agent } = world();
  const { task } = await h.call("tasks.create", newTask({ assigned: bot }), as(alice));
  const moved = await h.call("tasks.assign", { taskId: task.id, slot: "assigned", to: person(short(bob.id)) }, as(alice));
  assert.deepEqual(moved.task.assigned, bob);
  await h.call(
    "tasks.plan",
    { parent: { title: "Move the office", assigned: person(short(cara.id)) }, children: [{ key: "a", title: "Call the movers", assigned: person(short(bob.id)) }], idempotencyKey: "plan-by-name" },
    agent,
  );
  const who = (title: string) => JSON.parse((h.db.all("SELECT m.assigned FROM tasks_meta m JOIN tasks_core c ON c.id = m.id WHERE c.title = ?", title)[0] as { assigned: string }).assigned);
  assert.deepEqual([who("Move the office"), who("Call the movers")], [cara, bob]);
});

test("a request is handed over by the short name", async () => {
  const { h } = world();
  h.callee("notifications.delegate.resolve", (i: { person: string }) => ({ delegate: { kind: "person", id: i.person }, walked: 1 }));
  const { task } = await h.call("tasks.create", newTask({ kind: "answer", assigned: alice }), as(cara));
  const r = await h.call("tasks.delegate", { taskId: task.id, to: person(short(bob.id)) }, as(alice));
  assert.deepEqual(r.task.assigned, bob);
});
