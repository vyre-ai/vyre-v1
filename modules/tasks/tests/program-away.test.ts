// A tool that runs as its person cannot hide a question from them (guard, 1 Jan, item 8).
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, newTask, owner, DAY } from "../fixtures/seed.ts";

const app = { ...alice, origin: "mcp" } as never;
const ask = async (h: ReturnType<typeof harness>, over: Record<string, unknown> = {}): Promise<string> =>
  (await h.call("tasks.create", newTask({ assigned: { kind: "person", id: alice.id }, kind: "answer", ...over }), { id: owner.id })).task.id as string;
const waiting = async (h: ReturnType<typeof harness>): Promise<number> => (await h.call("tasks.needs_you", {}, { id: alice.id })).items.length;

test("a connected tool puts a question off for a week at most, and not again on top", async () => {
  const h = harness({ authorize: () => true });
  const id = await ask(h);
  await assert.rejects(h.call("tasks.snooze", { taskId: id, until: h.now() + 400 * DAY }, app), /a week at most/);
  assert.equal(await waiting(h), 1);
  await h.call("tasks.snooze", { taskId: id, until: h.now() + 5 * DAY }, app);
  h.advance(4 * DAY);
  await assert.rejects(h.call("tasks.snooze", { taskId: id, until: h.now() + 5 * DAY }, app), /a week at most/);
  h.advance(DAY + 1);
  assert.equal(await waiting(h), 1);
});

test("the person puts it off as long as they like, and a tool may bring it back", async () => {
  const h = harness({ authorize: () => true });
  const id = await ask(h);
  await h.call("tasks.snooze", { taskId: id, until: h.now() + 400 * DAY }, { id: alice.id });
  assert.equal(await waiting(h), 0);
  await h.call("tasks.snooze", { taskId: id, until: null }, app);
  assert.equal(await waiting(h), 1);
});
