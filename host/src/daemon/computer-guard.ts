// An agent may change a computer (its name, its limits, what it takes) with no question only in a turn a person's own message started, in a chat that read nothing from outside, and not in a routine (ask 100). Else the change waits for a person's yes: a routine's later turns, a wake, a helper's report.
import type { CtxSeed } from "../invoke.ts";

export function unwatchedChange(d: { chain(thread: string): string[]; outside(ids: string[]): boolean; all(sql: string, ...a: string[]): unknown[] }): (cap: string, seed: CtxSeed) => boolean {
  // every message the running turn reads is a person's own, and none is a routine's. A wake (after an answer, a helper, a command that ended) carries no routine mark, so it is asked about
  const personAsks = (thread: string): boolean => {
    try {
      const rows = d.all(
        `SELECT q.routine AS routine, q.kind AS kind, m.author_kind AS author FROM engine_thread_queue q LEFT JOIN engine_messages m ON m.id = q.message_id AND m.thread_id = q.thread_id
         WHERE q.thread_id = ? AND (q.state IN ('running', 'stopping') OR q.folded_into IN (SELECT qseq FROM engine_thread_queue WHERE thread_id = q.thread_id AND state IN ('running', 'stopping')))`,
        thread,
      ) as { routine: number; kind: string; author: string | null }[];
      return rows.length > 0 && rows.every((r) => r.routine !== 1 && (r.kind === "message" || r.kind === "interrupt") && r.author === "person");
    } catch {
      return false; // what cannot be told is asked about
    }
  };
  return (cap, seed) => {
    if (cap !== "machines.set") return false;
    if (seed.step) return seed.step.byPerson !== true;
    if (seed.principal.kind !== "agent") return false;
    return seed.thread === undefined || d.outside(d.chain(seed.thread)) || !personAsks(seed.thread);
  };
}
