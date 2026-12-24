// The limits a step of an answer holds money for besides its project and the Space's month: the Space's day, and the day and month of the person and of the agent with its makers. The budget door names
// them ("person:<id>:day") and asks here what each one has used and may use, so one check holds the money for all of them.
import { isBudgetCall } from "../../../lib/trust.ts";
import { dayStart, ensure, raise } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { monthIn, spaceZone } from "./cost.ts";
import { capOf, spentIn } from "./spend-caps.ts";
import type { Hit, Scope } from "./spend-caps.ts";
import { lineOf } from "./spend-line.ts";
import type { Member } from "./spend-line.ts";

export interface LimitScope {
  scope: Scope;
  id: string;
  limit: "day" | "month";
}
const NAMED = /^(?:(space)|(person|agent):([^\s:]{1,100})):(day|month)$/;

/** A limit by its name, or undefined when it is no such name. */
export function limitScope(name: unknown): LimitScope | undefined {
  const m = typeof name === "string" ? NAMED.exec(name) : null;
  return m ? { scope: (m[1] ?? m[2]) as Scope, id: m[3] ?? "", limit: m[4] as "day" | "month" } : undefined;
}

const line = (ctx: EngineCtx, agentId: string | undefined): Promise<Member[]> => (agentId?.startsWith("agt_") ? lineOf(ctx, agentId) : Promise.resolve([]));
const memberOf = async (ctx: EngineCtx, s: LimitScope): Promise<Member | undefined> => (s.scope === "agent" ? (await line(ctx, s.id))[0] : undefined);

/** Which of these limits are set for this person and this agent. Only the server asks. */
export async function limitsOf(ctx: EngineCtx, input: { asker?: string; agentId?: string }): Promise<{ scopes: string[] }> {
  if (!isBudgetCall(ctx as Parameters<typeof isBudgetCall>[0])) raise(ctx, "permission.no_grant", "That is for the server, not for a person.", { reason: "system_call" });
  ensure(ctx.db);
  const zone = await spaceZone(ctx);
  const at = ctx.now();
  const members = await line(ctx, input.agentId);
  const set = (scope: Scope, id: string, limit: "day" | "month", member?: Member): boolean => capOf(ctx, { scope, id, limit, member }, at, zone) !== null;
  const scopes: string[] = [];
  for (const limit of ["day", "month"] as const) {
    for (const m of members) if (set("agent", m.id, limit, m)) scopes.push(`agent:${m.id}:${limit}`);
    if (input.asker?.startsWith("usr_") && set("person", input.asker, limit)) scopes.push(`person:${input.asker}:${limit}`);
  }
  if (set("space", "", "day")) scopes.push("space:day");
  return { scopes };
}

export async function scopeUsed(ctx: EngineCtx, s: LimitScope, at: number): Promise<number> {
  ensure(ctx.db);
  const zone = await spaceZone(ctx);
  return spentIn(ctx, s.scope, s.id, s.limit === "day" ? dayStart(at) : monthIn(at, zone).from);
}

export async function scopeLimit(ctx: EngineCtx, s: LimitScope, at: number): Promise<number | null> {
  ensure(ctx.db);
  const zone = await spaceZone(ctx);
  return capOf(ctx, { ...s, member: await memberOf(ctx, s) }, at, zone)?.cap ?? null;
}

/** The refusal of a step as the hit every limit card is made from. */
export async function scopeHit(ctx: EngineCtx, s: LimitScope, o: { used: number; cap: number; at: number }): Promise<Hit> {
  const member = await memberOf(ctx, s);
  const got = capOf(ctx, { ...s, member }, o.at, await spaceZone(ctx));
  return {
    scope: s.scope,
    scopeId: s.id,
    limit: s.limit,
    used: o.used,
    cap: o.cap,
    ...(got?.raiseBy === undefined ? {} : { raiseBy: got.raiseBy }),
    ...(got?.own ? { own: true as const } : {}),
    ...(member?.ownerId.startsWith("usr_") ? { askWho: member.ownerId } : {}),
  };
}
