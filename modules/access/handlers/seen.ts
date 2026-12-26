// Somebody's private agent is known to nobody else, an owner or admin included. These say it for the lists and settings of this module that name agents; a call that names one agent is answered by the door (gateway/unseen-ids.ts).
import type { AccessCtx, AccessStore, GrantRec, ResourceRef } from "../projections.ts";
import { isPrivateAgent, raise } from "../projections.ts";
import { isTrustedService } from "../../../lib/trust.ts";
import { ladderFor } from "../../../packages/contracts/src/levels.ts";
import type { ResourceType } from "../../../packages/contracts/src/types.ts";
import { actingId, levelFor } from "./share.ts";

/** Is this agent closed to the person who looks? No viewer is one of the server's own reads, which sees everything. */
export function agentClosedTo(store: AccessStore, agentId: string, viewer: { id: string } | undefined, now: number): boolean {
  if (viewer === undefined || viewer.id === agentId) return false;
  const p = store.principals.get(agentId);
  if (!p || p.kind !== "agent" || p.owner === undefined || p.owner === viewer.id) return false;
  const res = store.resources.get(agentId);
  return !res || levelFor(store, viewer.id, res, now) === null;
}

/** An agent that leaves the list of people and agents. An Assistant and a connected app stay, under their person's name: everybody has the one, and what the other does is credited to its person. */
export const leavesTheList = (store: AccessStore, agentId: string, viewer: { id: string } | undefined, now: number): boolean =>
  !isPrivateAgent(store, agentId) && agentClosedTo(store, agentId, viewer, now);

/**
 * What everybody holds is set only on a thing the caller manages. One they can not open answers like one that does not exist, whatever type they call it; what everybody holds already may stay in the list as it is.
 * A record type that is not there yet may be named: a Kit sets who sees a type together with making it.
 */
export function mayGiveEveryone(ctx: AccessCtx, store: AccessStore, held: readonly GrantRec[], g: { resource: ResourceRef; level: GrantRec["level"] }): void {
  if (isTrustedService(ctx.principal)) return;
  const ladder = ladderFor(g.resource.type as ResourceType) as readonly string[];
  if (held.some((h) => h.resource.type === g.resource.type && h.resource.id === g.resource.id && ladder.indexOf(h.level) >= ladder.indexOf(g.level))) return;
  const res = store.resources.get(g.resource.id);
  if (!res && g.resource.type === "record_type") return;
  const level = res && res.type === g.resource.type ? levelFor(store, ctx.principal.id, res, ctx.now(), actingId(ctx)) : null;
  if (level === null) raise(ctx.trace.traceId, "validation.not_found", "no such resource");
  if (level !== "manage") raise(ctx.trace.traceId, "permission.no_grant", "sharing with everyone needs manage on this");
}

/** Who is in a chat with the caller: themselves, and every member and agent of the channels they list. A guest sees nobody else at all. */
export async function chatmates(ctx: AccessCtx, me: string): Promise<Set<string>> {
  const out = new Set<string>([me]);
  const call = (ctx as unknown as { call?: (cap: string, input: unknown) => Promise<unknown> }).call;
  if (typeof call !== "function") return out;
  type Listed = { channels?: Array<{ members?: Array<{ id: string }>; agents?: Array<{ agentId: string }> }> };
  // No answer adds nobody: the caller keeps to themselves.
  const listed = await (call("channels.list", {}) as Promise<Listed>).catch((): Listed => ({ channels: [] }));
  for (const c of listed.channels ?? []) {
    for (const m of c.members ?? []) out.add(m.id);
    for (const a of c.agents ?? []) out.add(a.agentId);
  }
  return out;
}

type Who = { id?: string };
type GoalShown = {
  goal?: { leadAgentId?: string; helpers?: Who[] };
  activity?: Array<{ by?: string }>;
  tasks?: Array<{ assigned?: Who; setBy?: Who }>;
  waiting?: Array<{ assigned?: Who }>;
};

/** Which of `ids` wrote or work on a goal the caller can open. Read as the caller, and only from the fields the server fills with who: words a person typed name nobody. */
export async function shownOnGoal(ctx: AccessCtx, goalId: string | undefined, ids: readonly string[]): Promise<Set<string>> {
  const call = (ctx as unknown as { call?: (cap: string, input: unknown) => Promise<unknown> }).call;
  if (typeof call !== "function" || !goalId) return new Set();
  // a goal they may not open shows them nobody
  const g = await (call("goals.get", { goalId }) as Promise<GoalShown>).catch((): GoalShown => ({}));
  const shown = new Set(
    [
      g.goal?.leadAgentId,
      ...(g.goal?.helpers ?? []).map((w) => w.id),
      ...(g.activity ?? []).flatMap((a) => a.by?.split(">") ?? []), // "agent>person": an agent writing for somebody
      ...(g.tasks ?? []).flatMap((x) => [x.assigned?.id, x.setBy?.id]),
      ...(g.waiting ?? []).map((w) => w.assigned?.id),
    ].filter((id): id is string => typeof id === "string"),
  );
  return new Set(ids.slice(0, 200).filter((id) => shown.has(id)));
}
