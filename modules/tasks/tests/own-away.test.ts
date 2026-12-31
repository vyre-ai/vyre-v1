// A request that waits for a role: putting it away is each person's own (ticket 712).
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, bob, bot, cara, finance, owner, newTask, DAY } from "../fixtures/seed.ts";
import { findTask } from "../projections.ts";

async function shared(h: Harness, over: Record<string, unknown> = {}): Promise<string> {
  const r = await h.call("tasks.create", newTask({ assigned: finance, kind: "approve", ...over }), { id: owner.id });
  return r.task.id as string;
}
const waiting = async (h: Harness, id: string): Promise<number> => (await h.call("tasks.needs_you", {}, { id })).items.length;
const seen = async (h: Harness, taskId: string, id: string, more: object = {}): Promise<number | undefined> =>
  (await h.call("tasks.get", { taskId }, { id, ...more })).task.snoozedUntil;

test("one person putting a shared request away hides it only from them, and they can bring it back", async () => {
  const h = harness({ authorize: () => true });
  const id = await shared(h);
  const until = h.now() + 300 * DAY;
  await h.call("tasks.snooze", { taskId: id, until }, { id: alice.id });
  assert.equal(await waiting(h, alice.id), 0);
  assert.equal(await waiting(h, bob.id), 1);
  assert.equal(await waiting(h, owner.id), 1);
  assert.equal(await seen(h, id, alice.id), until);
  assert.equal(await seen(h, id, bob.id), undefined);
  // the Gate still hears that somebody put it away, so the held act does not run out meanwhile
  assert.equal(await seen(h, id, bob.id, { callerModule: "gate" } as never), until);
  assert.equal(findTask(h.db, id)!.snoozedUntil, undefined);
  // and a reminder is told who, so it stays quiet for that person only
  const told = (await h.call("tasks.get", { taskId: id }, { id: bob.id, callerModule: "notifications" } as never)).task.awayFor;
  assert.deepEqual(told, { [alice.id]: until });
  // the list shows the same: gone from alice's, still on bob's
  const listed = async (who: string): Promise<boolean> => (await h.call("tasks.index", { scope: "everyone" }, { id: who })).rows.some((r: { id: string }) => r.id === id);
  assert.equal(await listed(alice.id), false);
  assert.equal(await listed(bob.id), true);
  const notes = (await h.call("tasks.get", { taskId: id }, { id: bob.id })).task.workingNotes;
  assert.deepEqual(Object.keys(notes).filter((k) => k.startsWith("away.")), []);
  await h.call("tasks.snooze", { taskId: id, until: null }, { id: alice.id });
  assert.equal(await waiting(h, alice.id), 1);
});

test("Later on a shared question keeps it for the others and brings it back the next day", async () => {
  const h = harness({ authorize: () => true });
  const id = await shared(h, { kind: "answer" });
  const r = await h.call("tasks.act", { taskId: id, action: "dismiss" }, { id: alice.id });
  assert.notEqual(r.task.state, "canceled");
  assert.equal(await waiting(h, alice.id), 0);
  assert.equal(await waiting(h, bob.id), 1);
  h.advance(DAY + 1);
  assert.equal(await waiting(h, alice.id), 1);
});

test("nobody writes another person's put-away mark, and an agent does not press Later for a role", async () => {
  const h = harness({ authorize: () => true });
  const id = await shared(h, { kind: "answer", notes: { [`away.${bob.id}`]: String(h.now() + DAY) } });
  assert.equal(await waiting(h, bob.id), 1);
  for (const [cap, input] of [
    ["tasks.working_notes.set", { taskId: id, key: `away.${bob.id}`, value: String(h.now() + DAY) }],
    ["tasks.working_notes.delete", { taskId: id, key: `away.${bob.id}` }],
  ] as const)
    await assert.rejects(h.call(cap, input, { id: alice.id }));
  await assert.rejects(h.call("tasks.act", { taskId: id, action: "dismiss" }, { id: bot.id, kind: "agent" }));
  assert.equal(findTask(h.db, id)!.state, "todo");
});

test("a request passed to somebody else shows again, also to who had put it away", async () => {
  const h = harness({ authorize: () => true });
  const id = await shared(h);
  await h.call("tasks.snooze", { taskId: id, until: h.now() + 300 * DAY }, { id: bob.id });
  await h.call("tasks.assign", { taskId: id, slot: "assigned", to: bob }, { id: owner.id });
  assert.equal(await waiting(h, bob.id), 1);
});

test("one admin can not archive a request the others are asked too; who made it still can", async () => {
  const h = harness({ authorize: () => true });
  const id = await shared(h, { kind: "answer" });
  await assert.rejects(h.call("tasks.archive", { taskId: id }, { id: alice.id }));
  assert.equal(await waiting(h, bob.id), 1);
  await h.call("tasks.archive", { taskId: id }, { id: owner.id });
  assert.equal(await waiting(h, bob.id), 0);
});

test("somebody who only follows a shared question can not press Later on it", async () => {
  // cara may read it, and holds no seat in the role it waits for
  const h = harness({ authorize: (who, _action, resource) => !(who.id === cara.id && resource.id === finance.id) });
  const id = await shared(h, { kind: "answer" });
  await h.call("tasks.followers.add", { taskId: id, follower: cara.id }, { id: owner.id });
  await assert.rejects(h.call("tasks.act", { taskId: id, action: "dismiss" }, { id: cara.id }));
  assert.equal(findTask(h.db, id)!.state, "todo");
  assert.equal(await waiting(h, alice.id), 1);
});
