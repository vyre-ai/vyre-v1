// A license covers so many people. Whatever can give somebody a place checks and writes in one turn, per Space: the check of the second caller sees what the first did. A call made from inside a turn is part of it.
import { AsyncLocalStorage } from "node:async_hooks";
import { oneAtATime } from "./one-at-a-time.ts";

const held = new AsyncLocalStorage<{ space: string; open: boolean }>();

export function placesTurn<T>(space: string, work: () => Promise<T>): Promise<T> {
  const mine = held.getStore();
  // work left running after its turn ended (a queued reaction) takes a turn of its own
  if (mine?.open && mine.space === space) return work();
  return oneAtATime(`places:${space}`, () => {
    const turn = { space, open: true };
    return held.run(turn, () => work().finally(() => void (turn.open = false)));
  });
}

const GIVES = new Set([
  "access.roles.assign",
  "access.groups.add_member",
  "access.groups.defaults_set",
  "access.exceptions.set",
  "access.grants.update",
  "access.requests.approve",
  "access.make_owner",
  "members.reactivate",
  "members.invites.create",
  "members.invites.extend",
]);

/** Can this call give somebody a place? A share can only when it is the Space itself that is shared. (Joining takes its turn in modules/identity/handlers/keys.ts.) */
export function givesPlaces(cap: string, input: unknown): boolean {
  if (cap === "access.share") return (input as { resource?: { type?: unknown } } | null)?.resource?.type === "space";
  return GIVES.has(cap);
}
