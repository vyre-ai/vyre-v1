// An agent profile's two lists, "Does by itself" and "Asks you first". One read and one switch over the rules the Gate already has, never more than the person could do the normal way:
// a person adds and takes back their own Always allow (allow.set, allow.remove), and only someone who may set the Gate rules moves a rule that reaches everyone using the agent.
import { ANY_TARGET } from "../../../lib/grants.ts";
import { actOf, allRules, effectiveRule, raise } from "../projections.ts";
import type { ActKey, GateCtx, RuleRow } from "../projections.ts";
import { allowRemove, allowSet, isAdmin, NO_END } from "./grants.ts";
import { rulesSet } from "./hold.ts";

const ADMIN_ONLY = "An admin allows this.";

/** The acts an agent can reach, in the order the profile shows them. */
export const LINE_ACTS: readonly ActKey[] = ["send", "post", "delete", "signature_send", "site_promote", "pay", "connection_change"];

export interface Line {
  act: ActKey;
  title: string;
  asks: boolean;
  /** why it cannot be moved; absent when a press moves it */
  locked?: string;
  /** when "Does by itself" ends */
  until?: number;
  /** it asks, except here: what of the person's still lets it through */
  still?: string;
}

interface Grant {
  id: string;
  kind: "always" | "goal";
  target: string;
  agent_id: string | null;
  thread_id: string | null;
  project_id: string | null;
  expires_at: number;
}

/** Everything of this person's that could let this agent do this act without asking, read as widely as the Gate reads it (alwaysCovered in grants.ts). */
const grantsOf = (ctx: GateCtx, agentId: string, act: string): Grant[] =>
  ctx.db.all(
    "SELECT id, kind, target, agent_id, thread_id, project_id, expires_at FROM gate_grants WHERE kind IN ('always', 'goal') AND person = ? AND act = ? AND (agent_id IS NULL OR agent_id = ?) AND expires_at > ? ORDER BY expires_at DESC",
    ctx.actingFor ?? ctx.principal.id,
    act,
    agentId,
    ctx.now(),
  ) as unknown as Grant[];

/** The person's own Always allow for this one agent, wherever and to whomever: what "ask first" takes back. A rule for every agent in a chat, or a goal's, is not this agent's to remove. */
const ownOf = (grants: Grant[], agentId: string): Grant[] => grants.filter((g) => g.kind === "always" && g.agent_id === agentId);

function stillOf(grants: Grant[]): string | undefined {
  const said = grants.map((g) => {
    if (g.kind === "goal") return "in a running goal you allowed it for";
    if (g.project_id !== null) return "in a project you allowed it for";
    if (g.agent_id === null && g.thread_id === null) return "everywhere you allowed it";
    if (g.agent_id === null) return "in a chat where you allowed every agent";
    if (g.target !== ANY_TARGET) return `to ${g.target}`;
    return "in a chat where you allowed it";
  });
  return said.length === 0 ? undefined : `Except ${[...new Set(said)].join(", and ")}.`;
}

/** A rule with more to it than "ask first" or "let through" (who approves, what happens on a timeout) was written in the Gate rules: a one-press switch would drop the rest. */
const detailed = (r: RuleRow): boolean =>
  r.approvers !== undefined || r.agentOkFor !== undefined || r.afterHours !== undefined || r.onTimeout !== undefined || r.escalateTo !== undefined;

/** What an agent does with one act for this person, decided the way the Gate decides it at the moment of the act (host/src/daemon/gate-hook.ts). */
function lineOf(ctx: GateCtx, agentId: string, act: ActKey): Line {
  const a = actOf(act);
  const base = { act: a.key, title: a.title };
  const rows = allRules(ctx.db).filter((r) => r.act === a.key);
  const held = (scope: string): boolean => rows.some((r) => r.scope === scope && r.mode === "hold");
  if (act === "pay" || a.alwaysStops) return { ...base, asks: true, locked: "Always asks." };
  if (held("floor") || held("space")) return { ...base, asks: true, locked: "A rule for everyone asks first." };
  const own = rows.find((r) => r.scope === "agent" && r.agentId === agentId);
  const asks = effectiveRule(ctx.db, { kind: "agent", id: agentId }, a.key).hold;
  if (own && detailed(own)) return { ...base, asks, locked: "Set in the rules for this agent." };
  if (rows.some((r) => r.scope === "space" && r.mode === "allow")) {
    // here the line is the agent's own rule, which reaches everyone who uses the agent
    if (isAdmin(ctx)) return { ...base, asks };
    return { ...base, asks, locked: asks ? "A rule for this agent asks first." : "Everyone lets this through. An admin changes that." };
  }
  if (own?.mode === "hold") return { ...base, asks: true, locked: "A rule for this agent asks first." };
  if (!asks) return { ...base, asks: false };
  const grants = grantsOf(ctx, agentId, act);
  const all = grants.find((g) => g.kind === "always" && g.agent_id === agentId && g.thread_id === null && g.project_id === null && g.target === ANY_TARGET);
  if (all) return { ...base, asks: false, ...(all.expires_at === NO_END ? {} : { until: all.expires_at }) };
  const still = stillOf(grants);
  if (still !== undefined) return { ...base, asks: true, still };
  // letting an act through for everything it is aimed at needs an admin (allowSet), so anyone else is not offered the press
  return { ...base, asks: true, ...(isAdmin(ctx) ? {} : { locked: ADMIN_ONLY }) };
}

/** The agent the person means, read as that person: one they cannot see, or that does not exist, has no lines ("not found" is the answer of agents.get). */
const known = async (ctx: GateCtx, agentId: string): Promise<void> => void (await ctx.call?.("agents.get", { agentId }));

export async function linesGet(ctx: GateCtx, input: { agentId: string }): Promise<{ lines: Line[] }> {
  await known(ctx, input.agentId);
  return { lines: LINE_ACTS.map((act) => lineOf(ctx, input.agentId, act)) };
}

export async function linesSet(ctx: GateCtx, input: { agentId: string; act: ActKey; asks: boolean }): Promise<{ line: Line }> {
  if (ctx.principal.kind !== "person") raise(ctx, "permission.role_lacks_permission", "Only a person changes when an agent asks.", { reason: "people_only" });
  await known(ctx, input.agentId);
  const before = lineOf(ctx, input.agentId, input.act);
  if (before.locked === ADMIN_ONLY) raise(ctx, "permission.role_lacks_permission", ADMIN_ONLY, { reason: "admin_only" });
  if (before.locked !== undefined) raise(ctx, "validation.precondition_failed", before.locked, { reason: "locked" });
  const spaceAllows = allRules(ctx.db).some((r) => r.act === input.act && r.scope === "space" && r.mode === "allow");
  // asking first also takes back the narrower allowances, so a line that already asks can still have work to do
  if (input.asks) for (const g of ownOf(grantsOf(ctx, input.agentId, input.act), input.agentId)) await allowRemove(ctx, { id: g.id });
  if (before.asks !== input.asks) {
    // the rule is reached only by someone who may set the Gate rules: lineOf locks this line for everyone else
    if (spaceAllows) await rulesSet(ctx, { act: input.act, scope: "agent", agentId: input.agentId, mode: input.asks ? "hold" : "allow" });
    else if (!input.asks) await allowSet(ctx, { act: input.act, agentId: input.agentId, target: ANY_TARGET });
  }
  return { line: lineOf(ctx, input.agentId, input.act) };
}
