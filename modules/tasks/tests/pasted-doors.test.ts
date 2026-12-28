// Every other place a person types words on a task: a key typed there is kept in their own Vault, and no table, event, chat call or answer holds it.
import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, bob, cara, newTask, owner } from "../fixtures/seed.ts";
import { findTask } from "../projections.ts";

const KEY = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const NAME = "#GitHub_token";
const WORDS = `use ${KEY}`;
const me = { id: owner.id };

function room(refuses = false) {
  const kept: string[] = [];
  const h: Harness = harness({
    calls: {
      "vault.folders.list": () => ({ folders: [{ id: "vfd_mine" }] }),
      "vault.items.list": () => ({ items: [] }),
      "vault.item.put": (i) => {
        if (refuses) throw new Error("the Vault is closed");
        kept.push((i as { fields: { value: string }[] }).fields[0]!.value);
        return { item: { name: "GitHub token", handle: NAME, scope: "mine" } };
      },
      "chat.start": (i) => ({ thread: { threadId: `thr_${(i as { scopeId: string }).scopeId.slice(4)}` } }),
      "threads.members.add": () => ({}),
      "threads.add_agent": () => ({}),
      "chat.post": () => ({ message: {} }),
      "chat.answer_block": () => ({ ok: true }),
      "chat.title": () => ({}),
    },
  });
  const make = async (over: Record<string, unknown> = {}): Promise<string> => (await h.call("tasks.create", newTask({ assigned: bob, ...over }), me)).task.id as string;
  const all = (): string => {
    const tables = h.db.all("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => String((r as { name: string }).name));
    const rows = tables.map((t) => h.db.all(`SELECT * FROM "${t}"`));
    return JSON.stringify([rows, h.allEvents, h.calls.filter((c) => !c.cap.startsWith("vault.")), h.threadCalls]);
  };
  /** The key is in the Vault once, its name stands where it stood, and nothing kept, sent on or answered holds it. */
  const clean = (answer: unknown): void => {
    assert.deepEqual(kept, [KEY]);
    assert.equal(JSON.stringify(answer ?? null).includes(KEY), false, "the answer back holds the key");
    const now = all();
    assert.equal(now.includes(KEY), false, "the key is still kept or sent on");
    assert.ok(now.includes(`use ${NAME}`), "the name does not stand in its place");
  };
  return { h, kept, make, all, clean };
}

for (const field of ["title", "summary", "why"] as const) {
  test(`a key in the ${field} of a new task`, async () => {
    const r = room();
    const a = await r.h.call("tasks.create", newTask({ assigned: bob, [field]: WORDS }), me);
    r.clean(a);
  });
  test(`a key in the ${field} a task is changed to`, async () => {
    const r = room();
    const id = await r.make();
    r.clean(await r.h.call("tasks.update", { taskId: id, [field]: WORDS }, me));
  });
}

test("a key in the notes of a new task, and in its blocks", async () => {
  for (const over of [{ notes: { brief: WORDS } }, { blocks: [{ type: "text", data: { text: WORDS } }] }]) {
    const r = room();
    r.clean(await r.h.call("tasks.create", newTask({ assigned: bob, ...over }), me));
  }
});

test("a key in why a task is put away", async () => {
  const r = room();
  const id = await r.make();
  r.clean(await r.h.call("tasks.archive", { taskId: id, why: WORDS }, me));
});

test("a key in the note of a move, and of taking a request back", async () => {
  const moved = room();
  const id = await moved.make();
  moved.clean(await moved.h.call("tasks.transition", { taskId: id, to: "canceled", note: WORDS }, me));
  const back = room();
  const other = await back.make({ kind: "answer", title: "Which one?" });
  back.clean(await back.h.call("tasks.withdraw", { taskId: other, note: WORDS }, me));
});

test("a key in a working note", async () => {
  const r = room();
  const id = await r.make();
  r.clean(await r.h.call("tasks.working_notes.set", { taskId: id, key: "brief", value: WORDS }, me));
});

test("a key in a plan: the parent, a child and what done means", async () => {
  for (const part of ["title", "brief", "doneMeans"] as const) {
    for (const where of ["parent", "child"] as const) {
      const r = room();
      const typed = part === "doneMeans" ? { doneMeans: [WORDS] } : { [part]: WORDS };
      const parent = { title: "The whole", ...(where === "parent" ? typed : {}) };
      const child = { key: "one", title: "One part", assigned: bob, ...(where === "child" ? typed : {}) };
      r.clean(await r.h.call("tasks.plan", { parent, children: [child], idempotencyKey: "pl" }, me));
    }
  }
});

test("a key handed over with the baton: submitted, sent back, approved or refused", async () => {
  const doer = { id: bob.id };
  const checker = { id: cara.id };
  const boss = { id: alice.id };
  const chain = async (r: ReturnType<typeof room>): Promise<string> => r.make({ reviewer: cara, approver: alice });

  const submitted = room();
  const a = await chain(submitted);
  submitted.clean(await submitted.h.call("tasks.submit", { taskId: a, summary: WORDS }, doer));

  const outputs = room();
  const o = await chain(outputs);
  outputs.clean(await outputs.h.call("tasks.submit", { taskId: o, summary: "Drafted", outputs: { letter: WORDS } }, doer));

  for (const given of [{ verdict: "approve", note: WORDS }, { verdict: "send_back", fixes: [WORDS] }]) {
    const r = room();
    const id = await chain(r);
    await r.h.call("tasks.submit", { taskId: id, summary: "Drafted" }, doer);
    r.clean(await r.h.call("tasks.review", { taskId: id, ...given }, checker));
  }

  const decided = room();
  const d = await chain(decided);
  await decided.h.call("tasks.submit", { taskId: d, summary: "Drafted" }, doer);
  await decided.h.call("tasks.review", { taskId: d, verdict: "approve" }, checker);
  decided.clean(await decided.h.call("tasks.decide", { taskId: d, verdict: "reject", reason: WORDS }, boss));
});

test("a key in a question asked from a task, and in why it is blocked", async () => {
  for (const [cap, given] of [["tasks.ask", { question: WORDS, to: alice }], ["tasks.block", { reason: WORDS }]] as const) {
    const r = room();
    const id = await r.make();
    r.clean(await r.h.call(cap, { taskId: id, ...given }, { id: bob.id }));
  }
});

test("someone who may not change the task keeps nothing in the Vault", async () => {
  const r = room();
  const id = await r.make();
  const stranger = { id: "usr_stranger" };
  for (const [cap, given] of [
    ["tasks.update", { summary: KEY }],
    ["tasks.archive", { why: KEY }],
    ["tasks.transition", { to: "canceled", note: KEY }],
    ["tasks.withdraw", { note: KEY }],
    ["tasks.working_notes.set", { key: "brief", value: KEY }],
    ["tasks.submit", { summary: KEY }],
    ["tasks.ask", { question: KEY }],
    ["tasks.block", { reason: KEY }],
    ["tasks.review", { verdict: "send_back", fixes: [KEY] }],
    ["tasks.decide", { verdict: "reject", reason: KEY }],
    ["tasks.delegate", { to: alice, note: KEY }],
  ] as const) {
    await assert.rejects(r.h.call(cap, { taskId: id, ...given }, stranger), cap);
    assert.deepEqual(r.kept, [], `${cap} kept the key of someone without access`);
    assert.equal(r.all().includes(KEY), false, cap);
  }
});

test("a key that can not be kept: the call is refused and nothing is stored", async () => {
  const r = room(true);
  const id = await r.make();
  const before = findTask(r.h.db, id)!;
  for (const [cap, given] of [
    ["tasks.create", newTask({ assigned: bob, summary: KEY })],
    ["tasks.update", { taskId: id, summary: KEY }],
    ["tasks.archive", { taskId: id, why: KEY }],
    ["tasks.transition", { taskId: id, to: "canceled", note: KEY }],
    ["tasks.plan", { parent: { title: "The whole", brief: KEY }, children: [{ key: "one", title: "One", assigned: bob }], idempotencyKey: "pl" }],
  ] as const) {
    await assert.rejects(r.h.call(cap, given, me), (e) => codeOf(e) === "validation.precondition_failed", cap);
    assert.equal(r.all().includes(KEY), false, cap);
  }
  assert.deepEqual(findTask(r.h.db, id), before);
});
