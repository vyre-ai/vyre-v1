// Every place where only the owner's own press counts: a colleague, an agent for the owner, and a call the server or an outside agent makes in the owner's name.
import test from "node:test";
import assert from "node:assert/strict";
import { ALINA, LEAD, OWNER, labGoal, world } from "../fixtures/world.ts";
import type { Caller } from "../fixtures/world.ts";

const reason = (e: unknown): string => String((e as { error?: { details?: { reason?: string } } }).error?.details?.reason);
const granted = (g: { permissions: { granted: boolean }[] }): boolean[] => g.permissions.map((p) => p.granted);
const inHerName = ["automation", "engine", "schedule", "host", "mcp"].map((origin): [string, Caller] => [`her name by ${origin}`, { id: OWNER, kind: "person", origin }]);
const others: [string, Caller][] = [
  ["a colleague who helps", { id: ALINA, kind: "person", origin: "user" }],
  ["the lead agent for her", { id: LEAD, kind: "agent", actingFor: OWNER, origin: "user" }],
  ["her, on somebody's behalf", { id: OWNER, kind: "person", origin: "user", actingFor: ALINA }],
];
const number = labGoal({ finish: { kind: "number", line: "300", target: 300, unit: "people", source: { kind: "manual" } } });
const list = labGoal({ finish: { kind: "checklist", line: "Sent", items: [{ id: "a", text: "Mail sent" }] } });

for (const [what, who] of [...inHerName, ...others]) {
  test(`${what} does not set the number`, async () => {
    const w = world({ count: 10 });
    const { goal } = await w.call("goals.create", number);
    await assert.rejects(w.call("goals.number.set", { goalId: goal.id, value: 299 }, who), (e) => reason(e) === "owner_press_only");
  });
  test(`${what} does not tick a condition`, async () => {
    const w = world({ count: 10 });
    const { goal } = await w.call("goals.create", list);
    await assert.rejects(w.call("goals.checklist.tick", { goalId: goal.id, itemId: "a", done: true }, who), (e) => reason(e) === "owner_press_only");
  });
}
for (const [what, who] of inHerName) {
  test(`${what} creates and starts without a permission`, async () => {
    const w = world({ count: 10 });
    const { goal } = await w.call("goals.create", labGoal(), who);
    assert.deepEqual(granted(goal), [false]);
  });
  test(`${what} starts a draft without a permission`, async () => {
    const w = world({ count: 10 });
    const { goal } = await w.call("goals.create", labGoal({ start: false }));
    const r = await w.call("goals.confirm", { goalId: goal.id }, who);
    assert.deepEqual(granted(r.goal ?? r), [false]);
  });
}
test("her own press does all of it", async () => {
  const w = world({ count: 10 });
  const a = (await w.call("goals.create", labGoal({ start: false }))).goal;
  const r = await w.call("goals.confirm", { goalId: a.id });
  assert.deepEqual(granted(r.goal ?? r), [true]);
  const n = (await w.call("goals.create", { ...number, idempotencyKey: "k2" })).goal;
  await w.call("goals.number.set", { goalId: n.id, value: 20 });
  const c = (await w.call("goals.create", { ...list, idempotencyKey: "k3" })).goal;
  await w.call("goals.checklist.tick", { goalId: c.id, itemId: "a", done: true });
});
