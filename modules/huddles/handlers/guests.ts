// Guests: the link, how it is sent, what the link opens (guest_view and guest_act), and nothing else.
import { createHash } from "node:crypto";
import { fail } from "../../../host/src/routes/errors.ts";
import { huddleById, huddleOut, maybeLive, partyBy, partyByToken, refuse } from "../projections.ts";
import type { HuddleRec, HuddlesCtx, PartyRec } from "../projections.ts";
import { who, subject, live, settle, changed, iceFor, answer, needRoom, seat, seatIn, muteAs, leaveAs, passOn } from "./shared.ts";
import type { Delivery } from "./shared.ts";
import { mute, leave, ice, signal } from "./rooms.ts";
import { say } from "./voice.ts";

export const hashOf = (token: string): string => createHash("sha256").update(token).digest("hex");
/** 32 random bytes as 43 URL-safe characters: the link is the guest's only credential. */

export function newToken(): string {
  return Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

export const code = (e: unknown): string => (e as { error?: { code?: string } } | null)?.error?.code ?? "";


export type Sender = { id: string; scope?: string; usable?: boolean; provider?: string };

export async function senderOf(ctx: HuddlesCtx, channel: "email" | "text"): Promise<Sender | null> {
  try {
    const r = (await ctx.call("comms.senders.list", { channel })) as { senders?: Sender[] };
    const usable = (r.senders ?? []).filter((x) => x.usable);
    return usable.find((x) => x.scope === "space") ?? usable[0] ?? null;
  } catch {
    return null;
  }
}


/**
 * The link, sent by the Space's own mail or text sender. This is a send: the call that brought the guest already passed the gate (huddles.bring declares send), and the sender's own rules apply again,
 * so a held mail or a text with no consent comes back as held or failed and the guest stays invited. Nothing here puts the contact or the link in a log.
 */
export async function deliver(ctx: HuddlesCtx, h: HuddleRec, key: string, via: string, contact: string, link: string, serial: number): Promise<Delivery> {
  const idem = `huddle-invite:${h.id}:${key}:${serial}`;
  const words = `You are invited to join a huddle. Open this link, allow your microphone, and you are in: ${link}\nThe link works for the next 8 hours.`;
  try {
    if (via === "email") {
      const s = await senderOf(ctx, "email");
      if (!s) return "failed";
      const sent = (await ctx.call("mail.send", {
        mailboxId: s.id,
        senderId: s.id,
        ...(s.provider === "resend" || s.provider === "mailgun" ? { route: "space_domain" } : {}),
        to: [{ address: contact }],
        subject: "Join the huddle",
        text: words,
        idempotencyKey: idem,
      })) as { status?: string };
      return sent.status === "sent" || sent.status === "queued" || sent.status === "held" ? sent.status : "failed";
    }
    const s = await senderOf(ctx, "text");
    if (!s) return "failed";
    const sent = (await ctx.call("telephony.send_sms", {
      numberId: s.id,
      senderId: s.id,
      to: contact,
      body: words,
      idempotencyKey: idem,
    })) as { status?: string };
    return sent.status === "sent" || sent.status === "queued" || sent.status === "held" ? sent.status : "failed";
  } catch (e) {
    // a person has to say yes first: it waits as a request, and the guest stays invited
    if (code(e) === "permission.needs_approval") return "held";
    ctx.log.warn("huddles.bring.not_delivered", { via, code: code(e) });
    return "failed";
  }
}


export const badLink = (ctx: Pick<HuddlesCtx, "trace">): never => {
  throw fail("auth.bad_credentials", ctx.trace.traceId, { message: "This link is not valid. Ask the person who sent it for a new one." });
};

/** The seat a link opens: the party whose token this is, in a huddle that is still live, before the link ran out. Any miss is the same refusal, so a link tells nothing about the others. */
export function guestSeat(ctx: HuddlesCtx, token: string): { h: HuddleRec; me: PartyRec } {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return badLink(ctx);
  const found = partyByToken(ctx.db, hashOf(token));
  const h = found ? huddleById(ctx.db, found.huddle) : undefined;
  if (!found || !h || h.state !== "live" || (found.party.tokenUntil ?? 0) <= ctx.now()) return badLink(ctx);
  return { h: settle(ctx, h), me: found.party };
}


export async function namesOf(ctx: HuddlesCtx, ids: readonly string[]): Promise<Record<string, string>> {
  try {
    const r = (await ctx.call("access.principals.list", { status: "active" })) as { principals?: Array<{ id?: string; name?: string; private?: boolean }> };
    const want = new Set(ids);
    return Object.fromEntries((r.principals ?? []).filter((p) => p.id && p.name && p.private !== true && want.has(p.id)).map((p) => [p.id!, p.name!]));
  } catch {
    return {};
  }
}


/** What a guest's page needs: who they are in the room, and the room. Never a contact, never the token. */
export async function guestOut(ctx: HuddlesCtx, h: HuddleRec, me: PartyRec) {
  const full = huddleOut(ctx.db, huddleById(ctx.db, h.id)!, ctx.now());
  // what a guest needs of the room, and no internal id of the chat or of who started it or who brought whom
  const { threadId: _t, startedBy: _s, parties, ...rest } = full as Record<string, unknown> & { parties: Array<Record<string, unknown>> };
  const room = { ...rest, parties: parties.map(({ broughtBy: _b, ...p }) => p) };
  const ids = (room["parties"] as Array<{ who: string; kind: string }>).filter((p) => p.kind !== "outside").map((p) => p.who);
  return { me: { who: me.who, state: partyBy(ctx.db, h.id, me.who)!.state, ...(me.name ? { name: me.name } : {}) }, huddle: room, names: await namesOf(ctx, ids) };
}


export async function guestView(ctx: HuddlesCtx, input: { token: string }) {
  const { h, me } = guestSeat(ctx, input.token);
  return guestOut(ctx, h, me);
}


export async function guestAct(
  ctx: HuddlesCtx,
  input: { token: string; op: "join" | "signal" | "mute" | "leave" | "ice"; name?: string; to?: string; kind?: "offer" | "answer" | "ice" | "bye"; data?: unknown; on?: boolean },
) {
  const { h, me } = guestSeat(ctx, input.token);
  if (input.op === "join") {
    if (me.state !== "in") {
      if (me.state === "left") needRoom(ctx, h); // it gave up its seat when it left
      const name = (input.name ?? me.name ?? "").trim().slice(0, 60);
      seatIn(ctx, h, { ...me, state: "in", ...(name ? { name } : {}) }, me.who);
    }
    changed(ctx, h);
    const ice = await iceFor(ctx, h, me.who);
    return { ...(await guestOut(ctx, h, partyBy(ctx.db, h.id, me.who)!)), ...(ice ? { ice } : {}) };
  }
  if (me.state !== "in") refuse(ctx, "validation.precondition_failed", "Join first.", "not_in");
  if (input.op === "ice") return { ice: await iceFor(ctx, h, me.who) };
  if (input.op === "signal") {
    if (!input.to || !input.kind) refuse(ctx, "validation.precondition_failed", "Name who it is for.", "no_target");
    return passOn(ctx, h, me, { to: input.to, kind: input.kind, data: input.data });
  }
  if (input.op === "mute") {
    muteAs(ctx, h, me, input.on === true);
    return guestOut(ctx, h, partyBy(ctx.db, h.id, me.who)!);
  }
  leaveAs(ctx, h, me);
  maybeLive()?.dropGuest?.(ctx, me.who);
  return { left: true };
}

