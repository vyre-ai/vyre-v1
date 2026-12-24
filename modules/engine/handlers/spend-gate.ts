// Asked before every answer, on every engine: is a limit of the Space, of the person, or of the agent and its makers used up? Then no model is asked, one question goes to someone who can raise it, and the
// sentence to show comes back. Money of a step is held by the budget door as well (spend-scopes.ts); this check also covers engines that only say at the end what an answer cost, and the number of answers.
import { isEngineCall, isHostOwnService } from "../../../lib/trust.ts";
import { limit as spaceMonth } from "../budget-ports.ts";
import { boundEngine, ensure, raise } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { spaceZone } from "./cost.ts";
import { firstHit } from "./spend-caps.ts";
import type { Scope } from "./spend-caps.ts";
import { limitCard, limitLine } from "./spend-card.ts";
import { lineOf, noteMakers } from "./spend-line.ts";

/** An answer that was let through and has no usage row yet. It counts, so two that start together can not both take the last one. */
interface Admitted {
  agentId: string;
  asker: string;
  at: number;
}
const admitted = new Map<string, Map<string, Admitted>>();
/** An answer nobody has heard of for this long never started. */
const LOST_MS = 30 * 60_000;
const OVER: ReadonlySet<string> = new Set(["completed", "failed", "canceled", "cancelled", "stopped", "interrupted"]);

/** Tests: forget what was let through. */
export const forgetAdmitted = (): void => admitted.clear();

function waiting(ctx: EngineCtx, own: string): Admitted[] {
  const all = admitted.get(ctx.space);
  if (!all) return [];
  const turns = new Map(boundEngine(ctx).turns().map((t) => [t.id, String(t.state)]));
  for (const [id, a] of [...all]) {
    const state = turns.get(id);
    const counted = ctx.db.all("SELECT 1 AS x FROM engine_usage WHERE turn_id = ?", id).length > 0;
    if (counted || (state === undefined ? ctx.now() - a.at > LOST_MS : OVER.has(state))) all.delete(id);
  }
  return [...all].filter(([id]) => id !== own).map(([, a]) => a);
}

export async function agentGate(
  ctx: EngineCtx,
  input: { agentId: string; threadId?: string; asker: string; turnId?: string; free?: boolean },
): Promise<{ line?: string }> {
  if (!isHostOwnService(ctx.principal) && !isEngineCall(ctx)) raise(ctx, "permission.no_grant", "Only the server asks this.", { reason: "server_only" });
  ensure(ctx.db);
  const line = await lineOf(ctx, input.agentId);
  // what this answer will cost counts for every maker above the agent too
  if (input.turnId !== undefined) noteMakers(ctx, input.turnId, line);
  await spaceZone(ctx);
  // work on a plan or on this computer costs nothing, so a money limit does not stop it; the number of answers does
  const free = input.free === true;
  // a one-off job (memory upkeep, a hook check) is no answer to anybody: only money limits hold it, and it has no chat to point at
  const job = input.threadId === undefined;
  const month = free ? null : await spaceMonth(ctx, "space");
  const turnId = input.turnId ?? "trn_precheck";
  const at = ctx.now();
  // from here to the note nothing waits: of two answers that start together the second sees the first
  const before = waiting(ctx, turnId);
  const hit = firstHit(ctx, { id: turnId, agentId: input.agentId, asker: input.asker, startedAt: at }, at, line, {
    before: (scope: Scope, id: string) => before.filter((a) => scope === "space" || (scope === "agent" ? a.agentId : a.asker) === id).length,
    spaceMonth: month,
    skip: ["run", "time", ...(free ? (["day", "month"] as const) : []), ...(job ? (["turns"] as const) : [])],
  });
  if (!hit) {
    if (input.turnId !== undefined && !job) {
      const all = admitted.get(ctx.space) ?? new Map<string, Admitted>();
      all.set(input.turnId, { agentId: input.agentId, asker: input.asker, at });
      admitted.set(ctx.space, all);
    }
    return {};
  }
  await limitCard(ctx, hit, { agentId: input.agentId, threadId: input.threadId ?? "", asker: input.asker }, at);
  return { line: await limitLine(ctx, hit, input.asker) };
}
