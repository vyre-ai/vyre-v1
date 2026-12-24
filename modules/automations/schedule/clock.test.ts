// The schedule clock: a due tick starts one run, a second pass does not, and an over-cap backlog opens one Needs You request.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { harness } from "../fixtures/db.ts";
import { alice, create, goodDefinition, node } from "../fixtures/seed.ts";
import { hostCalls, periodic } from "../impl.ts";
import { chooseScheduleRecovery, runDueSchedules } from "./live.ts";
import { schedulesOf } from "./config.ts";
import { noteMissed } from "./missed.ts";
import { saveCursor } from "./state.ts";
import { allAutomations } from "../projections.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const T0 = Date.UTC(2026, 0, 5, 12, 0, 30);

function definition(config: Record<string, unknown>) {
  return goodDefinition({
    triggers: [{ key: "schedule", config }],
    nodes: [node("a", "records.update", { type: "contact", recordId: "rec_abc", patch: { status: "active" } })],
  });
}

function stubNeedsYou(h: ReturnType<typeof harness>) {
  const tasks: { id: string; state: string; source: { id: string }; kind: string }[] = [];
  h.callee("runs.list", () => ({ runs: [], total: 0 }));
  h.callee("tasks.list", () => ({ tasks, next: undefined }));
  h.callee("tasks.create", (input) => {
    const task = { id: "tsk_schedcap", state: "todo", source: input.source as { id: string }, kind: "unblock" };
    tasks.push(task);
    return { task };
  });
  h.callee("tasks.followers.add", () => ({ task: tasks[0] }));
  h.callee("notifications.send", () => ({ outcome: "badge" }));
  h.callee("tasks.act", (input) => {
    const task = tasks.find((row) => row.id === input.taskId);
    if (task) task.state = "done";
    return { task };
  });
  return tasks;
}

test("the first look arms the cursor and a later minute starts one run, once", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = (
    await h.call(
      "automations.create",
      create({ definition: definition({ cron: "* * * * *", timezone: "UTC", missed: "skip" }) }),
      alice,
    )
  ).automation.id as string;
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  const armed = await h.consumer(alice, (ctx) => runDueSchedules(ctx));
  assert.deepEqual(armed.started, []);
  assert.deepEqual(armed.armed, [id]);
  h.setNow(T0 + 2 * MINUTE);
  const due = await h.consumer(alice, (ctx) => runDueSchedules(ctx));
  assert.equal(due.started.length, 1);
  assert.equal(due.started[0]!.automationId, id);
  assert.equal(h.runs.length, 1);
  assert.equal(h.runs[0]!.definitionVersion, 1);
  const again = await h.consumer(alice, (ctx) => runDueSchedules(ctx));
  assert.deepEqual(again.started, []);
  assert.equal(h.runs.length, 1);
  assert.ok(periodic["automations.schedule_tick"]);
});

test("a backlog over the cap pauses that schedule and opens one Needs You request", async () => {
  const h = harness({ now: T0 });
  const tasks = stubNeedsYou(h);
  const config = {
    cron: "* * * * *",
    timezone: "UTC",
    missed: "backfill_each_tick",
    lookbackMs: 30 * 24 * HOUR,
    cap: 2,
    spacingMs: 0,
    overlap: "queue",
  };
  const id = (await h.call("automations.create", create({ definition: definition(config) }), alice)).automation
    .id as string;
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  await h.consumer(alice, (ctx) => runDueSchedules(ctx));
  saveCursor(h.db, id, T0 - 3 * HOUR);
  h.setNow(T0 + MINUTE);
  const paused = await h.consumer(alice, (ctx) => runDueSchedules(ctx));
  assert.deepEqual(paused.started, []);
  assert.deepEqual(paused.paused, [id]);
  assert.equal(h.runs.length, 0);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0]!.source.id, `automation-schedule:${id}`);
  const row = h.db.all(`SELECT "status", "paused_reason" FROM "automations_defs" WHERE "id" = ?`, id) as {
    status: string;
    paused_reason: string;
  }[];
  assert.equal(row[0]!.status, "paused");
  assert.equal(row[0]!.paused_reason, "Schedule backlog is over its cap");
  const again = await h.consumer(alice, (ctx) => runDueSchedules(ctx));
  assert.equal(tasks.length, 1, "a second pass does not open another request");
  assert.deepEqual(again.started, []);

  const chosen = await h.consumer(alice, (ctx) =>
    chooseScheduleRecovery(ctx, { automationId: id, choice: "run_first_n", n: 2 }),
  );
  assert.equal(chosen.ok, true);
  if (!chosen.ok) return;
  assert.equal(chosen.started.length, 2);
  assert.equal(chosen.paused, false);
  assert.equal(h.runs.length, 2);
  const ids = h.runs.map((run) => run.id);
  assert.equal(new Set(ids).size, 2);
  const after = h.db.all(`SELECT "status" FROM "automations_defs" WHERE "id" = ?`, id) as { status: string }[];
  assert.equal(after[0]!.status, "on");
  const repeat = await h.consumer(alice, (ctx) =>
    chooseScheduleRecovery(ctx, { automationId: id, choice: "run_first_n", n: 2 }),
  );
  assert.equal(repeat.ok, true);
  if (!repeat.ok) return;
  assert.equal(h.runs.length, 2, "the same ticks are not started again");
  assert.equal(typeof hostCalls["automations.schedule_choose"], "function");
});

test("skip backlog is a capability a person can call", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const config = {
    cron: "* * * * *",
    timezone: "UTC",
    missed: "backfill_each_tick",
    lookbackMs: 30 * 24 * HOUR,
    cap: 2,
    spacingMs: 0,
    overlap: "queue",
  };
  const id = (await h.call("automations.create", create({ definition: definition(config) }), alice)).automation
    .id as string;
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  await h.consumer(alice, (ctx) => runDueSchedules(ctx));
  saveCursor(h.db, id, T0 - 3 * HOUR);
  h.setNow(T0 + MINUTE);
  await h.consumer(alice, (ctx) => runDueSchedules(ctx));
  const chosen = (await h.call(
    "automations.schedule_choose",
    { automationId: id, choice: "skip_backlog_and_resume" },
    alice,
  )) as { ok: boolean; started: unknown[]; paused: boolean };
  assert.equal(chosen.ok, true);
  assert.deepEqual(chosen.started, []);
  assert.equal(chosen.paused, false);
  assert.equal(h.runs.length, 0);
  const after = h.db.all(`SELECT "status" FROM "automations_defs" WHERE "id" = ?`, id) as { status: string }[];
  assert.equal(after[0]!.status, "on");
  const again = (await h.call(
    "automations.schedule_choose",
    { automationId: id, choice: "skip_backlog_and_resume" },
    alice,
  )) as { ok: boolean; started: unknown[] };
  assert.equal(again.ok, true);
  assert.equal(h.runs.length, 0);
});

// ---- a planned time that passes without a run ----

const HOURLY = { cron: "0 * * * *", timezone: "UTC" };
const missedSaid = (h: ReturnType<typeof harness>) => h.events.filter((e) => e.name === "automation.time_missed").map((e) => e.payload);

async function scheduled(h: ReturnType<typeof harness>, config: Record<string, unknown>): Promise<string> {
  const id = (await h.call("automations.create", create({ definition: definition(config) }), alice)).automation.id as string;
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  await h.consumer(alice, (ctx) => runDueSchedules(ctx));
  return id;
}
const rowOf = async (h: ReturnType<typeof harness>, id: string) =>
  (await h.call("automations.list", {}, alice)).automations.find((a: { id: string }) => a.id === id);
/** One pass of the clock at a time; what it said comes back. */
async function passAt(h: ReturnType<typeof harness>, at: number) {
  h.setNow(at);
  const report = await h.consumer(alice, (ctx) => runDueSchedules(ctx));
  return { report, said: missedSaid(h) };
}

test("run each missed time works with only what the screen saves", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  await scheduled(h, { ...HOURLY, missed: "backfill_each_tick" });
  const { report, said } = await passAt(h, T0 + 3 * HOUR);
  assert.deepEqual(report.errors, []);
  assert.equal(report.started.length, 3, "13:00, 14:00 and 15:00 each run");
  assert.deepEqual(said, []);
});

test("skipped times show in the list and are told once, and the list is clean after the next run", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await scheduled(h, { ...HOURLY, missed: "skip" });
  const first = await passAt(h, T0 + 3 * HOUR + 10 * MINUTE);
  assert.equal(first.report.started.length, 0);
  assert.equal(first.said.length, 1);
  assert.deepEqual([first.said[0]!["reason"], first.said[0]!["ownerId"]], ["late", alice.id]);
  assert.deepEqual((await rowOf(h, id)).missed, { count: 3, lastAt: Date.UTC(2026, 0, 5, 15), reason: "late", why: "Vyre was not running or was too busy at that time" });
  const second = await passAt(h, T0 + 5 * HOUR + 10 * MINUTE);
  assert.deepEqual(second.said, [], "the same trouble is not told again");
  assert.equal((await rowOf(h, id)).missed.count, 5);
  await passAt(h, Date.UTC(2026, 0, 5, 18));
  assert.equal((await rowOf(h, id)).missed, undefined);
});

test("times missed just before one that runs still show, until the run after it", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await scheduled(h, { ...HOURLY, missed: "skip" });
  const back = await passAt(h, Date.UTC(2026, 0, 5, 15));
  assert.equal(back.report.started.length, 1);
  assert.equal(back.said.length, 1);
  assert.equal((await rowOf(h, id)).missed.count, 2);
});

test("a run that cannot start is told once it stays that way, not after one bad minute", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await scheduled(h, { ...HOURLY, missed: "run_once" });
  h.callee("runs.list", () => {
    throw new Error("down");
  });
  const one = Date.UTC(2026, 0, 5, 13);
  assert.deepEqual((await passAt(h, one)).said, []);
  const told = (await passAt(h, one + 6 * MINUTE)).said;
  assert.deepEqual(told.map((s) => s["reason"]), ["not_started"]);
  assert.deepEqual((await passAt(h, one + 7 * MINUTE)).said, []);
  assert.equal((await rowOf(h, id)).missed.count, 1, "the same time is counted once");
  h.callee("runs.list", () => ({ runs: [], total: 0 }));
  assert.equal((await passAt(h, one + 8 * MINUTE)).report.started.length, 1);
  assert.equal((await rowOf(h, id)).missed, undefined);
});

test("a schedule nobody can read is told at once", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = (await h.call("automations.create", create({ definition: definition({ cron: "at nine", timezone: "UTC", missed: "skip" }) }), alice)).automation.id;
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  await h.consumer(alice, (ctx) => runDueSchedules(ctx));
  const later = await passAt(h, T0 + MINUTE);
  const row = await rowOf(h, id);
  assert.deepEqual([row.missed.count, row.missed.reason], [0, "unreadable"]);
  assert.deepEqual(later.said, [], "told by the first pass, not by each one");
  assert.equal(h.db.all("SELECT 1 FROM automations_missed WHERE automation_id = ?", id).length, 1);
});

test("a schedule without a rule for missed times skips them, as the screen shows it", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  await scheduled(h, HOURLY);
  assert.equal((await passAt(h, Date.UTC(2026, 0, 5, 13))).report.started.length, 1);
});

test("a planned time in the first minute after it is turned on runs", async () => {
  const on = Date.UTC(2026, 0, 5, 12, 59, 40);
  const h = harness({ now: on });
  stubNeedsYou(h);
  const id = (await h.call("automations.create", create({ definition: definition({ ...HOURLY, missed: "skip" }) }), alice)).automation.id;
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  assert.equal((await passAt(h, Date.UTC(2026, 0, 5, 13))).report.started.length, 1);
});

test("times while it was off are not missed and not run", async () => {
  for (const missed of ["skip", "run_once", "backfill_each_tick"]) {
    const h = harness({ now: T0 });
    stubNeedsYou(h);
    const id = await scheduled(h, { ...HOURLY, missed });
    await h.call("automations.set_enabled", { automationId: id, enabled: false }, alice);
    h.setNow(T0 + 10 * HOUR);
    await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
    const { report, said } = await passAt(h, T0 + 10 * HOUR + MINUTE);
    assert.deepEqual([missed, report.started.length, said.length], [missed, 0, 0]);
  }
});

test("another time of day starts from the change, it does not look back", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await scheduled(h, { cron: "0 9 * * *", timezone: "UTC", missed: "skip" });
  h.setNow(T0 + 5 * HOUR);
  await h.call("automations.update", { automationId: id, definition: definition({ ...HOURLY, missed: "backfill_each_tick" }) }, alice);
  const { report, said } = await passAt(h, T0 + 5 * HOUR + MINUTE);
  assert.deepEqual([report.started.length, said.length], [0, 0]);
});

// ---- what an update, a bad minute or a changed plan does to missed times ----

const DAY = 24 * HOUR;
const at = (hour: number, minute = 0) => Date.UTC(2026, 0, 5, hour, minute, 5);
const EACH = { missed: "backfill_each_tick", lookbackMs: 30 * DAY, spacingMs: 0, overlap: "queue" };
const change = (h: ReturnType<typeof harness>, id: string, ...configs: Record<string, unknown>[]) =>
  h.call("automations.update", { automationId: id, definition: several(...configs) }, alice);
function several(...configs: Record<string, unknown>[]) {
  return goodDefinition({
    triggers: configs.length > 0 ? configs.map((config) => ({ key: "schedule", config })) : [{ key: "manual" }],
    nodes: [node("a", "records.update", { type: "contact", recordId: "rec_abc", patch: { status: "active" } })],
  });
}
async function withSeveral(h: ReturnType<typeof harness>, ...configs: Record<string, unknown>[]): Promise<string> {
  const id = (await h.call("automations.create", create({ definition: several(...configs) }), alice)).automation.id as string;
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  await h.consumer(alice, (ctx) => runDueSchedules(ctx));
  return id;
}
const plannedTimes = (h: ReturnType<typeof harness>) =>
  (h.db.all("SELECT fire_at FROM automations_schedule_claims ORDER BY rowid") as { fire_at: number }[]).map((r) => new Date(r.fire_at).toISOString().slice(11, 16));
/** As it was before the update: one place in time per automation, not one per schedule. */
const beforeUpdate = (h: ReturnType<typeof harness>, id: string) => {
  h.db.run("DELETE FROM automations_schedule_cursors WHERE automation_id = ?", id);
  h.db.run("UPDATE automations_schedule_state SET before_update = 1, asked_plan = NULL WHERE automation_id = ?", id);
};

test("after the update nothing older runs or is told, except one run for run once", async () => {
  for (const [missed, runs] of [["backfill_each_tick", 0], [undefined, 0], ["skip", 0], ["run_once", 1]] as const) {
    const h = harness({ now: T0 });
    stubNeedsYou(h);
    const id = await scheduled(h, { cron: "0 9 * * *", timezone: "UTC", ...(missed ? { missed } : {}) });
    beforeUpdate(h, id);
    const { report, said } = await passAt(h, T0 + 21 * DAY);
    assert.deepEqual([missed, report.started.length, report.paused.length, said.length], [missed, runs, 0, 0]);
    assert.equal((await passAt(h, T0 + 21 * DAY + 21 * HOUR - 25_000)).report.started.length, 1, "and the next one runs");
  }
});

test("after the update, run each missed time with its limits filled in still catches up, as it did before", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await scheduled(h, { ...HOURLY, ...EACH, cap: 40 });
  beforeUpdate(h, id);
  await passAt(h, at(15, 10));
  assert.deepEqual(plannedTimes(h), ["13:00", "14:00", "15:00"]);
  // with one limit missing it never ran before the update, so nothing old starts now
  for (const limits of [{ cap: 40 }, { lookbackMs: 30 * DAY }]) {
    const stuck = harness({ now: T0 });
    stubNeedsYou(stuck);
    beforeUpdate(stuck, await scheduled(stuck, { ...HOURLY, missed: "backfill_each_tick", ...limits }));
    await passAt(stuck, at(15, 10));
    assert.deepEqual(plannedTimes(stuck), []);
  }
});

test("a time that was due during the update itself still runs", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await scheduled(h, { ...HOURLY, missed: "backfill_each_tick" });
  beforeUpdate(h, id);
  assert.equal((await passAt(h, at(13, 3))).report.started.length, 1);
});

test("a backlog that waited for its owner's choice before the update still does", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await scheduled(h, { ...HOURLY, ...EACH, cap: 2 });
  assert.equal((await passAt(h, at(20, 10))).report.paused.length, 1);
  beforeUpdate(h, id);
  await passAt(h, at(20, 11));
  const chosen = await h.consumer(alice, (ctx) => chooseScheduleRecovery(ctx, { automationId: id, choice: "run_first_n", n: 2 }));
  assert.equal(chosen.ok && chosen.started.length, 2);
  assert.deepEqual(plannedTimes(h), ["13:00", "14:00"]);
});

test("a plan changed while a backlog waits for a choice runs no time from before the change", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await scheduled(h, { ...HOURLY, ...EACH, cap: 2 });
  assert.equal((await passAt(h, at(20, 10))).report.paused.length, 1);
  await change(h, id, { cron: "*/5 * * * *", timezone: "UTC", ...EACH, cap: 2 });
  h.setNow(at(20, 11));
  const chosen = await h.consumer(alice, (ctx) => chooseScheduleRecovery(ctx, { automationId: id, choice: "run_first_n", n: 2 }));
  assert.deepEqual(chosen, { ok: true, started: [], paused: false });
  await passAt(h, at(20, 15));
  assert.deepEqual(plannedTimes(h), ["20:15"]);
});

test("one bad minute does not lose the run, five do, with the right reason", async () => {
  const down = () => {
    throw new Error("down");
  };
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await scheduled(h, { ...HOURLY, missed: "skip" });
  h.callee("runs.list", down);
  await passAt(h, at(13));
  h.callee("runs.list", () => ({ runs: [], total: 0 }));
  const good = await passAt(h, at(13, 1));
  assert.deepEqual([good.report.started.length, good.said.length], [1, 0]);
  h.callee("runs.list", down);
  const said: Record<string, unknown>[] = [];
  for (let m = 0; m <= 5; m++) said.push(...(await passAt(h, at(14, m))).said);
  h.callee("runs.list", () => ({ runs: [], total: 0 }));
  const late = await passAt(h, at(14, 6));
  said.push(...late.said);
  assert.deepEqual([late.report.started.length, said.map((s) => s["reason"])], [0, ["not_started"]]);
  assert.equal((await rowOf(h, id)).missed.count, 1);
  assert.equal((await passAt(h, at(15))).report.started.length, 1);
});

test("a time missed without a license is not told here, and a later one for another reason is", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await scheduled(h, { ...HOURLY, missed: "skip" });
  const automation = (await h.consumer(alice, async (ctx) => allAutomations(ctx.db, "id = ?", id)))[0]!;
  const plan = schedulesOf(automation)[0]!.plan;
  await h.consumer(alice, async (ctx) => noteMissed(ctx, automation, [{ plan, times: [Date.UTC(2026, 0, 5, 13)], reason: "license" }]));
  saveCursor(h.db, id, Date.UTC(2026, 0, 5, 13));
  assert.equal(missedSaid(h).length, 0);
  const { said } = await passAt(h, at(17, 10));
  assert.deepEqual(said.map((s) => s["reason"]), ["late"]);
  assert.equal((await rowOf(h, id)).missed.count, 5);
});

test("turned on, then stopped before the clock looked: the time in between is not lost", async () => {
  for (const [missed, runs, told] of [["run_once", 1, 0], ["skip", 0, 1]] as const) {
    const h = harness({ now: at(12, 59) });
    stubNeedsYou(h);
    const id = (await h.call("automations.create", create({ definition: definition({ ...HOURLY, missed }) }), alice)).automation.id;
    await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
    const { report, said } = await passAt(h, at(13, 30));
    assert.deepEqual([missed, report.started.length, said.length], [missed, runs, told]);
  }
});

test("limits that were wrong and are repaired are no longer the reason", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await scheduled(h, { ...HOURLY, missed: "backfill_each_tick", cap: -4 });
  assert.equal((await rowOf(h, id)).missed.reason, "unreadable");
  await change(h, id, { ...HOURLY, missed: "backfill_each_tick" });
  await passAt(h, T0 + MINUTE);
  assert.equal((await rowOf(h, id)).missed, undefined);
});

// ---- more than one schedule ----

const HALF = { cron: "30 * * * *", timezone: "UTC" };

test("both schedules run, each at its own times, and the same minute runs once", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  await withSeveral(h, { ...HOURLY, missed: "skip" }, { cron: "0,30 * * * *", timezone: "UTC", missed: "skip" });
  for (const [hour, minute, runs] of [[12, 30, 1], [13, 0, 1], [13, 1, 0], [13, 30, 1], [14, 0, 1]] as const)
    assert.equal((await passAt(h, at(hour, minute))).report.started.length, runs);
  assert.deepEqual(plannedTimes(h), ["12:30", "13:00", "13:30", "14:00"]);
  assert.deepEqual(missedSaid(h), []);
});

test("after a gap each schedule follows its own rule, in order of time, and knows the run before it", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await withSeveral(h, { ...HOURLY, missed: "backfill_each_tick" }, { ...HALF, missed: "backfill_each_tick" }, { cron: "15 * * * *", timezone: "UTC", missed: "skip" });
  const { said } = await passAt(h, at(14, 40));
  assert.deepEqual(plannedTimes(h), ["12:30", "13:00", "13:30", "14:00", "14:30"]);
  assert.deepEqual(said.map((s) => s["reason"]), ["late"]);
  assert.equal((await rowOf(h, id)).missed.count, 3, "12:15 was before it was on");
});

test("one schedule that runs does not hide what the other missed, and the owner hears it once", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await withSeveral(h, { ...HOURLY, missed: "skip" }, { cron: "at nine", timezone: "UTC", missed: "skip" });
  const said = missedSaid(h);
  for (const hour of [13, 14, 15]) {
    const pass = await passAt(h, at(hour));
    assert.equal(pass.report.started.length, 1);
    said.push(...pass.said);
  }
  assert.deepEqual(said.map((s) => s["reason"]), ["unreadable"]);
  assert.equal((await rowOf(h, id)).missed.reason, "unreadable");
});

test("both missed for the same reason is told once, and a time they share is counted once", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await withSeveral(h, { ...HOURLY, missed: "skip" }, { cron: "0,30 * * * *", timezone: "UTC", missed: "skip" });
  const { said } = await passAt(h, at(14, 10));
  assert.equal(said.length, 1);
  const { missed } = await rowOf(h, id);
  assert.deepEqual([missed.count, missed.lastAt], [4, Date.UTC(2026, 0, 5, 14)], "12:30, 13:00, 13:30, 14:00");
});

test("the choice is about the schedule over its cap; the other goes on after it", async () => {
  const h = harness({ now: T0 });
  const tasks = stubNeedsYou(h);
  const id = await withSeveral(h, { ...HOURLY, missed: "skip" }, { ...HALF, ...EACH, cap: 2 });
  const paused = await passAt(h, at(17, 40));
  assert.deepEqual([paused.report.started.length, paused.report.paused.length, tasks.length], [0, 1, 1]);
  const limits = await h.consumer(alice, (ctx) => chooseScheduleRecovery(ctx, { automationId: id, choice: "change_limits", limits: { cap: 3, lookbackMs: 30 * DAY, spacingMs: 0, overlap: "queue" } }));
  assert.equal(limits.ok, true);
  const def = (await h.call("automations.get", { automationId: id }, alice)).automation.definition;
  assert.deepEqual(def.triggers.map((t: { config: { cap?: number } }) => t.config.cap), [undefined, 3]);
  const chosen = await h.consumer(alice, (ctx) => chooseScheduleRecovery(ctx, { automationId: id, choice: "run_latest_n", n: 2 }));
  assert.equal(chosen.ok, true);
  assert.deepEqual(plannedTimes(h), ["16:30", "17:30"]);
  const after = await passAt(h, at(17, 41));
  assert.deepEqual([after.report.started.length, after.said.length], [0, 0], "the hours it waited for the choice are not told as missed");
  await passAt(h, at(18));
  await passAt(h, at(18, 30));
  assert.deepEqual(plannedTimes(h).slice(2), ["18:00", "18:30"]);
});

test("a schedule added later starts from then, and the first one keeps its place", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await withSeveral(h, { ...HOURLY, missed: "backfill_each_tick" });
  h.setNow(at(14, 10));
  await change(h, id, { ...HALF, missed: "backfill_each_tick" }, { ...HOURLY, missed: "backfill_each_tick" });
  await passAt(h, at(14, 40));
  assert.deepEqual(plannedTimes(h), ["13:00", "14:00", "14:30"]);
});

test("a second schedule from before the update does not catch up on times it never ran", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const id = await withSeveral(h, { ...HOURLY, missed: "run_once" }, { ...HALF, missed: "run_once" });
  beforeUpdate(h, id);
  await passAt(h, T0 + 5 * DAY + 10 * MINUTE);
  assert.equal(plannedTimes(h).length, 1, "the first schedule's one run");
});

test("a schedule that runs its missed times one by one is not hurried past them by the other", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  await withSeveral(h, { ...HOURLY, ...EACH, cap: 10, spacingMs: MINUTE }, { cron: "10 * * * *", timezone: "UTC", missed: "skip" });
  for (const minute of [10, 11, 12, 13]) await passAt(h, at(15, minute) + minute);
  assert.deepEqual(plannedTimes(h).sort(), ["13:00", "14:00", "15:00", "15:10"]);
});

test("a schedule taken out and put back later does not run the times in between", async () => {
  const h = harness({ now: T0 });
  stubNeedsYou(h);
  const both = [{ ...HOURLY, missed: "skip" }, { ...HALF, missed: "backfill_each_tick" }];
  const id = await withSeveral(h, ...both);
  await change(h, id, both[0]!);
  for (const hour of [13, 14, 15]) await passAt(h, at(hour));
  await change(h, id, ...both);
  await passAt(h, at(15, 1));
  await passAt(h, at(15, 30));
  assert.deepEqual(plannedTimes(h), ["13:00", "14:00", "15:00", "15:30"]);
});

// ---- a schedule that is taken away, and the question that was about it ----

const openTasks = (tasks: { state: string }[]) => tasks.filter((t) => t.state !== "done").length;
const HOURS_CAPPED = { ...HOURLY, ...EACH, cap: 2 };

test("a schedule put back after days runs nothing from before that, whatever its rule", async () => {
  for (const missed of ["run_once", "backfill_each_tick", "skip"]) {
    const h = harness({ now: T0 });
    stubNeedsYou(h);
    const id = await scheduled(h, { ...HOURLY, missed });
    await change(h, id);
    await passAt(h, T0 + MINUTE);
    h.setNow(at(12, 10) + 2 * DAY);
    await change(h, id, { ...HOURLY, missed });
    const { report, said } = await passAt(h, at(12, 11) + 2 * DAY);
    assert.deepEqual([missed, report.started.length, said.length], [missed, 0, 0]);
    assert.equal((await passAt(h, at(13) + 2 * DAY)).report.started.length, 1, "and the next one runs");
  }
});

test("the same after an update, for one that was on and one that was off", async () => {
  for (const off of [false, true]) {
    const h = harness({ now: T0 });
    stubNeedsYou(h);
    const id = await scheduled(h, { ...HOURLY, missed: "run_once" });
    if (off) await h.call("automations.set_enabled", { automationId: id, enabled: false }, alice);
    beforeUpdate(h, id);
    await change(h, id);
    await passAt(h, T0 + MINUTE);
    h.setNow(at(12, 10) + 2 * DAY);
    await change(h, id, { ...HOURLY, missed: "run_once" });
    if (off) await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
    assert.equal((await passAt(h, at(12, 11) + 2 * DAY)).report.started.length, 0);
  }
});

test("one that was off with an open request at the update, and got another schedule, starts nothing old", async () => {
  const h = harness({ now: T0 });
  const tasks = stubNeedsYou(h);
  const id = await scheduled(h, HOURS_CAPPED);
  await passAt(h, at(20, 10));
  await h.call("automations.set_enabled", { automationId: id, enabled: false }, alice);
  beforeUpdate(h, id);
  await passAt(h, at(20, 11));
  h.setNow(at(20, 12) + DAY);
  await change(h, id, { cron: "15 * * * *", timezone: "UTC", ...EACH, cap: 50 });
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  assert.equal((await passAt(h, at(20, 13) + DAY)).report.started.length, 0);
  assert.equal(openTasks(tasks), 0);
});

test("without its schedule the question goes away, and a new schedule a day later starts from then", async () => {
  const h = harness({ now: T0 });
  const tasks = stubNeedsYou(h);
  const id = await scheduled(h, HOURS_CAPPED);
  await passAt(h, at(20, 10));
  assert.equal(openTasks(tasks), 1);
  await change(h, id);
  await passAt(h, at(20, 13));
  assert.equal(openTasks(tasks), 0);
  h.setNow(at(20, 13) + DAY);
  await change(h, id, { cron: "15 * * * *", timezone: "UTC", ...EACH, cap: 50 });
  h.setNow(at(20, 14) + DAY);
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  assert.equal((await passAt(h, at(20, 14) + DAY + MINUTE / 2)).report.started.length, 0);
  assert.equal((await passAt(h, at(20, 15) + DAY)).report.started.length, 1);
});

test("turned on again after its times were changed, the old question goes away", async () => {
  const h = harness({ now: T0 });
  const tasks = stubNeedsYou(h);
  const id = await scheduled(h, HOURS_CAPPED);
  await passAt(h, at(20, 10));
  h.setNow(at(20, 12));
  await change(h, id, { cron: "*/5 * * * *", timezone: "UTC", ...EACH, cap: 2 });
  await passAt(h, at(20, 13));
  assert.equal(openTasks(tasks), 1, "still paused: the question is the way on");
  h.setNow(at(22) + MINUTE / 2);
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  const { report } = await passAt(h, at(22, 1));
  assert.deepEqual([report.started.length, report.paused.length, openTasks(tasks)], [0, 0, 0]);
});

test("turned on again with the same times, the question stays, until they fit under the limit", async () => {
  const h = harness({ now: T0 });
  const tasks = stubNeedsYou(h);
  const id = await scheduled(h, HOURS_CAPPED);
  await passAt(h, at(15, 10));
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  assert.equal((await passAt(h, at(15, 11))).report.paused.length, 1);
  assert.equal(openTasks(tasks), 1);
  await change(h, id, { ...HOURS_CAPPED, cap: 5 });
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  assert.equal((await passAt(h, at(15, 12))).report.started.length, 3);
  await passAt(h, at(15, 13));
  assert.equal(openTasks(tasks), 0);
});

test("a backlog that waited since before the update still waits after its owner turns it on again", async () => {
  const h = harness({ now: T0 });
  const tasks = stubNeedsYou(h);
  const id = await scheduled(h, HOURS_CAPPED);
  await passAt(h, at(20, 10));
  beforeUpdate(h, id);
  h.setNow(at(20, 11));
  await h.call("automations.set_enabled", { automationId: id, enabled: true }, alice);
  const { report } = await passAt(h, at(20, 12));
  assert.deepEqual([report.started.length, report.paused.length, openTasks(tasks)], [0, 1, 1]);
});

test("stopped right after it asked, the question stays", async () => {
  const h = harness({ now: T0 });
  const tasks = stubNeedsYou(h);
  const id = await scheduled(h, HOURS_CAPPED);
  await passAt(h, at(20, 10));
  h.db.run("UPDATE automations_schedule_state SET request_open = 0, asked_plan = NULL WHERE automation_id = ?", id);
  await passAt(h, at(20, 11));
  assert.equal(openTasks(tasks), 1);
});

test("the update marks what was there before, and nothing made after it", () => {
  const dir = new URL("../migrations/", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const db = new DatabaseSync(":memory:");
  const add = (id: string) => db.exec(`INSERT INTO automations_schedule_state (automation_id, cursor_ms, updated_at) VALUES ('${id}', 1, 1)`);
  for (const file of files) {
    if (file.startsWith("0021")) add("aut_before");
    db.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  add("aut_after");
  const rows = db.prepare("SELECT automation_id AS id, before_update AS old FROM automations_schedule_state ORDER BY id").all() as { id: string; old: number }[];
  db.close();
  assert.deepEqual(rows.map((r) => [r.id, r.old]), [["aut_after", 0], ["aut_before", 1]]);
});
