// A message nobody picks up (DESIGN-AGENTS-2.0 part 4). The queue row is the handoff: this sweep looks at rows that wait past their limit, tries them again, then tells the chat's lead, then a person. Each step is
// written on the row, so it is taken once, also after a restart; a stop between a notice and its mark sends the same words under the same key, which chat and tasks keep once.
// A notice never repeats what the message says: the person it reaches may not be the one it was written to.
import { lineId } from "../../lib/line-id.ts";
import type { Db } from "./projections.ts";
import { ensure } from "./projections.ts";
import type { EngineHostSeam } from "../../host/src/seams/engine.ts";

const MIN = 60_000;
/** A person is waiting. */
export const PERSON_LIMIT_MS = 5 * MIN;
/** Only agents are waiting. */
export const AGENT_LIMIT_MS = 30 * MIN;
/** How long the second try gets before anyone hears of it. */
const RETRY_GRACE_MS = MIN;
const MAX_ROWS = 500;

interface Waiting {
  threadId: string;
  qseq: number;
  agentId: string;
  from: string;
  limit: number;
  retriedAt: number | null;
  leadToldAt: number | null;
  personToldAt: number | null;
  /** the message that waits */
  messageId: string;
}
type ToldColumn = "retried_at" | "lead_told_at" | "person_told_at";

export interface HandoffSweep {
  db: Db;
  host: Pick<EngineHostSeam, "call" | "log">;
  now: () => number;
  /** Start what waits in this chat again. Safe to repeat: a row that runs is left alone. */
  retry: (threadId: string) => Promise<void>;
}

const time = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const firstOf = (rows: readonly Waiting[], pick: (r: Waiting) => number | null): number | null =>
  rows.reduce<number | null>((low, r) => {
    const at = pick(r);
    return at === null ? low : low === null ? at : Math.min(low, at);
  }, null);

/** What waits past its limit, oldest first, together for one agent in one chat. */
function overdue(db: Db, now: number): Waiting[][] {
  // work that waits for a full AI plan is late only when it does not start after the plan is free
  const rows = db.all(
    `SELECT * FROM (
       SELECT q.*, m.author_id, MAX(q.enqueued_at, COALESCE(q.held_until, 0)) AS waits_since, CASE WHEN m.author_kind = 'person' AND m.author_id LIKE 'usr_%' THEN ? ELSE ? END AS wait_limit
       FROM engine_thread_queue q LEFT JOIN engine_messages m ON m.id = q.message_id
       WHERE q.state = 'queued' AND q.enqueued_at <= ?
     ) WHERE waits_since + wait_limit <= ? ORDER BY person_told_at IS NOT NULL, enqueued_at, thread_id, qseq LIMIT ?`,
    PERSON_LIMIT_MS,
    AGENT_LIMIT_MS,
    now - PERSON_LIMIT_MS,
    now,
    MAX_ROWS,
  ) as Array<Record<string, unknown>>;
  const groups = new Map<string, Waiting[]>();
  for (const r of rows) {
    const w: Waiting = {
      threadId: String(r["thread_id"]),
      qseq: Number(r["qseq"]),
      agentId: String(r["agent_id"]),
      from: String(r["from_principal"]),
      limit: Number(r["wait_limit"]),
      retriedAt: time(r["retried_at"]),
      leadToldAt: time(r["lead_told_at"]),
      personToldAt: time(r["person_told_at"]),
      messageId: String(r["message_id"]),
    };
    const key = `${w.threadId}|${w.agentId}`;
    groups.set(key, [...(groups.get(key) ?? []), w]);
  }
  return [...groups.values()];
}

/** The person the work is for: who asked, else whose turn ran in this chat last. */
function personFor(db: Db, rows: readonly Waiting[]): string | undefined {
  const asked = rows.find((r) => r.from.startsWith("usr_"))?.from;
  if (asked) return asked;
  const last = db.all(
    "SELECT asker FROM engine_turns WHERE thread_id = ? AND asker LIKE 'usr_%' ORDER BY started_at DESC LIMIT 1",
    rows[0]!.threadId,
  )[0] as { asker?: string } | undefined;
  return last?.asker;
}

export async function sweepHandoffs(o: HandoffSweep): Promise<string[]> {
  ensure(o.db);
  const { db, host } = o;
  const now = o.now();
  const did: string[] = [];
  const mark = (rows: readonly Waiting[], column: ToldColumn, at: number): void => {
    for (const r of rows)
      db.run(
        `UPDATE engine_thread_queue SET ${column} = COALESCE(${column}, ?) WHERE thread_id = ? AND qseq = ?`,
        at,
        r.threadId,
        r.qseq,
      );
  };
  const has = (sql: string, ...args: string[]): boolean =>
    db.all(`SELECT 1 FROM engine_thread_queue WHERE ${sql} LIMIT 1`, ...args).length > 0;
  const failed = (what: string, r: Waiting, e: unknown): void =>
    host.log?.(what, { threadId: r.threadId, agentId: r.agentId, error: e instanceof Error ? e.message : String(e) });

  const tried = new Set<string>();
  for (const group of overdue(db, now)) {
    const { threadId, agentId } = group[0]!;
    const fresh = group.filter((r) => r.retriedAt === null);
    if (fresh.length > 0) {
      if (!tried.has(threadId)) {
        tried.add(threadId);
        try {
          await o.retry(threadId);
          did.push(`retry:${threadId}`);
        } catch (e) {
          failed("waiting work could not be tried again", group[0]!, e);
        }
      }
      mark(fresh, "retried_at", now);
    }
    // The lead's notice about a stopped task is followed up by that task itself (handlers/task-baton.ts), so it is not told again here. Whatever else waits beside it still is
    const notices = new Set(
      db
        // the line may be in the chat the task came from, not the task's own: every told task is matched against this chat
        .all("SELECT task_id, sig, woke_at FROM engine_task_baton WHERE lead_told_at IS NOT NULL")
        .map((b) => b as Record<string, unknown>)
        .map((b) => lineId(threadId, `waiting:baton:${String(b["task_id"])}:${String(b["sig"])}:${Number(b["woke_at"])}`)),
    );
    const rows = group.filter((r) => !notices.has(r.messageId));
    if (rows.length === 0) continue;
    const first = rows[0]!;
    const triedAt = firstOf(rows, (r) => r.retriedAt);
    if (triedAt === null || now - triedAt < RETRY_GRACE_MS) continue;

    // a message that came later joins the notice that is already out
    const personToldAt = firstOf(rows, (r) => r.personToldAt);
    if (personToldAt !== null) {
      mark(rows, "person_told_at", personToldAt);
      continue;
    }
    const waiting = (): boolean =>
      has("thread_id = ? AND qseq = ? AND state = 'queued'", threadId, String(first.qseq));
    const leadToldAt = firstOf(rows, (r) => r.leadToldAt);
    if (leadToldAt !== null) mark(rows, "lead_told_at", leadToldAt);

    const person = personFor(db, rows);
    const minutes = Math.round(first.limit / MIN);
    const name = await nameOf(host, agentId, person, "An agent");
    if (leadToldAt === null) {
      if (person) {
        if (!waiting()) continue;
        try {
          const { told } = (await host.call("chat.waiting_line", {
            threadId,
            agentId,
            name,
            personId: person,
            minutes,
            key: `${agentId}:${first.qseq}`,
          })) as { told: boolean };
          if (told) {
            mark(rows, "lead_told_at", now);
            did.push(`lead:${threadId}`);
            continue;
          }
        } catch (e) {
          // a closed chat takes no line: then a person hears of it now, not never
          failed("the lead could not be told of waiting work, so a person hears of it", first, e);
        }
      }
    } else if (now - leadToldAt < first.limit) continue;


    // it works on something else here: whoever looks at the chat sees that
    if (has("thread_id = ? AND agent_id = ? AND state = 'running'", threadId, agentId)) continue;
    // a person already has a task for this chat (the lead that was told and did not answer either)
    if (has("thread_id = ? AND state = 'queued' AND person_told_at IS NOT NULL", threadId)) {
      mark(rows, "person_told_at", now);
      continue;
    }
    if (!person) {
      failed("waiting work has no person to tell", first, "nobody asked for it");
      mark(rows, "person_told_at", now);
      continue;
    }
    if (!waiting()) continue;
    try {
      await host.call("tasks.create", {
        kind: "unblock",
        title: `${name} has not started on a message`,
        summary: `It has waited for more than ${minutes} minutes, and trying again did not help. Open the chat to see it.`,
        assigned: { kind: "person", id: person },
        source: { kind: "chat", id: threadId },
        idempotencyKey: `handoff-person:${threadId}:${agentId}:${first.qseq}`,
      });
      mark(rows, "person_told_at", now);
      did.push(`person:${threadId}`);
    } catch (e) {
      failed("a person could not be told of waiting work", first, e);
    }
  }
  return did;
}

async function nameOf(
  host: Pick<EngineHostSeam, "call">,
  agentId: string,
  person: string | undefined,
  fallback: string,
): Promise<string> {
  try {
    const a = (await host.call("agents.get", { agentId }, person)) as { agent?: { name?: string } };
    return a.agent?.name || fallback;
  } catch {
    return fallback; // a private assistant is not named to someone who may not see it
  }
}
