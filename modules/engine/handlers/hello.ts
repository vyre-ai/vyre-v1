// A new agent speaks first (DESIGN-AGENTS-2.0, making an agent). The person who made it asks once, by the press that made it; the turn that follows can talk and use no tool
// (the turn engine reads `about: HELLO`). Nothing they typed is an instruction here: the words of the turn are Vyre's own.
// @reads /modules/engine/migrations/0037_agent_hello.sql
import { HELLO } from "../../../agent/src/turn-engine/hello.ts";
import { open } from "./control.ts";
import { ensure, raise } from "../projections.ts";
import type { Db, EngineCtx } from "../projections.ts";

export async function hello(ctx: EngineCtx, input: { agentId: string }): Promise<{ threadId: string }> {
  const person = ctx.principal.kind === "person" ? ctx.principal.id : null;
  const got = (await ctx.call("agents.get", { agentId: input.agentId })) as { agent?: { ownerId?: string } } | null;
  if (person === null || got?.agent?.ownerId !== person)
    raise(ctx, "permission.no_grant", "Only the person who made this agent can do this.", { reason: "not_owner" });
  const main = (await ctx.call("threads.main", { agentId: input.agentId, idempotencyKey: `hello:${input.agentId}` })) as { thread: { threadId: string } };
  const threadId = main.thread.threadId;
  const engine = await open(ctx, threadId);
  // no await from here: two presses at once ask once
  const first = ctx.db.run("INSERT OR IGNORE INTO engine_hello (agent_id, thread_id, at) VALUES (?, ?, ?)", input.agentId, threadId, ctx.now()).changes === 1;
  if (first) engine.wake(threadId, input.agentId, { about: HELLO, from: person });
  return { threadId };
}

/** Whether this agent was asked to say hello in this chat and has not finished a turn there yet: a wake that brings it back (its AI account was connected) is still the hello. */
export function helloOwed(db: Db, threadId: string, agentId: string): boolean {
  ensure(db);
  const asked = db.all("SELECT 1 FROM engine_hello WHERE agent_id = ? AND thread_id = ?", agentId, threadId).length > 0;
  return asked && db.all("SELECT 1 FROM engine_turns WHERE agent_id = ? AND thread_id = ? AND state = ? LIMIT 1", agentId, threadId, "completed").length === 0;
}
