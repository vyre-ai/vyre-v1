// The reply-chain rule (DESIGN-threads-data B.3): every way a chain can fail to fold, one case each, and the one way it folds.
import test from "node:test";
import assert from "node:assert/strict";
import { FOLD_MAX_MESSAGES, chainVerdict } from "./thread-fold.ts";
import type { ChainFacts } from "./thread-fold.ts";

const calm: ChainFacts = {
  messages: 2,
  openBlocks: 0,
  openWaits: 0,
  openTurns: 0,
  linked: false,
  people: ["usr_a"],
  parentPeople: ["usr_a", "usr_b"],
  agents: ["agt_x"],
  parentAgents: ["agt_x", "agt_y"],
};
const v = (o: Partial<ChainFacts>) => chainVerdict({ ...calm, ...o });

test("a short, quiet chain of people and agents the parent already has folds", () => {
  assert.deepEqual(v({}), { action: "fold" });
  assert.deepEqual(v({ messages: 0 }), { action: "fold" }, "an empty chain folds into nothing");
  assert.deepEqual(v({ messages: FOLD_MAX_MESSAGES }), { action: "fold" }, "three is the longest that folds");
});

test("a chain of four or more never folds, however quiet", () => {
  assert.deepEqual(v({ messages: FOLD_MAX_MESSAGES + 1 }), { action: "promote", reasons: ["long"] });
  assert.deepEqual(v({ messages: 300 }), { action: "promote", reasons: ["long"] });
});

test("anything open keeps a chain from folding: a question, a held call, a turn", () => {
  assert.deepEqual(v({ openBlocks: 1 }), { action: "promote", reasons: ["open_block"] });
  assert.deepEqual(v({ openWaits: 1 }), { action: "promote", reasons: ["open_wait"] });
  assert.deepEqual(v({ openTurns: 2 }), { action: "promote", reasons: ["open_turn"] });
});

test("a task or goal tied to it, and anyone in it who is not in the parent, keep it from folding", () => {
  assert.deepEqual(v({ linked: true }), { action: "promote", reasons: ["linked"] });
  assert.deepEqual(v({ people: ["usr_a", "usr_z"] }), { action: "promote", reasons: ["other_people"] });
  assert.deepEqual(v({ agents: ["agt_z"] }), { action: "promote", reasons: ["other_agents"] });
});

test("every reason is named, not just the first", () => {
  assert.deepEqual(v({ messages: 9, openBlocks: 1, linked: true }), { action: "promote", reasons: ["long", "open_block", "linked"] });
});

test("when the engine could not be asked a foldable chain waits, and a chain that promotes anyway does not need it", () => {
  assert.deepEqual(v({ openWaits: undefined }), { action: "later", why: "engine_unknown" });
  assert.deepEqual(v({ openTurns: undefined }), { action: "later", why: "engine_unknown" });
  assert.deepEqual(v({ openTurns: undefined, messages: 5 }), { action: "promote", reasons: ["long"] });
});
