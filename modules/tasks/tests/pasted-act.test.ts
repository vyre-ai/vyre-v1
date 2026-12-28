// A key a person types on a card of Needs you: it is kept in their own Vault, and the task, its history, the chat and what the task sends on only hold its name.
import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, harness } from "../fixtures/db.ts";
import { alice, bob, cara, newTask, owner } from "../fixtures/seed.ts";
import { findTask } from "../projections.ts";

const KEY = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";

function room(refuses = false) {
  const kept: string[] = [];
  const h = harness({
    calls: {
      "vault.folders.list": () => ({ folders: [{ id: "vfd_mine" }] }),
      "vault.items.list": () => ({ items: [] }),
      "vault.item.put": (i) => {
        if (refuses) throw new Error("the Vault is closed");
        kept.push((i as { fields: { value: string }[] }).fields[0]!.value);
        return { item: { name: "GitHub token", handle: "#GitHub_token", scope: "mine" } };
      },
      "chat.answer_block": () => ({ ok: true }),
      "notifications.delegate.resolve": () => ({ delegate: { kind: "person", id: cara.id } }),
    },
  });
  const make = async (over: Record<string, unknown>): Promise<string> => (await h.call("tasks.create", newTask(over), { id: owner.id })).task.id as string;
  const all = async (id: string): Promise<string> =>
    JSON.stringify([findTask(h.db, id), h.events, await h.call("tasks.history", { taskId: id }, { id: owner.id }), h.calls.filter((c) => !c.cap.startsWith("vault."))]);
  return { h, kept, make, all };
}

for (const [way, given] of [
  ["the answer", { answer: { keys: [], text: `it is ${KEY}` } }],
  ["a list of answers", { answer: ["a", { other: `it is ${KEY}` }] }],
  ["a note", { note: `it is ${KEY}` }],
] as const)
  test(`a key typed on a question, as ${way}`, async () => {
    const { h, kept, make, all } = room();
    const id = await make({ kind: "answer", assigned: bob, title: "Which key?" });
    const r = await h.call("tasks.act", { taskId: id, action: "answer", ...given }, { id: bob.id });
    assert.deepEqual(kept, [KEY]);
    assert.equal(JSON.stringify(r).includes(KEY), false, "the answer back holds the key");
    const now = await all(id);
    assert.equal(now.includes(KEY), false, "the task still holds the key");
    assert.ok(now.includes("it is #GitHub_token"), "the name does not stand in its place");
  });

test("a key in the reason of a no, and in a change made with a yes", async () => {
  for (const given of [{ action: "reject", note: `not ${KEY}` }, { action: "approve", edits: { login: { with: `not ${KEY}`, [KEY]: true } } }]) {
    const { h, kept, make, all } = room();
    const id = await make({ kind: "approve", assigned: bob, title: "Approve the login" });
    await h.call("tasks.act", { taskId: id, ...given }, { id: bob.id });
    assert.deepEqual(kept, [KEY]);
    const now = await all(id);
    assert.equal(now.includes(KEY), false);
    assert.ok(now.includes("not #GitHub_token"));
  }
});

test("a key in the words a request is handed over with", async () => {
  const { h, kept, make, all } = room();
  const id = await make({ kind: "answer", assigned: bob, title: "Which key?" });
  await h.call("tasks.delegate", { taskId: id, to: alice, note: `use ${KEY}` }, { id: bob.id });
  assert.deepEqual(kept, [KEY]);
  const now = await all(id);
  assert.equal(now.includes(KEY), false);
  assert.ok(now.includes("use #GitHub_token"));
});

test("a key that can not be kept leaves the question open, and someone who may not see the task keeps nothing", async () => {
  const shut = room(true);
  const id = await shut.make({ kind: "answer", assigned: bob, title: "Which key?" });
  await assert.rejects(shut.h.call("tasks.act", { taskId: id, action: "answer", note: KEY }, { id: bob.id }), (e) => codeOf(e) === "validation.precondition_failed");
  assert.equal(findTask(shut.h.db, id)!.state, "todo");
  assert.equal((await shut.all(id)).includes(KEY), false);
  const open = room();
  const other = await open.make({ kind: "answer", assigned: bob, title: "Which key?" });
  await assert.rejects(open.h.call("tasks.act", { taskId: other, action: "answer", note: KEY }, { id: "usr_stranger" }), (e) => codeOf(e) === "permission.not_found");
  assert.deepEqual(open.kept, []);
});
