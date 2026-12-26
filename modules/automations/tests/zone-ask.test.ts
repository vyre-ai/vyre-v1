// When a person says where they are for the first time, each of their automations that still runs on UTC is asked about once: Move or Keep. Nothing moves by itself.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { alice, bob, create, engine, goodDefinition } from "../fixtures/seed.ts";
import { consumers } from "../impl.ts";

const at = (cron: string, timezone = "UTC") => goodDefinition({ triggers: [{ key: "schedule", config: { cron, timezone, missed: "skip" } }] });
type H = ReturnType<typeof harness>;
type Asked = { kind: string; title: string; assigned: unknown; actions: { key: string; label: string }[]; idempotencyKey: string };

function rig() {
  const asked: Asked[] = [];
  const carried: Record<string, unknown>[] = [];
  const moves: { taskId: string; to: string }[] = [];
  const h = harness({
    calls: {
      "tasks.create": (input) => (asked.push(input as Asked), { task: { id: `tsk_${asked.length}` } }),
      "tasks.transition": (input) => (moves.push(input as { taskId: string; to: string }), {}),
      "gate.grants.set": (input) => (carried.push(input as Record<string, unknown>), { grants: [] }),
    },
  });
  return { h, asked, carried, moves };
}
const make = async (h: H, cron: string, opts: { zone?: string; who?: typeof alice; on?: boolean; name?: string } = {}) => {
  const who = opts.who ?? alice;
  const made = await h.call("automations.create", create({ name: opts.name ?? "Morning summary", definition: at(cron, opts.zone) }), who);
  if (opts.on !== false) await h.call("automations.set_enabled", { automationId: made.automation.id, enabled: true }, who);
  return made.automation.id as string;
};
const zoneSaved = (h: H, after: string, before: unknown = "UTC", person = alice.id) =>
  h.consumer(engine, async (ctx) => consumers["automations.zone_known"].run(ctx as never, { payload: { key: "profile.timezone", scope: "person", person, before, after } }));
const pressed = (h: H, taskId: string, movedBy: unknown = alice) =>
  h.consumer(engine, async (ctx) => consumers["automations.zone_move"].run(ctx as never, { payload: { taskId, movedBy } }));
const trigger = async (h: H, automationId: string) => (await h.call("automations.get", { automationId }, alice)).automation.definition.triggers[0].config;

test("one on UTC is asked about, in the words and with the two buttons", async () => {
  const { h, asked } = rig();
  await make(h, "0 8 * * *");
  await zoneSaved(h, "Asia/Bangkok");
  assert.equal(asked.length, 1);
  assert.equal(asked[0]!.title, "\"Morning summary\" runs at 08:00 UTC, that is 15:00 for you. Move it to 08:00 your time?");
  assert.deepEqual([asked[0]!.kind, asked[0]!.assigned, asked[0]!.actions.map((a) => [a.key, a.label])], ["approve", { kind: "person", id: alice.id }, [["approve", "Move"], ["reject", "Keep"]]]);
});

test("Move changes the zone only, as a new version; nothing moved before the press", async () => {
  const { h } = rig();
  const id = await make(h, "30 8 * * 1");
  await zoneSaved(h, "Asia/Bangkok");
  assert.equal((await trigger(h, id)).timezone, "UTC");
  const was = (await h.call("automations.get", { automationId: id }, alice)).automation.version;
  await pressed(h, "tsk_1");
  assert.deepEqual(await trigger(h, id), { cron: "30 8 * * 1", timezone: "Asia/Bangkok", missed: "skip" });
  assert.equal((await h.call("automations.get", { automationId: id }, alice)).automation.version, was + 1);
  await pressed(h, "tsk_1");
  assert.equal((await h.call("automations.get", { automationId: id }, alice)).automation.version, was + 1);
});

test("only the person asked, pressing it themselves, moves it", async () => {
  const { h } = rig();
  const id = await make(h, "0 8 * * *");
  await zoneSaved(h, "Asia/Bangkok");
  await pressed(h, "tsk_1", { kind: "agent", id: "agt_1" });
  await pressed(h, "tsk_1", bob);
  await pressed(h, "tsk_other");
  assert.equal((await trigger(h, id)).timezone, "UTC");
});

test("not asked: a later change of zone, one that is off, one of somebody else, one with a zone, one with no one time of day, or a zone that reads like UTC", async () => {
  const { h, asked } = rig();
  await make(h, "0 8 * * *", { on: false });
  await make(h, "0 8 * * *", { who: bob });
  await make(h, "0 8 * * *", { zone: "Europe/Paris" });
  await make(h, "0 * * * *");
  await zoneSaved(h, "Asia/Bangkok");
  assert.equal(asked.length, 0);
  await make(h, "0 8 * * *");
  await zoneSaved(h, "Asia/Bangkok", "Europe/Paris");
  await zoneSaved(h, "Atlantic/Reykjavik");
  await zoneSaved(h, "UTC", "");
  assert.equal(asked.length, 0);
});

const changed = (h: H, automationId: string) =>
  h.consumer(engine, async (ctx) => consumers["automations.zone_ask_stale"].run(ctx as never, { payload: { automationId } }));
const edit = (h: H, automationId: string, cron: string) => h.call("automations.update", { automationId, definition: at(cron) }, alice);

test("a zone that is UTC today and not in summer is asked about, in words that say so", async () => {
  const { h, asked } = rig();
  await make(h, "0 8 * * *");
  h.setNow(Date.UTC(2027, 0, 15));
  await zoneSaved(h, "Europe/London");
  assert.equal(asked.length, 1);
  assert.match(asked[0]!.title, /08:00 UTC.*clocks change/);
});

test("two schedules on UTC are both named, and both move", async () => {
  const { h, asked } = rig();
  const who = alice;
  const definition = goodDefinition({
    triggers: ["0 8 * * *", "0 17 * * *"].map((cron, i) => ({ key: "schedule", config: { cron, timezone: "UTC", missed: "skip" }, id: `t${i}` })),
  });
  const made = await h.call("automations.create", create({ name: "Twice", definition }), who);
  await h.call("automations.set_enabled", { automationId: made.automation.id, enabled: true }, who);
  await zoneSaved(h, "Asia/Bangkok");
  assert.match(asked[0]!.title, /08:00.* and .*17:00/);
  await pressed(h, "tsk_1");
  const after = (await h.call("automations.get", { automationId: made.automation.id }, alice)).automation.definition.triggers;
  assert.deepEqual(after.map((t: { config: { timezone: string } }) => t.config.timezone), ["Asia/Bangkok", "Asia/Bangkok"]);
});

test("Move asks for the approvals to be carried from the old version to the new one, and adds none", async () => {
  const { h, carried } = rig();
  await make(h, "0 8 * * *");
  await zoneSaved(h, "Asia/Bangkok");
  carried.length = 0;
  await pressed(h, "tsk_1");
  assert.equal(carried.length, 1);
  assert.equal(carried[0]!["press"], "carry");
  assert.deepEqual(carried[0]!["steps"], []);
  assert.ok(carried[0]!["fromHash"] && carried[0]!["fromHash"] !== carried[0]!["defHash"]);
});

test("changed before the answer: the card is taken back and a late Move does nothing", async () => {
  const { h, moves } = rig();
  const id = await make(h, "0 8 * * *");
  await zoneSaved(h, "Asia/Bangkok");
  await edit(h, id, "0 9 * * *");
  await pressed(h, "tsk_1");
  assert.equal((await trigger(h, id)).timezone, "UTC");
  await changed(h, id);
  assert.deepEqual(moves, [{ taskId: "tsk_1", to: "canceled" }]);
});

test("the zone changed again before the answer: Move goes to the newest one", async () => {
  const { h, asked } = rig();
  const id = await make(h, "0 8 * * *");
  await zoneSaved(h, "Asia/Bangkok");
  await zoneSaved(h, "Europe/Paris", "Asia/Bangkok");
  const open = asked.length;
  await pressed(h, `tsk_${open}`);
  assert.equal((await trigger(h, id)).timezone, "Europe/Paris");
});

test("Keep answers it: a later change of the time leaves the closed card alone, and it is not asked again", async () => {
  const { h, moves, asked } = rig();
  const id = await make(h, "0 8 * * *");
  await zoneSaved(h, "Asia/Bangkok");
  await h.consumer(engine, async (ctx) => consumers["automations.zone_keep"]?.run(ctx as never, { payload: { taskId: "tsk_1", to: "canceled" } }));
  await edit(h, id, "5 8 * * *");
  await changed(h, id);
  await zoneSaved(h, "Europe/Paris");
  assert.deepEqual(moves, []);
  assert.equal(asked.length, 1);
});
