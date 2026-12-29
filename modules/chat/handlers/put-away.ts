// chat.question.put_away: a person presses the cross on a question card. The card closes and its task leaves the list. Nothing is said and no agent is woken: the agent that asked reads it at its next turn.
import { askerOf, blockBy, ensure, messageBy, patchBlockInMessage, raise, threadBy } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";
import { canSpeak } from "./may-read.ts";
import { signinPeople } from "./g24d.ts";
import { inQuotes } from "../../../lib/in-quotes.ts";

export async function questionPutAway(ctx: ChatCtx, input: { threadId: string; blockId: string }): Promise<{ putAway: boolean }> {
  ensure(ctx.db);
  const block = blockBy(ctx.db, input.blockId);
  const t = threadBy(ctx.db, input.threadId);
  if (!block || !t || block.thread !== t.id || block.type !== "question" || !canSpeak(ctx, t))
    raise(ctx, "validation.not_found", "That question does not exist.");
  if (ctx.principal.kind !== "person") raise(ctx, "validation.precondition_failed", "A person puts this away, not an agent.");
  const data = block.data as Record<string, unknown>;
  const card = data["card"] as { kind?: unknown; agentId?: unknown } | undefined;
  // a sign-in card went to the people who may take that computer over, so only they can say nobody will
  if (card?.kind === "signin" && typeof card.agentId === "string" && !(await signinPeople(ctx, data)).includes(askerOf(ctx)))
    raise(ctx, "permission.no_grant", "Only the person who can sign in there can put this away.", { reason: "not_a_taker" });
  if (blockBy(ctx.db, block.id)?.state !== "waiting") return { putAway: false };
  const by = askerOf(ctx);
  const at = ctx.now();
  ctx.db.run("UPDATE chat_block SET state = 'done', answer = NULL, answeredBy = ?, answeredAt = ? WHERE id = ?", by, at, block.id);
  patchBlockInMessage(ctx.db, block.message, block.id, (b) => ({
    ...b,
    state: "done",
    data: { ...(b["data"] as Record<string, unknown>), withdrawn: true, putAway: true, answeredBy: by, answeredAt: at },
  }));
  const author = messageBy(ctx.db, block.message)?.author;
  const note = author?.startsWith("agt_")
    ? {
        agentId: author,
        note: `A person put away what you asked here: ${inQuotes(String(data["prompt"] ?? ""), 240)}. It will not be answered and they do not want to be asked again. Go on without it.`,
      }
    : {};
  ctx.emit("block.withdrawn", t.id, { threadId: t.id, blockId: block.id, ...note });
  return { putAway: true };
}
