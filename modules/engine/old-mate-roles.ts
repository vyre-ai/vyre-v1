// A teammate made by an earlier version carries the words of its first job as its role, and everyone who sees the agent reads them. After a start each such role is replaced by the plain line.
// Only a role that is exactly what that version made from the job is touched, so one a person wrote stays. The server writes it itself: the person who gave the job may have left.
// The job chat is read as that person. When they can not read it any more, a teammate made for that very job loses its role without the comparison, but only while it still has the role it was made with.
import { MATE_ROLE } from "./handlers/crew.ts";
import { ensure } from "./projections.ts";
import type { EngineCtx } from "./projections.ts";
import { engineHost } from "./runtime.ts";
import type { EngineHostSeam } from "./runtime.ts";

const done = new WeakSet<object>();

/** The role the earlier version made from a job's words. */
const oldRole = (brief: string): string => brief.trim().replace(/\s+/g, " ").slice(0, 200).trim();

/** A teammate made this close to its first job was made for it. */
const MADE_FOR_IT_MS = 60_000;

type Job = { agent_id: string; thread_id: string; asker: string; started_at: number };

/** The person can never read it (gone, taken out, chat deleted), as against a round that failed and is tried again. */
const shutForGood = (e: unknown): boolean => {
  const x = e as { code?: unknown; error?: { code?: unknown } };
  return /^(auth\.|permission\.|validation\.not_found)/.test(String(x?.error?.code ?? x?.code ?? ""));
};

async function fromTheJob(host: EngineHostSeam, job: Job, role: string, madeAt: number, asMade: boolean): Promise<boolean> {
  try {
    // from the start of the chat: the job is its first words, however long the chat got
    const said = (await host.call("chat.messages.list", { threadId: job.thread_id, after: 0, limit: 10 }, job.asker)) as { messages?: Array<{ body?: string }> };
    return (said.messages ?? []).some((m) => oldRole(String(m.body ?? "")) === role);
  } catch (e) {
    if (!shutForGood(e)) throw e;
    return asMade && Math.abs(job.started_at - madeAt) < MADE_FOR_IT_MS;
  }
}

export async function repairOldMateRoles(ctx: EngineCtx): Promise<string[]> {
  const host = engineHost();
  if (!host || done.has(ctx.db)) return [];
  ensure(ctx.db);
  const jobs = ctx.db.all("SELECT agent_id, thread_id, asker, started_at FROM engine_crew_job ORDER BY started_at, rowid") as Job[];
  const seen = new Set<string>();
  const repaired: string[] = [];
  let failed = false;
  for (const j of jobs) {
    if (seen.has(j.agent_id)) continue; // its first job is the one it was made for
    seen.add(j.agent_id);
    try {
      const now = (await host.call("agents.role_line.replace", { agentId: j.agent_id })) as { role?: string; madeAt?: number; first?: string };
      const role = now.role?.trim();
      if (!role || role === MATE_ROLE) continue;
      if (!(await fromTheJob(host, j, role, Number(now.madeAt ?? 0), now.first === role))) continue;
      await host.call("agents.role_line.replace", { agentId: j.agent_id, was: role, next: MATE_ROLE });
      repaired.push(j.agent_id);
    } catch (e) {
      failed = true;
      host.log?.("an old teammate's role could not be replaced", { agentId: j.agent_id, error: e instanceof Error ? e.message.slice(0, 200) : "error" });
    }
  }
  // the chat engine alone knows which teammates are helpers: every other one an assistant made from a chat goes back on Team (agents, show-asked.ts)
  try {
    await host.call("agents.role_line.replace", { helpers: [...seen] });
  } catch (e) {
    failed = true;
    host.log?.("agents made from a chat could not be put back on Team", { error: e instanceof Error ? e.message.slice(0, 200) : "error" });
  }
  // tried again next round while anything failed
  if (!failed) done.add(ctx.db);
  return repaired;
}
