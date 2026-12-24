// Many deletes in one job. In Auto an agent moves things to the Trash by itself, and after MANY of them in one job it asks once for the rest. One yes covers that job, one no ends it.
// A job is the work in one chat and the helpers' chats under it, from one message of the person to their next. Rows live in gate_grants: `binned` is one delete (thread_id the job, subject_id the chat it
// was made in, used_at taken back when the delete failed), `bin_rest` is the question (subject_id its hold). The hold says what became of it, so there is no second state to keep in step.
import { findHold, newHoldId, raise } from "../projections.ts";
import type { GateCtx } from "../projections.ts";
import { visibleText } from "../../../lib/visible-text.ts";

export const MANY = 20;
/** A job that nobody writes in, like a routine's own chat, starts again after a day. */
const JOB_MS = 86_400_000;

export interface Job {
  person: string;
  threadId: string;
}
const newId = (): string => `grt_${newHoldId().slice(4)}`;

/** May this delete go without a question? It counts the ones that do. */
export function binTake(
  ctx: GateCtx,
  b: Job & { from: string; target: string },
): { granted: boolean; spent?: string[] } {
  if (questionOf(ctx, b) === "yes") return { granted: true };
  if (binned(ctx, b).length >= MANY) return { granted: false };
  const id = newId();
  ctx.db.run(
    "INSERT INTO gate_grants (id, kind, person, act, target, thread_id, subject_id, used_at, expires_at, created_at) VALUES (?, 'binned', ?, 'delete', ?, ?, ?, ?, ?, ?)",
    id,
    b.person,
    b.target,
    b.threadId,
    b.from,
    ctx.now(),
    ctx.now() + JOB_MS,
    ctx.now(),
  );
  return { granted: true, spent: [id] };
}

function binned(ctx: GateCtx, j: Job): string[] {
  const rows = ctx.db.all(
    "SELECT target FROM gate_grants WHERE kind = 'binned' AND person = ? AND thread_id = ? AND used_at IS NOT NULL AND expires_at > ?",
    j.person,
    j.threadId,
    ctx.now(),
  ) as unknown as { target: string }[];
  return rows.map((r) => r.target);
}

/** What became of this job's question. Only a person's yes counts, and a question that ran out was never answered. */
function questionOf(ctx: GateCtx, j: Job): "yes" | "no" | "waiting" | null {
  const rows = ctx.db.all(
    "SELECT subject_id FROM gate_grants WHERE kind = 'bin_rest' AND person = ? AND thread_id = ? AND expires_at > ?",
    j.person,
    j.threadId,
    ctx.now(),
  ) as unknown as { subject_id: string }[];
  const holds = rows.map((r) => findHold(ctx.db, r.subject_id));
  if (holds.some((h) => h?.state === "approved" && h.decidedBy?.startsWith("usr_"))) return "yes";
  if (holds.some((h) => h?.state === "denied")) return "no";
  return holds.some((h) => h?.state === "held") ? "waiting" : null;
}

/** Called in the same breath as the hold is written, so two deletes at once make one question. */
export function askForRest(ctx: GateCtx, j: Job, holdId: string): void {
  const q = questionOf(ctx, j);
  if (q === "waiting")
    raise(
      ctx,
      "validation.precondition_failed",
      "You already asked to delete the rest of this job. Wait for the answer, then delete again.",
      { reason: "asks_waiting" },
    );
  if (q === "no")
    raise(
      ctx,
      "validation.precondition_failed",
      "The answer was no: delete nothing more in this job. Go on with the other work, and say what you left.",
      { reason: "rest_refused" },
    );
  ctx.db.run(
    "INSERT INTO gate_grants (id, kind, person, act, target, thread_id, subject_id, expires_at, created_at) VALUES (?, 'bin_rest', ?, 'delete', '*', ?, ?, ?, ?)",
    newId(),
    j.person,
    j.threadId,
    holdId,
    ctx.now() + JOB_MS,
    ctx.now(),
  );
}

/** The person wrote in this chat: a new job. A message in a side chat ends only what was deleted there. */
export function newJob(ctx: GateCtx, person: string, threadId: string): void {
  ctx.db.run(
    "DELETE FROM gate_grants WHERE kind IN ('binned', 'bin_rest') AND person = ? AND thread_id = ?",
    person,
    threadId,
  );
  ctx.db.run("DELETE FROM gate_grants WHERE kind = 'binned' AND person = ? AND subject_id = ?", person, threadId);
}

const WORDS: Readonly<Record<string, readonly [string, string]>> = {
  "records.delete": ["record", "records"],
  "files.delete": ["file", "files"],
  "automations.delete": ["automation", "automations"],
  "channels.archive": ["channel", "channels"],
};

/** "20 things so far: 18 Contacts, 2 files". Records go by the name of their table. */
export async function soFar(ctx: GateCtx, j: Job): Promise<string> {
  const count = new Map<string, number>();
  for (const t of binned(ctx, j)) count.set(t, (count.get(t) ?? 0) + 1);
  const parts: string[] = [];
  let total = 0;
  for (const [target, n] of [...count].sort((a, b) => b[1] - a[1])) {
    total += n;
    const [cap = "", type] = target.split(":");
    const word = (WORDS[cap] ?? ["thing", "things"])[n === 1 ? 0 : 1];
    parts.push(`${n} ${type === undefined ? word : ((await tableName(ctx, type, n)) ?? word)}`);
  }
  return `${total} so far: ${parts.slice(0, 4).join(", ")}${parts.length > 4 ? " and more" : ""}`;
}

async function tableName(ctx: GateCtx, type: string, n: number): Promise<string | undefined> {
  try {
    const r = (await ctx.call?.("schema.types.get", { type })) as {
      type?: { title?: unknown; plural?: unknown };
    } | null;
    const name = n === 1 ? r?.type?.title : r?.type?.plural;
    return typeof name === "string" && name.trim() !== "" ? visibleText(name.trim(), 40) : undefined;
  } catch {
    return undefined; // "records" is said instead
  }
}
