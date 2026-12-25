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
