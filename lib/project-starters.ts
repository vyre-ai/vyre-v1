// Who is in a new project from the start. The project itself and the card that asks for it both read it here, so the card never promises somebody the project leaves out.
export interface Starter<R extends string = string> {
  principal: string;
  role: R;
}
export interface Split<R extends string> {
  lead: string | undefined;
  members: Starter<R>[];
  /** asked for, and not let in by an agent */
  missing: Map<string, R>;
  /** agents that were named as lead and come in as members */
  stay: string[];
}

const isAgent = (id: string | undefined): id is string => id?.startsWith("agt_") === true;
const holdsARole = (id: string): boolean => /^(usr|agt|grp)_/.test(id);

/**
 * The role everybody starts with. Somebody named twice has the first role, and a lead stays a lead.
 * Whoever makes the project stays on it, even when someone else leads.
 */
export function rolesFrom<R extends string>(maker: string, lead: string | undefined, members: readonly Starter<R>[]): Map<string, R | "lead" | "member"> {
  const roles = new Map<string, R | "lead" | "member">();
  if (lead) roles.set(lead, "lead");
  for (const m of members) if (!roles.has(m.principal) || m.role === "lead") roles.set(m.principal, m.role);
  if (maker.startsWith("usr_") && !roles.has(maker)) roles.set(maker, "member");
  return roles;
}

/** An agent that makes a project for a person lets nobody else in. Anybody else who makes one brings in whom they name. */
export const makesForAPerson = (kind: string, maker: string): boolean => kind === "agent" && maker.startsWith("usr_");

/** Whether the person's own Assistant has to be known before the split. */
export const namesOtherAgent = (self: string, lead: string | undefined, asked: readonly Starter[]): boolean =>
  [lead, ...asked.map((m) => m.principal)].some((id) => isAgent(id) && id !== self);

/**
 * Only the agent itself and the person's own Assistant come in with it.
 * An agent gives no more than it holds itself, and that is never what a lead has. So an agent named as lead comes in as a member and the person leads.
 */
export function splitStarters<R extends string>(
  who: { maker: string; self: string; own?: string | undefined },
  askedLead: string | undefined,
  asked: readonly Starter<R | "lead" | "member">[],
): Split<R | "lead" | "member"> {
  type S = Starter<R | "lead" | "member">;
  const leads = new Set([askedLead, ...asked.filter((m) => m.role === "lead").map((m) => m.principal)].filter(isAgent));
  const lead = isAgent(askedLead) ? undefined : askedLead;
  const members: S[] = [
    ...(isAgent(askedLead) && !asked.some((m) => m.principal === askedLead) ? [{ principal: askedLead, role: "member" as const }] : []),
    ...asked.map((m): S => (leads.has(m.principal) && m.role === "lead" ? { ...m, role: "member" } : m)),
  ];
  const other = (id: string): boolean => id !== who.maker && id !== who.self && (who.own === undefined || id !== who.own) && holdsARole(id);
  const missing = new Map<string, R | "lead" | "member">();
  if (lead !== undefined && other(lead)) missing.set(lead, "lead");
  for (const m of members) if (other(m.principal) && !missing.has(m.principal)) missing.set(m.principal, m.role);
  return {
    lead: lead !== undefined && other(lead) ? undefined : lead,
    members: members.filter((m) => !other(m.principal)),
    missing,
    stay: [...leads].filter((id) => !missing.has(id)),
  };
}
