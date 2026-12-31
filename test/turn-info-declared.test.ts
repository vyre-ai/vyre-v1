// What the engine keeps of a turn goes to its record through a call, and a call carries only what its action declares. A field added to TurnInfo and not to the manifest is lost without a word in the
// running product, so every field stands here: leaving one out does not compile, and one the manifest does not name fails.
import test from "node:test";
import assert from "node:assert/strict";
import type { ToolTrace, TurnInfo, TurnSwitch } from "../agent/src/turn-engine/types.ts";
import type { Defs } from "../packages/contracts/src/jsonschema.ts";
import type { JsonSchema } from "../packages/contracts/src/types.ts";
import { registry } from "../generated/registry.ts";
import { withoutUndeclared } from "../host/src/daemon/declared-input.ts";

const tool: Required<ToolTrace> = { id: "t1", name: "files.read", detail: "a.md", startedAt: 1, endedAt: 2, ok: true, held: "tsk_a1b2c3", mark: "m" };
const moved: Required<TurnSwitch> = { at: 1, from: "a", to: "b", why: "busy" };
const info: Required<TurnInfo> = {
  effort: "high",
  account: { ref: "a", driver: "claude_code", provider: "anthropic", kind: "subscription", shared: false, spaceKey: false },
  paid: "Paid by your plan",
  parkedAt: 5,
  firstTokenAt: 2,
  cacheReadTokens: 1,
  cacheWriteTokens: 1,
  reasoningTokens: 1,
  contextTokens: 1,
  contextWindow: 1,
  costUsd: 0.1,
  writes: [{ at: 3, tokens: 40, ms: 900 }],
  tools: [tool],
  switches: [moved],
  notes: ["a line"],
  parts: { seq: 3, sizes: { own: { all: 100 } } },
};

test("every detail the engine keeps of a turn is one its record takes", () => {
  const cap = registry.capabilities.find((c) => c.name === "engine.turn.record");
  assert.ok(cap);
  const lost: string[] = [];
  withoutUndeclared({ info }, cap.input as JsonSchema, (registry as unknown as { $defs: Defs }).$defs, (f) => lost.push(...f));
  assert.deepEqual(lost, []);
});
