// Who takes a place under the license: every active person who holds any role but Guest, empty ones included, or who has a standing in the Space. Guests and agents do not. An invite still open (not a guest's) holds one until it is used, cancelled or runs out, so the person who
// invites is told, not the person who comes. A person who has accepted takes theirs at once, before their role has landed (the join row says they are on their way).
import type { LicenseKeeper } from "../../kernel/src/license/keeper.ts";

export interface PlacePeople {
  allPrincipals(): Iterable<{ id: string; kind: string; status?: string }>;
  info(id: string): Standing | null | undefined;
  principal(id: string): { status?: string } | undefined;
}

/** What the access snapshot says of a person: `keys` names each role held, own or through a group, as `role:<id>`. */
export interface Standing {
  guest: boolean;
  keys?: Iterable<string>;
}

/** A role with nothing in it counts too: filling it later asks nobody. */
export function takesPlace(info: Standing | null | undefined): boolean {
  return info?.guest !== true || [...(info.keys ?? [])].some((k) => k.startsWith("role:") && k !== "role:rol_guest");
}

export interface PlaceDb {
  all(sql: string, ...args: (string | number)[]): unknown[];
}

export function peopleInPlaces(people: PlacePeople, db?: PlaceDb): Set<string> {
  const taken = new Set<string>();
  for (const p of people.allPrincipals()) if (p.kind === "person" && p.status === "active" && takesPlace(people.info(p.id))) taken.add(p.id);
  const coming = db?.all(
    `SELECT j.person_id AS id FROM members_joins j JOIN members_invites i ON i.id = j.invite_id WHERE j.state = 'pending' AND i.role <> ?`,
    "rol_guest",
  ) as { id: string }[] | undefined;
  for (const { id } of coming ?? []) {
    const known = people.principal(id);
    if (known === undefined || known.status === "active") taken.add(id);
  }
  return taken;
}

type Keeper = Partial<Pick<LicenseKeeper, "status">>;

/** With no license that works nobody else may come in, a guest neither: one person alone needs none, a second one does. A development build and the 30 days after an upgrade limit nobody. */
export function nobodyElse(keeper: Keeper): boolean {
  const state = keeper.status?.().state;
  return state === "none" || state === "lapsed" || state === "free";
}

/** How many places the license covers when all of them are taken, else null. 0 when there is no license (lib/words/no-place.ts says it). */
export function coveredWhenFull(keeper: Keeper, taken: number): number | null {
  if (nobodyElse(keeper)) return 0;
  const s = keeper.status?.();
  return s && (s.state === "active" || s.state === "grace") && s.seats !== null && taken >= s.seats ? s.seats : null;
}

/** The same for somebody with this role: a guest takes no place, but needs a license to be here. */
export const coveredFor = (keeper: Keeper, role: string, taken: () => number): number | null =>
  role === "rol_guest" ? (nobodyElse(keeper) ? 0 : null) : coveredWhenFull(keeper, taken());

/** Places held by invites still open. One whose person is already on the way in is counted there. */
export function heldByInvites(db: PlaceDb, now: number): number {
  const [row] = db.all(
    `SELECT count(*) AS n FROM members_invites WHERE state = 'open' AND expires_at > ? AND role <> ? AND id NOT IN (SELECT invite_id FROM members_joins WHERE state = 'pending')`,
    now,
    "rol_guest",
  ) as { n: number }[];
  return row?.n ?? 0;
}

/** Guests being given a role that is not a guest's: the places the license covers when there are not enough left for them, else null. */
export function coveredWithout(keeper: Partial<Pick<LicenseKeeper, "status">>, people: PlacePeople, ids: readonly string[], db?: PlaceDb, held = 0): number | null {
  const taken = peopleInPlaces(people, db);
  const newcomers = ids.filter((id) => !taken.has(id) && people.info(id)?.guest === true && people.principal(id)?.status === "active");
  return newcomers.length === 0 ? null : coveredWhenFull(keeper, taken.size + held + newcomers.length - 1);
}
