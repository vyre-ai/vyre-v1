// "Remind me at 9": the person who asked is told at that time, once, and nobody is told it is set when it is not.
import test from "node:test";
import assert from "node:assert/strict";
import { harness, reasonOf } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { DAY, alice, bob, bot, newTask } from "../fixtures/seed.ts";

const me = { id: alice.id };
const svc = { id: "svc_host", kind: "service" as const };
const agent = { id: bot.id, kind: "agent" as const, actingFor: alice.id };
const HOUR = 3_600_000;
const why = async (p: Promise<unknown>): Promise<unknown> => p.then(() => "it was accepted", reasonOf);

const due = async (h: Harness): Promise<Record<string, unknown>[]> => {
  await h.call("tasks.clock", {}, svc);
  return h.events.filter((e) => e.name === "task.due").map((e) => e.payload as Record<string, unknown>);
};

test("an agent sets a reminder for the person it is talking to, and it is said at that time, once", async () => {
  const h = harness();
  const at = h.now() + 2 * HOUR;
  await h.call("tasks.create", newTask({ title: "Call Lee", due: at, remind: true }), agent);
  assert.deepEqual(await due(h), [], "nothing before the time");
  h.advance(2 * HOUR);
  const said = await due(h);
  assert.equal(said.length, 1);
  assert.equal(said[0]!["at"], "time");
  assert.equal(said[0]!["remind"], true);
  h.advance(HOUR);
  assert.deepEqual(await due(h), [], "said once");
});

test("a reminder for tomorrow does not ring when tomorrow begins, only at its time", async () => {
  const h = harness();
  await h.call("tasks.create", newTask({ due: h.now() + DAY + HOUR, remind: true }), me);
  h.advance(DAY);
  assert.deepEqual(await due(h), []);
  h.advance(HOUR);
  assert.equal((await due(h)).length, 1);
});

test("an ordinary task with a time is not a reminder", async () => {
  const h = harness();
  await h.call("tasks.create", newTask({ due: h.now() + HOUR }), me);
  h.advance(HOUR);
  const said = await due(h);
  assert.equal(said.length, 1);
  assert.equal(said[0]!["remind"], undefined);
});

test("a time that has passed, or none, is refused: nobody is told it is set", async () => {
  const h = harness();
  assert.equal(await why(h.call("tasks.create", newTask({ due: h.now() - HOUR, remind: true }), me)), "remind_time_passed");
  assert.equal(await why(h.call("tasks.create", newTask({ remind: true }), me)), "remind_time_passed");
});

test("nobody rings somebody else's phone with a reminder, a person or an agent", async () => {
  const h = harness();
  const at = h.now() + HOUR;
  assert.equal(await why(h.call("tasks.create", newTask({ assigned: bob, due: at, remind: true }), me)), "remind_self_only");
  assert.equal(await why(h.call("tasks.create", newTask({ assigned: bob, due: at, remind: true }), agent)), "remind_self_only");
  assert.equal(await why(h.call("tasks.create", newTask({ assigned: bot, due: at, remind: true }), agent)), "remind_self_only");
});

test("a reminder rings however many other tasks are due around then", async () => {
  const h = harness();
  const at = h.now() + HOUR;
  await h.call("tasks.create", newTask({ title: "Call Lee", due: at, remind: true }), me);
  for (let i = 0; i < 210; i++) {
    h.advance(1);
    await h.call("tasks.create", newTask({ title: `Other ${i}`, due: at + HOUR }), me);
  }
  h.advance(HOUR);
  assert.deepEqual((await due(h)).map((p) => p["title"]), ["Call Lee"]);
});

test("more due at once than one minute says are all said, in the minutes after", async () => {
  const h = harness();
  const at = h.now() + HOUR;
  for (let i = 0; i < 450; i++) await h.call("tasks.create", newTask({ title: `Due ${i}`, due: at }), me);
  h.advance(HOUR);
  let said = 0;
  for (let minute = 0; minute < 3; minute++) said += (await due(h)).length;
  assert.equal(said, 450);
});

test("a step that sat too long is reminded even when many newer ones were told already", async () => {
  const h = harness();
  for (let i = 0; i < 230; i++) {
    const made = await h.call("tasks.create", newTask({ title: `Quiet ${i}`, assigned: bot }), me);
    await h.call("tasks.transition", { taskId: (made as { task: { id: string } }).task.id, to: "doing" }, { id: bot.id, kind: "agent" });
  }
  h.advance(2 * DAY);
  let told = 0;
  for (let minute = 0; minute < 3; minute++) {
    await h.call("tasks.clock", {}, svc);
    told += h.events.filter((e) => e.name === "task.nudged").length;
  }
  assert.equal(told, 230);
});

test("'in 5 minutes' is said as minutes and Vyre does the sum, also when the caller's own sum is stale", async () => {
  const h = harness();
  const stale = h.now() - 60_000;
  await h.call("tasks.create", newTask({ title: "Water the plants", due: stale, dueInMinutes: 5, remind: true }), agent);
  h.advance(4 * 60_000);
  assert.deepEqual(await due(h), []);
  h.advance(60_000);
  assert.equal((await due(h)).length, 1);
});
