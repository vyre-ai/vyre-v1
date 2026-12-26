// The clock of tasks (lane l-tasks). Once a minute it moves what time alone moves, on each holder's own clock:
//   due      the day a task is due begins in its holder's time zone (task.due at 'day'), then its due time passes (task.due at 'time'). Each is said once per due date.
//   snooze   a snooze that ended clears, so the task is back in every list and the list's revision moves with it (task.snoozed with until null).
//   stuck    a step that sat with someone for a day (findStuck) reminds them once, or the person behind an agent (task.nudged). Said again only after the task moves and sits again.
// It only reads and emits; notifications turn task.due and task.nudged into a line for the person, and automations can start on task.due.
import { isTrustedService } from "../../../lib/trust.ts";
import {
  NOT_ARCHIVED,
  readPolicy,
  actionableSlot,
  allTasks,
  emitTask,
  findTask,
  raise,
  startOfDayIn,
  touchAndTell,
  tzOf,
  whoIs,
} from "../projections.ts";
import type { Assignee, Task, TasksCtx } from "../projections.ts";
import { findStuck } from "./act.ts";
import { nudgeUnseen } from "./unseen.ts";
import { cannotArchive, putAway } from "./archive.ts";
import { NOT_ASKED, archiveUnanswered, askUntouched, momentWords, putOnCard, rotate } from "./still.ts";

type In = Record<string, unknown>;
const DAY = 86_400_000;
const MAX = 200;
/** More reminders than this for one person in one pass are told as one, so a phone never rings twenty times in a minute. */
const ONE_BY_ONE = 3;

const said = (ctx: TasksCtx, taskId: string, what: string): boolean =>
  ctx.db.all("SELECT 1 FROM tasks_said WHERE task_id = ? AND what = ?", taskId, what).length > 0;
const say = (ctx: TasksCtx, taskId: string, what: string): void => {
  ctx.db.run("INSERT OR IGNORE INTO tasks_said (task_id, what, at) VALUES (?, ?, ?)", taskId, what, ctx.now());
};

/** A person asked to be told at the due time. Kept here, not on the task, so nothing a caller sends to tasks.update can set it, and only for the one person who asked. */
export function markReminder(ctx: TasksCtx, taskId: string, person: string): void {
  say(ctx, taskId, `remind:${person}`);
}

/** Whose step it is now: the slot of the state, else the Assigned. */
export function stepHolder(t: Task): Assignee {
  const slot = actionableSlot(t.state);
  return (slot ? t[slot] : undefined) ?? t.assigned;
}

/** The due reminders that are owed now. Returns how many were said. */
export function sayDue(ctx: TasksCtx): number {
  const now = ctx.now();
  let n = 0;
  // MAX is how many are said in one pass, never how many are looked at: a task already told must not stand in front of one that is owed
  // the widest zone is 14 hours ahead, so a task due within a day and a half may already be due "today" somewhere
  for (const t of allTasks(
    ctx.db,
    // an archived task is put away: its due date reminds nobody
    // the one that is owed longest first
    `c.state NOT IN ('done', 'canceled') AND ${NOT_ARCHIVED} AND m.due IS NOT NULL AND m.due <= ? AND m.due > ? AND NOT EXISTS (SELECT 1 FROM tasks_said s WHERE s.task_id = c.id AND s.what = 'time:' || m.due) ORDER BY m.due, c.id`,
    now + DAY + 14 * 3_600_000,
    now - DAY,
  )) {
    if (n >= MAX) break;
    if (t.due === undefined || (t.snoozedUntil !== undefined && t.snoozedUntil > now)) continue;
    const holder = stepHolder(t);
    const tz = holder.kind === "person" ? tzOf(ctx.db, holder.id) : "UTC";
    const dayStart = startOfDayIn(t.due, tz);
    const remind = holder.kind === "person" && said(ctx, t.id, `remind:${holder.id}`);
    const dayKey = `day:${t.due}`,
      timeKey = `time:${t.due}`;
    if (now >= t.due) {
      if (said(ctx, t.id, timeKey)) continue;
      say(ctx, t.id, timeKey);
      say(ctx, t.id, dayKey);
      emitTask(
        ctx,
        ctx.db,
        "task.due",
        t,
        { title: t.title, due: t.due, at: "time", holder, ...(remind ? { remind } : {}) },
        { type: "due", by: ctx.principal.id, note: "time" },
      );
      n += 1;
    } else if (!remind && now >= dayStart && !said(ctx, t.id, dayKey)) {
      say(ctx, t.id, dayKey);
      // a task made or given a date today already says when it is due: only one that was waiting when the day began is reminded
      if (t.createdAt >= dayStart) continue;
      emitTask(
        ctx,
        ctx.db,
        "task.due",
        t,
        { title: t.title, due: t.due, at: "day", holder },
        { type: "due", by: ctx.principal.id, note: "day" },
      );
      n += 1;
    }
  }
  return n;
}

/** Snoozes that ended: the task comes back by itself. */
export function wakeSnoozed(ctx: TasksCtx): number {
  let n = 0;
  for (const t of allTasks(
    ctx.db,
    "c.state NOT IN ('done', 'canceled') AND m.snoozed_until IS NOT NULL AND m.snoozed_until <= ?",
    ctx.now(),
  ).slice(0, MAX)) {
    delete t.snoozedUntil;
    touchAndTell(ctx, ctx.db, "task.snoozed", t, { until: null }, { type: "woke", by: ctx.principal.id });
    n += 1;
  }
  return n;
}

/** Steps that sat too long: one reminder each (more than three at once for one person are one notice), to the person whose step it is, else the person behind the agent or the one who asked. */
export function nudgeStuck(ctx: TasksCtx, o: { idleMs?: number } = {}): number {
  const owed: { t: Task; why: string; notify: string }[] = [];
  for (const s of findStuck(ctx, o)) {
    if (owed.length >= MAX) break;
    const t = findTask(ctx.db, s.taskId);
    if (!t) continue;
    const key = `nudge:${s.why}:${s.since}`;
    if (said(ctx, t.id, key)) continue;
    say(ctx, t.id, key);
    let notify = s.notify;
    if (s.why === "waiting_on_decision") {
      const h = stepHolder(t);
      if (h.kind === "person") notify = h.id;
    }
    if (s.why === "unblock_waiting") {
      const ask = allTasks(
        ctx.db,
        "m.parent_task = ? AND m.kind = 'unblock' AND c.state NOT IN ('done', 'canceled')",
        t.id,
      );
      // one reminder for each request: it goes to the one that request is for
      const one = ask.find((a) => a.updatedAt === s.since) ?? ask[0];
      if (one?.assigned.kind === "person") notify = one.assigned.id;
    }
    // handlers/unseen.ts reads this: a person told here is not told again there
    ctx.db.run("INSERT OR REPLACE INTO tasks_said (task_id, what, at) VALUES (?, ?, ?)", t.id, `stuck_told:${notify}`, ctx.now());
    owed.push({ t, why: s.why, notify });
  }
  // only what reaches a person counts: a quiet agent is the engine's to escalate
  const rings = (r: (typeof owed)[number]): boolean => r.why !== "idle_agent" && r.notify.startsWith("usr_");
  const count = new Map<string, number>();
  for (const r of owed) if (rings(r)) count.set(r.notify, (count.get(r.notify) ?? 0) + 1);
  const told = new Set<string>();
  for (const r of owed) {
    const many = rings(r) ? (count.get(r.notify) ?? 0) : 0;
    const together = many <= ONE_BY_ONE ? {} : told.has(r.notify) ? { quiet: true } : { many };
    if (rings(r)) told.add(r.notify);
    emitTask(
      ctx,
      ctx.db,
      "task.nudged",
      r.t,
      { title: r.t.title, why: r.why, notify: r.notify, ...together },
      { type: "nudged", by: ctx.principal.id, note: r.why },
    );
  }
  return owed.length;
}

/** One pass of the clock. */
/**
 * Moments pass. A moment someone STATED (a person, or an agent that named one) puts the task away a grace period after it: "It was for Thu 5 Nov." A moment the Space only guessed (the default an agent gets)
 * never does that: the task goes on the weekly "Still need these?" card (tasks_ask), and archives itself only when nobody answers for a week (code quiet). A due date alone does neither. Nothing is deleted,
 * Put back undoes it, a task a held act, a Run or other work waits on is skipped, and an archived or asked task is out of the next pass, so each sentence is said once. Returns how many were put away.
 */
export function archivePassed(ctx: TasksCtx): number {
  const policy = readPolicy(ctx.db);
  if (!policy.tidy) return 0;
  const now = ctx.now();
  let n = 0;
  rotate(
    ctx,
    "archive_passed",
    `c.state NOT IN ('done', 'canceled') AND ${NOT_ARCHIVED} AND mo.until IS NOT NULL AND mo.until <= ? ${NOT_ASKED}`,
    [now - policy.momentGraceDays * DAY, now],
    "mo.until",
    (t) => t.relevantUntil ?? 0,
    (t) => {
      if (t.relevantUntil === undefined || cannotArchive(ctx, t) !== null) return;
      if (t.momentStated === false) {
        putOnCard(ctx, t, "Its expected date has passed.");
        return;
      }
      const holder = stepHolder(t);
      const tz = holder.kind === "person" ? tzOf(ctx.db, holder.id) : "UTC";
      putAway(ctx, t, {
        code: "passed",
        why: `It was for ${momentWords(t.relevantUntil, tz)}.`,
        proof: { relevantUntil: t.relevantUntil },
      });
      n += 1;
    },
    MAX,
  );
  return n + archiveUnanswered(ctx);
}

export function tick(ctx: TasksCtx): { due: number; woke: number; nudged: number; passed: number; asked: number } {
  const woke = wakeSnoozed(ctx);
  return { due: sayDue(ctx), woke, nudged: nudgeStuck(ctx), passed: archivePassed(ctx), asked: askUntouched(ctx) };
}

/** The pass, then what has to ask another module: tasks waiting for somebody who has not been here. */
export async function beat(ctx: TasksCtx): Promise<ReturnType<typeof tick>> {
  const done = tick(ctx);
  return { ...done, nudged: done.nudged + (await nudgeUnseen(ctx)) };
}

/** tasks.clock: the same pass, for the server only (the periodic job runs it every minute). */
export async function clock(ctx: TasksCtx, _input: In): Promise<unknown> {
  if (!isTrustedService(whoIs(ctx))) raise(ctx, "permission.no_grant", "Only the server runs the clock.");
  return beat(ctx);
}
