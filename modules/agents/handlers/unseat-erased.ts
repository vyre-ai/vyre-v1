// An agent erased for good can still hold a seat in a chat that was made while it was being erased. Once after each start the server takes such seats out.
import { ensure } from "../projections.ts";
import type { AgentsCtx } from "../projections.ts";

const done = new WeakSet<object>();

/** Only the erased: an agent in the Trash can still come back to its chats. Marked done after the call, so one that fails is made again on the next pass. */
export async function unseatErasedOnce(ctx: AgentsCtx): Promise<void> {
  if (done.has(ctx.db)) return;
  ensure(ctx.db);
  const ids = (ctx.db.all("SELECT agentId FROM agents_erase WHERE state = \x27erased\x27") as Array<{ agentId: string }>).map((r) => r.agentId);
  if (ids.length > 0) await ctx.call("host.hook.call.chat.unseat_erased", { input: { ids } });
  done.add(ctx.db);
}
