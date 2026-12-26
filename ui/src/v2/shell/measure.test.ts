// The number on a card says what it is, from the goal unit or the sentence the person wrote; nothing is guessed.
import test from "node:test";
import assert from "node:assert/strict";
import { measureOf } from "./measure.ts";

const m = (o: Partial<Parameters<typeof measureOf>[0]>) => measureOf({ value: 52, target: 40, ...o });

test("money, time and percent carry their unit; a count stays plain", () => {
  assert.deepEqual(m({ unit: "$", direction: "up", value: 52, target: 100 }), { num: "$52", of: "of $100" });
  assert.deepEqual(m({ unit: "USD", direction: "up", value: 18420, target: 20000 }), { num: "$18,420", of: "of $20,000" });
  assert.deepEqual(m({ unit: "%", direction: "up", value: 9, target: 15 }), { num: "9%", of: "of 15%" });
  assert.deepEqual(m({ unit: "hours", direction: "up", value: 1.7, target: 2 }), { num: "1 h 42", of: "of 2 h" });
  assert.deepEqual(m({ unit: "minutes", direction: "up", value: 40, target: 60 }), { num: "40 min", of: "of 1 h" });
  assert.deepEqual(m({ unit: "registrations", direction: "up", value: 120, target: 300 }), { num: "120", of: "of 300" });
});

test("when less is better it says where it came from, or what it must get under", () => {
  assert.deepEqual(m({ unit: "$", direction: "down", start: 71 }), { num: "$52", of: "was $71" });
  assert.deepEqual(m({ unit: "$", direction: "down", start: 52 }), { num: "$52", of: "under $40" });
  assert.deepEqual(m({ unit: "$", direction: "down" }), { num: "$52", of: "under $40" });
});

test("a missing unit is read only where the target stands next to it in the person words", () => {
  assert.equal(m({ direction: "down", start: 71, words: "Cost per lead under $40 on Meta" }).num, "$52");
  assert.equal(m({ direction: "up", value: 9, target: 15, words: "15% more trial starts" }).num, "9%");
  assert.equal(m({ direction: "down", value: 1.7, target: 2, words: "Replies in under 2 hours" }).num, "1 h 42");
  assert.equal(m({ direction: "down", words: "40 leads that cost less than $12" }).num, "52");
  assert.equal(m({ direction: "up", value: 3, target: 10, words: "Book 10 demo calls" }).num, "3");
});

test("a number counted down to nothing says how many are left, never \"of 0\"", () => {
  assert.deepEqual(m({ unit: "unpaid invoices", direction: "down", value: 7, target: 0, start: 20 }), { num: "7", of: "left" });
  assert.deepEqual(m({ direction: "down", value: 20, target: 0, start: 20 }), { num: "20", of: "left" });
  assert.deepEqual(m({ value: 7, target: 0 }), { num: "7", of: "left" });
  assert.deepEqual(m({ unit: "$", direction: "down", value: 700, target: 0 }), { num: "$700", of: "left" });
});
