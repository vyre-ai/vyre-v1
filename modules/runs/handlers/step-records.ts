// What a Run read from records is shown only to people who may read those records and fields now. Others still see that it ran and whether it worked.
import { allSteps, findRun } from "../projections.ts";
import type { RunsCtx } from "../projections.ts";

type Seen = Map<string, Map<string, Set<string>>>; // list, record, field names
type Started = { type: string; record_id: string; fields: string };

/** The Run, what it came from and every Run it started: a loop hands rows on to the Runs under it. */
function family(ctx: RunsCtx, runId: string): string[] {
  let root = runId;
  for (let up = findRun(ctx.db, root)?.parentRun; up && up !== root; up = findRun(ctx.db, root)?.parentRun) root = up;
  const all = [root];
  for (let i = 0; i < all.length; i++)
    for (const r of ctx.db.all("SELECT id FROM runs_items WHERE parent_run = ?", all[i]!) as { id: string }[])
      if (!all.includes(r.id)) all.push(r.id);
  return all;
}

function collect(value: unknown, seen: Seen): void {
  if (!value || typeof value !== "object") return;
  const r = value as { id?: unknown; type?: unknown; fields?: unknown };
  if (typeof r.id === "string" && r.id.startsWith("rec_") && typeof r.type === "string" && r.fields) {
    const list = seen.get(r.type) ?? new Map<string, Set<string>>();
    seen.set(r.type, list);
    list.set(r.id, new Set([...(list.get(r.id) ?? []), ...Object.keys(r.fields)]));
    return;
  }
  for (const x of Object.values(value)) collect(x, seen);
}

function recordsOf(ctx: RunsCtx, runId: string): Seen {
  const seen: Seen = new Map();
  for (const id of family(ctx, runId)) {
    for (const r of ctx.db.all("SELECT type, record_id, fields FROM runs_reads WHERE run_id = ?", id) as Started[]) {
      const fields = Object.fromEntries((JSON.parse(r.fields) as string[]).map((name) => [name, true]));
      collect({ id: r.record_id, type: r.type, fields }, seen);
    }
    for (const step of allSteps(ctx.db, id))
      for (const json of [step.inputJson, step.outputJson]) if (json !== undefined) collect(JSON.parse(json), seen);
  }
  return seen;
}

const QUOTED = "It did not finish. The reason may quote records this run read, so it is not shown here.";
const COUNTED = /^\d+ steps? done$/;

/** A Run's own result line and failure reason travel to lists, tasks and notifications, so once it has read records they quote nothing. */
export function unquoted<T extends string | undefined>(ctx: RunsCtx, runId: string, text: T): T | string {
  return text === undefined || COUNTED.test(text) || recordsOf(ctx, runId).size === 0 ? text : QUOTED;
}

/** A step's reason and notes, blanked for somebody who may not read what the Run read. */
export async function hideQuotes<S extends { error?: unknown; notes?: unknown }>(ctx: RunsCtx, runId: string, steps: S[]): Promise<S[]> {
  if (!steps.some((s) => s.error || s.notes) || (await mayReadWhatItRead(ctx, runId))) return steps;
  return steps.map(({ notes: _notes, ...s }) => {
    const error = s.error as { code: string } | undefined;
    return { ...s, ...(error ? { error: { code: error.code, message: QUOTED } } : {}) } as S;
  });
}

/** True when the person asking may read every record and field the Run was given. */
export async function mayReadWhatItRead(ctx: RunsCtx, runId: string): Promise<boolean> {
  for (const [type, records] of recordsOf(ctx, runId)) {
    const ids = [...records.keys()];
    for (let at = 0; at < ids.length; at += 200) {
      const chunk = ids.slice(at, at + 200);
      const answer = (await ctx.call?.("records.get_many", { type, ids: chunk }).catch((e: unknown) => {
        const code = (e as { error?: { code?: string } } | null)?.error?.code ?? "";
        if (code.startsWith("permission.") || code === "validation.not_found") return null;
        throw e;
      })) as { rows?: { id: string; fields?: Record<string, unknown> }[] } | null | undefined;
      const now = new Map((answer?.rows ?? []).map((r) => [r.id, r.fields ?? {}]));
      for (const id of chunk) {
        const fields = now.get(id);
        if (!fields || [...records.get(id)!].some((name) => !(name in fields))) return false;
      }
    }
  }
  return true;
}
