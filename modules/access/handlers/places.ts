// The license places, asked before a change that would give a guest a standing in the Space. host/src/license-places.ts says who takes one.
import type { AccessCtx, AccessStore, SubjectRef } from "../projections.ts";
import { EVERYONE, raise } from "../projections.ts";
import { noPlace } from "../../../lib/words/no-place.ts";

/** Refused when these include guests and there is no place left for them. */
export function checkPlaces(ctx: AccessCtx, personIds: readonly string[]): void {
  const covered = ctx.places?.fullForGuests(personIds) ?? null;
  if (covered !== null)
    raise(ctx.trace.traceId, ...noPlace(covered, `All ${covered} places your license covers are taken. Ask Vyre to add more people, or remove someone first.`));
}

/** The people a subject stands for: a person, a group\x27s people (Everyone is all of them), or nobody. */
export function peopleBehind(store: AccessStore, subject: SubjectRef): string[] {
  if (subject.kind === "person") return [subject.id];
  if (subject.kind === "role") return [...store.principals.values()].filter((p) => p.kind === "person" && store.rolesOf(p.id).includes(subject.id)).map((p) => p.id);
  if (subject.kind !== "group") return [];
  if (subject.id === EVERYONE) return [...store.principals.values()].filter((p) => p.kind === "person").map((p) => p.id);
  return (store.groups.get(subject.id)?.members ?? []).filter((m) => m.kind === "person").map((m) => m.id);
}

/** The Space itself given to somebody. Anything else given leaves a guest a guest. */
export function checkSpaceGiven(ctx: AccessCtx, store: AccessStore, resourceType: string, subject: SubjectRef): void {
  if (resourceType === "space") checkPlaces(ctx, peopleBehind(store, subject));
}

/** Does being in this group give a standing: a role other than Guest, the Space shared with it, or an exception that allows it something. */
export function groupGivesStanding(store: AccessStore, groupId: string): boolean {
  if (store.rolesOf(groupId).some((r) => r !== "rol_guest")) return true;
  return [...store.grants.values()].some((g) => {
    if (g.subject.kind !== "group" || g.subject.id !== groupId) return false;
    const exception = g.conditions.exception;
    return exception ? exception.effect === "allow" || exception.effect === "own" : g.resource.type === "space";
  });
}
