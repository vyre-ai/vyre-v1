// The names a Gate card shows for people, agents and groups.
import { cut, type GateCtx, type PrincipalRef } from "../projections.ts";

/** A principal's name as people know it, for the card and the answers. Falls back to "An agent", or what the caller names. */
export async function nameOf(ctx: GateCtx, p: PrincipalRef, fallback = "An agent"): Promise<string> {
  try {
    const r = (await ctx.call?.("access.principals.get", { principal: { kind: p.kind, id: p.id } })) as {
      principal?: { name?: unknown };
    } | null;
    const name = r?.principal?.name;
    if (typeof name === "string" && name.trim()) return cut(name.trim(), 60);
  } catch {
    return fallback; // the card still says an agent asked
  }
  return fallback;
}

/** A group or role by its own name, so the card says which. */
async function seatName(ctx: GateCtx, kind: "group" | "role", id: string): Promise<string> {
  let name: unknown;
  try {
    const r = (await ctx.call?.(kind === "group" ? "access.groups.get" : "access.roles.get", kind === "group" ? { groupId: id } : { roleId: id })) as { group?: { name?: unknown }; role?: { name?: unknown } } | null;
    name = (kind === "group" ? r?.group : r?.role)?.name;
  } catch {
    name = undefined; // the card still says it is a group or a role
  }
  if (typeof name !== "string" || !name.trim()) return kind === "role" ? "people with a role" : "a group";
  return kind === "role" ? `people with the role ${cut(name.trim(), 60)}` : `the group ${cut(name.trim(), 60)}`;
}

export async function readerNames(ctx: GateCtx, readers: readonly { kind: string; id: string }[]): Promise<string[]> {
  const out = new Set<string>();
  for (const r of readers) {
    if (r.kind === "link") out.add("anyone with the link");
    else if (r.kind === "group" && r.id === "grp_everyone") out.add("everyone in the Space");
    else if (r.kind === "person" || r.kind === "agent") out.add(await nameOf(ctx, { kind: r.kind, id: r.id }, r.kind === "person" ? "a teammate" : "an agent"));
    else if (r.kind === "group" || r.kind === "role") out.add(await seatName(ctx, r.kind, r.id));
    else out.add("a group");
  }
  return [...out];
}
