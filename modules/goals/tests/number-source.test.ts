// A goal that follows a shared number: the owner agreed to one meaning of it, and a meaning somebody else changes is not read until the owner agrees again.
import test from "node:test";
import assert from "node:assert/strict";
import { HOUR, OWNER, labGoal, owner, world } from "../fixtures/world.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const goal = (): Any => {
  const g = labGoal({}) as Any;
  return { ...g, finish: { ...g.finish, target: 1000, source: { kind: "number", number: "Booked call" } } };
};
const numbers = () => {
  const now: Any = { version: 1, value: 5 };
  return { now, w: world({ fakes: { "numbers.value": () => ({ known: true, value: now.value, version: now.version }) } }) };
};

test("the goal reads the shared number as its owner", async () => {
  const { w } = numbers();
  const made = (await w.call("goals.create", goal())).goal;
  assert.equal(made.progress.value, 5);
  assert.deepEqual([...new Set(w.state.calls.filter((c: Any) => c.cap === "numbers.value").map((c: Any) => c.by))], [OWNER]);
});

test("a changed meaning is not read until the owner saves the finish line", async () => {
  const { w, now } = numbers();
  const made = (await w.call("goals.create", goal())).goal;
  Object.assign(now, { version: 2, value: 999 });
  w.tick(HOUR);
  await w.sweep();
  const read = async () => (await w.call("goals.progress", { goalId: made.id }, owner)).progress;
  assert.equal((await read()).value, 5);
  assert.match((await read()).error, /saves the finish line/);
  await w.call("goals.update", { goalId: made.id, finish: goal().finish }, owner);
  w.tick(HOUR);
  await w.sweep();
  assert.equal((await read()).value, 999);
});
