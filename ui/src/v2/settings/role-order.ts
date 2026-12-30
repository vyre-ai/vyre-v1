// Which of somebody's roles is shown: the highest. For what a page says only; who may do what is the server's.

/** The built-in roles, highest first: ROLE_IDS in modules/access/projections.ts (scripts/role-order.test.ts holds the two together). */
export const ROLE_ORDER = ["rol_owner", "rol_admin", "rol_developer", "rol_member", "rol_guest"] as const;

const rank = (id: string): number => (ROLE_ORDER as readonly string[]).indexOf(id);

/** The highest built-in role held, else the first held. */
export const topRole = (held: readonly string[]): string => ROLE_ORDER.find((id) => held.includes(id)) ?? held[0] ?? "";

/**
 * Who a role is said to have, counting each once: the server's holders and agents, less those listed under a higher built-in role (an agent leaves both numbers).
 * A role a company made has no rank, so its counts stay.
 */
export function shownHolders(role: { id: string; holders: number; agents?: number }, listed: readonly { id: string; roles: readonly string[]; agent?: boolean }[]): { total: number; agents: number } {
  const at = rank(role.id);
  const above = new Map(at < 0 ? [] : listed.filter((p) => p.roles.includes(role.id) && p.roles.some((r) => rank(r) >= 0 && rank(r) < at)).map((p) => [p.id, p]));
  const total = Math.max(0, role.holders - above.size);
  const agents = (role.agents ?? 0) - [...above.values()].filter((p) => p.agent).length;
  return { total, agents: Math.min(total, Math.max(0, agents)) };
}

/** "1 person and 3 agents have it.": agents are given roles too, and a bare number reads as people. */
export function heldLine({ total, agents }: { total: number; agents: number }): string {
  const count = (n: number, one: string, many: string): string => (n > 0 ? `${n} ${n === 1 ? one : many}` : "");
  const parts = [count(total - agents, "person", "people"), count(agents, "agent", "agents")].filter(Boolean);
  return parts.length ? `${parts.join(" and ")} ${total === 1 ? "has" : "have"} it.` : "Nobody has it.";
}
