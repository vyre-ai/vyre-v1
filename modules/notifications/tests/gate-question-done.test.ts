// The Gate makes its questions in the name of whoever owns the Space. An answered one is not told to that owner: they did not ask it, and may not even read it.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, as, svc } from "../fixtures/seed.ts";
import { consumers } from "../impl.ts";

const told = async (task: Record<string, unknown>): Promise<number> => {
  const h = harness();
  h.callee("tasks.get", () => ({ task: { title: "Call Lee", createdBy: alice.id, ...task } }));
  await consumers["notifications.fanout"].run(h.ctxFor("notifications.send", as(svc)), { name: "task.completed", actor: "usr_other", payload: { taskId: "tsk_a", by: "usr_other" } } as never);
  return ((await h.call("notifications.list", {}, { id: alice.id } as never)).notifications as unknown[]).length;
};

test("a question of the Gate that somebody else answered is not told to the owner", async () => {
  assert.equal(await told({ kind: "approve", source: { kind: "gate", id: "hld_1" } }), 0);
});

test("a task or a request you made yourself still tells you it is finished", async () => {
  assert.equal(await told({ kind: "work" }), 1);
  assert.equal(await told({ kind: "approve", source: { kind: "manual", id: "x" } }), 1);
});
