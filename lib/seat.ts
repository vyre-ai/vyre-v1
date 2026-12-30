// Who sits in a group or role slot right now. A task for a role belongs to whoever has the role at the moment somebody looks: being allowed to use a task is not the same as holding its role (every member may edit in the Space).

/** A group or a role a task is given to. */
export interface SharedSeat {
  kind: "group" | "role";
  id: string;
}

/** The part of the access snapshot this asks. */
export interface SeatFacts {
  info(id: string): { p: { kind: string; status: string }; keys: ReadonlySet<string> } | null;
  allPrincipals(): Iterable<{ id: string; kind: string }>;
}

/** The one role to show for somebody who holds several: the owner, then an admin, then the first they were given. */
export function shownRole(names: readonly string[]): string {
  return ["Owner", "Admin"].find((r) => names.includes(r)) ?? names[0] ?? "member";
}

/** Senders write "admin" as well as "rol_admin". */
export const roleIdOf = (id: string): string => (id.startsWith("rol_") ? id : `rol_${id}`);

/** Is this principal one of them now? The owner counts as an admin, and stands in for a group or role that no person has, so nothing waits for nobody. */
export function inSeat(facts: SeatFacts, seat: SharedSeat, id: string): boolean {
  // a Space writes a role as "owner" or as "rol_owner": both are looked for
  const keysOf = (role: string): string[] => [`role:${roleIdOf(role)}`, `role:${roleIdOf(role).slice("rol_".length)}`];
  const keys = seat.kind === "role" ? keysOf(seat.id) : [`group:${seat.id}`];
  const has = (who: string, any: string[]): boolean => {
    const s = facts.info(who);
    return s !== null && s.p.status === "active" && any.some((k) => s.keys.has(k));
  };
  if (has(id, keys)) return true;
  if (facts.info(id)?.p.kind !== "person" || !has(id, keysOf("owner"))) return false;
  if (seat.kind === "role" && roleIdOf(seat.id) === "rol_admin") return true;
  for (const p of facts.allPrincipals()) if (p.kind === "person" && has(p.id, keys)) return false;
  return true;
}
