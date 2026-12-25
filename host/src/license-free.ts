// Is this one person on their own computer? Then Vyre is free, with everything (LICENSING.md). What the computer is and who is in the Space decide it, never a setting: a rented server that calls itself personal is still a server,
// and a team that is started as personal still has its people. Asked again at every call, so the answer changes the moment a second person is in, or gone.
import type { OsName } from "./platform/index.ts";
import type { PlaceDb, PlacePeople } from "./license-places.ts";

export interface OwnComputer {
  /** the platform's name for the system (host/src/platform) */
  os: OsName;
  /** the address this server listens on */
  host: string;
  peerKind?: string | undefined;
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/** A computer somebody sits at, that only answers to itself. Reaching it from a phone goes through the relay, which it calls itself, so that changes nothing here. Linux never counts: that is what servers run. */
export const isOwnComputer = (c: OwnComputer): boolean => (c.os === "darwin" || c.os === "win32") && LOOPBACK.has(c.host) && c.peerKind !== "server";

/** At most one person: everyone active counts, guests and people without a role too, and so does who has accepted and is on the way in. */
export function onePerson(people: PlacePeople, db: PlaceDb): boolean {
  const here = new Set<string>();
  for (const p of people.allPrincipals()) if (p.kind === "person" && p.status === "active" && here.add(p.id).size > 1) return false;
  for (const { id } of db.all(`SELECT person_id AS id FROM members_joins WHERE state = 'pending'`) as { id: string }[]) {
    const known = people.principal(id);
    if (known === undefined || known.status === "active") here.add(id);
  }
  return here.size <= 1;
}
