// goals.number.set with a past time: a person who owns or manages the goal enters one reading of its history, marked entered, in order, without touching the current number.
import test from "node:test";
import assert from "node:assert/strict";
import { ALINA, DAY, HOUR, OWNER, STRANGER, T0, labGoal, lead, owner, world } from "../fixtures/world.ts";
import type { Caller } from "../fixtures/world.ts";

const alina: Caller = { id: ALINA, kind: "person", origin: "user" };
const stranger: Caller = { id: STRANGER, kind: "person", origin: "user" };

async function started() {
  const w = world({ count: 120 });
  const { goal } = await w.call("goals.create", labGoal());
  w.tick(3 * DAY);
  return { w, goal };
}
const trendOf = async (w: Awaited<ReturnType<typeof started>>["w"], id: string) =>
  ((await w.call("goals.list", { scope: "mine" }, owner)).goals as Array<Record<string, any>>).find((g) => g.id === id)!.trend as Array<{ at: number; value: number; entered?: { kind: string; id: string } }>; // eslint-disable-line @typescript-eslint/no-explicit-any // standard-ok: test reads a loose answer

test("the owner enters past readings; they are marked entered with who, and the trend stays ordered by time", async () => {
  const { w, goal } = await started();
  await w.call("goals.number.set", { goalId: goal.id, value: 60, at: T0 + 2 * DAY }, owner);
  await w.call("goals.number.set", { goalId: goal.id, value: 20, at: T0 + 1 * DAY }, owner);
  await w.call("goals.number.set", { goalId: goal.id, value: 95, at: T0 + 2 * DAY + 5 * HOUR }, owner);
  const trend = await trendOf(w, goal.id);
  const entered = trend.filter((r) => r.entered);
  assert.deepEqual(entered.map((r) => r.value), [20, 60, 95], "entered in any order, read in time order");
  assert.ok(entered.every((r) => r.entered!.kind === "person" && r.entered!.id === OWNER));
  assert.ok(trend.every((r, i) => i === 0 || r.at >= trend[i - 1]!.at));
  const got = await w.call("goals.get", { goalId: goal.id }, owner);
  assert.equal(got.goal.progress.value, 120, "the current number is the source's, not the history");
  assert.ok(got.readings.some((r: { entered?: unknown }) => r.entered));
});

test("a reading taken from the source is not marked entered", async () => {
  const { w, goal } = await started();
  await w.call("goals.progress", { goalId: goal.id, refresh: true }, owner);
  assert.ok((await trendOf(w, goal.id)).every((r) => r.entered === undefined));
});

test("an agent may not enter a past number, nor may a person who only helps", async () => {
  const { w, goal } = await started();
  await assert.rejects(w.call("goals.number.set", { goalId: goal.id, value: 5, at: T0 + DAY }, lead), /owns or manages/);
  await assert.rejects(w.call("goals.number.set", { goalId: goal.id, value: 5, at: T0 + DAY }, alina), /owns or manages/);
  await assert.rejects(w.call("goals.number.set", { goalId: goal.id, value: 5, at: T0 + DAY }, stranger), /does not exist/);
  assert.equal((await trendOf(w, goal.id)).filter((r) => r.entered).length, 0);
});

test("the time must be in the past and within two years; it may predate the goal", async () => {
  const { w, goal } = await started();
  const now = T0 + 3 * DAY;
  await assert.rejects(w.call("goals.number.set", { goalId: goal.id, value: 5, at: now + HOUR }, owner), /in the past/);
  await assert.rejects(w.call("goals.number.set", { goalId: goal.id, value: 5, at: now }, owner), /in the past/);
  await assert.rejects(w.call("goals.number.set", { goalId: goal.id, value: 5, at: now - 731 * DAY }, owner), /last two years/);
  await w.call("goals.number.set", { goalId: goal.id, value: 5, at: T0 - 30 * DAY }, owner);
  await w.call("goals.number.set", { goalId: goal.id, value: 6, at: now - 729 * DAY }, owner);
  const trend = await trendOf(w, goal.id);
  assert.deepEqual(trend.filter((r) => r.entered).map((r) => r.value), [6, 5], "history from before the goal began is kept, in time order");
  assert.ok(trend.every((r, i) => i === 0 || r.at >= trend[i - 1]!.at));
});

test("a goal with no number has no readings to enter", async () => {
  const w = world({ count: 120 });
  const { goal } = await w.call("goals.create", labGoal({ finish: { kind: "owner", line: "Lab 8 is full" } }));
  w.tick(DAY);
  await assert.rejects(w.call("goals.number.set", { goalId: goal.id, value: 5, at: T0 + HOUR }, owner), /goal with a number/);
});

test("a person starting their own goal may give it a past start, so its history can be entered; an agent may not", async () => {
  const w = world({ count: 120 });
  const began = T0 - 10 * DAY;
  w.at(T0);
  const { goal } = await w.call("goals.create", labGoal({ startedAt: began }), owner);
  assert.equal(goal.createdAt, began);
  await w.call("goals.number.set", { goalId: goal.id, value: 10, at: T0 - 8 * DAY }, owner);
  await w.call("goals.number.set", { goalId: goal.id, value: 40, at: T0 - 3 * DAY }, owner);
  assert.deepEqual((await trendOf(w, goal.id)).filter((r) => r.entered).map((r) => r.value), [10, 40]);
  await assert.rejects(w.call("goals.create", labGoal({ startedAt: began, idempotencyKey: "k2" }), lead), /past start/);
  await assert.rejects(w.call("goals.create", labGoal({ startedAt: T0 + HOUR, idempotencyKey: "k3" }), owner), /in the past/);
});
