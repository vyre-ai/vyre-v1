// One question, asked in one place: is this agent somebody else's own? A person's Assistant, and an agent they connected from outside, are theirs alone, also in a chat with others: a colleague may read what it
// says there, and what it answers with (model, account, effort) is not theirs to choose. Whose it is, is the agents module's to say (modules/agents/impl.ts), so it is asked. A check that cannot be made refuses.
import { isHostOwnService } from "./trust.ts";
import type { PrincipalLike } from "./trust.ts";

export interface OthersOwnCtx {
  principal: PrincipalLike;
  call?(cap: string, input: unknown): Promise<unknown>;
}

/** Judged as the person an agent works for. The server's own work belongs to nobody and is let through. */
export async function isOthersOwn(ctx: OthersOwnCtx, agentId: string): Promise<boolean> {
  if (isHostOwnService(ctx.principal)) return false;
  if (!ctx.call) return true;
  const said = (await ctx.call("host.hook.call.agents.others_own", { input: { agentId } })) as { othersOwn?: unknown } | undefined;
  return said?.othersOwn !== false;
}
