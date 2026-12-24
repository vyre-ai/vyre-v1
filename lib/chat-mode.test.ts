import test from "node:test";
import assert from "node:assert/strict";
import { chainMode, levelChain } from "./chat-mode.ts";

const D = "usr_dana", M = "usr_maya";
const never = (by: string | null = D) => ({ modePlan: 3, neverBy: by });
const auto = { modePlan: 2 }, ask = { modePlan: 0 }, plan = { modePlan: 1 };

test("Never ask stands only for the person who pressed it, on every chat of the chain", () => {
  assert.equal(chainMode([never()], D).mode, "never");
  assert.equal(chainMode([never(), never()], D).mode, "never");
  assert.equal(chainMode([never()], M).mode, "auto", "somebody else in the chat");
  assert.equal(chainMode([never(), never(M)], D).mode, "auto", "the chat above has it from another person");
  assert.equal(chainMode([never(), auto], D).mode, "auto");
  assert.equal(chainMode([auto, never()], D).mode, "auto");
  assert.equal(chainMode([never(), { modePlan: 2, neverBy: D }], D).mode, "auto", "the chat above went to Auto and kept the name");
  assert.equal(chainMode([never(), undefined], D).mode, "auto", "a chat above that can not be read");
  assert.equal(chainMode([never(null)], D).mode, "auto", "nobody's name");
  assert.equal(chainMode([never("agt_x")], "agt_x").mode, "auto", "an agent's name");
});

test("the strictest chat of the chain decides", () => {
  assert.equal(chainMode([never(), ask], D).mode, "ask");
  assert.equal(chainMode([never(), ask, plan], D).mode, "plan");
  assert.equal(chainMode([auto, auto]).mode, "auto");
  assert.equal(chainMode([]).mode, "ask");
});

test("the chats a level comes from: the one above and the one the work was made in, each once, and an unknown one is said", () => {
  const rows: Record<string, { modePlan: number; above: Array<string | null> }> = {
    a: { modePlan: 2, above: ["b", "c"] },
    b: { modePlan: 2, above: ["d", null] },
    c: { modePlan: 0, above: ["d"] },
    d: { modePlan: 2, above: ["a"] },
  };
  const read = (id: string) => rows[id];
  assert.equal(levelChain("a", read).length, 4, "a circle ends");
  assert.equal(chainMode(levelChain("a", read)).mode, "ask");
  assert.deepEqual(levelChain("x", read), [undefined]);
  const endless = levelChain("0", (id) => ({ modePlan: 3, neverBy: D, above: [String(Number(id) + 1)] }));
  assert.equal(chainMode(endless, D).mode, "auto", "a line nobody can read to its end is not Never ask");
});
