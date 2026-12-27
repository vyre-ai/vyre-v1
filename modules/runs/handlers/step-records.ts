// What a Run read from records and files is shown only to people who may read those records, fields and files now. Others still see that it ran and whether it worked.
import { allSteps, findRun, raise } from "../projections.ts";
import type { RunsCtx } from "../projections.ts";
import { agentBound } from "../../../lib/redact.ts";
import { isTrustedService } from "../../../lib/trust.ts";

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
    for (const r of ctx.db.all("SELECT type, record_id, fields FROM runs_reads WHERE run_id = ? UNION ALL SELECT type, record_id, fields FROM runs_record_reads WHERE run_id = ?", id, id) as Started[]) {
      const fields = Object.fromEntries((JSON.parse(r.fields) as string[]).map((name) => [name, true]));
      collect({ id: r.record_id, type: r.type, fields }, seen);
    }
    for (const step of allSteps(ctx.db, id))
      for (const json of [step.inputJson, step.outputJson]) if (json !== undefined) collect(JSON.parse(json), seen);
  }
  return seen;
}

/** The host tells of a file before a Run opens it (host/src/seams/run-reads.ts): what comes out of it, a row or a word in an error, does not name the file. */
export function noteFile(ctx: Pick<RunsCtx, "db">, input: { runId: string; fileIds: string[] }): void {
  if (!findRun(ctx.db, input.runId)) return;
  for (const id of input.fileIds) ctx.db.run("INSERT OR IGNORE INTO runs_file_reads (run_id, file_id) VALUES (?, ?)", input.runId, id);
}

type Shown = { type: string; id: string | null; fields?: string[] };

/** The host tells what a step was shown (host/src/seams/run-looked.ts). */
export function noteLooked(ctx: Pick<RunsCtx, "db">, input: { runId: string; things: Shown[] }): void {
  if (!findRun(ctx.db, input.runId)) return;
  for (const r of input.things) ctx.db.run("INSERT OR IGNORE INTO runs_looked (run_id, item_type, item_id) VALUES (?, ?, ?)", input.runId, r.type, r.id ?? "");
}

/** What a Run hands on (a retry its results, a step the Run it sets off, a test the start of an older one) stays as closed as the files and records it was read from: a word on its own names neither, and the older Run may be erased first. */
export function carryReads(ctx: RunsCtx, from: string, to: string): void {
  noteFile(ctx, { runId: to, fileIds: filesOf(ctx, from) });
  noteLooked(ctx, { runId: to, things: whatItRead(ctx, from) });
  for (const [type, records] of recordsOf(ctx, from))
    for (const [id, fields] of records) {
      const all = new Set([...fields, ...(handed(ctx, to, type, id) ?? [])]); // one start may be handed values by two older Runs
      ctx.db.run("INSERT OR REPLACE INTO runs_record_reads (run_id, type, record_id, fields) VALUES (?, ?, ?, ?)", to, type, id, JSON.stringify([...all]));
    }
}

function handed(ctx: RunsCtx, runId: string, type: string, recordId: string): string[] | undefined {
  const [row] = ctx.db.all("SELECT fields FROM runs_record_reads WHERE run_id = ? AND type = ? AND record_id = ?", runId, type, recordId) as { fields: string }[];
  return row && (JSON.parse(row.fields) as string[]);
}

function filesOf(ctx: RunsCtx, runId: string): string[] {
  const rows = family(ctx, runId).flatMap((id) => ctx.db.all("SELECT file_id FROM runs_file_reads WHERE run_id = ?", id) as { file_id: string }[]);
  return [...new Set(rows.map((r) => r.file_id))];
}

/** Only for what its words may hold: a name in a list closes neither the Run nor its AI steps, so this is not part of filesOf. */
function lookedAt(ctx: RunsCtx, runId: string): Shown[] {
  const rows = family(ctx, runId).flatMap((id) => ctx.db.all("SELECT item_type, item_id FROM runs_looked WHERE run_id = ?", id) as { item_type: string; item_id: string }[]);
  return once(rows.map((r) => ({ type: r.item_type, id: r.item_id === "" ? null : r.item_id })));
}

const once = (things: Shown[]): Shown[] => [...new Map(things.map((r) => [`${r.type}:${r.id ?? ""}`, r])).values()];

/** What one Run read, with the Runs it belongs to. A record comes with the fields that were read; not known which, it is all of them. */
const readBy = (ctx: RunsCtx, runId: string): Shown[] =>
  once([
    ...filesOf(ctx, runId).map((id) => ({ type: "file", id })),
    ...lookedAt(ctx, runId).map((r) => (r.type === "record" && r.id !== null ? { ...r, fields: ["*"] } : r)),
    // last, so the fields it names stand instead of all of them
    ...[...recordsOf(ctx, runId).values()].flatMap((records) => [...records].map(([id, fields]) => ({ type: "record", id, fields: [...fields] }))),
  ]);

/** Every file and record a Run read, and everything its steps were shown. A step that starts another automation hears how that went, so what the other Run read counts too, also when it reads it later. An erased Run can not say any more, and counts as closed. */
export function whatItRead(ctx: RunsCtx, runId: string): Shown[] {
  const all = new Map<string, Shown>();
  const runs = new Set([runId]);
  // the set grows while it is walked
  for (const from of runs)
    for (const r of readBy(ctx, from)) {
      if (r.type === "run" && r.id !== null && findRun(ctx.db, r.id)) {
        runs.add(r.id);
        continue;
      }
      const thing = r.type === "run" ? { type: "*", id: null } : r;
      const key = `${thing.type}:${thing.id ?? ""}`;
      const had = all.get(key)?.fields ?? [];
      all.set(key, thing.fields ? { ...thing, fields: [...new Set([...had, ...thing.fields])] } : thing);
    }
  return [...all.values()];
}

/** A Run set off another one: the new one takes along what was read before, and the first one counts what the new one reads. */
export function linkRuns(ctx: RunsCtx, from: string, to: string): void {
  carryReads(ctx, from, to);
  noteLooked(ctx, { runId: from, things: [{ type: "run", id: to }] });
}

const isNo = (e: unknown): boolean => {
  const code = (e as { error?: { code?: string } } | null)?.error?.code ?? "";
  return code.startsWith("permission.") || code === "validation.not_found";
};

/** A Run a person set off reads a table as it is, so for an agent a table with hidden parts is closed here, though it may read the rest of it itself. */
async function mayOpen(ctx: RunsCtx, fileIds: string[]): Promise<boolean> {
  if (fileIds.length === 0 || isTrustedService(ctx.principal)) return true;
  if (agentBound(ctx) && (await ctx.filesWholeForAgents?.(fileIds)) !== true) return false;
  for (const fileId of fileIds) {
    const file = await ctx.call?.("files.get", { fileId }).catch((e: unknown) => {
      if (isNo(e)) return null;
      throw e;
    });
    if (!file) return false;
  }
  return true;
}

/** An AI step is given what the steps before it returned, so it does not start once the Run has read a file that is closed to AI or has parts hidden from it. */
export async function openToAi(ctx: RunsCtx, runId: string): Promise<void> {
  const files = filesOf(ctx, runId);
  if (files.length > 0 && (await ctx.filesWholeForAgents?.(files)) !== true)
    raise(ctx, "permission.no_grant", "An earlier step read a file that is not fully open to AI, so this AI step did not start. Change the Agent access of that file in Files, or take the file out of this automation.");
}

const QUOTED = "It did not finish. The reason may quote what this run read, so it is not shown here.";
const COUNTED = /^\d+ steps? done$/;
const DONE = "Done";

/** A Run's own result line and failure reason travel to lists, tasks and notifications, so once it has read records or a file they quote nothing. */
export function unquoted<T extends string | undefined>(ctx: RunsCtx, runId: string, text: T): T | string {
  if (text === undefined || text === DONE || !readSomething(ctx, runId)) return text;
  return COUNTED.test(text) ? DONE : QUOTED; // how many steps ran tells which way it went
}

export const readSomething = (ctx: RunsCtx, runId: string): boolean => filesOf(ctx, runId).length > 0 || recordsOf(ctx, runId).size > 0;

/** An agent that may not see what a Run read hears that it ran and whether it worked. Which steps it took would answer a question about the closed file or record. */
export async function hiddenFromAgent(ctx: RunsCtx, runId: string): Promise<boolean> {
  return agentBound(ctx) && !isTrustedService(ctx.principal) && !(await mayReadWhatItRead(ctx, runId));
}

/** The acts whose answer names the steps of a Run or what it changed. */
export async function mustSeeWhatItRead(ctx: RunsCtx, runId: string): Promise<void> {
  if (await hiddenFromAgent(ctx, runId))
    raise(ctx, "permission.no_grant", "This run read files or records you cannot see, so a person has to do this.");
}

/** A step's reason and notes, blanked for somebody who may not read what the Run read. */
export function hideQuotes<S extends { error?: unknown; notes?: unknown }>(steps: S[]): S[] {
  return steps.map(({ notes: _notes, ...s }) => {
    const error = s.error as { code: string } | undefined;
    return { ...s, ...(error ? { error: { code: error.code, message: QUOTED } } : {}) } as S;
  });
}

/** True when whoever asks may read every record and field the Run was given, and open every file it read. */
export async function mayReadWhatItRead(ctx: RunsCtx, runId: string): Promise<boolean> {
  if (!(await mayOpen(ctx, filesOf(ctx, runId)))) return false;
  for (const [type, records] of recordsOf(ctx, runId)) {
    const ids = [...records.keys()];
    for (let at = 0; at < ids.length; at += 200) {
      const chunk = ids.slice(at, at + 200);
      const answer = (await ctx.call?.("records.get_many", { type, ids: chunk }).catch((e: unknown) => {
        if (isNo(e)) return null;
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
