// Durable cursor and tick claims for the schedules of an automation. The planner stays pure. This module only remembers what it decided.
import type { Db } from "../projections.ts";

export interface ScheduleState {
  automationId: string;
  cursor: number;
  paused: boolean;
  pausedReason?: string;
  requestOpen: boolean;
  /** The schedule the open request is about. */
  askedPlan?: string;
  /** Its cursor is from before the update, and the clock has not looked since. */
  beforeUpdate: boolean;
}

interface StateRow {
  automation_id: string;
  cursor_ms: number;
  paused: number;
  paused_reason: string | null;
  request_open: number;
  asked_plan: string | null;
  before_update: number;
}

function fromRow(row: StateRow): ScheduleState {
  const state: ScheduleState = {
    automationId: row.automation_id,
    cursor: row.cursor_ms,
    paused: row.paused === 1,
    requestOpen: row.request_open === 1,
    beforeUpdate: row.before_update === 1,
  };
  if (row.paused_reason) state.pausedReason = row.paused_reason;
  if (row.asked_plan !== null) state.askedPlan = row.asked_plan;
  return state;
}

export function readState(db: Db, automationId: string): ScheduleState | undefined {
  const rows = db.all(
    `SELECT "automation_id", "cursor_ms", "paused", "paused_reason", "request_open", "asked_plan", "before_update" FROM "automations_schedule_state" WHERE "automation_id" = ?`,
    automationId,
  ) as StateRow[];
  return rows[0] ? fromRow(rows[0]) : undefined;
}

/** First time this schedule is seen, the cursor is `from` (when it was turned on, else now), so earlier history is not a backlog. `armed` is true only on that insert. */
export function armState(
  db: Db,
  automationId: string,
  now: number,
  from = now,
): { state: ScheduleState; armed: boolean } {
  const have = readState(db, automationId);
  if (have) return { state: have, armed: false };
  db.run(
    `INSERT INTO "automations_schedule_state" ("automation_id", "cursor_ms", "paused", "paused_reason", "request_open", "updated_at", "armed_at") VALUES (?, ?, 0, NULL, 0, ?, ?)`,
    automationId,
    from,
    now,
    from,
  );
  return { state: { automationId, cursor: from, paused: false, requestOpen: false, beforeUpdate: false }, armed: true };
}

export interface Cursor {
  plan: string;
  cursor: number;
  trying?: number;
}

export function cursorsOf(db: Db, automationId: string): Cursor[] {
  const rows = db.all(
    `SELECT "plan", "cursor_ms", "trying" FROM "automations_schedule_cursors" WHERE "automation_id" = ?`,
    automationId,
  ) as { plan: string; cursor_ms: number; trying: number | null }[];
  return rows.map((r) => ({ plan: r.plan, cursor: r.cursor_ms, ...(r.trying === null ? {} : { trying: r.trying }) }));
}

export function addCursor(db: Db, automationId: string, plan: string, cursor: number): void {
  db.run(
    `INSERT INTO "automations_schedule_cursors" ("automation_id", "plan", "cursor_ms") VALUES (?, ?, ?)`,
    automationId,
    plan,
    cursor,
  );
}

export function dropCursor(db: Db, automationId: string, plan: string): void {
  db.run(`DELETE FROM "automations_schedule_cursors" WHERE "automation_id" = ? AND "plan" = ?`, automationId, plan);
}

/** Planned times up to `cursor` are decided: for one schedule, or without a plan for every schedule it has. */
export function saveCursor(db: Db, automationId: string, cursor: number, plan?: string): void {
  db.run(
    `UPDATE "automations_schedule_cursors" SET "cursor_ms" = ?, "trying" = NULL WHERE "automation_id" = ? AND "plan" = COALESCE(?, "plan")`,
    cursor,
    automationId,
    plan ?? null,
  );
}

/** The start of this planned time failed and is tried again. */
export function saveTrying(db: Db, automationId: string, plan: string, fireAt: number): void {
  db.run(
    `UPDATE "automations_schedule_cursors" SET "trying" = ? WHERE "automation_id" = ? AND "plan" = ?`,
    fireAt,
    automationId,
    plan,
  );
}

export function savePaused(
  db: Db,
  automationId: string,
  paused: boolean,
  reason: string | undefined,
  now: number,
): void {
  db.run(
    `UPDATE "automations_schedule_state" SET "paused" = ?, "paused_reason" = ?, "updated_at" = ? WHERE "automation_id" = ?`,
    paused ? 1 : 0,
    reason ?? null,
    now,
    automationId,
  );
}

/** The request to the owner is open and about this schedule, or without a plan it is closed. */
export function saveRequestOpen(db: Db, automationId: string, plan: string | undefined, now: number): void {
  db.run(
    `UPDATE "automations_schedule_state" SET "request_open" = ?, "asked_plan" = ?, "updated_at" = ? WHERE "automation_id" = ?`,
    plan === undefined ? 0 : 1,
    plan ?? null,
    now,
    automationId,
  );
}

/** The old place in time has been used up. */
export function saveUpdated(db: Db, automationId: string): void {
  db.run(`UPDATE "automations_schedule_state" SET "before_update" = 0 WHERE "automation_id" = ?`, automationId);
}

export function claimedTickIds(db: Db, automationId: string): Set<string> {
  const rows = db.all(
    `SELECT "tick_id" FROM "automations_schedule_claims" WHERE "automation_id" = ?`,
    automationId,
  ) as { tick_id: string }[];
  return new Set(rows.map((row) => row.tick_id));
}

export function lastClaimedAt(db: Db, automationId: string): number | undefined {
  const rows = db.all(
    `SELECT MAX("claimed_at") AS "at" FROM "automations_schedule_claims" WHERE "automation_id" = ?`,
    automationId,
  ) as { at: number | null }[];
  const at = rows[0]?.at;
  return typeof at === "number" ? at : undefined;
}

/** Remember a tick that started. A second insert of the same tick id does nothing. */
export function claimStarted(
  db: Db,
  tick: { tickId: string; automationId: string; fireAt: number; runId: string; at: number },
): void {
  db.run(
    `INSERT OR IGNORE INTO "automations_schedule_claims" ("tick_id", "automation_id", "fire_at", "run_id", "claimed_at") VALUES (?, ?, ?, ?, ?)`,
    tick.tickId,
    tick.automationId,
    tick.fireAt,
    tick.runId,
    tick.at,
  );
}

/** The time a scheduled Run for `before` reads as "previous": the last planned time before it that started, else when the schedule was armed (turned on), else its cursor. Never earlier than the schedule's own start. */
export function previousTickAt(db: Db, automationId: string, before: number): number | undefined {
  const last = db.all(
    `SELECT MAX("fire_at") AS "at" FROM "automations_schedule_claims" WHERE "automation_id" = ? AND "fire_at" < ?`,
    automationId,
    before,
  ) as { at: number | null }[];
  if (typeof last[0]?.at === "number") return last[0].at;
  const row = db.all(
    `SELECT "armed_at", "cursor_ms" FROM "automations_schedule_state" WHERE "automation_id" = ?`,
    automationId,
  ) as { armed_at: number | null; cursor_ms: number }[];
  if (!row[0]) return undefined;
  return typeof row[0].armed_at === "number" ? row[0].armed_at : row[0].cursor_ms;
}
