// A plain chat (lead, beta 19): in a folder a person picks Claude or ChatGPT and no agent. The engine only answers as an agent, so their Assistant takes the seat, marked plain.
import { raise } from "../projections.ts";
import type { ChatCtx } from "../projections.ts";

/** The Assistant to seat plainly, or nothing when this start is not a plain chat. */
export async function plainSeat(
  ctx: ChatCtx,
  input: { kind: string; agentIds: readonly string[]; personId?: string; projectId?: string; scopeType?: string; folderId?: string; provider?: string },
  asker: string,
): Promise<string | undefined> {
  if (input.kind !== "chat" || input.agentIds.length > 0 || !input.folderId || !input.provider) return undefined;
  if (input.personId !== undefined || input.projectId !== undefined || input.scopeType !== undefined || !asker.startsWith("usr_")) return undefined;
  const got = (await ctx.call?.("agents.assistant_of", { personId: asker })) as { agentId?: string } | undefined;
  if (!got?.agentId) raise(ctx, "validation.bad_input", "You have no Assistant yet, so there is nobody to answer. Pick an agent.");
  return got!.agentId;
}
