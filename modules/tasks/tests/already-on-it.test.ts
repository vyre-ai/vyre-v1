// An agent that starts work on a record is told who else already has open work there (ask 630). It is told, never stopped, and never shown a task its asker may not read.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, bob, bot, newTask } from "../fixtures/seed.ts";

const forA = { id: bot.id, kind: "agent" as const, actingFor: alice.id };
const forB = { id: bot.id, kind: "agent" as const, actingFor: bob.id };

function world(): Harness {
  const h = harness();
  h.callee("chat.start", (i: { scopeId: string }) => ({ thread: { threadId: `thr_${i.scopeId.slice(4)}` } }));
  h.callee("threads.members.add", () => ({}));
  h.callee("threads.add_agent", () => ({}));
  h.callee("chat.post", () => ({ message: {} }));
  h.callee("access.principals.get", () => ({ principal: { name: "Someone", owner: alice.id } }));
  return h;
}
const make = (h: Harness, title: string, as: Parameters<Harness["call"]>[2], more: Record<string, unknown>) =>
  h.call("tasks.create", newTask({ title, recordId: "rec_northwind", ...more }), as) as Promise<{ task: { id: string }; also?: { note: string; tasks: { title: string }[] } }>;

test("an agent starting work on a lead someone else holds is told who has it, and the task is still made", async () => {
  const h = world();
  await make(h, "Send Northwind the quote", { id: alice.id }, { assigned: alice });
  const r = await make(h, "Follow up with Northwind", forA, { assigned: bot });
  assert.ok(r.task.id);
  assert.deepEqual(r.also?.tasks.map((t) => t.title), ["Send Northwind the quote"]);
  assert.match(r.also!.note, /say who has it/);
});

test("nothing is said when the record is free, when the work is the agent\u0027s own, to a person, or about a task the asker may not read", async () => {
  const h = world();
  assert.equal((await make(h, "First look", forA, { assigned: bot })).also, undefined);
  assert.equal((await make(h, "Second look", forA, { assigned: bot })).also, undefined);
  assert.equal((await make(h, "A person looks", { id: alice.id }, { assigned: alice })).also, undefined);
  // B asks: A\u0027s task on the same record is not B\u0027s to read, so it is not named
  const seen = (await make(h, "Bob asks", forB, { assigned: bot })).also?.tasks.map((t) => t.title) ?? [];
  assert.ok(!seen.includes("A person looks"), seen.join());
});
