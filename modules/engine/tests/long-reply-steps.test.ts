// The line under a reply says what was done, a long reply keeps its steps, and a step opens what it touched (#ncmxjq4w).
import test from "node:test";
import assert from "node:assert/strict";
import { fitBlocks } from "../handlers/bridge.ts";
import { savedSteps } from "../../../lib/turn-steps.ts";

const blocks = Array.from({ length: 17 }, (_, i) => [
  { type: "tool_call", v: 1, data: { id: `c${i}`, name: "files_read", label: "plan.md", ref: "fil_abcdef123", at: i } },
  { type: "tool_result", v: 1, data: { id: `c${i}`, ok: true, secs: 1, ms: 900 } },
]).flat();

test("a long reply keeps what each step was, and it opens what it touched", () => {
  const [kept] = fitBlocks(blocks as never)[0]!;
  assert.equal(kept!.type, "tool_steps");
  const mine = savedSteps([kept as never], true);
  assert.equal(mine.length, 17);
  assert.equal(mine[0]!.say, "Read plan.md");
  assert.equal(mine[0]!.ref, "fil_abcdef123");
});
