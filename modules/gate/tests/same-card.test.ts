// An agent that asks for the same message again gets the card that already waits, and only then.
import assert from "node:assert/strict";
import test from "node:test";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, as, bot, parkInput } from "../fixtures/seed.ts";

let n = 0;
const ask = (h: Harness, over: Record<string, unknown> = {}, words: Record<string, unknown> = {}): Promise<{ holdId: string; taskId: string }> => {
  n += 1;
  return h.call(
    "gate.park",
    parkInput({
      capName: "chat.message_person",
      act: "send",
      input: { to: "per_noah", body: "The lights are on", idempotencyKey: `try-${n}`, ...words },
      decisionId: `dec_same_${n}`,
      payloadHash: `ph_same_${n}`,
      principal: bot,
      actingFor: alice.id,
      runId: undefined,
      threadId: "thr_1",
      ...over,
    }),
    as(bot),
  );
};
const cards = (h: Harness): number => h.callsTo("tasks.create").length;

test("the same message asked again is the card that already waits, whatever key the agent gave it", async () => {
  const h = harness();
  const first = await ask(h);
  const again = await ask(h);
  assert.equal(again.holdId, first.holdId);
  assert.equal(again.taskId, first.taskId);
  assert.equal(cards(h), 1);
});

for (const [what, over, words] of [
  ["other words", {}, { body: "The lights are off" }],
  ["another person to tell", {}, { to: "per_ben" }],
  ["another time to send it", {}, { timing: "at", at: 1_900_000_000_000 }],
  ["another chat", { threadId: "thr_2" }, {}],
  ["another person it works for", { actingFor: "per_carol" }, {}],
  ["a Run that waits for its own answer", { runId: "run_1" }, {}],
  ["a warning on the new card that the waiting one does not have", { closedWords: true }, {}],
  ["facts from memory on the new card", { closedWords: true, closedFacts: ["The price is 12"] }, {}],
  ["a note that something changed on the new card", { changed: true }, {}],
] as [string, Record<string, unknown>, Record<string, unknown>][])
  test(`${what}: a card of its own`, async () => {
    const h = harness();
    const first = await ask(h);
    const other = await ask(h, over, words);
    assert.notEqual(other.holdId, first.holdId);
    assert.equal(cards(h), 2);
  });

test("after a no, asking again makes a new card", async () => {
  const h = harness();
  const first = await ask(h);
  await h.call("gate.deny", { holdId: first.holdId, taskId: first.taskId, mode: "drop" }, { id: alice.id, kind: "person" });
  assert.notEqual((await ask(h)).holdId, first.holdId);
  assert.equal(cards(h), 2);
});

test("an ask that comes while the first card is still being made gets that card", async () => {
  const h = harness();
  let n = 0;
  h.callee("tasks.create", async () => {
    for (let turn = 0; turn < 50; turn++) await new Promise((done) => setImmediate(done));
    return { task: { id: `tsk_slow${++n}` } };
  });
  const [a, b] = await Promise.all([ask(h), ask(h)]);
  assert.equal(a.holdId, b.holdId);
  assert.equal(cards(h), 1);
});

for (const [what, over, count] of [
  ["a mail asked twice is one card", { capName: "email.send", act: "send" }, 1],
  ["a post asked twice is one card", { capName: "social.post", act: "post" }, 1],
  ["a delete asked twice is not folded", { capName: "files.delete", act: "delete" }, 2],
] as [string, Record<string, unknown>, number][])
  test(what, async () => {
    const h = harness();
    await ask(h, over);
    await ask(h, over);
    assert.equal(cards(h), count);
  });
