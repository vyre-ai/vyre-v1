// @reads /modules/chat/migrations/0001_chat.sql
// Somebody who is taken out of a channel or a project, or leaves it, takes along the agents that are theirs and that they brought in, from its main chat and every thread under it (26 Dec 2026). Otherwise their
// agent stays and goes on hearing the others. What stays: the agent that leads the main chat (a manager chose it), one somebody else brought in or owns, and one made for this chat, which belongs to the chat.
// Somebody who leaves the Space hands their agents on to another person (departures.ts), so theirs stay with that person.
import { agentsOf, ensure, isMember, threadBy } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { agentOutOfThreads } from "./channel-agent-out.ts";
import { familyOf } from "./owned.ts";

const gone = (e: unknown): boolean => (e as { error?: { code?: string } } | null)?.error?.code === "validation.not_found";

async function stillInSpace(ctx: ChatCtx, person: string): Promise<boolean> {
  try {
    const r = (await ctx.call!("access.principals.get", { principal: { kind: "person", id: person } })) as { principal?: { status?: string } };
    return (r.principal?.status ?? "active") === "active";
  } catch (e) {
    if (gone(e)) return false;
    throw e;
  }
}

/** Asked as the server, which sees no agents: an agent that is gone has no line. */
async function ownerOf(ctx: ChatCtx, agentId: string): Promise<string | undefined> {
  const { line } = (await ctx.call!("agents.line", { agentId })) as { line?: { id: string; ownerId: string }[] };
  return line?.find((a) => a.id === agentId)?.ownerId;
}

export async function onOwnerOut(ctx: ChatCtx, event: { payload: Record<string, unknown> }): Promise<void> {
  ensure(ctx.db);
  const person = String(event.payload["personId"] ?? "");
  const main = threadBy(ctx.db, String(event.payload["threadId"] ?? ""));
  // a thread under a channel is not the channel: leaving one takes nobody out of it
  if (!ctx.call || !person.startsWith("usr_") || !main || main.channelId === undefined || main.parentThreadId !== undefined) return;
  const channel = { id: main.channelId, mainThread: main.id };
  const family = familyOf(ctx, main.id);
  const brought = new Set(
    (
      ctx.db.all(
        `SELECT "agentId" FROM chat_thread_agent WHERE "thread" IN (${family.map(() => "?").join(", ")}) AND "addedBy" = ? AND COALESCE("owned", 0) = 0 AND "deleted_at" IS NULL`,
        ...family,
        person,
      ) as Array<{ agentId: string }>
    ).map((r) => r.agentId),
  );
  for (const a of agentsOf(ctx.db, main.id)) if (a.mode === "lead") brought.delete(a.agentId);
  if (brought.size === 0 || !(await stillInSpace(ctx, person))) return;
  for (const agentId of brought) {
    if ((await ownerOf(ctx, agentId)) !== person) continue;
    // let in again meanwhile: nothing goes
    if (isMember(ctx.db, main.id, person)) return;
    await agentOutOfThreads(ctx, channel, agentId, family);
  }
}
