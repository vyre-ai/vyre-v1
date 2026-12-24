// huddles, the shared parts: who the caller is, the room they act on, who is told what, the seats. Every handler of the module is built from these.
import { mintId as mint } from "../../../lib/ids.ts";
import { HUDDLE_FULL_LINE, hasRoom } from "../../../lib/huddle-mesh.ts";
import { notFoundLine } from "../../../lib/words/errors.ts";
import { fail } from "../../../host/src/routes/errors.ts";
import { endHuddle, huddleById, huddleOut, maybeLive, needLive, partiesOf, partyBy, refuse, setFloor, upsertParty } from "../projections.ts";
import type { HuddleRec, HuddlesCtx, PartyRec } from "../projections.ts";
import { start, bring, mute, speaking, signal } from "./rooms.ts";

export const mintId = (prefix: string, now: number): string => mint(prefix, now).replaceAll("-", "");


export const who = (ctx: HuddlesCtx): { id: string; kind: "person" | "agent" } => ({
  id: ctx.principal.id,
  kind: ctx.principal.kind === "agent" ? "agent" : "person",
});

export const subject = (h: { id: string }): string => h.id;

const NO_HUDDLE = "That huddle does not exist or is not yours.";

/** The thread must be one the caller may use; the huddle is looked up by its id and answers like a missing one when the caller cannot. Everyone is asked again whether the chat is theirs to open, an agent for the person it works for too: the access checker says yes to any member for any chat. */
export async function mine(ctx: HuddlesCtx, huddleId: string): Promise<HuddleRec> {
  const h = huddleById(ctx.db, huddleId);
  if (!h || ctx.authorize({ perm: null, level: "use" }, { type: "thread", id: h.thread }).effect !== "allow")
    refuse(ctx, "validation.not_found", NO_HUDDLE);
  await needChat(ctx, h.thread);
  return huddleById(ctx.db, huddleId)!; // read again: the room may have changed while access was asked
}

export async function live(ctx: HuddlesCtx, huddleId: string): Promise<HuddleRec> {
  const h = await mine(ctx, huddleId);
  if (h.state !== "live") refuse(ctx, "validation.precondition_failed", "That huddle is over.", "ended");
  return settle(ctx, h);
}

/** An agent's audio has finished playing: the floor is free again. No timer runs for this; the next call that looks says so. */
export function settle(ctx: HuddlesCtx, h: HuddleRec): HuddleRec {
  if (h.floor === undefined || h.floorUntil === undefined || h.floorUntil > ctx.now()) return h;
  const p = partyBy(ctx.db, h.id, h.floor);
  setFloor(ctx.db, h.id, null);
  if (p?.speaking) {
    upsertParty(ctx.db, h.id, { ...p, speaking: false });
    ctx.emit("huddle.speaking", subject(h), { huddleId: h.id, who: p.who, kind: p.kind, on: false, floor: null }, { vis: "participants" });
  }
  return huddleById(ctx.db, h.id)!;
}

/** The people who hear the room: every person who is in it, and every guest who has joined (a guest is reached by the host's guest stream, a person by their sockets). A frame is ephemeral and goes only to open sockets. */
export function listeners(ctx: HuddlesCtx, h: HuddleRec): string[] {
  return partiesOf(ctx.db, h.id)
    .filter((p) => p.state === "in" && (p.kind === "person" || p.kind === "outside"))
    .map((p) => p.who);
}

/** An agent's voice goes to the Space's people only, never to a guest: nothing in a chat can be marked as fit for a guest to hear (DESIGN-huddle.md 10.6). */
export function tellPeople(ctx: HuddlesCtx, h: HuddleRec, frame: Record<string, unknown>): void {
  const people = partiesOf(ctx.db, h.id).filter((p) => p.state === "in" && p.kind === "person").map((p) => p.who);
  maybeLive()?.publish(ctx, people, { ...frame, huddleId: h.id });
}

/** A person's access can be taken away while they sit in a huddle. Whoever may no longer open the chat loses their seat: they hear nothing more. */
export async function unseatLost(ctx: HuddlesCtx, h: HuddleRec): Promise<void> {
  for (const p of partiesOf(ctx.db, h.id)) {
    if (p.kind !== "person" || p.state === "left" || (await mayRead(ctx, p.who, h.thread))) continue;
    // read again: the room may have changed while access was asked
    const now = partyBy(ctx.db, h.id, p.who);
    if (now && now.state !== "left" && huddleById(ctx.db, h.id)!.state === "live") leaveAs(ctx, huddleById(ctx.db, h.id)!, now);
  }
}

export function tell(ctx: HuddlesCtx, h: HuddleRec, frame: Record<string, unknown>): void {
  maybeLive()?.publish(ctx, listeners(ctx, h), { ...frame, huddleId: h.id });
}

/** The room as it stands, to the people in it, after any change: who is in, muted, speaking. Ephemeral: a device that was not connected reads it with huddles.get. */
export function changed(ctx: HuddlesCtx, h: HuddleRec): void {
  const now = huddleById(ctx.db, h.id);
  if (now) tell(ctx, now, { t: "hroster", huddle: huddleOut(ctx.db, now, ctx.now()) });
}

/** The Space's own relay for this person, if it can run: short-lived, for this huddle and this person only. A relay that will not start is not a reason to refuse a huddle: peers still try each other directly. */
export async function iceFor(ctx: HuddlesCtx, h: HuddleRec, who: string) {
  try {
    return (await maybeLive()?.ice?.(ctx, { huddleId: h.id, who })) ?? null;
  } catch (e) {
    ctx.log.warn("huddles.ice_unavailable", { why: e instanceof Error ? e.message : "failed" });
    return null;
  }
}

/** The reply of a call that changed the room: everyone in it is told, and the caller gets it back. */
export function answer(ctx: HuddlesCtx, h: HuddleRec): { huddle: Record<string, unknown> } {
  changed(ctx, h);
  return { huddle: huddleOut(ctx.db, huddleById(ctx.db, h.id)!, ctx.now()) };
}

/** A huddle is a mesh of people, so it holds a few: the ones in it and the guests who were invited and hold a seat. Agents are not people here. */
export function needRoom(ctx: HuddlesCtx, h: HuddleRec): void {
  if (!hasRoom(partiesOf(ctx.db, h.id))) refuse(ctx, "validation.precondition_failed", HUDDLE_FULL_LINE, "full");
}

/** The caller's own seat. Someone who is not in the huddle (or has left) cannot mute, speak or bring. */
export function seat(ctx: HuddlesCtx, h: HuddleRec): PartyRec {
  const p = partyBy(ctx.db, h.id, who(ctx).id);
  if (!p || p.state !== "in") refuse(ctx, "validation.precondition_failed", "You are not in this huddle.", "not_in");
  return p;
}


/** May this person open the chat? The host answers: a member may not ask the access checker about someone else. No host, no answer, so the call fails. */
export async function mayRead(ctx: HuddlesCtx, person: string, threadId: string): Promise<boolean> {
  return needLive(ctx).mayOpen(person, threadId);
}

/** An agent is in a chat's huddle only if it is in the chat. Asked as the caller, who has the chat open: the general access check says no to every agent that acts for nobody. */
export async function inChat(ctx: HuddlesCtx, agentId: string, threadId: string): Promise<boolean> {
  const got = (await ctx.call("threads.get", { threadId })) as { thread?: { agents?: Array<{ agentId: string }> } } | null;
  return (got?.thread?.agents ?? []).some((a) => a.agentId === agentId);
}


/** A chat that is closed to the caller answers in the words of one that is not there. `named` is the thread id the caller gave; without one the answer is the huddle's. */
export function noChat(ctx: HuddlesCtx, named?: string): never {
  if (named === undefined) refuse(ctx, "validation.not_found", NO_HUDDLE);
  throw fail("permission.not_found", ctx.trace.traceId, { message: notFoundLine("thread", named), details: { reason: "not_found" } });
}

/** An agent that is not working in the chat must be in it. Asked as the agent: a chat it may not read is one it is not in. */
async function agentThere(ctx: HuddlesCtx, threadId: string): Promise<boolean> {
  if (ctx.principal.kind !== "agent" || ctx.thread === threadId) return true;
  try {
    return await inChat(ctx, ctx.principal.id, threadId);
  } catch (e) {
    const code = (e as { error?: { code?: string } } | null)?.error?.code;
    if (code === "validation.not_found" || code?.startsWith("permission.")) return false;
    throw e;
  }
}

/** Whoever a huddle is started, joined or read for must be able to open the chat: the person calling, or the person an agent works for, and then the agent too. */
export async function needChat(ctx: HuddlesCtx, threadId: string, named?: string): Promise<void> {
  const person = ctx.principal.kind === "person" ? ctx.principal.id : ctx.actingFor?.startsWith("usr_") ? ctx.actingFor : undefined;
  if (person === undefined) return;
  if (!(await mayRead(ctx, person, threadId)) || !(await agentThere(ctx, threadId))) noChat(ctx, named);
}

export function seatIn(ctx: HuddlesCtx, h: HuddleRec, p: PartyRec, by: string): void {
  const now = ctx.now();
  const { leftAt: _gone, ...rest } = p;
  upsertParty(ctx.db, h.id, { ...rest, state: "in", joinedAt: p.joinedAt ?? now });
  ctx.emit("huddle.joined", subject(h), { huddleId: h.id, who: p.who, kind: p.kind, by }, { vis: "participants" });
}


export function muteAs(ctx: HuddlesCtx, h: HuddleRec, me: PartyRec, on: boolean) {
  const input = { on };
  if (me.muted !== input.on) {
    // muted while speaking: the voice stops first, and the floor goes
    if (input.on && me.speaking) stopSpeaking(ctx, h, me, false);
    upsertParty(ctx.db, h.id, { ...me, muted: input.on, speaking: input.on ? false : me.speaking });
    ctx.emit("huddle.muted", subject(h), { huddleId: h.id, who: me.who, on: input.on }, { vis: "participants" });
  }
  return answer(ctx, h);
}


export function stopSpeaking(ctx: HuddlesCtx, h: HuddleRec, p: PartyRec, cutOff: boolean): void {
  upsertParty(ctx.db, h.id, { ...p, speaking: false });
  if (huddleById(ctx.db, h.id)!.floor === p.who) setFloor(ctx.db, h.id, null);
  // an agent's voice already sent to the devices is stopped there: they drop what they hold and play nothing more of it
  if (p.kind === "agent") tell(ctx, h, { t: "hcut", who: p.who });
  ctx.emit(
    "huddle.speaking",
    subject(h),
    { huddleId: h.id, who: p.who, kind: p.kind, on: false, ...(cutOff ? { cutOff: true } : {}), floor: null },
    { vis: "participants" },
  );
}


/** When each person's page last said it is still in its huddle (huddles.beat). Held in memory: after a restart a seat is watched again from the page's next beat. */
export const beats = new Map<string, number>();
export const beatKey = (ctx: Pick<HuddlesCtx, "space">, huddle: string, who: string): string => `${ctx.space}|${huddle}|${who}`;

export function leaveAs(ctx: HuddlesCtx, h: HuddleRec, me: PartyRec) {
  beats.delete(beatKey(ctx, h.id, me.who));
  const now = ctx.now();
  if (me.speaking) stopSpeaking(ctx, h, me, false);
  upsertParty(ctx.db, h.id, { ...me, speaking: false, state: "left", leftAt: now });
  ctx.emit("huddle.left", subject(h), { huddleId: h.id, who: me.who, kind: me.kind }, { vis: "participants" });
  // nobody who is a person (or a guest on the line) is left: the room closes and the agents go with it, with the voice cut at once
  const rest = partiesOf(ctx.db, h.id).filter((p) => p.state === "in");
  if (!rest.some((p) => p.kind !== "agent")) {
    for (const p of rest) {
      if (p.speaking) stopSpeaking(ctx, h, p, true);
      upsertParty(ctx.db, h.id, { ...partyBy(ctx.db, h.id, p.who)!, speaking: false, state: "left", leftAt: now });
      ctx.emit("huddle.left", subject(h), { huddleId: h.id, who: p.who, kind: p.kind }, { vis: "participants" });
    }
    endHuddle(ctx.db, h.id, now, "empty");
    // nobody is left to hear: a guest page still open is closed too
    for (const g of partiesOf(ctx.db, h.id).filter((p) => p.kind === "outside")) maybeLive()?.dropGuest?.(ctx, g.who);
    ctx.emit("huddle.ended", subject(h), { huddleId: h.id, threadId: h.thread, reason: "empty" }, { vis: "participants" });
  }
  return answer(ctx, h);
}


export const SIGNAL_MAX_BYTES = 20_000;
/**
 * One offer, answer or candidate from one person in the huddle to another, or a goodbye. The room only passes it on, as an ephemeral frame to the other person's open sockets: it keeps nothing, and a person who is not
 * in the huddle (or not connected right now) is told so by the count that comes back. The audio itself never touches the Space: the two devices connect to each other.
 */

/** One signal from a seated person or guest to another one who is in. The room keeps nothing. */
export function passOn(ctx: HuddlesCtx, h: HuddleRec, me: PartyRec, input: { to: string; kind: string; data?: unknown }) {
  const to = partyBy(ctx.db, h.id, input.to);
  if (!to || (to.kind !== "person" && to.kind !== "outside") || to.state !== "in" || to.who === me.who)
    refuse(ctx, "validation.precondition_failed", "That person is not in this huddle.", "not_in");
  if (JSON.stringify(input.data ?? null).length > SIGNAL_MAX_BYTES)
    refuse(ctx, "validation.precondition_failed", "That is too large to be an offer.", "too_large");
  const n = needLive(ctx).publish(ctx, [to.who], { t: "hsig", huddleId: h.id, from: me.who, kind: input.kind, ...(input.data !== undefined ? { data: input.data } : {}) });
  return { delivered: n };
}



// ---- guests
export type Delivery = "none" | "link" | "sent" | "queued" | "held" | "failed";
/** A guest's link works for this long after it was made, or until the huddle is over. */

export const GUEST_LINK_MS = 8 * 3_600_000;
/** The same contact is sent a link at most this often. */

export const BRING_AGAIN_MS = 10 * 60_000;
/** The most characters agents may speak in one huddle: about 3 hours of talk, and the most a loop could spend. */

export const HUDDLE_SPEECH_CAP = 12_000;

