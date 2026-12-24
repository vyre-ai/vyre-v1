// Nobody approves their own work, also not through a second agent that has the work from them, or through a helper they made. A person's yes always counts.
import { actionableSlot, raise, workersOf } from "../projections.ts";
import type { Assignee, Slot, Task, TasksCtx } from "../projections.ts";

const OWN = "You cannot approve your own work. Ask a person to look at it.";

/** What an agent is told when the decision is not its own: the way that asks the one it waits for. */
export const askTheirWay = (t: Task): string =>
  `This waits for somebody else to decide. Use ${t.kind !== "work" ? "tasks_act" : t.state === "in_review" ? "task_review" : "task_decide"}, which asks them first.`;

/**
 * Why this agent's approval does not count, or null when it does. An agent may approve what it was itself given to check: not in the name of a person, not a request an agent made (the maker asks for a yes to its
 * own work), not work it had in its hands before, and not work whose worker made the task and so chose who checks it. It may still send the work back.
 */
export function ownWork(ctx: TasksCtx, t: Task): string | null {
  const me = ctx.principal;
  if (me.kind !== "agent" && me.kind !== "automation") return null;
  if (ctx.approvedBy?.startsWith("usr_")) return null;
  const workers = workersOf(ctx.db, t.id);
  if (t.createdBy === me.id && t.kind !== "work") return OWN;
  if (workers.includes(me.id)) return OWN;
  const slot = actionableSlot(t.state);
  if (slot !== null && t[slot]?.id !== me.id) return askTheirWay(t);
  if (t.kind === "work" ? workers.includes(t.createdBy) : t.createdBy.startsWith("agt_"))
    return "An agent asked for this approval, so a person gives it. You can send it back, or say what you found.";
  return null;
}

/** A check that waits for a person stays with a person: an agent does not take it over, give it to an agent or leave it out. It may pass it to another person, a group or a role. */
export function keepsPerson(ctx: TasksCtx, t: Task, slot: Slot, to: Assignee | null): void {
  const agentLike = (k: string | undefined): boolean => k === "agent" || k === "automation";
  if (!agentLike(ctx.principal.kind) || ctx.approvedBy?.startsWith("usr_") || slot === "assigned") return;
  const from = t[slot];
  if (from === undefined || agentLike(from.kind) || (to !== null && !agentLike(to.kind))) return;
  raise(ctx, "validation.precondition_failed", "A person should check this, so only a person can change that. Ask them.", { reason: "self_review" });
}

/** More makers above each other than this is not real work. */
const DEEPEST = 10;

/** Whether this agent comes from that one: made by it, or by an agent it made. */
async function comesFrom(ctx: TasksCtx, agentId: string, from: string): Promise<"yes" | "no" | "unreadable"> {
  let at: string | undefined = agentId;
  for (let i = 0; i < DEEPEST; i++) {
    if (at === undefined || !at.startsWith("agt_")) return "no";
    if (at === from) return i > 0 ? "yes" : "no";
    try {
      const got = (await ctx.call?.("agents.get", { agentId: at })) as { agent?: { madeBy?: string } } | undefined;
      if (got?.agent === undefined) return "unreadable";
      at = got.agent.madeBy;
    } catch {
      return "unreadable";
    }
  }
  return "unreadable";
}

/**
 * Why an agent's approval of a piece of work does not count because of where a helper comes from, or null. The agent that did the work has a say over its helpers, so a helper of it neither approves the work nor
 * chooses who does. The other way round is how work is led: an agent checks what its own helper did. Where a helper comes from is read from its record; when that cannot be read, a person decides.
 */
export async function makersWork(ctx: TasksCtx, t: Task): Promise<string | null> {
  if (ctx.principal.kind !== "agent" || ctx.approvedBy?.startsWith("usr_") || t.kind !== "work") return null;
  const workers = workersOf(ctx.db, t.id).filter((w) => w.startsWith("agt_"));
  const chose = t.createdBy.startsWith("agt_") ? [t.createdBy] : [];
  for (const agentId of new Set([ctx.principal.id, ...chose]))
    for (const worker of workers)
      if ((await comesFrom(ctx, agentId, worker)) !== "no")
        return "A helper cannot approve the work of the agent it works for. Ask a person to look at it. You can send it back, or say what you found.";
  return null;
}
