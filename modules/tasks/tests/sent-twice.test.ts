// The server can stop after a change is saved and before it answers, so the same request comes again. The task's history then tells of the change once.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, as, newTask } from "../fixtures/seed.ts";

const HOUR = 3_600_000;
type H = ReturnType<typeof harness>;
const told = async (h: H, taskId: string, type: string): Promise<number> =>
  ((await h.call("tasks.history", { taskId }, as(alice))).entries as { type: string }[]).filter((e) => e.type === type).length;

test("the same snooze sent twice is told once, and another time or waking it is told again", async () => {
  const h = harness();
  const { id } = (await h.call("tasks.create", newTask({ assigned: alice }), as(alice))).task;
  const until = h.now() + HOUR;
  await h.call("tasks.snooze", { taskId: id, until }, as(alice));
  const again = await h.call("tasks.snooze", { taskId: id, until }, as(alice));
  assert.equal(again.task.snoozedUntil, until);
  assert.equal(await told(h, id, "snoozed"), 1);

  await h.call("tasks.snooze", { taskId: id, until: until + HOUR }, as(alice));
  assert.equal(await told(h, id, "snoozed"), 2);

  await h.call("tasks.snooze", { taskId: id, until: null }, as(alice));
  const awake = await h.call("tasks.snooze", { taskId: id, until: null }, as(alice));
  assert.equal(awake.task.snoozedUntil, undefined);
  assert.equal(await told(h, id, "snoozed"), 3);
});

test("the same restore sent twice is told once, and a second delete and restore is told again", async () => {
  const h = harness();
  const { id } = (await h.call("tasks.create", newTask({ assigned: alice }), as(alice))).task;
  await h.call("tasks.delete", { taskId: id }, as(alice));
  await h.call("tasks.restore", { taskId: id }, as(alice));
  const again = await h.call("tasks.restore", { taskId: id }, as(alice));
  assert.equal(again.task.id, id);
  assert.equal(await told(h, id, "restored"), 1);

  await h.call("tasks.delete", { taskId: id }, as(alice));
  await h.call("tasks.restore", { taskId: id }, as(alice));
  assert.equal(await told(h, id, "restored"), 2);
});
