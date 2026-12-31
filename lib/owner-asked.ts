// "The owner asked": an agent acting for a person may use that person's own controls on a thing of theirs when the turn it is in was started by that person's own message.
// One helper for every module (modules do not import each other, so it lives here). The proof is the server's: engine.turn.asked_by reads the calling agent's running turn in the calling chat from the
// queue and the message mirror the turn engine wrote, so nothing the agent sends counts. A routine, a goal wake, a watcher, a hand-off, an agent's message and a Job line never count.
export interface AskedBy {
  person: string;
  messageIds: string[];
  at: number;
}
import { isOwnPress } from "./trust.ts";

interface AskCtx {
  principal: { kind: string; id: string };
  actingFor?: string | undefined;
  call?: ((cap: string, input: unknown) => Promise<unknown>) | undefined;
}

/**
 * The person's asking message(s) when `ctx` is an agent acting for `ownerId` in a turn that `ownerId` started with their own message; otherwise undefined.
 * Never throws: a call that fails answers "nobody asked", so the caller refuses as it did before.
 */
export async function ownerAsked(ctx: AskCtx, ownerId: string): Promise<AskedBy | undefined> {
  if (ctx.principal.kind !== "agent" || ctx.actingFor === undefined || ctx.actingFor !== ownerId || !ctx.call)
    return undefined;
  try {
    const r = (await ctx.call("engine.turn.asked_by", {})) as { askedBy?: AskedBy } | null;
    return r?.askedBy?.person === ownerId && r.askedBy.messageIds.length > 0 ? r.askedBy : undefined;
  } catch {
    return undefined;
  }
}

/**
 * May a question about a thing of `ownerId` be put in front of them: they wrote the message that started this turn, or pressed an answer in it. A pressed answer is never an order (the words were the agent's),
 * so this only lets the card come; the thing itself is done by ownerAsked, or by their yes on the card.
 */
export async function ownerAnswered(ctx: AskCtx, ownerId: string): Promise<boolean> {
  if (ctx.principal.kind !== "agent" || ctx.actingFor === undefined || ctx.actingFor !== ownerId || !ctx.call)
    return false;
  try {
    const r = (await ctx.call("engine.turn.asked_by", {})) as { askedBy?: AskedBy; answeredBy?: string } | null;
    return (r?.askedBy?.person === ownerId && r.askedBy.messageIds.length > 0) || r?.answeredBy === ownerId;
  } catch {
    return false;
  }
}
/** The call was held on a card, and the person this agent works for, who owns the thing, said yes to it. Set by the host only (host/src/invoke.ts). */
export const ownerReleased = (
  ctx: AskCtx & { callerCap?: string | undefined; approvedBy?: string | undefined },
  ownerId: string,
): boolean =>
  ctx.callerCap === "gate.release" &&
  ctx.approvedBy === ownerId &&
  ctx.principal.kind === "agent" &&
  ctx.actingFor === ownerId;

/**
 * Is what this agent does now this person's own word? They typed the message that started the turn or, in a chat that nothing from outside came into, pressed the answer that did, or said yes to this very call, or it is the turn of a routine that is their word as it stands. What was read on the way (a mail,
 * a page, another person's or a helper's message) never is.
 */
export async function ownWord(
  ctx: AskCtx & { callerCap?: string | undefined; approvedBy?: string | undefined },
  person: string,
): Promise<boolean> {
  if (ctx.principal.kind !== "agent" || ctx.actingFor !== person || !ctx.call) return false;
  if (ownerReleased(ctx, person)) return true;
  try {
    const r = (await ctx.call("engine.turn.asked_by", {})) as { askedBy?: AskedBy; routineBy?: string; beganBy?: string } | null;
    return (r?.askedBy?.person === person && r.askedBy.messageIds.length > 0) || r?.routineBy === person || r?.beganBy === person;
  } catch {
    return false;
  }
}

/**
 * Whose say this call carries: the person pressing, or the person whose own message started the turn their agent is in. A yes on a card is a press too.
 * The agent gets that person's say and no more, so whoever asks this checks the person named here. A routine, an outside tool and an agent working for nobody are nobody.
 */
export async function pressedOrAsked(
  ctx: AskCtx & { origin?: string | undefined; forwarded?: boolean | undefined; approvedBy?: string | undefined },
): Promise<string | undefined> {
  if (isOwnPress(ctx)) return ctx.principal.id;
  const person = ctx.actingFor;
  if (ctx.principal.kind !== "agent" || !person?.startsWith("usr_")) return undefined;
  if (ctx.approvedBy !== undefined) return person;
  return (await ownerAsked(ctx, person))?.person;
}
