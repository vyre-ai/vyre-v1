// The clock. Once a minute the host runs runDueSchedules for every Automation that is on, and looks at each schedule it has.
// A tick starts through automations.fire, which pins the definition version. The same tick id is not started twice.
// A backlog over the cap starts nothing, pauses that Automation only, and opens one Needs You request.
import {
  deliverScheduleNeedsYou,
  loadOpenScheduleKeys,
  resolveScheduleRequest,
} from "../../../host/src/seams/automation-schedule.ts";
import type { ScheduleHostCall } from "../../../host/src/seams/automation-schedule.ts";
import { skipForLicense } from "../../../lib/license-skip.ts";
import { regrant } from "../grants.ts";
import { fire } from "../handlers/triggers.ts";
import { allAutomations, carryChecked, emitAuto, saveVersion, touch } from "../projections.ts";
import type { AutoCtx, Automation } from "../projections.ts";
import { writeConfig } from "./config.ts";
import { clearMissed, clearUnreadable, noteMissed, START_GRACE_MS } from "./missed.ts";
import type { MissedNote } from "./missed.ts";
import { remember } from "./remember.ts";
import type { Remembered } from "./remember.ts";
import { dueTicks, overCap, planAll } from "./plan-all.ts";
import type { Planned } from "./plan-all.ts";
import { applyScheduleChoice, scheduleRequestKey, tickId } from "./schedule.ts";
import type { ChoiceLimits, ScheduleChoiceKey } from "./schedule.ts";
import {
  armState,
  claimStarted,
  claimedTickIds,
  previousTickAt,
  readState,
  saveCursor,
  savePaused,
  saveRequestOpen,
  saveTrying,
} from "./state.ts";

export const SCHEDULE_EVERY_MS = 60_000;
/** Turned on this short before the clock first looks: a planned time in between is due, not history. */
const JUST_ON_MS = 2 * SCHEDULE_EVERY_MS;
const PAUSE_REASON = "Schedule backlog is over its cap";

export interface TickRun {
  automationId: string;
  tickId: string;
  runId: string;
}

export interface DueReport {
  armed: string[];
  started: TickRun[];
  paused: string[];
  errors: { automationId: string; message: string }[];
}

function hostCall(ctx: AutoCtx): ScheduleHostCall {
  return (cap, input) => {
    if (!ctx.call) throw new Error("This host cannot call other capabilities.");
    return ctx.call(cap, input);
  };
}

async function activeCount(ctx: AutoCtx, automationId: string): Promise<number | "unknown"> {
  if (!ctx.call) return "unknown";
  try {
    const out = (await ctx.call("runs.list", {
      scope: "subject",
      subject: { type: "automation", id: automationId },
      statuses: ["queued", "running", "waiting"],
      limit: 50,
    })) as { runs?: unknown };
    return Array.isArray(out?.runs) ? out.runs.length : 0;
  } catch {
    return "unknown";
  }
}

async function openKeys(ctx: AutoCtx): Promise<Set<string> | "unknown"> {
  if (!ctx.call) return new Set();
  try {
    return await loadOpenScheduleKeys(hostCall(ctx));
  } catch {
    return "unknown";
  }
}

function pauseAutomation(ctx: AutoCtx, automation: Automation): void {
  if (automation.status === "paused" && automation.pausedReason === PAUSE_REASON) return;
  automation.status = "paused";
  automation.pausedReason = PAUSE_REASON;
  touch(ctx, automation);
  emitAuto(ctx, "automation.disabled", automation.id, { reason: PAUSE_REASON });
}

function resumeAutomation(ctx: AutoCtx, automation: Automation): void {
  if (automation.status === "on") return;
  automation.status = "on";
  delete automation.pausedReason;
  touch(ctx, automation);
  emitAuto(ctx, "automation.enabled", automation.id, {});
}

async function fireTick(
  ctx: AutoCtx,
  automation: Automation,
  tick: { tickId: string; fireAt: number },
  cron: string | undefined,
): Promise<string> {
  const payload: Record<string, unknown> = {
    firedAt: ctx.now(),
    scheduledFor: tick.fireAt,
    missed: ctx.now() - tick.fireAt > 60_000,
    tickId: tick.tickId,
  };
  // what is new since the previous scheduled Run (the first Run: since the schedule was turned on), for a list step that asks only for that
  const previous = previousTickAt(ctx.db, automation.id, tick.fireAt);
  if (previous !== undefined && previous < tick.fireAt) payload["previousScheduledFor"] = previous;
  if (cron !== undefined) payload["cron"] = cron;
  const out = (await fire(ctx, {
    automationId: automation.id,
    trigger: "schedule",
    payload,
    depth: 0,
    origin: "schedule",
    idempotencyKey: tick.tickId,
  })) as { runId?: string; dropped?: string };
  if (!out.runId)
    throw new Error(
      out.dropped ? `The schedule tick was dropped (${out.dropped}).` : "The schedule tick did not start a run.",
    );
  claimStarted(ctx.db, {
    tickId: tick.tickId,
    automationId: automation.id,
    fireAt: tick.fireAt,
    runId: out.runId,
    at: ctx.now(),
  });
  return out.runId;
}

async function deliverPause(
  ctx: AutoCtx,
  automation: Automation,
  { item, plan }: Planned,
  keys: Set<string> | "unknown",
): Promise<void> {
  pauseAutomation(ctx, automation);
  savePaused(ctx.db, automation.id, true, "backfill_over_cap", ctx.now());
  const state = readState(ctx.db, automation.id);
  const already = state?.requestOpen === true || (keys !== "unknown" && keys.has(scheduleRequestKey(automation.id)));
  if (already) {
    saveRequestOpen(ctx.db, automation.id, item.plan, ctx.now());
    return;
  }
  if (keys === "unknown" || !plan.request || !ctx.call) return;
  await deliverScheduleNeedsYou(hostCall(ctx), plan.request, keys);
  saveRequestOpen(ctx.db, automation.id, item.plan, ctx.now());
}

/** After the starts: what ran, what waits for another try, and what passed without a run. */
function settle(ctx: AutoCtx, automation: Automation, planned: readonly Planned[], failed: boolean): MissedNote[] {
  const claimed = claimedTickIds(ctx.db, automation.id);
  const open = (t: number): boolean => !claimed.has(tickId(automation.id, t));
  const notes: MissedNote[] = [];
  for (const { item, schedule, plan } of planned) {
    const left = plan.backlog.filter(open);
    if (left.length < plan.backlog.length) clearMissed(ctx.db, automation.id, item.plan);
    const waits = plan.ticks.filter((tick) => open(tick.fireAt)).pop();
    if (waits) {
      // the place in time stays, so the next minute tries again
      saveTrying(ctx.db, automation.id, item.plan, waits.fireAt);
      if (left[0] !== undefined && ctx.now() - left[0] > START_GRACE_MS)
        notes.push({ plan: item.plan, times: left, reason: "not_started" });
      continue;
    }
    if (failed) continue;
    // one run for the whole gap stands for every time in it; the other two rules pass times over
    if (schedule.missed !== "run_once") {
      const skipped = new Set(plan.skippedTickIds);
      const times = left.filter((t) => skipped.has(tickId(automation.id, t)));
      const tried = item.trying !== undefined && times[times.length - 1] === item.trying;
      const reason = tried ? "not_started" : schedule.missed === "skip" ? "late" : "busy";
      notes.push({ plan: item.plan, times, reason });
    }
    if (plan.cursor > item.cursor || item.trying !== undefined)
      saveCursor(ctx.db, automation.id, Math.max(plan.cursor, item.cursor), item.plan);
  }
  return notes;
}

async function runDue(
  ctx: AutoCtx,
  automation: Automation,
  items: readonly Remembered[],
  requestOpen: boolean,
  keys: Set<string> | "unknown",
  report: DueReport,
): Promise<MissedNote[]> {
  const say = (error: unknown): void => {
    report.errors.push({ automationId: automation.id, message: error instanceof Error ? error.message : String(error) });
  };
  const active = await activeCount(ctx, automation.id);
  const requestKeys = keys === "unknown" ? new Set(requestOpen ? [scheduleRequestKey(automation.id)] : []) : keys;
  const { planned, unreadable } = planAll(ctx, automation, items, requestKeys, active === "unknown" ? 0 : active);
  const notes: MissedNote[] = unreadable.map((u) => ({ plan: u.plan, times: [], reason: "unreadable" }));
  for (const u of unreadable) if (u.message !== undefined) say(u.message);
  for (const p of planned) clearUnreadable(ctx.db, automation.id, p.item.plan);
  const due = dueTicks(planned);
  const over = planned.find(overCap);
  if (active === "unknown" && due.length > 0) {
    say("Runs could not be listed, so this schedule did not start.");
    return [...notes, ...settle(ctx, automation, planned, true)];
  }
  // without a license a due time is passed over, not kept: renewing starts no backlog
  if ((due.length > 0 || over) && (await skipForLicense(ctx, automation.ownerId))) {
    for (const p of planned) notes.push({ plan: p.item.plan, times: p.plan.backlog, reason: "license" });
    saveCursor(ctx.db, automation.id, ctx.now());
    return notes;
  }
  if (over) {
    try {
      await deliverPause(ctx, automation, over, keys);
      report.paused.push(automation.id);
    } catch (error) {
      say(error);
    }
    return notes;
  }
  // what it asked about fits under its limit now
  if (requestOpen) saveRequestOpen(ctx.db, automation.id, undefined, ctx.now());
  let failed = false;
  for (const { tick, cron } of due) {
    try {
      const runId = await fireTick(ctx, automation, tick, cron);
      report.started.push({ automationId: automation.id, tickId: tick.tickId, runId });
    } catch (error) {
      failed = true;
      say(error);
      break;
    }
  }
  return [...notes, ...settle(ctx, automation, planned, failed)];
}

/**
 * Plan and start the schedules that are due. Does not move a cursor past a tick that failed to start.
 * The first time a schedule is seen, its clock starts and nothing older runs.
 */
export async function runDueSchedules(ctx: AutoCtx): Promise<DueReport> {
  const report: DueReport = { armed: [], started: [], paused: [], errors: [] };
  const keys = await openKeys(ctx);
  // one that is off is looked at once after the update, so its old place in time is not found again later
  const looked = `(status IN ('on', 'paused') OR id IN (SELECT automation_id FROM automations_schedule_state WHERE before_update = 1))`;
  for (const automation of allAutomations(ctx.db, looked)) {
    const now = ctx.now();
    const justOn = automation.status === "on" && now - automation.updatedAt <= JUST_ON_MS;
    const items = remember(ctx, automation, justOn ? automation.updatedAt : now);
    await closeLeftover(ctx, automation, items.length === 0, keys);
    if (items.length === 0) continue;
    const from = Math.min(...items.map((item) => item.cursor));
    const { state, armed } = armState(ctx.db, automation.id, now, from);
    if (armed) report.armed.push(automation.id);
    if (automation.status !== "on") continue;
    if (state.paused) savePaused(ctx.db, automation.id, false, undefined, now);
    await noteMissed(ctx, automation, await runDue(ctx, automation, items, state.requestOpen, keys, report));
  }
  return report;
}

export interface ChoiceInput {
  automationId: string;
  choice: ScheduleChoiceKey;
  n?: number;
  limits?: ChoiceLimits;
}

/**
 * Apply one recovery choice to the backlog still behind the cursor.
 * Run first N and run latest N start those ticks and resume. Skip backlog resumes without starts.
 * Change limits stays paused. Keep paused closes the request and stays paused.
 */
export async function chooseScheduleRecovery(
  ctx: AutoCtx,
  input: ChoiceInput,
): Promise<{ ok: true; started: TickRun[]; paused: boolean } | { ok: false; error: string }> {
  const rows = allAutomations(ctx.db, "id = ?", input.automationId);
  const automation = rows[0];
  if (!automation) return { ok: false, error: "That automation is not available." };
  const items = remember(ctx, automation, ctx.now());
  const state = readState(ctx.db, automation.id) ?? armState(ctx.db, automation.id, ctx.now()).state;
  const requestKeys = new Set(state.requestOpen ? [scheduleRequestKey(automation.id)] : []);
  const { planned, unreadable } = planAll(ctx, automation, items, requestKeys, 0);
  // the choice is about the schedule that asked: the one over its cap
  const asked = planned.find(overCap) ?? planned.find((p) => p.plan.backlog.length > 0) ?? planned[0];
  if (!asked) return { ok: false, error: unreadable[0]?.message ?? "This automation has no schedule." };
  const { item, schedule } = asked;
  const choice = applyScheduleChoice(
    schedule,
    asked.plan.backlog,
    claimedTickIds(ctx.db, automation.id),
    input.choice,
    {
      now: ctx.now(),
      cursor: item.cursor,
      ...(input.n === undefined ? {} : { n: input.n }),
      ...(input.limits === undefined ? {} : { limits: input.limits }),
    },
  );
  if (!choice.ok) return { ok: false, error: choice.error };
  if (input.choice === "change_limits") {
    writeConfig(item.trigger, choice.spec);
    automation.version += 1;
    touch(ctx, automation);
    saveVersion(ctx, automation, "Schedule limits changed");
    carryChecked(ctx.db, automation.id, automation.version - 1, automation.id, automation.version);
    await regrant(ctx, automation, "save", automation.definition);
    emitAuto(ctx, "automation.updated", automation.id, { version: automation.version, fields: ["definition"] });
    savePaused(ctx.db, automation.id, true, "backfill_over_cap", ctx.now());
    return { ok: true, started: [], paused: true };
  }
  if (choice.paused) {
    savePaused(ctx.db, automation.id, true, choice.pausedReason, ctx.now());
    if (choice.clearRequest) await clearRequest(ctx, automation.id);
    return { ok: true, started: [], paused: true };
  }
  resumeAutomation(ctx, automation);
  savePaused(ctx.db, automation.id, false, undefined, ctx.now());
  const started: TickRun[] = [];
  for (const tick of choice.ticks) {
    const runId = await fireTick(ctx, automation, tick, choice.spec.cron);
    started.push({ automationId: automation.id, tickId: tick.tickId, runId });
  }
  if (choice.cursor !== undefined) saveCursor(ctx.db, automation.id, choice.cursor, item.plan);
  // times of the others while it waited for this choice: "skip" passes them over, and skipping the backlog means all of it
  for (const p of planned)
    if (p !== asked && (input.choice === "skip_backlog_and_resume" || p.schedule.missed === "skip"))
      saveCursor(ctx.db, automation.id, ctx.now(), p.item.plan);
  if (choice.clearRequest) await clearRequest(ctx, automation.id);
  return { ok: true, started, paused: false };
}

/** A request nobody can answer any more: its schedule is gone, or the automation was turned on again without it. */
async function closeLeftover(ctx: AutoCtx, automation: Automation, noSchedule: boolean, keys: Set<string> | "unknown"): Promise<void> {
  const key = scheduleRequestKey(automation.id);
  if (keys === "unknown" || !keys.has(key) || readState(ctx.db, automation.id)?.requestOpen) return;
  if (automation.status !== "on" && !noSchedule) return;
  await clearRequest(ctx, automation.id);
  keys.delete(key);
}

async function clearRequest(ctx: AutoCtx, automationId: string): Promise<void> {
  saveRequestOpen(ctx.db, automationId, undefined, ctx.now());
  if (!ctx.call) return;
  try {
    const keys = await loadOpenScheduleKeys(hostCall(ctx));
    if (!keys.has(scheduleRequestKey(automationId))) return;
    const listed = (await ctx.call("tasks.list", {
      scope: "all",
      kinds: ["unblock"],
      states: ["todo", "doing", "in_review", "awaiting_approval"],
      limit: 200,
    })) as { tasks?: { id?: string; source?: { id?: string } }[] };
    const task = (listed.tasks ?? []).find(
      (row) => row.source?.id === scheduleRequestKey(automationId) && typeof row.id === "string",
    );
    if (task?.id) await resolveScheduleRequest(hostCall(ctx), task.id);
  } catch {
    /* The schedule is already resumed. A leftover request can be closed by hand. */
  }
}
