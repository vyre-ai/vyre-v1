import test from "node:test";
import assert from "node:assert/strict";
import { harness, reasonOf } from "../fixtures/db.ts";
import { alice, bot, finance, owner } from "../fixtures/seed.ts";
import { SET_ASIDE } from "../../../lib/set-aside.ts";

const mine = { id: owner.id, kind: "person" as const };
const agent = { id: bot.id, kind: "agent" as const, actingFor: owner.id };

test("a person sets an ask aside: it leaves the count, never wakes by the clock, and only a person brings it back", async () => {
  const h = harness({ authorize: () => true });
  const made = await h.call("tasks.create", { kind: "approve", title: "Send the offer", assigned: { kind: "person", id: owner.id }, idempotencyKey: "a" }, { id: alice.id, kind: "person" } as never);
  const taskId = made.task.id as string;
  const count = async (): Promise<number> => ((await h.call("tasks.count_needs_you", {}, mine as never)) as { count: number }).count;
  const snooze = (by: object, more: Record<string, unknown>) => h.call("tasks.snooze", { taskId, ...more }, by as never);
  assert.equal(await count(), 1);
  const wrong = (e: unknown): boolean => reasonOf(e) === "wrong_actor";
  await assert.rejects(snooze(agent, { aside: true }));
  const set = await snooze(mine, { aside: true });
  assert.equal(set.task.setAside, true);
  assert.equal(set.task.snoozedUntil, SET_ASIDE);
  assert.deepEqual(h.events.map((e) => [e.name, (e.payload as { aside?: boolean }).aside]), [["task.snoozed", true]]);
  assert.equal(await count(), 0);
  await assert.rejects(snooze(agent, { until: null }), wrong);
  h.advance(400 * 86_400_000);
  assert.equal(await count(), 0);
  const back = await snooze(mine, { until: null });
  assert.equal(back.task.setAside, undefined);
  assert.equal(await count(), 1);
  await assert.rejects(snooze(mine, {}), (e) => reasonOf(e) === "no_time");
});

test("an ask that several people may answer is not set aside by one of them, and no agent hides one with that date", async () => {
  const h = harness({ authorize: () => true });
  const by = { id: alice.id, kind: "person" } as never;
  const shared = await h.call("tasks.create", { kind: "approve", title: "Pay the bill", assigned: finance, idempotencyKey: "b" }, by);
  const own = await h.call("tasks.create", { kind: "approve", title: "Send the offer", assigned: { kind: "person", id: owner.id }, idempotencyKey: "c" }, by);
  await assert.rejects(h.call("tasks.snooze", { taskId: shared.task.id, aside: true }, mine as never), (e) => reasonOf(e) === "shared_ask");
  await assert.rejects(h.call("tasks.snooze", { taskId: shared.task.id, until: SET_ASIDE }, mine as never), (e) => reasonOf(e) === "shared_ask");
  const theirs = async (): Promise<number> => ((await h.call("tasks.count_needs_you", {}, by)) as { count: number }).count;
  const before = await theirs();
  await h.call("tasks.snooze", { taskId: shared.task.id, until: SET_ASIDE - 86_400_000 }, mine as never);
  assert.equal(await theirs(), before, "a far Later by one holder leaves it with the others");
  const agents = await h.call("tasks.create", { kind: "approve", title: "Check the sum", assigned: { kind: "agent", id: bot.id }, idempotencyKey: "d" }, by);
  await assert.rejects(h.call("tasks.snooze", { taskId: agents.task.id, until: SET_ASIDE }, agent as never), (e) => reasonOf(e) === "wrong_actor");
});

test("an agent does not set aside even its own work: setting aside is a person own press", async () => {
  const h = harness({ authorize: () => true });
  const made = await h.call("tasks.create", { kind: "work", title: "Tidy the list", assigned: { kind: "agent", id: bot.id }, idempotencyKey: "e" }, { id: alice.id, kind: "person" } as never);
  const taskId = made.task.id as string;
  for (const more of [{ aside: true }, { until: SET_ASIDE }])
    await assert.rejects(h.call("tasks.snooze", { taskId, ...more }, { id: bot.id, kind: "agent" } as never), (e) => reasonOf(e) === "wrong_actor", JSON.stringify(more));
});
