// No ready tool: every agent is told to find another way, save the steps and look for them first.
import test from "node:test";
import assert from "node:assert/strict";
import { RECIPE_RULE, roleBlocks, shellRule } from "../session.ts";
import type { SessionSpec } from "../../../agent/src/turn-engine/types.ts";

const spec = { agent: { id: "agt_a" }, asker: "usr_a", threadId: "thr_1" } as unknown as SessionSpec;

test("every turn carries the rule, once, in the part that does not change", async () => {
  const blocks = await roleBlocks(async () => ({}))(spec);
  const holding = blocks.filter((b) => b.text.includes(RECIPE_RULE));
  assert.equal(holding.length, 1);
  assert.equal(holding[0]!.stable, true);
});

test("the agent is told what its own shell has only where the image names it", () => {
  assert.match(shellRule("git, python3"), /^Your own shell has: git, python3\./);
  assert.equal(shellRule(undefined), "");
});
