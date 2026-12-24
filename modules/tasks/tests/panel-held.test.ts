// What the Chrome panel's Allow calls, against the real tasks handlers: a held act's task is an approve request, which tasks.decide (work only) refuses and tasks.act answers.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, codeOf, reasonOf } from "../fixtures/db.ts";
import { alice, newTask } from "../fixtures/seed.ts";
import { findTask } from "../projections.ts";

const svc = { id: "svc_host", kind: "service" as const };
const asAlice = { id: alice.id, device: "dev_1" };

async function heldTask(h: ReturnType<typeof harness>): Promise<string> {
  const r = await h.call(
    "tasks.create",
    newTask({ kind: "approve", title: "Send 3 requests?", assigned: alice, approver: alice, source: { kind: "gate", id: "hld_1" }, expiresAt: h.now() + 4 * 3_600_000, blocks: [{ type: "table", data: { rows: [["To", "client@example.com"]] } }] }),
    svc,
  );
  const id = r.task.id as string;
  await h.call("tasks.working_notes.set", { taskId: id, key: "decision_id", value: "dec_1" }, svc);
  await h.call("tasks.working_notes.set", { taskId: id, key: "payload_hash", value: "h_abc" }, svc);
  return id;
}

test("tasks.decide does not answer a held act's task; tasks.act does, as the signed-in person", async () => {
  const h = harness({ authorize: () => true });
  h.callee("gate.release", () => ({ result: { messageId: "msg_1" } }));
  const id = await heldTask(h);
  await assert.rejects(h.call("tasks.decide", { taskId: id, verdict: "approve" }, asAlice), (e) => {
    assert.equal(codeOf(e), "validation.precondition_failed");
    assert.equal(reasonOf(e), "not_work");
    return true;
  });
  assert.notEqual(findTask(h.db, id)!.state, "done", "the refused call changed nothing");
  const r = await h.call("tasks.act", { taskId: id, action: "approve" }, asAlice);
  assert.equal(r.task.state, "done");
});

test("tasks.act as a person with no signed-in device is refused: the panel's call through the bridge must carry one", async () => {
  const h = harness({ authorize: () => true });
  h.callee("gate.release", () => ({ result: { messageId: "msg_1" } }));
  const id = await heldTask(h);
  await assert.rejects(h.call("tasks.act", { taskId: id, action: "approve" }, { id: alice.id }), (e) => {
    assert.equal(codeOf(e), "validation.precondition_failed");
    assert.equal(reasonOf(e), "device_required");
    return true;
  });
  assert.notEqual(findTask(h.db, id)!.state, "done");
});
