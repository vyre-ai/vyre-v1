// Nobody forgets (DESIGN-AGENTS-2.0 part 5): a task, a question or a request waits for a person who has not been in Vyre since it reached them. A day on, they are reminded once. Another day without them, whoever asked is told once.
// Code only. "They saw it" is never guessed from what was on a screen: only whether they were here at all. Several tasks for the same person are one message, about the one they have had longest.
import { NOT_ARCHIVED, allTasks, emitTask, findTask, openIndex, isBlocked, isOpen } from "../projections.ts";
import type { Task, TasksCtx } from "../projections.ts";
import { stepHolder } from "./clock.ts";

export const UNSEEN_MS = 86_400_000;

/** When the task reached the one who holds it: the last time somebody was given it, or it was handed to them to check. Not the last time anything was written on it. */
const gotAt = (ctx: TasksCtx, t: Task): number => {
  const r = ctx.db.all("SELECT MAX(at) AS at FROM tasks_history WHERE task_id = ? AND type IN ('assigned', ?)", t.id, `transitioned:${t.state}`)[0] as { at?: number | null } | undefined;
  return Number(r?.at ?? t.createdAt);
};
/** The tasks we already spoke about to (or for) this person since they were last here. Those messages are still the newest thing they have not answered. */
const saidSince = (ctx: TasksCtx, what: string, since: number): string[] =>
  (ctx.db.all("SELECT task_id FROM tasks_said WHERE what = ? AND at > ?", what, since) as { task_id: string }[]).map((r) => r.task_id);
const saidAt = (ctx: TasksCtx, taskId: string, what: string): number | undefined => {
  const r = ctx.db.all("SELECT at FROM tasks_said WHERE task_id = ? AND what = ?", taskId, what)[0] as { at?: number } | undefined;
  return r ? Number(r.at) : undefined;
};
/** Said about the task as they hold it now. What was said before it was taken away and given back does not count. */
const saidSinceGot = (ctx: TasksCtx, taskId: string, what: string, got: number): number | undefined => {
  const at = saidAt(ctx, taskId, what);
  return at !== undefined && at >= got ? at : undefined;
};
const say = (ctx: TasksCtx, taskId: string, what: string): void => {
  ctx.db.run("INSERT OR REPLACE INTO tasks_said (task_id, what, at) VALUES (?, ?, ?)", taskId, what, ctx.now());
};

/** The person who asked: the one who made the task, else (an agent or an automation made it) the person responsible for it. */
const askerOf = (t: Task): string | undefined =>
  [t.createdBy, t.responsible].find((id): id is string => typeof id === "string" && id.startsWith("usr_"));

/** When the person was last in Vyre, 0 if never. Undefined when it cannot be read: nothing is said then. */
async function lastHere(ctx: TasksCtx, person: string): Promise<number | undefined> {
  try {
    const out = (await ctx.call?.("devices.presence", { people: [person] })) as { people?: { personId: string; lastSeenAt?: number }[] } | undefined;
    return out?.people ? (out.people.find((p) => p.personId === person)?.lastSeenAt ?? 0) : undefined;
  } catch {
    return undefined; // tried again on the next beat
  }
}

interface Due {
  task: Task;
  holder: string;
  step: "unseen" | "still_unseen";
  to: string;
  /** a visit at or after this means they have been here */
  since: number;
  /** when they got it: the one they have had longest is the one a message is about */
  got: number;
}

function due(ctx: TasksCtx): Due[] {
  const now = ctx.now();
  const idx = openIndex(ctx.db);
  const out: Due[] = [];
  // a work task waits while it is to do or to be checked; a request waits in whatever state its kind starts in
  const waiting = "(c.state IN ('todo', 'in_review', 'awaiting_approval') OR (m.kind != 'work' AND c.state = 'doing'))";
  for (const task of allTasks(ctx.db, `${waiting} AND ${NOT_ARCHIVED}`)) {
    // the safety gate reminds about the calls it holds by itself
    if (task.source?.kind === "gate") continue;
    const holder = stepHolder(task);
    const asker = askerOf(task);
    // a task somebody made for themselves is one they have seen
    if (holder.kind !== "person" || task.createdBy === holder.id) continue;
    if ((task.snoozedUntil !== undefined && task.snoozedUntil > now) || isBlocked(task, idx)) continue;
    const got = gotAt(ctx, task);
    const reminded = saidSinceGot(ctx, task.id, `unseen:${holder.id}`, got);
    if (reminded === undefined) {
      if (now - got >= UNSEEN_MS) out.push({ task, holder: holder.id, step: "unseen", to: holder.id, since: got, got });
    } else if (asker && asker !== holder.id && now - reminded >= UNSEEN_MS && saidSinceGot(ctx, task.id, `unseen_told:${holder.id}`, got) === undefined) {
      // they had not been here when reminded, so any visit since the task reached them is after that
      out.push({ task, holder: holder.id, step: "still_unseen", to: asker, since: reminded, got });
    }
  }
  return out.sort((a, b) => a.got - b.got || (a.task.id < b.task.id ? -1 : 1));
}

/** A reminder about an earlier task speaks for a later one only while that task is still theirs, open and not put away. */
const stillWaits = (t: Task | undefined, holder: string): boolean => t !== undefined && isOpen(t.state) && t.archived === undefined && stepHolder(t).id === holder;

/** The older stuck rule (handlers/clock.ts nudgeStuck) also reminds about checks and requests for help. It writes who it told: on the task itself, or for help on the task it helps with. */
const helpOn = (t: Task): string | undefined => (t.kind === "unblock" ? t.parentTaskId : undefined);
const saidAsStuck = (ctx: TasksCtx, t: Task, holder: string, got: number): boolean =>
  saidSinceGot(ctx, helpOn(t) ?? t.id, `stuck_told:${holder}`, got) !== undefined;

/** Returns how many messages went out. One reminder per person, and one word to each asker about them, until that person has been in Vyre again. */
export async function nudgeUnseen(ctx: TasksCtx): Promise<number> {
  const seen = new Map<string, number | undefined>();
  let sent = 0;
  for (const d of due(ctx)) {
    if (!seen.has(d.holder)) seen.set(d.holder, await lastHere(ctx, d.holder));
    const here = seen.get(d.holder);
    if (here === undefined || here >= d.since) continue;
    const what = `${d.step === "unseen" ? "unseen" : "unseen_told"}:${d.holder}`;
    const open =
      (d.step === "unseen" && saidAsStuck(ctx, d.task, d.holder, d.got)) ||
      saidSince(ctx, what, here).some((id) => {
        if (id === d.task.id) return false; // said before the task was taken from them and given back
        const earlier = findTask(ctx.db, id);
        if (!stillWaits(earlier, d.holder)) return false;
        return d.step === "unseen" || askerOf(earlier!) === d.to;
      });
    say(ctx, d.task.id, what);
    if (open) continue;
    // the stuck rule keys its reminders by these, so it does not say the same again
    const help = helpOn(d.task);
    if (d.step === "unseen" && help) say(ctx, help, `nudge:unblock_waiting:${d.task.updatedAt}`);
    if (d.step === "unseen" && d.task.kind === "work" && d.task.state !== "todo") say(ctx, d.task.id, `nudge:waiting_on_decision:${d.task.updatedAt}`);
    sent += 1;
    emitTask(ctx, ctx.db, "task.nudged", d.task, { title: d.task.title, why: d.step, notify: d.to }, { type: "nudged", by: ctx.principal.id, note: d.step });
  }
  return sent;
}
