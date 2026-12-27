// Work held by an agent that stopped: the chat's lead hears it first, a person only if it still does not move (DESIGN-AGENTS-2.0 part 5).
import test from "node:test";
import assert from "node:assert/strict";
import { MIN, OWNER, scene, task } from "./baton-scene.ts";
import { batonRow, onTurnEnded, saveBaton } from "../handlers/task-baton.ts";

const told = (s: ReturnType<typeof scene>) => s.sent.filter((c) => c.cap === "chat.waiting_line");
const people = (s: ReturnType<typeof scene>) => s.sent.filter((c) => c.cap === "tasks.create");

test("a stopped agent is told to the chat's lead first, and to a person only after another wait", async () => {
  const s = scene(task(), { leads: true });
  await s.wake();
  await s.settle();
  s.h.advance(31 * MIN);
  assert.deepEqual(await s.sweep(), []);
  assert.equal(told(s).length, 1);
  assert.equal(told(s)[0]!.input.stopped, true);
  assert.equal(told(s)[0]!.input.personId, OWNER);
  assert.equal(people(s).length, 0, "no person yet");
  s.h.advance(29 * MIN);
  assert.deepEqual(await s.sweep(), [], "the lead still has time");
  s.h.advance(2 * MIN);
  assert.deepEqual(await s.sweep(), ["tsk_t1"]);
  assert.equal(people(s).length, 1);
  // the words carry no count of minutes, which is wrong by the time somebody reads them: the card says when, from the note
  assert.doesNotMatch(String(people(s)[0]!.input.summary), /\d+ minutes/);
  assert.deepEqual(people(s)[0]!.input.notes, { thread: "thr_t1", "baton.stopped_at": String(s.h.ctx.now() - 62 * MIN) });
  s.h.advance(60 * MIN);
  await s.sweep();
  assert.equal(told(s).length, 1, "the lead is told once");
  assert.equal(people(s).length, 1, "the person is told once");
});

test("with no other agent leading the chat the person hears at once", async () => {
  const s = scene(task(), { leads: false });
  await s.wake();
  await s.settle();
  s.h.advance(31 * MIN);
  assert.deepEqual(await s.sweep(), ["tsk_t1"]);
});

test("a lead that can not be told does not swallow it: the person hears", async () => {
  const s = scene(task(), { leads: "throws" });
  await s.wake();
  await s.settle();
  s.h.advance(31 * MIN);
  assert.deepEqual(await s.sweep(), ["tsk_t1"]);
});

test("a step that names who to escalate to goes there directly", async () => {
  const s = scene(task({ workingNotes: { "baton.escalate_to": JSON.stringify({ kind: "person", id: "usr_boss" }) } }), { leads: true });
  await s.wake();
  await s.settle();
  s.h.advance(31 * MIN);
  assert.deepEqual(await s.sweep(), ["tsk_t1"]);
  assert.equal(told(s).length, 0);
});

for (const code of ["engine.no_account", "engine.license"])
  test("only a person can repair it, so the person hears first: " + code, async () => {
    const s = scene(task(), { leads: true });
    await s.wake();
    await s.settle();
    await onTurnEnded(s.h.ctx, s.host, s.engine, { type: "turn.failed", code, threadId: "thr_t1", agentId: "agt_doer" });
    s.h.advance(31 * MIN);
    await s.sweep();
    assert.deepEqual({ person: people(s).length, lead: told(s).length }, { person: 1, lead: 0 });
  });

test("work that moved on while the lead was told keeps its new row", async () => {
  const s = scene(task(), { leads: true });
  await s.wake();
  await s.settle();
  s.h.advance(31 * MIN);
  const call = s.host.call;
  s.host.call = async (cap: string, input: unknown, as?: string) => {
    const r = await call(cap, input, as);
    if (cap === "chat.waiting_line")
      saveBaton(s.h.ctx.db, { ...batonRow(s.h.ctx.db, "tsk_t1")!, sig: "moved-on", woken: ["agt_b"] });
    return r;
  };
  await s.sweep();
  const row = batonRow(s.h.ctx.db, "tsk_t1")!;
  assert.deepEqual([row.sig, row.leadToldAt], ["moved-on", undefined]);
});

test("an agent the lead started again gets a new wait", async () => {
  const s = scene(task(), { leads: true });
  await s.wake();
  await s.settle();
  s.h.advance(31 * MIN);
  await s.sweep();
  assert.equal(told(s).length, 1);
  s.h.advance(28 * MIN);
  await onTurnEnded(s.h.ctx, s.host, s.engine, { type: "turn.completed", threadId: "thr_t1", agentId: "agt_doer" });
  s.h.advance(3 * MIN);
  await s.sweep();
  assert.equal(people(s).length, 0);
});

test("an agent that is started again and again reaches a person after a day at the latest", async () => {
  const s = scene(task(), { leads: true });
  await s.wake();
  await s.settle();
  s.h.advance(31 * MIN);
  await s.sweep();
  for (let i = 0; i < 60 && people(s).length === 0; i++) {
    s.h.advance(25 * MIN);
    await onTurnEnded(s.h.ctx, s.host, s.engine, { type: "turn.completed", threadId: "thr_t1", agentId: "agt_doer" });
    await s.sweep();
  }
  assert.equal(people(s).length, 1);
  assert.equal(told(s).length, 1, "the lead is told once");
});

const fromChat = () => task({ workingNotes: { "thread.origin": "thr_room" } });

test("the lead is told in the chat the task came from, and the line names the task", async () => {
  const s = scene(fromChat(), { leads: true });
  await s.wake();
  await s.settle();
  s.h.advance(31 * MIN);
  await s.sweep();
  assert.equal(told(s)[0]!.input.threadId, "thr_room");
  assert.match(String(told(s)[0]!.input.name), /working on "Draft the letter"/);
  assert.equal(people(s).length, 0);
});

test("a second stop on the same task is told again, not swallowed as a repeat", async () => {
  const s = scene(task(), { leads: true });
  const stopAndSweep = async () => {
    await s.wake();
    await s.settle();
    s.h.advance(31 * MIN);
    await s.sweep();
    s.h.advance(61 * MIN);
    await s.sweep();
  };
  await stopAndSweep();
  const row = batonRow(s.h.ctx.db, "tsk_t1")!;
  s.h.advance(MIN);
  // the person answered and the agent is woken again for the same work: the row starts over
  saveBaton(s.h.ctx.db, { taskId: row.taskId, sig: "", woken: [], answered: row.answered, wokeAt: s.h.clock.t });
  await stopAndSweep();
  assert.equal(people(s).length, 2, "a person hears of the second stop too");
  assert.notEqual(people(s)[0]!.input.idempotencyKey, people(s)[1]!.input.idempotencyKey);
  assert.notEqual(told(s)[0]!.input.key, told(s).at(-1)!.input.key);
});

for (const reason of ["closing", "paused"])
  test(`a turn cut because of ${reason} is not a person Stop: the watch stays on`, async () => {
    const s = scene(task(), { leads: false });
    await s.wake();
    await s.settle();
    await onTurnEnded(s.h.ctx, s.host, s.engine, { type: "turn.cancelled", reason, threadId: "thr_t1", agentId: "agt_doer" });
    s.h.advance(31 * MIN);
    assert.deepEqual(await s.sweep(), ["tsk_t1"]);
  });

test("a person Stop ends the watch", async () => {
  const s = scene(task(), { leads: false });
  await s.wake();
  await s.settle();
  await onTurnEnded(s.h.ctx, s.host, s.engine, { type: "turn.cancelled", threadId: "thr_t1", agentId: "agt_doer" });
  s.h.advance(31 * MIN);
  assert.deepEqual(await s.sweep(), []);
});
