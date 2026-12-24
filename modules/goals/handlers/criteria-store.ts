// What proves each piece of a goal's plan done ("Done when"), kept in goals_criterion. Written before the work by whoever set it; only that person may change it, and the one doing the work may not (ENGINE.md, "The centre").
// This file only reads and writes the rows. Who may do what is decided in pages.ts.
import { isHostOwnService } from "../../../lib/trust.ts";
import { ensure } from "../projections.ts";
import type { GoalsCtx, Who } from "../projections.ts";

type Obj = Record<string, unknown>;

export interface Criterion {
  text: string;
  /** how it is checked, or what is still open */
  how: string;
  met: boolean;
  metAt?: number;
  metBy?: Who;
  evidence?: string;
}
export interface CriteriaOf {
  /** who wrote them; none while there are no criteria */
  setBy?: Who;
  items: Criterion[];
}

/** The caller as it is stored: "person:usr_a", "agent:agt_b", or "role:system" for the server. */
export const tokenOf = (ctx: Pick<GoalsCtx, "principal">): string =>
  isHostOwnService(ctx.principal) ? "role:system" : `${ctx.principal.kind}:${ctx.principal.id}`;
export function whoOfToken(t: string): Who {
  const i = t.indexOf(":");
  return { kind: t.slice(0, i), id: t.slice(i + 1) } as Who;
}

export function criteriaOf(ctx: Pick<GoalsCtx, "db">, goalId: string, taskId: string): CriteriaOf {
  ensure(ctx.db);
  const rows = ctx.db.all(
    "SELECT * FROM goals_criterion WHERE goal_id = ? AND task_id = ? ORDER BY idx",
    goalId,
    taskId,
  ) as Obj[];
  if (rows.length === 0) return { items: [] };
  return {
    setBy: whoOfToken(String(rows[0]!["set_by"])),
    items: rows.map((r) => {
      const c: Criterion = { text: String(r["text"]), how: String(r["how"] ?? ""), met: Number(r["met"]) === 1 };
      if (typeof r["met_at"] === "number") c.metAt = r["met_at"];
      if (typeof r["met_by"] === "string") c.metBy = whoOfToken(r["met_by"]);
      if (typeof r["evidence"] === "string" && r["evidence"] !== "") c.evidence = r["evidence"];
      return c;
    }),
  };
}

/**
 * Replace a piece's criteria. A criterion whose words did not change keeps whether it was met and how it was checked. Nothing here asks who may; the caller has.
 * `onlyIfNone` is for the plan's own first write: it never overwrites what someone already set.
 */
export function saveCriteria(
  ctx: Pick<GoalsCtx, "db" | "now">,
  goalId: string,
  taskId: string,
  items: Array<{ text: string; how?: string }>,
  by: string,
  onlyIfNone = false,
): void {
  ensure(ctx.db);
  const had = criteriaOf(ctx, goalId, taskId);
  if (onlyIfNone && had.items.length > 0) return;
  const old = new Map(had.items.map((c) => [c.text, c]));
  const keptBy = new Map<string, string>();
  for (const r of ctx.db.all(
    "SELECT text, set_by, met_by FROM goals_criterion WHERE goal_id = ? AND task_id = ?",
    goalId,
    taskId,
  ) as Obj[])
    keptBy.set(String(r["text"]), String(r["met_by"] ?? ""));
  ctx.db.run("DELETE FROM goals_criterion WHERE goal_id = ? AND task_id = ?", goalId, taskId);
  const at = ctx.now();
  items.forEach((it, idx) => {
    const was = old.get(it.text);
    ctx.db.run(
      `INSERT INTO goals_criterion (goal_id, task_id, idx, text, how, met, met_at, met_by, evidence, set_by, set_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      goalId,
      taskId,
      idx,
      it.text,
      it.how ?? was?.how ?? "",
      was?.met ? 1 : 0,
      was?.metAt ?? null,
      keptBy.get(it.text) || null,
      was?.evidence ?? null,
      by,
      at,
    );
  });
}
