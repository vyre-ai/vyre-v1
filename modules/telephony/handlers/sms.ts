// Texts (spec 2.18 Sending, Single send API; 2.19 sending side; ARCH 8.2): telephony.send_sms is the SMS half of the single send API, and telephony.sms.list reads the texts of a number or contact.
// One door for every outgoing text, the suppression list, SMS consent, send windows, caps per number, then Twilio. The Gate (spec 2.14) runs in the invoke
// pipeline before this code: an agent or an automation is held for approval, a person typing a text is not.
// DECISION: windows and caps apply to every non-person actor. A person who texts is not made to wait for a window; suppression and consent still apply.
// DECISION: Space setting contacts.sms_requires_consent (default on) means a text needs smsConsent `granted` on the contact. A reply to a text the person sent us (replyToId) counts as consent for that
// conversation. A number with no contact has no consent on file, so with the setting on it is refused as `no_consent`. STOP and UNSUBSCRIBE (telephony.ingest_sms) suppress the sender.
// DECISION: the window and caps are telephony.send_window and telephony.sender_caps. The default window is every day, 8 to 21, in the recipient's zone, read from their number (zones.ts); a number that says nothing falls back on the sender's profile.timezone.
// DECISION: an Automation step marked `transactional` (one text to one person, such as an appointment confirmation) goes at once: no window and no cap. Suppression, consent and DND still apply, and an agent's own text is never transactional.
// DECISION: a refusal that depends on the person (suppressed, no consent, do not contact) is a status `suppressed` and a message.suppressed event, not an error. Over the cap is an error
// (rate_limit.exceeded): waiting a day silently is worse than telling the sender. Outside the window the text is queued and sent by a scheduled call.
// DECISION: pictures (mediaFileIds) need a public address for each file, which the Space does not give Twilio yet, so a text with pictures is refused with a plain message rather than sent without them.
import { HostError, fail } from "../../../host/src/routes/errors.ts";
import { saidNo } from "../../../lib/provider-no.ts";
import { noEffect, nothingLeft } from "../../../kernel/src/idempotency/index.ts";
import {
  actorOf,
  bad,
  ensure,
  first,
  isId,
  isInt,
  keyOf,
  liveNumber,
  list,
  newId,
  seesNumber,
  num,
  obj,
  pageOf,
  paging,
  parseJson,
  patch,
  phone,
  refuse,
  rowsOf,
  setting,
  smsOut,
  str,
  strOrNull,
  strOrUndef,
  text,
  validZone,
} from "../projections.ts";
import { agentsMaySend, statements } from "../projections.ts";
import type { Json, Row, TelCtx } from "../projections.ts";
import { zoneOfNumber } from "./zones.ts";
import { isHostService } from "../../../lib/trust.ts";
import {
  DAY as LIMIT_DAY,
  DEFAULT_LIMITS,
  capMessage,
  capOk,
  heldText,
  planSend,
  throttleOk,
  windowOk as sendWindowOk,
} from "../../../lib/send-limits.ts";
import type { SendLimits } from "../../../lib/send-limits.ts";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

interface Caps {
  perHour: number;
  perDay: number;
}
interface Window {
  days: number[];
  startHour: number;
  endHour: number;
  zone: "recipient" | "space";
}
const DEFAULT_CAPS: Caps = { perHour: 30, perDay: 150 };
const DEFAULT_WINDOW: Window = { days: [1, 2, 3, 4, 5, 6, 7], startHour: 8, endHour: 21, zone: "recipient" };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const STEP = 15 * 60_000;
const MAX_BODY = 1600;

const capsOk = (v: unknown): v is Caps =>
  isInt(obj(v).perHour) && isInt(obj(v).perDay) && (obj(v).perHour as number) > 0 && (obj(v).perDay as number) > 0;
const windowOk = (v: unknown): v is Window => {
  const w = obj(v);
  return (
    Array.isArray(w.days) &&
    w.days.length > 0 &&
    w.days.every((d) => isInt(d) && d >= 1 && d <= 7) &&
    isInt(w.startHour) &&
    w.startHour >= 0 &&
    w.startHour <= 23 &&
    isInt(w.endHour) &&
    w.endHour >= 1 &&
    w.endHour <= 24 &&
    (w.zone === "recipient" || w.zone === "space")
  );
};
const boolOk = (v: unknown): v is boolean => typeof v === "boolean";
const zoneOk = (v: unknown): v is string => validZone(v);

// ---- send windows (ISO weekday, 1 Monday to 7 Sunday)

const formatters = new Map<string, Intl.DateTimeFormat>();
const WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
function isoLocal(ms: number, zone: string): { day: number; hour: number } {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "numeric", hourCycle: "h23" });
    formatters.set(zone, f);
  }
  let day = 1;
  let hour = 0;
  for (const part of f.formatToParts(new Date(ms))) {
    if (part.type === "weekday") day = WEEKDAY[part.value] ?? 1;
    if (part.type === "hour") hour = Number(part.value) % 24;
  }
  return { day, hour };
}
export function inWindow(ms: number, zone: string, w: Pick<Window, "days" | "startHour" | "endHour">): boolean {
  const { day, hour } = isoLocal(ms, zone);
  if (!w.days.includes(day)) return false;
  return w.startHour < w.endHour ? hour >= w.startHour && hour < w.endHour : hour >= w.startHour || hour < w.endHour;
}
export function nextWindowStart(
  ms: number,
  zone: string,
  w: Pick<Window, "days" | "startHour" | "endHour">,
): number | null {
  if (inWindow(ms, zone, w)) return ms;
  let t = ms - (ms % STEP) + STEP;
  for (let i = 0; i < 8 * 96; i++, t += STEP) if (inWindow(t, zone, w)) return t;
  return null;
}

// ---- the Space sending limits (send.cap, send.window, send.throttle; lib/send-limits.ts)

const tickSql = readFileSync(fileURLToPath(new URL("../migrations/0003_send_ticks.sql", import.meta.url)), "utf8");
const tickReady = new WeakSet<object>();
function ensureTicks(ctx: TelCtx): void {
  if (tickReady.has(ctx.db)) return;
  try {
    ctx.db.all(`SELECT id FROM telephony_send_tick WHERE id = ?`, "probe");
  } catch {
    for (const statement of statements(tickSql)) ctx.db.run(statement);
  }
  tickReady.add(ctx.db);
}

/**
 * One text against the Space's daily limit, sending window (the recipient's time zone, else the Space's) and speed limit. Over the daily limit: refused with reason send_cap_reached. Otherwise the time it may
 * leave, with the slot taken; a later time than asked means the text is held. A person is not made to wait. The send_window above (telephony.send_window) still applies; the stricter of the two wins.
 */
async function reserveSlot(
  ctx: TelCtx,
  to: string,
  wanted: number,
  now: number,
  bulk: boolean,
  id: string,
): Promise<{ at: number; note: string | null }> {
  ensureTicks(ctx);
  // the sender's own time zone, not a company rule: an Automation has no profile and counts in UTC
  const own = await setting<string>(ctx, "profile.timezone", "UTC", zoneOk).catch(() => "UTC");
  const zone = zoneOfNumber(to) ?? own;
  const limits: SendLimits = {
    cap: await setting(ctx, "send.cap", DEFAULT_LIMITS.cap, capOk),
    window: await setting(ctx, "send.window", DEFAULT_LIMITS.window, sendWindowOk),
    perMinute: await setting(ctx, "send.throttle", DEFAULT_LIMITS.perMinute, throttleOk),
  };
  const ticks: number[] = [];
  for (const r of rowsOf(ctx.db.all(`SELECT * FROM telephony_send_tick`))) {
    if (num(r, "at") < now - 2 * LIMIT_DAY) ctx.db.run(`DELETE FROM telephony_send_tick WHERE id = ?`, str(r, "id"));
    else ticks.push(num(r, "at"));
  }
  const plan = planSend({ now, wanted, zone, limits, ticks, bulk });
  if (!plan.ok) {
    throw noEffect(fail("validation.precondition_failed", ctx.trace.traceId, {
      message: capMessage(plan.limit, plan.resetAt, zone),
      details: { reason: plan.reason, limit: plan.limit, resetAt: plan.resetAt },
    }));
  }
  ctx.db.run(`INSERT INTO telephony_send_tick (id, at) VALUES (?, ?)`, id, plan.at);
  return { at: plan.at, note: plan.held ? heldText(plan.held, plan.at, zone) : null };
}

// ---- the plan

interface Prefs {
  doNotContact?: boolean;
  smsConsent?: string;
  optedOut?: string[];
}

async function contactOf(ctx: TelCtx, to: string, given: string | undefined): Promise<string | undefined> {
  if (given !== undefined) return given;
  return strOrUndef(obj(list(obj(await ctx.call("contacts.resolve", { phone: to })).sure)[0]).recordId);
}

async function prefsOf(ctx: TelCtx, contactId: string): Promise<Prefs | null> {
  try {
    return obj(await ctx.call("contacts.preferences.get", { contactId })) as Prefs;
  } catch (e) {
    if (e instanceof HostError && e.error.code === "validation.not_found") return null; // a missing record has no preferences; any other failure stops the send
    throw e;
  }
}

/** Why this text may not go to this number, or null. */
async function refusalFor(
  ctx: TelCtx,
  to: string,
  contactId: string | undefined,
  replyTo: Row | null,
): Promise<string | null> {
  const checked = obj(await ctx.call("contacts.suppression.check", { channel: "sms", addresses: [to] }));
  const hit = list(checked.suppressed)
    .map(obj)
    .find((s) => s.address === to);
  if (hit) return text(hit.reason) || "suppressed";
  const prefs = contactId ? await prefsOf(ctx, contactId) : null;
  if (prefs?.doNotContact === true) return "do_not_contact";
  if (prefs?.smsConsent === "denied") return "consent_denied";
  if (Array.isArray(prefs?.optedOut) && prefs?.optedOut.includes("sms")) return "opted_out";
  const requires = await setting(ctx, "contacts.sms_requires_consent", true, boolOk);
  const repliesToThem = replyTo !== null && str(replyTo, "direction") === "in" && str(replyTo, "from") === to;
  if (requires && !repliesToThem && prefs?.smsConsent !== "granted") return "no_consent";
  return null;
}

function capCheck(ctx: TelCtx, numberId: string, caps: Caps, now: number): void {
  let hour = 0;
  let day = 0;
  let oldestHour = 0;
  let oldestDay = 0;
  for (const r of rowsOf(ctx.db.all(`SELECT * FROM telephony_send_log WHERE "numberId" = ?`, numberId))) {
    const at = num(r, "at");
    if (at <= now - DAY - HOUR) {
      ctx.db.run(`DELETE FROM telephony_send_log WHERE id = ?`, str(r, "id"));
      continue;
    }
    if (at > now - DAY) {
      day++;
      oldestDay = oldestDay === 0 ? at : Math.min(oldestDay, at);
    }
    if (at > now - HOUR) {
      hour++;
      oldestHour = oldestHour === 0 ? at : Math.min(oldestHour, at);
    }
  }
  if (hour + 1 > caps.perHour) {
    throw noEffect(fail("rate_limit.exceeded", ctx.trace.traceId, {
      message: "This number reached its hourly text limit.",
      details: { limit: "perHour", max: caps.perHour, resetAt: (oldestHour || now) + HOUR },
    }));
  }
  if (day + 1 > caps.perDay) {
    throw noEffect(fail("rate_limit.exceeded", ctx.trace.traceId, {
      message: "This number reached its daily text limit.",
      details: { limit: "perDay", max: caps.perDay, resetAt: (oldestDay || now) + DAY },
    }));
  }
}

interface SendIn {
  numberId: string;
  senderId?: string;
  to: string;
  body: string;
  mediaFileIds?: string[];
  contactId?: string;
  replyToId?: string;
  transactional?: boolean;
  sendAt?: number;
  idempotencyKey: string;
}
interface SendOut {
  smsId?: string;
  status: "queued" | "sent" | "held" | "suppressed";
  taskId?: string;
  note?: string;
}

function check(ctx: TelCtx, input: SendIn): void {
  keyOf(ctx, input);
  if (!isId("num", input.numberId)) bad(ctx, "Number id is not valid.");
  // senderId is an id from comms.senders.list; for a text it is the number id. The number is the one the access rules were checked on, so the two must be the same.
  if (input.senderId !== undefined) {
    if (!isId("num", input.senderId))
      bad(ctx, "That sender is not a number. Pick one from the list of senders for text.");
    if (input.senderId !== input.numberId)
      bad(ctx, "The sender and the number name different senders. Pass the same id for both.");
  }
  phone(ctx, input.to, "The number to text");
  if (typeof input.body !== "string" || input.body === "" || input.body.length > MAX_BODY)
    bad(ctx, `A text is 1 to ${MAX_BODY} characters.`);
  if (
    input.mediaFileIds !== undefined &&
    (!Array.isArray(input.mediaFileIds) || input.mediaFileIds.some((f) => !isId("fil", f)))
  )
    bad(ctx, "Picture ids are not valid.");
  if (input.contactId !== undefined && !isId("rec", input.contactId)) bad(ctx, "Contact id is not valid.");
  if (input.replyToId !== undefined && !isId("sms", input.replyToId)) bad(ctx, "Reply target id is not valid.");
  if (input.sendAt !== undefined && !isInt(input.sendAt)) bad(ctx, "Send time is not valid.");
}

export async function sendSms(ctx: TelCtx, input: SendIn): Promise<SendOut> {
  ensure(ctx);
  check(ctx, input);
  if ((input.mediaFileIds ?? []).length > 0)
    refuse(ctx, "Texts with pictures are not available yet. Send the text on its own, or email the file.");
  await agentsMaySend(ctx);
  const n = liveNumber(ctx, input.numberId);
  if (str(n, "state") !== "active") refuse(ctx, "That number is not active.");
  if (!parseJson<string[]>(n.capabilities, []).includes("sms")) refuse(ctx, "That number cannot send texts.");
  const actor = actorOf(ctx);
  const replyTo =
    input.replyToId === undefined
      ? null
      : first(ctx.db.all(`SELECT * FROM telephony_sms WHERE id = ?`, input.replyToId));
  if (input.replyToId !== undefined && !replyTo)
    throw fail("validation.not_found", ctx.trace.traceId, {
      message: "The text you are replying to is not in this Space.",
    });
  const now = ctx.now();

  // a scheduled call coming back for a text that waited in the queue
  const due =
    input.sendAt !== undefined && input.sendAt <= now
      ? (rowsOf(ctx.db.all(`SELECT * FROM telephony_sms WHERE "numberId" = ?`, input.numberId)).find(
          (r) =>
            str(r, "status") === "queued" &&
            str(r, "to") === input.to &&
            str(r, "body") === input.body &&
            num(r, "at") === input.sendAt,
        ) ?? null)
      : null;

  const contactId = await contactOf(ctx, input.to, input.contactId ?? strOrUndef(strOrNull(due, "contactId")));
  const why = await refusalFor(ctx, input.to, contactId, replyTo);
  if (why !== null) {
    ctx.emit("message.suppressed", `address/${input.to}`, { channel: "sms", address: input.to, reason: why });
    if (due) patch(ctx, "telephony_sms", str(due, "id"), { status: "failed" });
    return { status: "suppressed" };
  }

  const bulk = actor !== "person" && !(input.transactional === true && actor === "automation");
  const wanted = Math.max(now, input.sendAt ?? now);
  let when = wanted;
  if (bulk) {
    const win = await setting<Window>(ctx, "telephony.send_window", DEFAULT_WINDOW, windowOk);
    // the sender's own time zone, not a company rule: an Automation has no profile and counts in UTC
    const own = await setting<string>(ctx, "profile.timezone", "UTC", zoneOk).catch(() => "UTC");
    const zone = win.zone === "recipient" ? (zoneOfNumber(input.to) ?? own) : own;
    const open = nextWindowStart(wanted, zone, win);
    if (open === null)
      return refuse(
        ctx,
        "The send window has no open time in the next week. Change the send window in Console, Comms.",
      );
    when = open;
    capCheck(ctx, input.numberId, await setting<Caps>(ctx, "telephony.sender_caps", DEFAULT_CAPS, capsOk), now);
  }

  // the Space's sending limits; a text coming back from the queue at its time already holds its slot
  let note: string | null = null;
  const textId = due ? str(due, "id") : newId("sms", now);
  if (!due) {
    const slot = await reserveSlot(ctx, input.to, when, now, bulk, textId);
    when = slot.at;
    note = slot.note;
  }

  if (when > now) {
    if (!ctx.schedule)
      throw fail("internal.unavailable", ctx.trace.traceId, { message: "Scheduling is not available right now." });
    const id = textId;
    if (due) patch(ctx, "telephony_sms", id, { at: when });
    else insertSms(ctx, id, { n, input, contactId, status: "queued", at: when, direction: "out" });
    await ctx.schedule(when, "telephony.send_sms", {
      ...stripUndefined(input),
      sendAt: when,
      idempotencyKey: `${input.idempotencyKey}:due`,
    });
    return { smsId: id, status: "queued", ...(note ? { note } : {}) };
  }

  const id = textId;
  if (!due) insertSms(ctx, id, { n, input, contactId, status: "queued", at: now, direction: "out" });
  let sent: Json;
  try {
    sent = obj(
      await ctx.call("twilio.sms.send", {
        numberId: input.numberId,
        from: str(n, "e164"),
        to: input.to,
        body: input.body,
        idempotencyKey: `${input.idempotencyKey}:send`,
      }),
    );
  } catch (e) {
    patch(ctx, "telephony_sms", id, { status: "failed" });
    ctx.emit("message.failed", `entity/${id}`, {
      messageId: id,
      channel: "sms",
      reason: (e as { error?: { code?: string } } | null)?.error?.code ?? "failed",
    });
    // Twilio turned the request down (4xx) or was never reached, so nobody got it; the mark does not survive the call to it
    const status = (e as { error?: { details?: { status?: unknown } } } | null)?.error?.details?.status;
    throw saidNo(e) || nothingLeft(e) || (typeof status === "number" && status >= 400 && status < 500) ? noEffect(e as object) : e;
  }
  const sid = text(sent.sid);
  if (sid === "") {
    patch(ctx, "telephony_sms", id, { status: "failed" });
    ctx.emit("message.failed", `entity/${id}`, { messageId: id, channel: "sms", reason: "provider.bad_response" });
    throw fail("provider.bad_response", ctx.trace.traceId, { message: "Twilio did not return the text." });
  }
  const status = text(sent.status) === "queued" || text(sent.status) === "accepted" ? "queued" : "sent";
  patch(ctx, "telephony_sms", id, { status: status === "queued" ? "queued" : "sent", twilioSid: sid, at: now });
  if (bulk)
    ctx.db.run(
      `INSERT INTO telephony_send_log ("id", "numberId", "at") VALUES (?, ?, ?)`,
      newId("tsl", now),
      input.numberId,
      now,
    );
  ctx.emit("message.sent", `entity/${id}`, { messageId: id, channel: "sms", ...(contactId ? { contactId } : {}) });
  // The text has left. Nothing from here on may fail the send: a failed step is retried, and the person would get the text twice.
  await fileSent(ctx, id);
  return { smsId: id, status: status === "queued" ? "queued" : "sent" };
}

async function linkSent(ctx: TelCtx, smsId: string): Promise<boolean> {
  const sms = ctx.db.all(`SELECT "numberId", "to", "body", "at" FROM telephony_sms WHERE "id" = ?`, smsId)[0] as Row | undefined;
  if (!sms) return false; // erased since
  await ctx.call("inbox.link_message", {
    channel: "sms",
    ref: { kind: "sms", id: smsId },
    address: str(sms, "to"),
    direction: "out",
    at: Number(sms.at),
    numberId: str(sms, "numberId"),
    preview: str(sms, "body").slice(0, 140),
  });
  return true;
}

/** Puts a sent text into its Inbox conversation. A shared automation may send from a number without being allowed to file in the Inbox, so what is refused here is filed by the server. */
async function fileSent(ctx: TelCtx, smsId: string): Promise<void> {
  try {
    await linkSent(ctx, smsId);
  } catch (e) {
    const code = (e as { error?: { code?: string } } | null)?.error?.code ?? "failed";
    ctx.log.info("telephony: the server files this sent text in the Inbox", { smsId, code });
    try {
      await ctx.schedule!(ctx.now(), "telephony.sms.file", { smsId }, { system: true });
    } catch (later) {
      ctx.log.warn("telephony: a sent text is not in the Inbox", { smsId, error: later instanceof Error ? later.name : "unknown" });
    }
  }
}

/** The server's own follow-up of a send (telephony.sms.file). */
export async function smsFile(ctx: TelCtx, input: { smsId: string }): Promise<{ filed: boolean }> {
  if (!isHostService(ctx.principal)) throw fail("permission.no_grant", ctx.trace.traceId, { message: "Only the server files a sent text." });
  return { filed: await linkSent(ctx, input.smsId) };
}

function stripUndefined(input: SendIn): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
}

export function insertSms(
  ctx: TelCtx,
  id: string,
  o: {
    n: Row;
    input: Pick<SendIn, "to" | "body">;
    contactId: string | undefined;
    status: string;
    at: number;
    direction: "in" | "out";
  },
): void {
  ctx.db.run(
    `INSERT INTO telephony_sms ("id", "numberId", "direction", "from", "to", "body", "status", "contactId", "mediaFileIds", "at", "traceId", "version", "updated_at") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    str(o.n, "id"),
    o.direction,
    str(o.n, "e164"),
    o.input.to,
    o.input.body,
    o.status,
    o.contactId ?? null,
    "[]",
    o.at,
    ctx.trace.traceId,
    0,
    ctx.now(),
  );
}

// ---- telephony.sms.list

export async function smsList(
  ctx: TelCtx,
  input: { numberId?: string; contactId?: string; direction?: string; cursor?: string; limit?: number },
) {
  ensure(ctx);
  const { cursor, limit } = paging(ctx, obj(input));
  if (input.direction !== undefined && input.direction !== "in" && input.direction !== "out")
    bad(ctx, "Direction is in or out.");
  const rows = rowsOf(ctx.db.all(`SELECT * FROM telephony_sms`)).filter(
    (r) =>
      (r.deleted_at === null || r.deleted_at === undefined) &&
      seesNumber(ctx, str(r, "numberId")) &&
      (input.numberId === undefined || str(r, "numberId") === input.numberId) &&
      (input.contactId === undefined || str(r, "contactId") === input.contactId) &&
      (input.direction === undefined || str(r, "direction") === input.direction),
  );
  rows.sort((a, b) => num(b, "at") - num(a, "at") || str(b, "id").localeCompare(str(a, "id")));
  const p = pageOf(rows, cursor, limit);
  return { messages: p.page.map(smsOut), ...(p.next ? { next: p.next } : {}), total: p.total };
}
