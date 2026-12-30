// What a yes for a whole goal does not reach by itself: another address or number to send from, and a link. The owner lets one through by allowing one held message in the goal, and it counts for that goal
// only, from the press that allowed it. Nothing is stored for it: the answered holds are the record.
import { normalLink, opensIn, sentFrom } from "../../../lib/grants.ts";
import { sha, type GateCtx } from "../projections.ts";

export interface GoalSend {
  person: string;
  threads: string[];
  /** lib/grants.ts sentFrom; absent when the call says nothing of it. */
  from?: string | undefined;
  /** lib/grants.ts opensIn; absent when it could not be read. */
  opens?: string[] | undefined;
}

/** Answers, for one goal, whether this send is nothing new in it. Call once per send: the hashing is done up front. */
export async function goalSends(ctx: GateCtx, act: string, targets: readonly string[], a: GoalSend): Promise<(goalId: string) => boolean> {
  // whom it goes to is matched by the rule itself. Only a mail address or a number is a whom: a link listed as a receiver is still a link
  const whom = new Set(targets.filter((t) => /^(?:[^\s\/:?#]+@[^\s\/:?#]+|\+?[\d ().-]+)$/.test(t)).map((t) => t.toLowerCase()));
  const opens = a.opens?.filter((o) => !whom.has(o.toLowerCase()));
  const hashes = new Map<string, string>();
  for (const o of opens ?? []) {
    const link = o.includes("#") ? null : normalLink(o);
    if (link !== null) hashes.set(o, await sha(link));
  }
  return (goalId) => {
    if (opens === undefined) return false;
    const of = "SELECT thread_id FROM gate_grants WHERE kind = 'goal' AND subject_id = ? AND person = ?";
    const marks = a.threads.map(() => "?").join(", ");
    const allowed = ctx.db.all(
      `SELECT input FROM gate_holds WHERE state = 'approved' AND decided_by = ? AND act = ? AND decided_at >= (SELECT MIN(created_at) FROM gate_grants WHERE kind = 'goal_def' AND subject_id = ? AND person = ?) AND (thread_id IN (${of}) OR thread_id IN (${marks}))`,
      a.person,
      act,
      goalId,
      a.person,
      goalId,
      a.person,
      ...a.threads,
    ) as unknown as { input: string }[];
    const past = allowed.map((r) => JSON.parse(r.input) as unknown);
    // a send that names no address of its own goes as the agent
    if (a.from && !past.some((p) => sentFrom(p) === a.from)) return false;
    const seen = new Set(past.flatMap((p) => opensIn(p) ?? []));
    return opens.every((o) => {
      if (seen.has(o)) return true;
      const hash = hashes.get(o);
      return (
        hash !== undefined &&
        ctx.db.all(`SELECT 1 AS x FROM gate_links WHERE link = ? AND wrote_by = ? AND (thread_id IN (${of}) OR thread_id IN (${marks}))`, hash, a.person, goalId, a.person, ...a.threads).length > 0
      );
    });
  };
}
