// The task that tells an owner their automation failed. There is one open per automation: a later failure is added to it, and it is not closed with the rest of what the failed run asked for.
import { allTasks, emitTask, isOpen, touch, tzOf } from "../projections.ts";
import type { Task, TasksCtx } from "../projections.ts";

/** The working note that marks it: the automations id, or the runs own for a run that is no automation. Only the run engine sets it. */
export const FAILURE_OF = "run.failed";
const TIMES = "run.failed.times";

export const isFailureNote = (key: string): boolean => key === FAILURE_OF || key === TIMES;

const lastWords = (at: number, tz: string): string =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: tz })
    .format(at)
    .replace(",", "");

/**
 * Another failure of something that already has open tasks: the one of the person now asked counts it and is returned. Nothing when they have none.
 * Every open task of it leads to the new run, so that the next good run closes them all, also one an earlier owner still holds.
 */
export function addFailure(ctx: TasksCtx, of: string, runId: string, message: string, to: { kind: string; id?: string | undefined }): Task | undefined {
  const open = allTasks(ctx.db, "c.state NOT IN ('done', 'canceled') AND m.source_kind = 'run' AND m.working_notes LIKE ?", `%${of}%`).filter(
    (x) => isOpen(x.state) && x.workingNotes[FAILURE_OF] === of,
  );
  let found: Task | undefined;
  for (const t of open) {
    const theirs = t.assigned.kind === to.kind && ("id" in t.assigned ? t.assigned.id : undefined) === to.id;
    t.source = { kind: "run", id: runId };
    if (theirs && !found) {
      const times = Number(t.workingNotes[TIMES] ?? "1") + 1;
      const tz = t.assigned.kind === "person" ? tzOf(ctx.db, t.assigned.id) : "UTC";
      t.summary = `${message}\nFailed ${times} times, last ${lastWords(ctx.now(), tz)}.`;
      t.workingNotes = { ...t.workingNotes, [TIMES]: String(times) };
      found = t;
    }
    touch(ctx, ctx.db, t);
    if (t === found) emitTask(ctx, ctx.db, "task.updated", t, { fields: ["summary"] }, { type: "updated", by: ctx.principal.id });
  }
  return found;
}
