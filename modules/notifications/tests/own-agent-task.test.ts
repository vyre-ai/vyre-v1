// A task your own agent made for you, in your chat with it, is not told back to you as news: you asked for it. Any other task still is.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, as, svc } from "../fixtures/seed.ts";
import { consumers } from "../impl.ts";

const assigned = (taskId: string, slot: string) => ({
  name: "task.assigned",
  actor: "agt_mila",
  payload: { taskId, slot, to: { kind: "person", id: alice.id }, from: null, title: "Call Lee", by: "agt_mila" },
});

const told = async (task: Record<string, unknown>, slot = "assigned"): Promise<number> => {
  const h = harness();
  h.callee("tasks.get", () => ({ task: { kind: "work", ...task } }));
  await consumers["notifications.fanout"].run(h.ctxFor("notifications.send", as(svc)), assigned("tsk_a", slot) as never);
  return ((await h.call("notifications.list", {}, { id: alice.id } as never)).notifications as unknown[]).length;
};

test("a task you asked your agent for in chat is not announced to you", async () => {
  assert.equal(await told({ createdBy: "agt_mila", createdFor: alice.id, source: { kind: "chat", id: "thr_1" } }), 0);
});

test("a task an agent gives you from a scheduled run, or made for somebody else, or to review, is still announced", async () => {
  assert.equal(await told({ createdBy: "agt_mila", createdFor: alice.id, source: { kind: "run", id: "run_1" } }), 1);
  assert.equal(await told({ createdBy: "agt_mila", createdFor: "usr_other", source: { kind: "chat", id: "thr_1" } }), 1);
  assert.equal(await told({ createdBy: "agt_mila", createdFor: alice.id, source: { kind: "chat", id: "thr_1" } }, "reviewer"), 1);
});
