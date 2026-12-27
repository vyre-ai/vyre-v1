// A project puts people and agents into its own chat with the rights of the program, because the one who changes the roles may hold no right on the chat itself. A closed chat is for the people in it, though, so
// the chat is asked first whether the one who pressed may bring somebody in. The answer is a no for an admin from outside, also for themselves.
import { fail } from "../routes/errors.ts";

export type Seat = "yes" | "self" | "no";
/** The hand-over of a project when its Lead is removed from the company: it always goes through, and the new Lead gets the project without a seat in the chat. */
const HANDS_ON = "host.hook.call.projects.reassign_owned";
/**
 * The same hand-over for a project the admin can not open (closed-projects.ts): the server lets whoever takes it over give themselves the lead, with their own right on the project. Only the server's own
 * call comes from "seam", and only the first call counts, never one made inside another. Whoever presses for themselves from outside is still refused.
 */
export const takesOver = (ctx: { origin: string; depth: number; principal: { kind: string; id: string } }, input: unknown): boolean => {
  const { principal, role } = (input ?? {}) as { principal?: unknown; role?: unknown };
  return ctx.origin === "seam" && ctx.depth === 0 && ctx.principal.kind === "person" && principal === ctx.principal.id && role === "lead";
};
const SEATS = new Set(["channels.members.add", "channels.agents.add"]);

export interface SeatRule {
  /** Before every call the project makes: throws when the caller may not bring this one in, so nothing is written. */
  check(): Promise<void>;
  /** How this call goes: with the rights of the program, as the caller, or not at all. */
  way(name: string): "program" | "caller" | "skip";
}

export function seatRule(d: {
  /** asks the chat, as the person behind the call */
  ask(): Promise<Seat>;
  /** a person pressed, and not an agent that works for them */
  byPerson: boolean;
  callerCap?: string | undefined;
  /** see takesOver */
  takesOver?: boolean;
  traceId: string;
}): SeatRule {
  let asked: Promise<Seat> | undefined;
  let seat: Seat = "no";
  const handsOn = d.callerCap === HANDS_ON || d.takesOver === true;
  return {
    async check() {
      seat = await (asked ??= d.ask());
      if (seat === "yes" || handsOn || (seat === "self" && d.byPerson)) return;
      throw fail("permission.no_grant", d.traceId, {
        message: "This project's chat is closed, and you are not in it. Ask somebody who is in it to add them.",
        details: { reason: "not_in_chat" },
      });
    },
    way(name) {
      if (!SEATS.has(name) || seat === "yes") return "program";
      return handsOn ? "skip" : "caller";
    },
  };
}

/**
 * The host writes only where the project's own grant already is, and takes back only what the project gave. A project somebody's agent made has no grant on its folder and channel, because its person owns both,
 * and the agent holds a right of its own there as the maker. A person then gives or ends the role with their own right, and access checks them like any share. Which person: the one who pressed, or the one who said
 * yes to exactly this change on its card (26 Dec 2026: "lead this yourself" was refused after the person's yes). Never an agent nobody said yes to: what it may not share stays refused. A page only its owner can
 * open answers the host as if it were not there: it is tried again too, and somebody who can not open it gets that same answer.
 */
export function triesAsPerson(d: { cap: string; name: string; person: string | undefined; code: string | undefined }): boolean {
  if (d.person === undefined || !RETRIED.get(d.name)?.has(d.cap)) return false;
  return d.code === "permission.no_grant" || d.code === "permission.not_contained" || d.code === "validation.not_found";
}
const RETRIED: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["access.share", new Set(["projects.members.set"])],
  ["access.unshare", new Set(["projects.members.set", "projects.members.remove", "projects.teammates.remove"])],
]);

type Asked = { principal: { kind: string; id: string }; actingFor?: string | undefined; approvedBy?: string | undefined; callerCap?: string | undefined };

/** The person a role change is made by: whoever pressed, or whoever said yes to exactly this on the card. Undefined for an agent nobody answered. */
export const rolePerson = (ctx: Asked): string | undefined => (ctx.principal.kind === "person" ? ctx.principal.id : (saidYes(ctx) ?? undefined));

/**
 * The person whose yes on the card is this call: an agent asked, and the one it works for pressed Allow. The rest of the call may then use that person's own right, as if they had added the member by hand. Nobody for
 * somebody else's yes, and nobody for a call made inside another one that was approved: that yes was for something else.
 */
export function saidYes(ctx: Omit<Asked, "principal"> & { principal: { kind: string } }): string | null {
  const person = ctx.actingFor;
  if (ctx.principal.kind !== "agent" || ctx.callerCap !== "gate.release" || !person?.startsWith("usr_")) return null;
  return ctx.approvedBy === person ? person : null;
}
