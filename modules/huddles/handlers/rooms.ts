// huddles: start, bring, mute, leave, speaking, get, ice and signal. The room is rows; the words are the thread's own lines; the microphone opens through talk.session on the person's device.
// Rules kept here: one live huddle per thread; one speaker holds the floor; a person takes it from an agent and the agent is cut; a muted party never holds it; the last person out ends the huddle and takes the agents with them.
import { createHash, randomBytes } from "node:crypto";
import { huddleById, huddleOut, insertHuddle, liveOfThread, liveHuddles, maybeLive, partiesOf, partyBy, refuse, setFloor, upsertParty } from "../projections.ts";
import type { HuddleRec, HuddlesCtx } from "../projections.ts";
import { mintId, who, subject, mine, live, changed, iceFor, answer, needRoom, seat, mayRead, inChat, needChat, noChat, seatIn, muteAs, stopSpeaking, leaveAs, passOn, beats, beatKey, GUEST_LINK_MS, BRING_AGAIN_MS } from "./shared.ts";
import type { Delivery } from "./shared.ts";
import { hashOf, newToken, deliver } from "./guests.ts";

/** An agent works in one chat and reaches that chat's huddle only: the chat it names, if it names one, is the chat it is in. A person names any chat they may use. */
function ownChat(ctx: HuddlesCtx, named: string | undefined): void {
  if (who(ctx).kind === "agent" && ctx.thread !== undefined && named !== undefined && named !== ctx.thread)
    refuse(ctx, "validation.precondition_failed", "An agent opens and reads the huddle of the chat it works in.", "not_your_chat");
}

export async function start(ctx: HuddlesCtx, input0: { threadId?: string; agentIds?: string[] }) {
  const me = who(ctx);
  // an agent names no chat: it is working in one
  const threadId = input0.threadId ?? ctx.thread;
  if (!threadId) return refuse(ctx, "validation.precondition_failed", "Say which chat.", "no_target");
  // access first: the answer about one's own chat would tell that a closed one is there
  await needChat(ctx, threadId, input0.threadId);
  ownChat(ctx, input0.threadId);
  const input = { ...input0, threadId };
  // Everything that can refuse or wait is settled before the first row is written, so a refusal leaves no half-made room.
  let ids: string[] = [];
  if (!liveOfThread(ctx.db, input.threadId)) {
    // the agents of the room: the ones named, else the ones the thread already has. A named agent must be able to read the thread.
    if (input.agentIds === undefined && me.kind === "agent") {
      // an agent that opens the huddle is in it alone: it brings the others itself
      ids = [];
    } else if (input.agentIds === undefined) {
      const got = (await ctx.call("threads.get", { threadId: input.threadId })) as {
        thread?: { agents?: Array<{ agentId: string; quiet?: boolean }> };
      } | null;
      ids = (got?.thread?.agents ?? []).filter((a) => a.quiet !== true).map((a) => a.agentId);
    } else {
      for (const a of input.agentIds ?? [])
        if (!(await inChat(ctx, a, input.threadId)))
          refuse(ctx, "validation.precondition_failed", "That agent is not in this chat. Add it to the chat first.", "no_access");
      ids = input.agentIds ?? [];
    }
  }
  // from here to the last write nothing waits, so two starts at once still make one room: the second finds the first
  const had = liveOfThread(ctx.db, input.threadId);
  const now = ctx.now();
  const h: HuddleRec = had ?? { id: mintId("hud", now), thread: input.threadId, state: "live", startedBy: me.id, startedAt: now };
  if (!had) {
    insertHuddle(ctx.db, h);
    ctx.emit("huddle.started", subject(h), { huddleId: h.id, threadId: h.thread, by: me.id }, { vis: "participants" });
  }
  const mine0 = partyBy(ctx.db, h.id, me.id);
  if (had && me.kind === "person" && (!mine0 || mine0.state !== "in")) needRoom(ctx, h);
  if (!mine0 || mine0.state !== "in")
    seatIn(ctx, h, { who: me.id, kind: me.kind, via: "member", muted: false, speaking: false, state: "in" }, me.id);
  if (!had)
    for (const a of [...new Set(ids)])
      if (a !== me.id) seatIn(ctx, h, { who: a, kind: "agent", via: "member", muted: false, speaking: false, state: "in", broughtBy: me.id }, me.id);
  changed(ctx, h);
  const ice = await iceFor(ctx, h, me.id);
  return { huddle: huddleOut(ctx.db, huddleById(ctx.db, h.id)!, ctx.now()), created: !had, ...(ice ? { ice } : {}) };
}


/**
 * The huddle of the chat the caller is working in, for an agent that names none: the one that is live, or, when it brings someone in and there is none, a new one it opens (it is in it, with the thread's
 * own agents). `start` says false for a caller that only wants to find it.
 */
async function huddleHere(ctx: HuddlesCtx, named: string | undefined, start_: boolean): Promise<string> {
  if (named) return named;
  const thread = ctx.thread;
  const had = thread ? liveOfThread(ctx.db, thread) : undefined;
  if (had) return had.id;
  if (thread && start_) return String((await start(ctx, { threadId: thread })).huddle["huddleId"]);
  return refuse(ctx, "validation.precondition_failed", "There is no huddle in this chat.", "no_huddle");
}

export async function bring(
  ctx: HuddlesCtx,
  input: { huddleId?: string; via: "member" | "phone" | "email" | "link"; member?: string; name?: string; contact?: string },
) {
  const h = await live(ctx, await huddleHere(ctx, input.huddleId, true));
  const me = seat(ctx, h);
  await needChat(ctx, h.thread);
  const now = ctx.now();
  let link: string | undefined;
  let delivery: Delivery = "none";
  if (input.via === "member") {
    const m = input.member;
    if (!m || !/^(usr|agt)_[a-z0-9]+$/.test(m)) refuse(ctx, "validation.precondition_failed", "Name the person or agent to bring.", "no_member");
    const kind = m.startsWith("agt_") ? "agent" : "person";
    if (!(kind === "agent" ? await inChat(ctx, m, h.thread) : await mayRead(ctx, m, h.thread)))
      refuse(ctx, "permission.no_grant", "They cannot read this thread, so they cannot be brought in. Add them to it first, or bring them as a guest.", "no_access");
    const had = partyBy(ctx.db, h.id, m);
    if (kind === "person" && (!had || had.state !== "in")) needRoom(ctx, h);
    if (!had || had.state !== "in")
      seatIn(ctx, h, { who: m, kind, via: "member", muted: false, speaking: false, state: "in", broughtBy: me.who }, me.who);
  } else {
    const contact = input.contact?.trim();
    if (!contact && input.via !== "link")
      refuse(ctx, "validation.precondition_failed", "A guest needs a phone number or an email to send the link to.", "no_contact");
    // the guest's key is made from how and who, so the same guest brought twice is one seat, and no contact value sits in an id or an event. A link given by hand has no one to name: each is its own seat.
    const token = newToken();
    // the seat's name is random, made for this invitation: nothing about the person can be worked out from it. The same contact brought again is the same seat.
    const same = contact ? partiesOf(ctx.db, h.id).find((p) => p.kind === "outside" && p.contact?.toLowerCase() === contact.toLowerCase()) : undefined;
    const key = same?.who ?? `guest:${randomBytes(8).toString("hex")}`;
    const had = same;
    // the same contact is sent a link once in ten minutes, whichever huddle of the Space it is for (only a hash of the contact is kept to know it)
    const sentKey = contact ? createHash("sha256").update(contact.toLowerCase()).digest("hex") : undefined;
    if (sentKey) {
      const was = ctx.db.all('SELECT "at" FROM "huddles_sent" WHERE "key" = ?', sentKey)[0] as { at?: number } | undefined;
      if (was?.at !== undefined && now - was.at < BRING_AGAIN_MS)
        refuse(ctx, "validation.precondition_failed", "That person was just sent a link. Wait a few minutes before sending another.", "too_soon");
    }
    if (had && had.state === "in") return { ...answer(ctx, h), delivery: "none" as Delivery }; // already on the line: nothing to send
    if (!had || had.state === "left") needRoom(ctx, h);
    // each bring is a new link and the old one stops: the seat stays the same
    upsertParty(ctx.db, h.id, {
      who: key,
      kind: "outside",
      via: input.via,
      ...(contact ? { contact } : {}),
      muted: false,
      speaking: false,
      state: "invited",
      broughtBy: me.who,
      ...(input.name ? { name: input.name.trim().slice(0, 60) } : {}),
      tokenHash: hashOf(token),
      tokenUntil: now + GUEST_LINK_MS,
      serial: (had?.serial ?? 0) + 1,
    });
    // a new link ends the stream the old one was holding open
    if (had) maybeLive()?.dropGuest?.(ctx, key);
    if (!had || had.state === "left")
      ctx.emit("huddle.invited", subject(h), { huddleId: h.id, who: key, via: input.via, by: me.who }, { vis: "participants" });
    const base = (await maybeLive()?.publicBase?.()) ?? null;
    link = base ? `${base.replace(/\/+$/, "")}/p/huddle/${token}/` : input.via === "link" ? `/p/huddle/${token}/` : undefined;
    delivery = input.via === "link" ? "link" : link ? await deliver(ctx, h, key, input.via, contact!, link, (had?.serial ?? 0) + 1) : "failed";
    if (!link) ctx.log.warn("huddles.bring.no_public_address", { via: input.via });
    // a link handed over by hand is the caller's to share; one sent by mail or text is never shown to the caller
    // the wait starts when a link went out (or is held for a yes), not when one was tried: a failed send is tried again at once
    if (sentKey && delivery !== "failed") ctx.db.run('INSERT OR REPLACE INTO "huddles_sent" ("key", "at") VALUES (?, ?)', sentKey, now);
    if (input.via !== "link") link = undefined;
  }
  changed(ctx, h);
  return {
    huddle: huddleOut(ctx.db, huddleById(ctx.db, h.id)!, ctx.now()),
    delivery,
    ...(link ? { link } : {}),
  };
}


export async function mute(ctx: HuddlesCtx, input: { huddleId?: string; on: boolean }) {
  const h = await live(ctx, await huddleHere(ctx, input.huddleId, false));
  return muteAs(ctx, h, seat(ctx, h), input.on);
}

export async function speaking(ctx: HuddlesCtx, input: { huddleId?: string; on: boolean }) {
  const h = await live(ctx, await huddleHere(ctx, input.huddleId, false));
  const me = seat(ctx, h);
  const floor = huddleById(ctx.db, h.id)!.floor;
  if (!input.on) {
    if (me.speaking) stopSpeaking(ctx, h, me, false);
    return answer(ctx, h);
  }
  if (me.muted) refuse(ctx, "validation.precondition_failed", "You are muted.", "muted");
  if (me.speaking) return answer(ctx, h);
  if (floor !== undefined && floor !== me.who) {
    const holder = partyBy(ctx.db, h.id, floor);
    // barge-in: a person talks over an agent and the agent is cut. Nobody else loses the floor to another, and an agent never takes it.
    if (holder && holder.kind === "agent" && me.kind !== "agent") stopSpeaking(ctx, h, holder, true);
    else if (holder && holder.state === "in" && holder.speaking)
      refuse(ctx, "validation.precondition_failed", "Someone else is speaking.", "floor_held");
  }
  upsertParty(ctx.db, h.id, { ...me, speaking: true });
  setFloor(ctx.db, h.id, me.who);
  ctx.emit("huddle.speaking", subject(h), { huddleId: h.id, who: me.who, kind: me.kind, on: true, floor: me.who }, { vis: "participants" });
  return answer(ctx, h);
}


export async function leave(ctx: HuddlesCtx, input: { huddleId?: string }) {
  const h = await live(ctx, await huddleHere(ctx, input.huddleId, false));
  const me = seat(ctx, h);
  return leaveAs(ctx, h, me);
}

/** A person whose page has said nothing for this long is taken out (design: a dropped person is held 60 seconds). */
export const GONE_MS = 150_000;

/** A page saying its person is still in the huddle. */
export async function beat(ctx: HuddlesCtx, input: { huddleId: string }) {
  const h = await live(ctx, input.huddleId);
  beats.set(beatKey(ctx, h.id, seat(ctx, h).who), ctx.now());
  return { ok: true };
}

/** A closed tab sends no goodbye: a seat whose page was beating and stopped is left. A seat that never beat is not touched. */
export function sweepGone(ctx: HuddlesCtx): void {
  for (const h of liveHuddles(ctx.db))
    for (const p of partiesOf(ctx.db, h.id)) {
      const at = beats.get(beatKey(ctx, h.id, p.who));
      if (at === undefined || ctx.now() - at <= GONE_MS) continue;
      const now = partyBy(ctx.db, h.id, p.who);
      if (now?.state === "in" && huddleById(ctx.db, h.id)!.state === "live") {
        leaveAs(ctx, huddleById(ctx.db, h.id)!, now);
        changed(ctx, h);
      }
    }
}

export async function get(ctx: HuddlesCtx, input: { huddleId?: string; threadId?: string }) {
  const named = input.threadId;
  if (named !== undefined) await needChat(ctx, named, named);
  ownChat(ctx, named);
  if (input.huddleId === undefined && input.threadId === undefined && ctx.thread !== undefined) input = { threadId: ctx.thread };
  if (input.huddleId === undefined && input.threadId === undefined)
    refuse(ctx, "validation.precondition_failed", "Name a huddle or a thread.", "no_target");
  let h: HuddleRec | undefined;
  if (input.huddleId !== undefined) h = await mine(ctx, input.huddleId);
  else {
    if (ctx.authorize({ perm: null, level: "view" }, { type: "thread", id: input.threadId! }).effect !== "allow")
      noChat(ctx, named);
    h = liveOfThread(ctx.db, input.threadId!);
  }
  const thread = h?.thread ?? input.threadId;
  if (thread !== undefined && thread !== named) await needChat(ctx, thread);
  return { huddle: h ? huddleOut(ctx.db, h, ctx.now()) : null };
}



// ---- the people hear each other
/** Relay credentials for the caller, to ask again when the ones they hold are about to run out. */
export async function ice(ctx: HuddlesCtx, input: { huddleId: string }) {
  const h = await live(ctx, input.huddleId);
  const me = seat(ctx, h);
  return { ice: await iceFor(ctx, h, me.who) };
}


export async function signal(ctx: HuddlesCtx, input: { huddleId: string; to: string; kind: "offer" | "answer" | "ice" | "bye"; data?: unknown }) {
  const h = await live(ctx, input.huddleId);
  const me = seat(ctx, h);
  if (me.kind !== "person") refuse(ctx, "validation.precondition_failed", "Only people connect to each other. An agent speaks through the room.", "not_person");
  return passOn(ctx, h, me, input);
}
