// Quiet hours hold back what rings a person, never the work: who is held, until when, and who is awake.
import test from "node:test";
import assert from "node:assert/strict";
import { ALINA, OWNER, labGoal, world } from "../fixtures/world.ts";
import type { Caller, World } from "../fixtures/world.ts";

const MIN = 60_000;
const server: Caller = { id: "svc_engine", kind: "service", depth: 1 };
const night = Date.UTC(2026, 10, 3, 22, 0); // 03:00 in Karachi
const morning = Date.UTC(2026, 10, 4, 3, 0); // 08:00 in Karachi

async function atNight(messages: Record<string, unknown>[] = []): Promise<{ w: World; goal: { id: string; threadId: string; rootTaskId: string } }> {
  const w = world({ count: 10, fakes: { "chat.messages.list": () => ({ messages }) } });
  const { goal } = await w.call("goals.create", labGoal({ zone: "Asia/Karachi", quiet: { from: "22:00", to: "08:00" } }));
  w.at(night);
  return { w, goal };
}
const until = async (w: World, about: Record<string, unknown>, who: Caller = server, personId = OWNER) =>
  (await w.call("goals.quiet_until", { personId, ...about }, who)).until;
const task = (w: World, over: Record<string, unknown>): string => {
  const { parentTaskId: _, ...one } = [...w.state.tasks.values()][0]!;
  w.state.tasks.set("tsk_ask", { ...one, workingNotes: {}, ...over, id: "tsk_ask" });
  return "tsk_ask";
};

test("at night a goal's chat, its task and a question from either wait for the morning", async () => {
  const { w, goal } = await atNight();
  assert.equal(await until(w, { threadId: goal.threadId }), morning);
  assert.equal(await until(w, { taskId: goal.rootTaskId }), morning);
  assert.equal(await until(w, { taskId: task(w, { workingNotes: { "goal.id": goal.id } }) }), morning);
  assert.equal(await until(w, { taskId: task(w, { workingNotes: { "gate.asked_in": goal.threadId } }) }), morning);
  assert.equal(await until(w, { taskId: task(w, { source: { kind: "chat", id: goal.threadId } }) }), morning);
  assert.equal(await until(w, { taskId: task(w, { parentTaskId: goal.rootTaskId }) }), morning);
});

test("by day, and for what belongs to no goal, nothing waits", async () => {
  const { w, goal } = await atNight();
  assert.equal(await until(w, { taskId: task(w, {}) }), undefined);
  assert.equal(await until(w, { threadId: "thr_other" }), undefined);
  w.at(morning);
  assert.equal(await until(w, { threadId: goal.threadId }), undefined);
});

test("someone who wrote in the goal's chat a few minutes ago is answered at once; the others still sleep", async () => {
  const { w, goal } = await atNight([{ author: { kind: "person", id: OWNER }, createdAt: night - 5 * MIN }]);
  assert.equal(await until(w, { threadId: goal.threadId }), undefined);
  assert.equal(await until(w, { threadId: goal.threadId }, server, ALINA), morning);
  w.at(night + 6 * MIN);
  assert.equal(await until(w, { threadId: goal.threadId }), morning, "eleven minutes later they are asleep");
});

test("a goal started at night answers the person who started it", async () => {
  const w = world({ count: 10 });
  w.at(night);
  const { goal } = await w.call("goals.create", labGoal({ zone: "Asia/Karachi", quiet: { from: "22:00", to: "08:00" } }));
  assert.equal(await until(w, { threadId: goal.threadId }), undefined);
});
