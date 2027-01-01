// Work that repeats: the same two or more changes, in the same order (one step on its own, such as a file move, needs no skill), asked for by the same person in three separate turns within 30 days. Only that person is offered it.
import type { AutoCtx, Db } from "./projections.ts";

const TIMES = 3;
const KEPT_MS = 30 * 24 * 60 * 60 * 1000;

export interface Offer {
  person: string;
  work: string;
  threadId: string;
  agentId: string;
}

/** Answers the offer to make, when this work has now been done often enough and nobody has been asked about it yet: a delivery that failed halfway asks again. */
export function noteWork(db: Db, now: number, event: { payload?: Record<string, unknown>; runId?: string }): Offer | undefined {
  const { did, askedBy, turnId, threadId, agentId } = event.payload ?? {};
  // a Run's own turn is an Automation already
  if (event.runId || !Array.isArray(did) || did.length < 2 || typeof askedBy !== "string" || typeof turnId !== "string" || typeof threadId !== "string") return undefined;
  const work = JSON.stringify(did);
  db.run(`DELETE FROM automations_done WHERE at < ?`, now - KEPT_MS);
  db.run(`INSERT OR IGNORE INTO automations_done (turn_id, person, work, thread_id, at) VALUES (?, ?, ?, ?, ?)`, turnId, askedBy, work, threadId, now);
  const [seen] = db.all(`SELECT COUNT(*) AS n FROM automations_done WHERE person = ? AND work = ?`, askedBy, work) as Array<{ n: number }>;
  if (seen!.n < TIMES) return undefined;
  db.run(`INSERT OR IGNORE INTO automations_noticed (person, work, thread_id, state, at) VALUES (?, ?, ?, 'open', ?)`, askedBy, work, threadId, now);
  const unasked = db.all(`SELECT 1 FROM automations_noticed WHERE person = ? AND work = ? AND task_id IS NULL`, askedBy, work).length > 0;
  return unasked && typeof agentId === "string" ? { person: askedBy, work, threadId, agentId } : undefined;
}

/** One card, for that person only. Nothing is saved unless they press Keep. */
export async function offerSkill(ctx: AutoCtx, o: Offer): Promise<void> {
  if (!ctx.call) return;
  const made = (await ctx.call("tasks.create", {
    kind: "approve",
    title: "You have asked for the same job three times. Keep it as a skill?",
    assigned: { kind: "person", id: o.person },
    source: { kind: "chat", id: o.threadId },
    actions: [
      { key: "approve", label: "Keep as skill" },
      { key: "reject", label: "Not now" },
    ],
    idempotencyKey: `automations-repeat:${o.person}:${o.threadId}:${o.work}`.slice(0, 200),
  })) as { task?: { id?: string } } | null;
  if (made?.task?.id) ctx.db.run(`UPDATE automations_noticed SET task_id = ?, agent_id = ?, thread_id = ? WHERE person = ? AND work = ?`, made.task.id, o.agentId, o.threadId, o.person, o.work);
}

/** What a press of Keep needs, for the person the card was for and nobody else. */
export function keptWork(db: Db, taskId: string, person: string): { threadId: string; agentId: string } | null {
  const [row] = db.all(`SELECT thread_id, agent_id FROM automations_noticed WHERE task_id = ? AND person = ?`, taskId, person) as Array<{ thread_id: string; agent_id: string }>;
  return row ? { threadId: row.thread_id, agentId: row.agent_id } : null;
}
