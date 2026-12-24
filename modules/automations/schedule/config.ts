// The schedules one automation has, read from its triggers and written back.
import type { Automation } from "../projections.ts";
import { MAX_LOOKBACK_MS } from "./schedule.ts";
import type { AutomationSchedule, MissedPolicy, OverlapPolicy } from "./schedule.ts";

type Trigger = Automation["definition"]["triggers"][number];

/** What "Run each missed time" means when nobody set limits (no screen asks for them): every missed time of the last 30 days, and with more than two days of hourly runs it asks first. */
const BACKFILL = { lookbackMs: MAX_LOOKBACK_MS, cap: 50, spacingMs: 0, overlap: "queue" } as const;

function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function missedOf(value: unknown): MissedPolicy | undefined {
  return value === "skip" || value === "run_once" || value === "backfill_each_tick" ? value : undefined;
}

function overlapOf(value: unknown): OverlapPolicy | undefined {
  return value === "queue" || value === "skip_while_active" || value === "bounded_concurrency" ? value : undefined;
}

/** One stored trigger config, as the one schedule model. */
function scheduleOf(automation: Automation, config: Trigger["config"]): AutomationSchedule | undefined {
  if (!config) return undefined;
  // none saved means skip, as every editor shows it
  const missed = missedOf(config["missed"] ?? "skip");
  const cron = typeof config["cron"] === "string" ? config["cron"] : "";
  const timezone = typeof config["timezone"] === "string" ? config["timezone"] : "";
  if (!missed || !cron || !timezone) return undefined;
  const schedule: AutomationSchedule = {
    automationId: automation.id,
    cron,
    timezone,
    missed,
    ...(missed === "backfill_each_tick" ? BACKFILL : {}),
  };
  const lookbackMs = num(config["lookbackMs"]);
  const cap = num(config["cap"]);
  const spacingMs = num(config["spacingMs"]);
  const startAt = num(config["startAt"]);
  const endAt = num(config["endAt"]);
  const concurrency = num(config["concurrency"]);
  const overlap = overlapOf(config["overlap"]);
  if (lookbackMs !== undefined) schedule.lookbackMs = lookbackMs;
  if (cap !== undefined) schedule.cap = cap;
  if (spacingMs !== undefined) schedule.spacingMs = spacingMs;
  if (startAt !== undefined) schedule.startAt = startAt;
  if (endAt !== undefined) schedule.endAt = endAt;
  if (concurrency !== undefined) schedule.concurrency = concurrency;
  if (overlap !== undefined) schedule.overlap = overlap;
  return schedule;
}

export function writeConfig(trigger: Trigger, schedule: AutomationSchedule): void {
  const config: Record<string, unknown> = {
    ...(trigger.config ?? {}),
    cron: schedule.cron,
    timezone: schedule.timezone,
    missed: schedule.missed,
  };
  if (schedule.lookbackMs !== undefined) config["lookbackMs"] = schedule.lookbackMs;
  if (schedule.cap !== undefined) config["cap"] = schedule.cap;
  if (schedule.spacingMs !== undefined) config["spacingMs"] = schedule.spacingMs;
  if (schedule.overlap !== undefined) config["overlap"] = schedule.overlap;
  if (schedule.concurrency !== undefined) config["concurrency"] = schedule.concurrency;
  if (schedule.startAt !== undefined) config["startAt"] = schedule.startAt;
  if (schedule.endAt !== undefined) config["endAt"] = schedule.endAt;
  trigger.config = config;
}

export interface ScheduleRead {
  /** Its times in one text: what the clock remembers belongs to these times. */
  plan: string;
  trigger: Trigger;
  /** Absent when it cannot be read. */
  schedule?: AutomationSchedule;
}

/** Every schedule of an automation. The same times twice are one schedule. */
export function schedulesOf(automation: Automation): ScheduleRead[] {
  const out = new Map<string, ScheduleRead>();
  for (const trigger of automation.definition.triggers) {
    if (trigger.key !== "schedule") continue;
    const c = trigger.config;
    const plan = JSON.stringify([c?.["cron"], c?.["timezone"], c?.["startAt"], c?.["endAt"]]);
    if (out.has(plan)) continue;
    const schedule = scheduleOf(automation, c);
    out.set(plan, { plan, trigger, ...(schedule ? { schedule } : {}) });
  }
  return [...out.values()];
}
