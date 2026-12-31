// The goal's one way to read its number: as the goal's owner, asked by the host as a call of that person's own (hostSeams.setGoalsHost, wired in host/src/daemon/daemon.ts).
// Never ctx.call: that keeps the rights of whoever set the read off, and the clock is the server itself, so a member's goal could count a list that is closed to them.
import { isHostOwnService } from "../../lib/trust.ts";
import type { Goal, GoalsCtx } from "./projections.ts";

export interface Reader {
  person: string;
  /** The agent that started the goal for its owner: it sees the number, so it reads no more than it may itself. */
  agent?: string;
  /** what the goal itself is doing, when the call is part of a change already allowed */
  inside?: string;
}
export interface GoalsHost {
  /** Run a capability as this person, or as an agent acting for them (then only what both may), and nothing more. Rejects when they may not, or when it waits for approval. */
  readAs(ctx: Pick<GoalsCtx, "space" | "trace">, who: Reader, cap: string, input: unknown, opts?: { madeFrom?: readonly string[] }): Promise<unknown>;
}
export type OwnerRead = (cap: string, input: unknown) => Promise<unknown>;

let host: GoalsHost | null = null;
export function setGoalsHost(h: GoalsHost | null): void {
  host = h;
}
/** The agent that started this goal, while its owner has not agreed in person to what it counts. */
export const startedBy = (g: Goal): string | undefined =>
  g.sourceBy && !g.sourceBy.startsWith("usr_") ? g.sourceBy : undefined;
/** How this goal's source is read, or nothing when the host gave no way: then nothing is read. */
export function ownerRead(ctx: GoalsCtx, g: Goal): OwnerRead | undefined {
  const h = host;
  const agent = startedBy(g);
  const who: Reader = { person: g.owner, ...(agent ? { agent } : {}) };
  return h ? (cap, input) => h.readAs(ctx, who, cap, input) : undefined;
}
/** The same work with its calls made as this person, for what the server does by itself after an event: it may open nobody's chats, files or closed projects. Only the server itself may: an Automation, a form and a site are services too, and get a no. Without a host nothing is reached. */
/** `inside` names what the goal itself is doing, for a call that is part of a change already allowed (host/src/daemon/goal-guard.ts). */
export function asPerson(ctx: GoalsCtx, person: string, inside?: string): GoalsCtx {
  const h = host;
  const call = async (cap: string, input: unknown, opts?: { madeFrom?: readonly string[] }): Promise<unknown> => {
    if (!isHostOwnService(ctx.principal)) throw new Error("Only the server itself may work as another person.");
    if (!h) throw new Error(`${cap} cannot be reached from here`);
    return h.readAs(ctx, { person, ...(inside === undefined ? {} : { inside }) }, cap, input, opts);
  };
  return Object.create(ctx, { call: { value: call } }) as GoalsCtx;
}
/** The goal's owner when the server works by itself; everybody else, an Automation, a form or a site included, stays who they are. */
export const asOwner = (ctx: GoalsCtx, g: Goal): GoalsCtx =>
  isHostOwnService(ctx.principal) ? asPerson(ctx, g.owner) : ctx;
