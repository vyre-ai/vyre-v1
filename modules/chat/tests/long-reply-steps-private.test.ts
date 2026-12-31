// A long reply keeps its calls in one block: what each touched is still the asker's alone (#ncmxjq4w, F51).
import test from "node:test";
import assert from "node:assert/strict";
import { stepsFor } from "../projections.ts";
import { savedSteps } from "../../../lib/turn-steps.ts";

const list = [{ id: "c0", name: "files_read", label: "plan.md", ref: "fil_abcdef123", ran: "1 passing", at: 1, ok: true, secs: 1, ms: 900, ended: true }];
const kept = [{ type: "tool_steps", v: 1, data: { calls: 1, results: 1, failed: 0, list } }];

test("others read that a step ran, never what it touched", () => {
  const theirs = stepsFor(kept as never, false);
  assert.ok(!/plan\.md|fil_abcdef123|files_read|passing/.test(JSON.stringify(theirs)), JSON.stringify(theirs));
  const steps = savedSteps(theirs as never, false);
  assert.equal(steps.length, 1);
  assert.equal(steps[0]!.state, "done");
  assert.equal(steps[0]!.ref, undefined);
});
