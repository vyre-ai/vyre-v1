// Allow pressed before the held mail is ready has nothing to compare yet. It is compared once it is ready.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, newTask } from "../fixtures/seed.ts";

const svc = { id: "svc_host", kind: "service" as const };

test("Allow pressed before the held mail is ready does not send it unread", async () => {
  const h = harness();
  h.callee("gate.release", () => ({ result: {} }));
  const made = await h.call("tasks.create", newTask({ kind: "approve", title: "Send the email?", assigned: alice, approver: alice, source: { kind: "gate", id: "hld_1" }, blocks: [{ type: "email_preview", v: 1, data: { input: { draftId: "eml_1" }, outward: { subject: "Fee", body: "The fee is 90." } } }] }), svc);
  const id = made.task.id as string;
  const press = h.call("tasks.act", { taskId: id, action: "approve" }, { id: alice.id, device: "dev_1" });
  const refused = assert.rejects(press, /Open this and read it/);
  await new Promise((r) => setImmediate(r));
  await h.call("tasks.working_notes.set", { taskId: id, key: "decision_id", value: "dec_1" }, svc);
  await h.call("tasks.working_notes.set", { taskId: id, key: "payload_hash", value: "h_1" }, svc);
  await refused;
  assert.equal(h.calls.filter((c) => c.cap === "gate.release").length, 0);
});
