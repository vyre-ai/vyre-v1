// The warning for an agent that cannot answer until a person signs in again: one card for each agent and person in Needs you, gone once the agent answers them again.
// The card's row is kept in engine_unblock, so a removed person or agent takes it along.
import { failureWhy } from "../../../../lib/words/failure.ts";
import { agentDisplay } from "../../agent-names.ts";
import { rows, str } from "./util.ts";
import type { ErrShape } from "./util.ts";
import type { EngineCtx } from "../../projections.ts";
import { rowOfTurn } from "../../word.ts";

/** Failures that mean the agent cannot go on until a person signs in again. */
export const SIGN_IN_CODES: ReadonlySet<string> = new Set([
  "provider.auth_failed",
  "auth.expired",
  "engine.signin_missing",
  "engine.signin_unopenable",
  "signin_missing",
  "signin_unopenable",
]);

export interface Stuck {
  turnId: string;
  threadId: string;
  agentId: string;
  asker: string;
}

/** The stuck cards of this agent and person that still wait. A card somebody closed is forgotten here. */
async function openCards(ctx: EngineCtx, who: Pick<Stuck, "agentId" | "asker">): Promise<string[]> {
  const out: string[] = [];
  for (const r of rows(ctx, "SELECT task_id FROM engine_unblock WHERE agent_id = ? AND asker = ?", who.agentId, who.asker)) {
    const taskId = str(r["task_id"]);
    let task: { state?: string; workingNotes?: Record<string, string> } | undefined;
    try {
      ({ task } = (await ctx.call("tasks.get", { taskId })) as { task?: typeof task });
    } catch (e) {
      // a deleted card cannot be read. Its row stays, so it counts again if the delete is undone
      const err = e as { code?: unknown; error?: { code?: unknown } };
      if ((err.error?.code ?? err.code) === "permission.not_found") continue;
      throw e;
    }
    // the same table holds the cards that ask for an account or a paid key; those are not touched here
    if (task?.workingNotes?.["warning"] !== "stuck") continue;
    if (task.state === "done" || task.state === "canceled") ctx.db.run("DELETE FROM engine_unblock WHERE task_id = ?", taskId);
    else out.push(taskId);
  }
  return out;
}

/** Agent and person whose card is being made right now: two chats can fail in the same moment. */
const raising = new Set<string>();

/** Puts the card in Needs you unless one already waits. Answers the new card's id. A failure here never fails the turn. */
export async function raiseStuck(ctx: EngineCtx, t: Stuck, error: ErrShape): Promise<string | undefined> {
  const key = `${t.agentId} ${t.asker}`;
  if (!t.asker.startsWith("usr_") || raising.has(key)) return undefined;
  raising.add(key);
  try {
    if ((await openCards(ctx, t)).length > 0) return undefined;
    const { name } = await agentDisplay((cap, i) => ctx.call(cap, i), t.agentId);
    const out = (await ctx.call("tasks.create", {
      idempotencyKey: `engine.unblock:${t.turnId}`,
      kind: "unblock",
      title: `${name} is stuck`,
      notes: { warning: "stuck" },
      // the sentence the chat shows for the same failure
      summary: failureWhy(error.code === "auth.expired" ? "provider.auth_failed" : error.code).what,
      why: error.code,
      assigned: { kind: "person", id: t.asker },
      source: { kind: "chat", id: t.threadId },
    })) as { task?: { id?: string } };
    const taskId = out.task?.id;
    if (taskId)
      ctx.db.run(
        "INSERT OR REPLACE INTO engine_unblock (task_id, thread_id, agent_id, asker, at, row_qseq) VALUES (?, ?, ?, ?, ?, ?)",
        taskId,
        t.threadId,
        t.agentId,
        t.asker,
        ctx.now(),
        rowOfTurn(ctx.db, t.threadId, t.turnId) ?? null,
      );
    return taskId;
  } catch (e) {
    ctx.log.warn("unblock card was not created", { error: e instanceof Error ? e.message : "unknown" });
    return undefined;
  } finally {
    raising.delete(key);
  }
}

/** The agent answered this person, so it is not stuck any more. */
export async function clearStuck(ctx: EngineCtx, who: Pick<Stuck, "agentId" | "asker">): Promise<void> {
  try {
    for (const taskId of await openCards(ctx, who)) {
      await ctx.call("tasks.withdraw", { taskId, note: "The agent answers again." });
      ctx.db.run("DELETE FROM engine_unblock WHERE task_id = ?", taskId);
    }
  } catch (e) {
    ctx.log.warn("unblock card was not closed", { error: e instanceof Error ? e.message : "unknown" });
  }
}
