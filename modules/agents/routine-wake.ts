// A routine's clock lives in the scheduler as one wake (P1 step 4). This file keeps the wake in step with the routine row, and nothing else: the routine row is where a person's standing lives, the wake is where
// its time lives, and no transaction spans the two modules, so every operation writes them in a fixed order (CONTRACTS-2026-11-13/P1-clock-wake.md, 9a) and a reconcile pass repairs what a crash left apart.
//   starting follows the wake  (save, resume): the wake first, then the row, so nothing fires for a routine that is not saved yet;
//   stopping leads the wake    (pause, delete, owner left): the row first, then the wake, so nothing new fires even if the wake change is lost;
// and agents.routine.fire starts nothing for a routine that is gone, off, paused or no longer agrees, so the gap between the two writes cannot make a Run.
import { ensure, nextRun, routineBy } from "./projections.ts";
import type { AgentsCtx } from "./projections.ts";
import { movedOn } from "./routine-fired.ts";
import { isSelfPaused } from "./routine-guard.ts";

type Row = Record<string, unknown>;
/** All of these writes or none of them. */
export const together = (db: AgentsCtx["db"], fn: () => void): void => (db.batch ? db.batch(fn) : fn());
/** The routine takes the wake's time, and it is remembered that this server moved it. */
const follow = (ctx: AgentsCtx, routineId: string, nextAt: number): void =>
  together(ctx.db, () =>
    movedOn(ctx.db, routineId, () =>
      ctx.db.run("UPDATE agents_routine SET nextRunAt = ?, updatedAt = ? WHERE id = ?", nextAt, ctx.now(), routineId),
    ),
  );
const MIRROR_STALE_MS = 15 * 60_000;
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export interface WantWake {
  routineId: string;
  agentId: string;
  ownerId: string;
  /** the routine's cron; "" for a watcher, which has no clock */
  cron: string;
  /** the zone the cron is read in: the routine's own */
  tz: string;
  /** a one-time alarm: its instant, in place of a cron */
  at?: number;
  /** on: the routine is enabled, has a clock and is not paused */
  active: boolean;
  /** the instant the first fire is due, carried over exactly (the backfill); only the host may say it */
  nextAt?: number | null;
}

export const wakeIdOf = (db: AgentsCtx["db"], routineId: string): string | undefined => {
  const r = (db.all("SELECT scheduleId FROM agents_routine_wake WHERE routineId = ?", routineId) as Row[])[0];
  return r ? str(r["scheduleId"]) : undefined;
};
const mapWake = (ctx: AgentsCtx, routineId: string, scheduleId: string): void => {
  ctx.db.run(
    "INSERT OR REPLACE INTO agents_routine_wake (routineId, scheduleId, createdAt) VALUES (?, ?, ?)",
    routineId,
    scheduleId,
    ctx.now(),
  );
};
const unmapWake = (ctx: AgentsCtx, routineId: string): void => {
  ctx.db.run("DELETE FROM agents_routine_wake WHERE routineId = ?", routineId);
};

interface WakeRow {
  id: string;
  when: { cron?: string; tz?: string; at?: number };
  active: boolean;
  nextAt?: number;
}
async function readWake(ctx: AgentsCtx, scheduleId: string): Promise<WakeRow | undefined> {
  try {
    return ((await ctx.call!("scheduler.get", { scheduleId })) as { schedule: WakeRow }).schedule;
  } catch {
    return undefined; // not there any more
  }
}

const whenOf = (w: WantWake): { at: number } | { cron: string; tz: string } =>
  w.at !== undefined ? { at: w.at } : { cron: w.cron, tz: w.tz };
const sameWhen = (have: WakeRow["when"], w: WantWake): boolean =>
  w.at !== undefined ? have.at === w.at : have.cron === w.cron && have.tz === w.tz;

/** Brings the routine's wake to what the routine wants. Idempotent: running it twice changes nothing the second time. */
export async function applyWake(ctx: AgentsCtx, w: WantWake): Promise<boolean> {
  if (!ctx.call) return false;
  ensure(ctx.db);
  const mapped = wakeIdOf(ctx.db, w.routineId);
  const have = mapped ? await readWake(ctx, mapped) : undefined;
  if (mapped && !have) unmapWake(ctx, w.routineId); // its wake is gone: made again below if wanted
  if (!w.active) {
    if (have?.active) {
      await ctx.call("scheduler.pause", { scheduleId: have.id, reason: "The routine is off" });
      return true;
    }
    return false;
  }
  if (!have) {
    const made = (await ctx.call("scheduler.schedule", {
      owner: { kind: "agent_routine", id: w.routineId },
      cap: "agents.routine.fire",
      input: { routineId: w.routineId },
      when: whenOf(w),
      kind: "routine",
      person: w.ownerId,
      agentId: w.agentId,
      ifMissed: "run_once",
      maxAttempts: 3,
      idempotencyKey: `routine-wake:${w.routineId}`,
      ...(w.nextAt != null ? { nextAt: w.nextAt } : {}),
    })) as { scheduleId: string };
    mapWake(ctx, w.routineId, made.scheduleId);
    return true;
  }
  let changed = false;
  if (!sameWhen(have.when, w)) {
    await ctx.call("scheduler.reschedule", { scheduleId: have.id, when: whenOf(w) });
    changed = true;
  }
  if (!have.active) {
    await ctx.call("scheduler.resume", { scheduleId: have.id });
    changed = true;
  }
  return changed;
}

/**
 * ONE source of time: a routine's next time is the wake's, never the row's own. After the wake is made, rescheduled or resumed, and after a fire, the wake's answer is written into the row.
 * A time the wake does not give (it is paused) leaves the row as it is. Returns the time written.
 */
export async function mirrorFromWake(ctx: AgentsCtx, routineId: string): Promise<number | undefined> {
  const id = wakeIdOf(ctx.db, routineId);
  const wake = id ? await readWake(ctx, id) : undefined;
  if (!wake?.active || wake.nextAt === undefined) return undefined;
  follow(ctx, routineId, wake.nextAt);
  return wake.nextAt;
}

/** The wake's own next time, for a row about to be written (a save). */
export async function wakeNextAt(ctx: AgentsCtx, routineId: string): Promise<number | undefined> {
  const id = wakeIdOf(ctx.db, routineId);
  const wake = id ? await readWake(ctx, id) : undefined;
  return wake?.active ? wake.nextAt : undefined;
}

/** A routine of its own accord came back (a sign-in was saved): its wake is brought to the row, the wake's time becomes the row's, and the item of its pause is withdrawn. */
export async function afterResume(ctx: AgentsCtx, routineId: string): Promise<void> {
  const want = wantOf(ctx, routineId);
  if (want) {
    await applyWake(ctx, want);
    await mirrorFromWake(ctx, routineId);
  }
}

/** The routine is deleted: its wake goes. */
export async function dropWake(ctx: AgentsCtx, routineId: string): Promise<void> {
  const mapped = wakeIdOf(ctx.db, routineId);
  if (mapped && ctx.call) {
    try {
      await ctx.call("scheduler.cancel", { scheduleId: mapped });
    } catch (e) {
      // the mapping stays, so the reconcile asks again: a wake nobody can find is a wake that fires for ever
      ctx.log.warn("a routine's wake could not be cancelled; the reconcile tries again", {
        routineId,
        error: e instanceof Error ? e.message : String(e),
      });
      return;
    }
  }
  unmapWake(ctx, routineId);
}

/** What a routine row wants of its wake, read from the row (the truth for standing). */
export function wantOf(ctx: AgentsCtx, routineId: string): WantWake | undefined {
  const r = routineBy(ctx.db, routineId);
  if (!r) return undefined;
  const watcher =
    (ctx.db.all("SELECT 1 AS x FROM agents_routine_watch WHERE routineId = ?", routineId) as Row[]).length > 0;
  const paused = isSelfPaused(ctx.db, routineId);
  // a one-time alarm stays wanted after its time until a fire has used it up (markRoutineRan): a server that was off then still runs it once
  const active = r.enabled && !watcher && !paused && (r.runAt !== undefined || (r.cron !== "" && nextRun(r.cron, ctx.now(), r.tz) !== null));
  return {
    routineId: r.id,
    agentId: r.agentId,
    ownerId: r.ownerId,
    cron: r.cron,
    tz: r.tz,
    ...(r.runAt !== undefined ? { at: r.runAt } : {}),
    active,
    ...(r.nextRunAt !== undefined ? { nextAt: r.nextRunAt } : {}),
  };
}

/**
 * The reconcile (the net for a crash between the two writes, and the backfill: a routine saved before the wake table has no wake and gets one at its stored next time, exactly). For every routine the wake
 * is brought to what the row wants; a wake whose routine is gone is cancelled; a routine whose next time the wake does not share gets its mirror repaired from the wake. Returns how many it touched.
 */
export async function reconcileWakes(ctx: AgentsCtx): Promise<string[]> {
  if (!ctx.call) return [];
  ensure(ctx.db);
  const touched: string[] = [];
  for (const row of ctx.db.all("SELECT id FROM agents_routine ORDER BY createdAt, id LIMIT 2000") as Row[]) {
    const want = wantOf(ctx, str(row["id"]));
    if (!want) continue;
    const before = wakeIdOf(ctx.db, want.routineId);
    const had = before ? await readWake(ctx, before) : undefined;
    // a routine whose wake is missing is made at its stored next time (the backfill); the host may say it
    const changed = await applyWake(ctx, want);
    if (changed && want.active) await mirrorFromWake(ctx, want.routineId);
    const now = wakeIdOf(ctx.db, want.routineId);
    const wake = now ? await readWake(ctx, now) : undefined;
    if (!before || !had || had.active !== want.active || (want.active && !sameWhen(had.when, want))) touched.push(want.routineId);
    // the mirror follows the wake: an active wake's next time is the routine's next time
    if (wake?.active && wake.nextAt !== undefined && want.active) {
      const r = routineBy(ctx.db, want.routineId);
      // not while a fire may still be tried: the wake goes on the moment it makes a fire, so a mirror that is at or behind now is the time an open fire is for, and the fire moves it when it starts the Run.
      // A fire's three tries end within three leases (six minutes), so a mirror left behind for longer than the quarter of an hour has no fire waiting for it.
      const waiting =
        r?.nextRunAt !== undefined && r.nextRunAt <= ctx.now() && ctx.now() - r.nextRunAt < MIRROR_STALE_MS;
      // and only forward: a mirror ahead of the wake is a Run that an rc.27 build already started and moved on; moving it back would start that time again
      if (r && (r.nextRunAt === undefined || wake.nextAt > r.nextRunAt) && !waiting) {
        follow(ctx, want.routineId, wake.nextAt);
        touched.push(want.routineId);
      }
    }
  }
  // a mapping whose routine is gone: its wake is cancelled
  for (const m of ctx.db.all("SELECT routineId FROM agents_routine_wake") as Row[]) {
    const id = str(m["routineId"]);
    if (!routineBy(ctx.db, id)) {
      await dropWake(ctx, id);
      touched.push(id);
    }
  }
  // a routine wake the scheduler lists whose routine is gone and which has no mapping to find it by: cancelled
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const got = (await ctx.call("scheduler.list", { ...(cursor ? { cursor } : {}), limit: 200 })) as {
      schedules?: { id: string; owner: { kind: string; id: string }; active?: boolean }[];
      next?: string;
    };
    for (const sch of got.schedules ?? []) {
      if (sch.owner.kind !== "agent_routine" || sch.active === false || routineBy(ctx.db, sch.owner.id)) continue;
      await dropOrphanWake(ctx, sch.owner.id);
      touched.push(sch.owner.id);
    }
    cursor = got.next;
    if (!cursor) break;
  }
  return touched;
}

/** A fire came for a routine that does not exist: every wake owned by that routine id is cancelled, mapped or not. A failure is only logged; the next fire tries again. */
export async function dropOrphanWake(ctx: AgentsCtx, routineId: string): Promise<void> {
  if (!ctx.call) return;
  try {
    const found = (await ctx.call("scheduler.list", { owner: { kind: "agent_routine", id: routineId } })) as {
      schedules?: { id: string }[];
    };
    for (const sch of found.schedules ?? []) await ctx.call("scheduler.cancel", { scheduleId: sch.id });
    unmapWake(ctx, routineId);
  } catch (e) {
    ctx.log.warn("a wake with no routine could not be cancelled", {
      routineId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}
