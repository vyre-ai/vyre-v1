// A person who answers an agent's message (slide to answer on the phone) speaks to that agent. chat.post names it on the message, so the engine wakes it like an agent that was tagged. A tag, or words to everyone, wins.
import { answeredAgent } from "../../../lib/route.ts";
import type { RouteMention } from "../../../lib/route.ts";
import { agentsModuleSays, agentsOf } from "../projections.ts";
import type { ChatCtx, MessageRec, ThreadRec } from "../projections.ts";

export async function mentionOfAnswered(
  ctx: ChatCtx,
  thread: ThreadRec,
  said: { text: string; mentions: readonly RouteMention[]; replyTo: MessageRec | null },
): Promise<RouteMention | undefined> {
  // only a person's own message: what an agent wrote or filled in for them picks nobody
  if (ctx.principal.kind !== "person" || (ctx.byAgent ?? ctx.typedBy) !== undefined || said.replyTo === null) return undefined;
  const here = agentsOf(ctx.db, thread.id).map((a) => ({ id: a.agentId, mode: a.mode, quiet: a.quiet === true }));
  const id = answeredAgent(here, { text: said.text, mentions: said.mentions, answers: said.replyTo.author });
  // another person's own agent can not answer this writer: the message goes where it would have gone
  if (id === undefined || (await agentsModuleSays(ctx, id)) !== "ok") return undefined;
  return { kind: "agent", id };
}
