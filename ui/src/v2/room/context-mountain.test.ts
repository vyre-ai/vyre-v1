// A tidied chat says how often and how much, with a row per tidy-up.
import test from "node:test";
import assert from "node:assert/strict";
import { contextCard, contextMapFrom } from "./context-mountain.ts";

const map = contextMapFrom({
  messages: [1, 2, 3, 4],
  parts: [{ id: "talk", name: "Messages", series: [20000, 1000, 30000, 1000] }],
  folds: [{ at: 1, words: "At message 2 Vyre folded the older messages.", folded: 19000 }, { at: 3, words: "At message 4 Vyre folded the older messages.", folded: 29000 }],
  tidied: 2,
  total: 49000,
})!;

test("two tidy-ups are counted, said in pages, and each opens", () => {
  assert.equal(map.tidied, 2);
  const closed = JSON.stringify(contextCard("Mira", map));
  assert.match(closed, /Tidied twice, about \d+ pages folded\./);
  assert.match(closed, /At message 2/);
  assert.match(closed, /At message 4/);
  assert.doesNotMatch(closed, /cx-said/);
  assert.match(JSON.stringify(contextCard("Mira", map, { fold: 1 })), /At message 4 Vyre folded/);
});

test("a chat that was never tidied says nothing about it", () => {
  const quiet = contextMapFrom({ messages: [1, 2], parts: [{ id: "talk", name: "Messages", series: [2000, 3000] }] })!;
  assert.doesNotMatch(JSON.stringify(contextCard("Mira", quiet)), /Tidied/);
});
