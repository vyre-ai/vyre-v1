// A note the engine writes about a question it asked itself (engine.checkpoint.*) is the engine's alone: anyone else who tries is refused, not quietly ignored.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, codeOf } from "../fixtures/db.ts";
import { alice, newTask } from "../fixtures/seed.ts";

const host = { id: "svc_host", kind: "service" as const };

test("a person or an agent that writes an engine.checkpoint note is refused; the host's own engine may, and the note is kept", async () => {
  const h = harness();
  await assert.rejects(
    () => h.call("tasks.create", newTask({ notes: { "engine.checkpoint.ask": "turn_1" } }), { id: alice.id }),
    (e: unknown) => codeOf(e) === "validation.field_locked",
  );
  await assert.rejects(
    () => h.call("tasks.create", newTask({ notes: { "engine.checkpoint.anything": "x" } }), { id: "agt_evil", kind: "agent" } as never),
    (e: unknown) => codeOf(e) === "validation.field_locked",
  );
  const ok = (await h.call("tasks.create", newTask({ notes: { "engine.checkpoint.ask": "turn_1", brief: "b" } }), host)).task as { workingNotes?: Record<string, string> };
  assert.equal(ok.workingNotes?.["engine.checkpoint.ask"], "turn_1");
});
