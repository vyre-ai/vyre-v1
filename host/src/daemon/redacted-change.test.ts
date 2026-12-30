// A purge writes a change again before emptying it. The copy stays as private as the change, under the same names, and as old.
import test from "node:test";
import assert from "node:assert/strict";
import type { StoredEvent } from "../../../kernel/src/log/index.ts";
import { redactedChange } from "./redacted-change.ts";

const change = {
  seq: 7, id: "evt_1", type: "record.updated", sv: 1, at: 1000, trace_id: "t", actor: "agt_helper", on_behalf: "per_member", run_id: "run_1",
  vis: "private", label: 2, entity: "contact", entity_id: "rec_1",
} as unknown as StoredEvent;
const payload = { type: "contact", recordId: "rec_1", fields: { name: "new", gone: "x" }, prev: { name: "old", gone: "y" } };

test("the kept copy names the same people, readers and run as the change, and leaves the deleted field out", () => {
  const copy = redactedChange(change, payload, ["gone"])!;
  assert.deepEqual(
    { actor: copy.actor, on_behalf: copy.on_behalf, vis: copy.vis, label: copy.label, run_id: copy.run_id },
    { actor: "agt_helper", on_behalf: "per_member", vis: "private", label: 2, run_id: "run_1" },
  );
  assert.deepEqual(copy.payload, { type: "contact", recordId: "rec_1", fields: { name: "new" }, prev: { name: "old" }, of: 7, at: 1000 });
});

test("a copy of a copy keeps the date and number of the first change", () => {
  const again = redactedChange({ ...change, seq: 20, at: 5000, type: "record.redacted" }, { ...payload, of: 7, at: 1000 }, [])!;
  assert.deepEqual([(again.payload as { of: number }).of, (again.payload as { at: number }).at], [7, 1000]);
});
