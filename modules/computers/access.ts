// Who may reach an agent's older desktop. The desktop is the agent's own: its screen, files and sign-ins are what the agent sees. So the first question about a desktop is always whether the caller may see its agent,
// and for one they may not see, the answer is that there is no such desktop. (An id that was never real is refused by the door in slightly other words, so whoever already holds the exact id can tell the two apart. Nothing lists the id to them.) The right to use desktops (computers.use) says what someone may do on a desktop, never whose desktop it is.
import { HostError } from "../../host/src/routes/errors.ts";
import { isForwarded, isHostService } from "../../lib/trust.ts";
import { computerBy, noComputer } from "./projections.ts";
import type { CompCtx, ComputerRow } from "./projections.ts";

/** Whether the caller may see this agent, asked of the agent itself as the caller. No answer is a no. */
export async function seesAgent(ctx: CompCtx, agentId: string): Promise<boolean> {
  if (ctx.principal.kind === "agent" && ctx.principal.id === agentId) return true;
  // the server's own bookkeeping (which machine holds how many desktops) is nobody's look at one; a call it carries for a person is that person's
  if (isHostService(ctx.principal) && ctx.actingFor === undefined && !isForwarded(ctx)) return true;
  try {
    await ctx.call("agents.get", { agentId });
    return true;
  } catch (e) {
    const code = e instanceof HostError ? e.error.code : "unknown";
    if (code !== "validation.not_found" && !code.startsWith("permission."))
      ctx.log.warn("computer: could not ask who may see the agent, so the answer is no", { agentId, code });
    return false;
  }
}

/** The desktop with this id, for a caller who may see its agent. Every action that takes an id from outside starts here; needComputer is only for reading again what was opened here. */
export async function openComputer(ctx: CompCtx, computerId: string): Promise<ComputerRow> {
  const c = computerBy(ctx.db, computerId);
  if (!c || !(await seesAgent(ctx, c.agentId))) noComputer(ctx, computerId);
  return c;
}
