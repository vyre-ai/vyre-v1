// What the goal's page says beyond goals.get's own lines: a countdown in words, why it is stuck and what answers it, a draft's steps, and the owner's own work.
import type { CapMap } from "../../../../generated/types.ts";
import { measureOf } from "../shell/measure.ts";
import type { GoalsGet } from "./live.ts";
import type { Count, Mine, PlanStep, Stuck } from "./queries.ts";

type Call = (cap: string, input: unknown) => Promise<unknown>;

/** The number gets smaller: said so by the goal, or its target is nothing at all. */
export const countsDown = (g: GoalsGet): boolean => {
  const { finish, progress } = g.goal;
  return finish.kind !== "checklist" && (finish.direction === "down" || ((finish.target ?? progress.target) === 0 && finish.direction !== "up"));
};

/** "7 unpaid invoices left" or "$52 was $71", never "7 of 0"; nothing while no number has been read. */
export function countOf(g: GoalsGet): Count | undefined {
  const { finish, progress } = g.goal;
  const value = progress.value;
  if (!countsDown(g) || value === undefined) return undefined;
  const target = finish.target ?? progress.target ?? 0;
  const start = progress.start;
  const m = measureOf({ value, target, start, direction: finish.direction, unit: finish.unit, words: finish.line });
  // "$52" carries its unit; a plain count takes the goal's own word after it
  const unit = m.num === String(value) ? (finish.unit ?? "") : "";
  const label = !unit ? m.of : m.of === "left" ? `${unit} left` : `${unit}, ${m.of}`;
  const total = start === undefined ? 0 : start - target;
  return { num: m.num, of: m.of, label, reached: value <= target, ...(total > 0 ? { total, done: Math.min(total, Math.max(0, start! - value)) } : {}) };
}

/** A stuck goal: its reason, and the open question the goal asked its owner (the one Done, continue and Can't do this answer). */
export async function stuckOf(call: Call | undefined, g: GoalsGet): Promise<Stuck | undefined> {
  const { goal } = g;
  if (goal.status !== "stuck") return undefined;
  const reason = goal.statusReason || "No reason was given.";
  if (!call) return { reason };
  try {
    const r = (await call("tasks.list", { scope: "mine", sourceId: goal.id, kinds: ["unblock"], includeSnoozed: true })) as CapMap["tasks.list"]["out"];
    const ask = r.tasks.find((t) => t.state !== "done" && t.state !== "canceled" && t.title.startsWith("Stuck: ") && t.assigned?.id === goal.owner);
    if (!ask) return { reason };
    const options = /\nOptions: ([\s\S]+)$/.exec(ask.summary ?? "")?.[1];
    return { reason, task: ask.id, who: goal.owner, ...(options ? { options } : {}) };
  } catch { // standard-ok: the page still says why it is stuck; the answers are also in Needs you
    return { reason };
  }
}

export const planOf = (g: GoalsGet, name: (k: string) => string): PlanStep[] | undefined =>
  g.goal.status === "draft" ? (g.draftPlan ?? []).map((p) => ({ title: p.title, who: p.assigned.id === g.goal.owner ? "You" : name(p.assigned.id), done: p.doneMeans ?? [] })) : undefined;

const MINE_MOST = 10;

/** The owner's open pieces of a running goal. goals.get has no due date, so each is read with tasks.get. */
export async function mineOf(call: Call | undefined, g: GoalsGet): Promise<Mine[]> {
  const { goal } = g;
  if (["draft", "done", "missed", "stopped"].includes(goal.status)) return [];
  const open = g.tasks.filter((t) => t.assigned?.id === goal.owner && t.state !== "done" && t.state !== "canceled").slice(0, MINE_MOST);
  return Promise.all(
    open.map(async (t) => {
      const status = t.blocked ? "Waiting for another piece of work" : t.state === "in_review" ? "Waiting for a review" : t.state === "doing" ? "Started" : "Not started";
      const line: Mine = { id: t.taskId, title: t.title, status };
      if (!call) return line;
      try {
        const due = ((await call("tasks.get", { taskId: t.taskId })) as { task?: { due?: number } }).task?.due;
        return due === undefined ? line : { ...line, due };
      } catch { // standard-ok: the work still shows; only "Late" cannot be said
        return line;
      }
    }),
  );
}
