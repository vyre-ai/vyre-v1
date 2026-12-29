// The line under a chat tells the truth (Ivan, 28 Dec 2026: "Cy is working, 4 h 1 min, 3433.8k tokens" while Cy waited for him to sign in): waiting says so and for what, only working time counts, and the number is this answer.
import test from "node:test";
import assert from "node:assert/strict";
import { A, B, question, world, T } from "../fixtures/work-world.ts";
import { NOW } from "../fixtures/harness.ts";
import { noteUse, waitsFor } from "../handlers/work-clock.ts";

const MIN = 60_000;
const signin = (state: string, more: object = {}) => question(state, { prompt: "Sign in to Harbor", card: { kind: "signin", surface: "browser", site: "harbor.com" }, ...more });
type W = ReturnType<typeof world>;
const info = (w: W, turnId: string, i: object): void => void w.h.db.run("INSERT INTO engine_turn_info (turn_id, thread_id, info, updated_at) VALUES (?, ?, ?, ?)", turnId, T, JSON.stringify({ tools: [], switches: [], ...i }), NOW);
const rowOf = async (w: W, agent = A) => (await w.view()).rows.find((r) => r.agentId === agent)!;

test("a sign-in card that is open means the agent waits for you, also while its turn still runs", async () => {
  const w = world();
  w.typed("Fetch the contracts", NOW - 241 * MIN, [A]);
  w.turn(A, NOW - 241 * MIN, undefined, "running");
  w.post(A, "", NOW - 240 * MIN, [signin("waiting")]);
  const r = await rowOf(w);
  assert.equal(r.state, "needs_you");
  assert.deepEqual(r.waitsFor, { kind: "signin", site: "harbor.com" });
  assert.equal(r.answer?.workedMs, MIN, "the clock stands still from the card on");
});

test("an open question and an approval say what they are", async () => {
  const w = world();
  w.typed("Go", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, undefined, "running");
  w.post(A, "", NOW - 5000, [question("waiting")]);
  assert.deepEqual((await rowOf(w)).waitsFor, { kind: "answer" });
});

test("a command that is only offered to run stops nobody", async () => {
  const w = world();
  w.typed("Go", NOW - 9000, [A]);
  w.turn(A, NOW - 8900, undefined, "running");
  w.post(A, "", NOW - 5000, [question("waiting", { card: { kind: "terminal", command: "ls" } })]);
  const r = await rowOf(w);
  assert.equal(r.state, "working");
  assert.equal(r.waitsFor, undefined);
});

test("one agent that waits does not hide that another works", async () => {
  const w = world();
  w.typed("Go", NOW - 9000, [A, B]);
  w.turn(A, NOW - 8900, undefined, "running");
  w.post(B, "", NOW - 5000, [signin("waiting")]);
  assert.equal((await rowOf(w)).state, "working");
});

test("after the answer the wait stays out of the time, for a turn that went on and for one that stopped on the card", async () => {
  const on = world();
  on.typed("Go", NOW - 100 * MIN, [A]);
  on.turn(A, NOW - 100 * MIN, undefined, "running");
  on.post(A, "", NOW - 98 * MIN, [signin("answered", { answeredAt: NOW - 3 * MIN })]);
  const r = await rowOf(on);
  assert.equal(r.state, "working");
  assert.equal(r.answer?.workedMs, 5 * MIN);

  const w = world();
  w.typed("Go", NOW - 100 * MIN, [A]);
  const first = w.turn(A, NOW - 100 * MIN, NOW - 3 * MIN, "completed");
  info(w, first, { parkedAt: NOW - 98 * MIN });
  w.row(A, NOW - 3 * MIN);
  w.turn(A, NOW - 3 * MIN, undefined, "running");
  assert.equal((await rowOf(w)).answer?.workedMs, 5 * MIN);
});

test("the time and the number begin again with your next message", async () => {
  const w = world();
  w.typed("First", NOW - 200 * MIN, [A]);
  w.turn(A, NOW - 200 * MIN, NOW - 9 * MIN, "completed");
  w.typed("Then this", NOW - 10 * MIN, [A]);
  w.turn(A, NOW - 9 * MIN, undefined, "running");
  const r = await rowOf(w);
  assert.equal(r.answer?.workedMs, 9 * MIN);
  assert.equal(r.answer?.tokensOut, undefined, "nothing measured yet is no number, not a zero");
});

test("the running answer is counted as it is written; what came from the cache stands apart, and a cost waits for the end", async () => {
  const w = world();
  w.typed("Go", NOW - 9000, [A]);
  const id = w.turn(A, NOW - 8900, undefined, "running");
  noteUse(w.h.db, id, { tokensIn: 900_000, tokensOut: 1200, cachedIn: 880_000 });
  const a = (await rowOf(w)).answer!;
  assert.deepEqual([a.tokensOut, a.tokensIn, a.cachedIn, a.costMicros], [1200, 900_000, 880_000, undefined]);
});

test("what ended is counted from its record, and only the person who pays sees the cost", async () => {
  const w = world();
  w.typed("Go", NOW - 9000, [A]);
  const id = w.turn(A, NOW - 8900, NOW - 1000, "completed", { cost: 4200 });
  info(w, id, { cacheReadTokens: 700 });
  const a = (await rowOf(w)).answer!;
  assert.deepEqual([a.workedMs, a.tokensOut, a.tokensIn, a.cachedIn, a.costMicros], [7900, 100, 1000, 700, 4200]);

  const other = world();
  other.typed("Go", NOW - 9000, [A]);
  other.turn(A, NOW - 8900, NOW - 1000, "completed", { cost: 4200, asker: "usr_somebody" });
  assert.equal((await rowOf(other)).answer?.costMicros, undefined);
});

test("a request that failed and was tried again counts the time of both tries", async () => {
  const w = world();
  const id = w.typed("Go", NOW - 20 * MIN, [A]);
  w.turn(A, NOW - 20 * MIN, NOW - 15 * MIN, "failed");
  w.row(A, NOW - 3 * MIN, { messageId: id });
  w.turn(A, NOW - 3 * MIN, undefined, "running");
  assert.equal((await rowOf(w)).answer?.workedMs, 8 * MIN);
});

test("two turns at the same moment are one stretch of time", async () => {
  const w = world();
  w.typed("Go", NOW - 10 * MIN, [A]);
  w.turn(A, NOW - 10 * MIN, NOW - 4 * MIN, "completed");
  w.row(A, NOW - 7 * MIN);
  w.turn(A, NOW - 7 * MIN, NOW - 2 * MIN, "completed");
  assert.equal((await rowOf(w)).answer?.workedMs, 8 * MIN);
});

test("an agent that stopped on a card still shows what it wrote before it", async () => {
  const w = world();
  w.typed("Go", NOW - 10 * MIN, [A]);
  const id = w.turn(A, NOW - 10 * MIN, undefined, "waiting");
  info(w, id, { parkedAt: NOW - 8 * MIN });
  w.post(A, "", NOW - 8 * MIN, [signin("waiting")]);
  const r = await rowOf(w);
  assert.equal(r.state, "needs_you");
  assert.deepEqual([r.answer?.workedMs, r.answer?.tokensIn, r.answer?.tokensOut], [2 * MIN, 1000, 100]);
});

test("a step that waits for a yes says approval, and an open question goes before it", () => {
  assert.deepEqual(waitsFor([], true), { kind: "approval" });
  assert.deepEqual(waitsFor([], false), { kind: "answer" });
  assert.deepEqual(waitsFor([{ blockId: "blk_q", from: NOW } as Parameters<typeof waitsFor>[0][number]], true), { kind: "answer" });
});
