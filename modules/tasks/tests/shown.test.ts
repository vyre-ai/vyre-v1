// A held message is allowed only on the words the person read: tasks.get and tasks.needs_you hand out a digest of the card, and Allow hands it back.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, codeOf, reasonOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, newTask, owner } from "../fixtures/seed.ts";
import { findTask } from "../projections.ts";

const svc = { id: "svc_host", kind: "service" as const };
const asAlice = { id: alice.id, device: "dev_1" };
const card = (body: string, over: Record<string, unknown> = {}) => [
  { type: "email_preview", v: 1, data: { input: { draftId: "eml_1" }, outward: { subject: "Fee", body }, ...over } },
];

async function held(h: Harness, blocks: unknown[]): Promise<string> {
  h.callee("gate.release", () => ({ result: {} }));
  const made = await h.call(
    "tasks.create",
    newTask({
      kind: "approve",
      title: "Send the email?",
      assigned: alice,
      approver: alice,
      source: { kind: "gate", id: "hld_1" },
      blocks,
    }),
    svc,
  );
  const id = made.task.id as string;
  await h.call("tasks.working_notes.set", { taskId: id, key: "decision_id", value: "dec_1" }, svc);
  await h.call("tasks.working_notes.set", { taskId: id, key: "payload_hash", value: "h_1" }, svc);
  return id;
}
const read = async (h: Harness, id: string): Promise<string | undefined> =>
  (await h.call("tasks.get", { taskId: id }, asAlice)).task.digest;
const allow = (h: Harness, id: string, digest?: string) =>
  h.call("tasks.act", { taskId: id, action: "approve", ...(digest ? { digest } : {}) }, asAlice);
const released = (h: Harness): number => h.calls.filter((c) => c.cap === "gate.release").length;
const changed = (e: unknown): boolean => (
  assert.equal(codeOf(e), "validation.precondition_failed"),
  assert.equal(reasonOf(e), "changed"),
  true
);
const revise = (h: Harness, id: string, body: string, payloadHash: string) =>
  h.call("tasks.held_revise", { taskId: id, blocks: card(body), payloadHash }, svc);

test("a held draft carries a digest on the task and in Needs you, and Allow with it sends", async () => {
  const h = harness();
  const id = await held(h, card("The fee is 90."));
  const digest = await read(h, id);
  assert.ok(digest);
  const needs = await h.call("tasks.needs_you", {}, asAlice);
  assert.equal(
    (needs.items as { task: { id: string; digest?: string } }[]).find((i) => i.task.id === id)!.task.digest,
    digest,
  );
  assert.equal((await allow(h, id, digest)).task.state, "done");
  assert.equal(released(h), 1);
});

test("Allow that says nothing about what was read sends nothing", async () => {
  const h = harness();
  const id = await held(h, card("The fee is 90."));
  await assert.rejects(allow(h, id), changed);
  assert.equal(released(h), 0);
});

test("a page that still shows the old words cannot send the new ones", async () => {
  const h = harness();
  const id = await held(h, card("The fee is 90."));
  const old = await read(h, id);
  await revise(h, id, "The fee is 900.", "h_2");
  await assert.rejects(allow(h, id, old), changed);
  assert.equal(released(h), 0);
  await allow(h, id, await read(h, id));
  assert.equal(released(h), 1);
});

test("a change the card does not spell out, such as another file under the same name, changes the digest too", async () => {
  const h = harness();
  const id = await held(h, card("The fee is 90."));
  const old = await read(h, id);
  await revise(h, id, "The fee is 90.", "h_2");
  assert.notEqual(await read(h, id), old);
});

test("a held act whose words cannot change has no digest and is allowed as before", async () => {
  const h = harness();
  const id = await held(h, [{ type: "table", data: { rows: [["To", "client@example.com"]] }, v: 1 }]);
  assert.equal(await read(h, id), undefined);
  await allow(h, id);
  assert.equal(released(h), 1);
});

test("a question that is not a message, once redrawn, is allowed only by a page that shows it as it is now", async () => {
  const h = harness();
  const ask = (rows: string[][]) => [{ type: "table", data: { rows }, v: 1 }];
  const id = await held(h, ask([["Share", "Price list"]]));
  assert.equal(await read(h, id), undefined);
  await h.call(
    "tasks.held_revise",
    { taskId: id, blocks: ask([["Share", "Price list, changed"]]), payloadHash: "h_1" },
    svc,
  );
  await assert.rejects(allow(h, id), changed, "a second page that still shows the first card");
  const second = await read(h, id);
  assert.ok(second);
  await h.call(
    "tasks.held_revise",
    { taskId: id, blocks: ask([["Share", "Price list, changed twice"]]), payloadHash: "h_1" },
    svc,
  );
  await assert.rejects(allow(h, id, second), changed, "read once, changed again");
  assert.equal(released(h), 0);
  await allow(h, id, await read(h, id));
  assert.equal(released(h), 1);
});

test("the chat a held act was asked in is named only to someone who may open it, and the note itself is never handed out", async () => {
  const h = harness();
  const id = await held(h, card("The fee is 90."));
  await h.call("tasks.working_notes.set", { taskId: id, key: "gate.asked_in", value: "thr_1" }, {
    ...svc,
    callerCap: "gate.hold",
  } as typeof svc);
  h.callee("threads.get", () => ({ result: {} }));
  const open = (await h.call("tasks.get", { taskId: id }, asAlice)).task;
  assert.equal(open.askThreadId, "thr_1");
  assert.equal(open.workingNotes?.["gate.asked_in"], undefined);
  h.callee("threads.get", () => {
    throw new Error("not yours");
  });
  assert.equal((await h.call("tasks.get", { taskId: id }, asAlice)).task.askThreadId, undefined);
});

test("a request says which project its chat belongs to: the one the chat names, or its goal's", async () => {
  const h = harness();
  const gate = { ...svc, callerCap: "gate.hold" } as typeof svc;
  for (const thread of ["thr_main", "thr_goal", "thr_alone"]) {
    const id = await held(h, card(`Asked in ${thread}.`));
    await h.call("tasks.working_notes.set", { taskId: id, key: "gate.asked_in", value: thread }, gate);
  }
  const chats: Record<string, object> = { thr_main: { projectId: "prj_1" }, thr_goal: { scopeType: "goal", scopeId: "gol_1" }, thr_alone: {} };
  h.callee("threads.get", (i) => ({ thread: chats[(i as { threadId: string }).threadId] }));
  h.callee("goals.get", () => ({ goal: { projectId: "prj_2" } }));
  const got = async () => {
    const { items } = (await h.call("tasks.needs_you", {}, asAlice)) as { items: { task: { askThreadId?: string; askProjectId?: string } }[] };
    return Object.fromEntries(items.map((i) => [i.task.askThreadId, i.task.askProjectId]));
  };
  assert.deepEqual(await got(), { thr_main: "prj_1", thr_goal: "prj_2", thr_alone: undefined });
  h.callee("goals.get", () => {
    throw new Error("not yours");
  });
  assert.deepEqual(await got(), { thr_main: "prj_1", thr_goal: undefined, thr_alone: undefined }, "a goal the reader may not see names no project, and the request still stands");
});

test("a held act names its chat and its person-only mark as it is made, and only the Gate can say either at the making", async () => {
  const h = harness();
  h.callee("threads.get", () => ({ result: {} }));
  const notes = { "gate.asked_in": "thr_1", "gate.person_only": "1", "gate.asked_by": "agt_juno" };
  const make = async (who: object, over: object) =>
    (await h.call("tasks.create", newTask({ kind: "approve", title: "Send the email?", assigned: alice, approver: alice, blocks: card("The fee is 90."), notes, ...over }), who as typeof svc)).task.id as string;
  const held = await make({ ...svc, callerCap: "gate.park" }, { source: { kind: "gate", id: "hld_1" } });
  assert.equal((await h.call("tasks.get", { taskId: held }, asAlice)).task.askThreadId, "thr_1");
  assert.equal(findTask(h.db, held)!.workingNotes["gate.person_only"], "1");
  assert.equal((await h.call("tasks.get", { taskId: held }, asAlice)).task.workingNotes?.["gate.asked_by"], "agt_juno");
  // not on a task that is no held act, and not from the input of an act a yes released
  for (const [who, over] of [
    [svc, {}],
    [{ ...svc, callerCap: "gate.release" }, { source: { kind: "gate", id: "hld_2" } }],
  ] as const) {
    const other = findTask(h.db, await make(who, over))!;
    assert.deepEqual([other.workingNotes["gate.asked_in"], other.workingNotes["gate.person_only"], other.workingNotes["gate.asked_by"]], [undefined, undefined, undefined]);
  }
});

test("Needs you of one chat lists only what was asked there, and nothing to someone who may not open that chat", async () => {
  const h = harness();
  const here = await held(h, card("The fee is 90."));
  const there = await held(h, card("The fee is 80."));
  await held(h, card("Asked in no chat."));
  const gate = { ...svc, callerCap: "gate.hold" } as typeof svc;
  await h.call("tasks.working_notes.set", { taskId: here, key: "gate.asked_in", value: "thr_1" }, gate);
  await h.call("tasks.working_notes.set", { taskId: there, key: "gate.asked_in", value: "thr_2" }, gate);
  h.callee("threads.get", () => ({ result: {} }));
  const ask = async (input: object) => (await h.call("tasks.needs_you", input, asAlice)) as { items: { task: { id: string; askThreadId?: string } }[]; total: number };
  const got = await ask({ askedIn: "thr_1" });
  assert.deepEqual([got.items.map((i) => [i.task.id, i.task.askThreadId]), got.total], [[[here, "thr_1"]], 1]);
  assert.equal((await ask({ askedIn: "thr_3" })).total, 0);
  assert.equal((await ask({})).total, 3, "without a chat it is everything, as before");
  h.callee("threads.get", () => {
    throw new Error("not yours");
  });
  assert.deepEqual(await ask({ askedIn: "thr_1" }), { items: [], total: 0 });
});
