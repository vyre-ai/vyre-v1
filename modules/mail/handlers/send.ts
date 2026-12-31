// The single send API (spec 2.18 Sending, Single send API, Message status; ARCH 8.2): mail.send, mail.send_preview, mail.send_as.
//
// One door for every outgoing email. Automations, agents and people all arrive here, and every send is checked the same way:
//   suppression list, consent flags, then the provider. Regular email (a welcome, a nurture step, an appointment confirmation, a newsletter) is an Automation, so it must leave when
//   the flow says, inside the Space's own sending limits (Console > Messaging > Rules: send.cap, send.window, send.throttle; lib/send-limits.ts). There are no per-mailbox caps. A provider that pushes back answers provider.rate_limited, and the step retries.
// Space sending goes out through the Space's own domain at Resend, at Mailgun or over SMTP on any mail server (handlers/smtp.ts); a member's reply goes out through the member's own Gmail or
// Graph mailbox. The "Drafted by an agent" line is added to every message an agent sent or drafted. Every send carries the trace id
// in an X-Vyre-Trace header and on the message row.
//
// The Gate (spec 2.14) is applied by the invoke pipeline before this code runs: mail.send and mail.send_as declare `gate: 'send'`, and
// `sendGateApplies` below is the rule the Gate hook asks. An agent or an automation is held for approval; an ordinary
// person's send is not. Code that runs here has already passed the Gate or never needed it.
//
// DECISION: `unsubscribe: true` puts a link and the List-Unsubscribe headers on the message (handlers/unsubscribe.ts). The Automations send step always sets it. A link is one person's, so such a
// message to several people goes out once per recipient.
// DECISION: with no public address there is no link to give. A mailing to several people is refused in those words; one email to one person (an appointment confirmation) goes out without the link.
// DECISION: consent 'unknown' sends (opt-out regime: STOP, UNSUBSCRIBE and bounces write the suppression list). Only an explicit
// 'denied', Do-not-contact or an email opt-out refuses.
import { saidNo } from "../../../lib/provider-no.ts";
import { HostError, fail } from "../../../host/src/routes/errors.ts";
import { isTenantService } from "../../../lib/trust.ts";
import {
  DAY,
  DEFAULT_LIMITS,
  capMessage,
  capOk,
  heldText,
  planSend,
  RULES_UNREAD,
  throttleOk,
  windowOk,
} from "../../../lib/send-limits.ts";
import type { SendLimits } from "../../../lib/send-limits.ts";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  allow,
  bad,
  EMAIL,
  ensure,
  first,
  isId,
  missing,
  newId,
  normalizeEmail,
  num,
  partyJson,
  readStrings,
  rowsOf,
  snippetOf,
  statements,
  str,
  strOrNull,
  readParties,
} from "../projections.ts";
import type { MailCtx, Party, Row } from "../projections.ts";
import { dkimOf } from "./extra/domains.ts";
import { smtpDeliver } from "./smtp.ts";
import { footerHtml, footerText, hasPublicAddress, unsubscribeLink } from "./unsubscribe.ts";
import { MAX_HELD, autoReplyGuard, noteAutoSend, openHeld, recordHeld } from "./extra/inbound.ts";
import { adoptChild, ownRetry, providerKeyOf, recordSentBy, recordTrail } from "./extra/delivery.ts";
import { fillSend } from "./extra/template.ts";
import { isPinned, keepDraft, readWords } from "./read-words.ts";
import { draftRead, htmlAsWords, mustBeAsRead, wordsAsHtml } from "./draft-read.ts";
import { cleanCall } from "../../../lib/clean-mail.ts";
import { draft } from "./drafts.ts";
import { keepForUndo, undoneBeforeDue } from "./undo.ts";
import { filesNow, forgetFiles, keepFiles } from "./queued-files.ts";
import { pinFiles } from "../../../lib/pinned-files.ts";
import { refusedSend } from "./shown-all.ts";
import { couldNotGo } from "./waiting.ts";
import { isMarkedNoEffect, noEffect, nothingLeft } from "../../../kernel/src/idempotency/index.ts";
import { ownKey } from "../../../lib/own-key.ts";

// ---- shapes

export interface SendCtx extends MailCtx {
  /** Where the call came from: 'user' for a person at a screen, anything else for automations and other engines. */
  origin?: string;
  schedule?(at: number, cap: string, input: unknown): Promise<string>;
  /** An automation's step made this call: the same mark every time the step is tried, so who already has the message is not mailed again. */
  once?: string;
}

export type Route = "mailbox" | "space_domain";
export type Actor = "person" | "agent" | "automation";

export interface SendIn {
  mailboxId: string;
  /** An id from comms.senders.list; for email it is the mailbox id, so it must equal mailboxId. Present: the sender is also checked for being connected before anything is sent. */
  senderId?: string;
  route?: Route;
  to: Party[];
  cc?: Party[];
  bcc?: Party[];
  subject: string;
  text?: string;
  html?: string;
  attachments?: string[];
  replyToMessageId?: string;
  contactId?: string;
  draftId?: string;
  /** The mark from mail.message.get on that draft. With it the stored draft is what goes out, and nothing goes when it changed. `text` then is a person's last edit, saved first. */
  stamp?: string;
  sendAt?: number;
  /** Seconds to hold the message before it goes, so the sender can undo it (mail.send_cancel). 0 sends now. Unset: 10 for a person at a screen, 0 for everyone else. 30 at most. */
  holdFor?: number;
  /** Carry an unsubscribe link and the List-Unsubscribe headers. */
  unsubscribe?: boolean;
  /** A named template (mail.template.*) in place of subject and text, filled from the record and vars; the document's own version wins when documentId names one. */
  templateKey?: string;
  documentId?: string;
  recordId?: string;
  vars?: Record<string, unknown>;
  idempotencyKey: string;
}

export interface SendOut {
  messageId?: string;
  status: "queued" | "sent" | "held" | "suppressed";
  /** When a queued message leaves; until then it can be undone. */
  holdUntil?: number;
  taskId?: string;
  suppressed: string[];
  /** Why a message is queued when the Space's sending window or speed limit held it, and when it leaves. */
  note?: string;
}

export interface SendAsIn {
  mailboxId: string;
  senderId?: string;
  to: Party[];
  cc?: Party[];
  bcc?: Party[];
  subject: string;
  text?: string;
  html?: string;
  attachments?: string[];
  replyToMessageId?: string;
  contactId?: string;
  draftId?: string;
  idempotencyKey: string;
}

export interface PreviewIn {
  mailboxId: string;
  senderId?: string;
  channel?: "email";
  to: Party[];
}

export interface PreviewOut {
  allowed: string[];
  suppressed: { address: string; reason: string }[];
  providerRoute: Route;
}

/** How long a person's send waits at a screen before it goes, and the most anyone may ask for. */
export const DEFAULT_HOLD_S = 10;
export const MAX_HOLD_S = 30;
export const TRACE_HEADER = "X-Vyre-Trace";
export const AGENT_LINE = "Drafted by an agent";
const AGENT_TEXT = `\n\n-- \n${AGENT_LINE}`;
const AGENT_HTML = `<p style="margin-top:24px;color:#6b6b6b;font-size:12px">${AGENT_LINE}</p>`;

// ---- the Gate rule (spec 2.14: "Ordinary human sends do not pass the Gate")

/** Who is sending, as the Gate sees it. Automations run with an origin other than 'user'. */
export function actorOf(principalKind: MailCtx["principal"]["kind"], origin: string | undefined): Actor {
  if (principalKind === "agent") return "agent";
  const from = origin ?? "user";
  if (from !== "user" || principalKind === "service" || principalKind === "actor") return "automation";
  return "person";
}

/**
 * The question the Gate hook asks before mail.send and mail.send_as run: does the 'send' act apply to this call?
 * An agent or an automation is held for approval (unless the effective rule allows it, which the Gate decides);
 * a person sending their own mail is not.
 */
export function sendGateApplies(call: {
  principalKind: MailCtx["principal"]["kind"];
  origin?: string | undefined;
}): { act: "send" } | null {
  return actorOf(call.principalKind, call.origin) === "person" ? null : { act: "send" };
}

// ---- schema

const ready = new WeakSet<object>();
const migrationSql = ["0003_unsubscribe.sql", "0006_send_ticks.sql"]
  .map((f) => readFileSync(fileURLToPath(new URL(`../migrations/${f}`, import.meta.url)), "utf8"))
  .join("\n");

function ensureSend(ctx: SendCtx): void {
  ensure(ctx);
  if (ready.has(ctx.db)) return;
  try {
    ctx.db.all(`SELECT token_hash FROM mail_unsub WHERE token_hash = ?`, "probe");
    ctx.db.all(`SELECT id FROM mail_send_tick WHERE id = ?`, "probe");
  } catch {
    for (const statement of statements(migrationSql)) ctx.db.run(statement);
  }
  ready.add(ctx.db);
}

// ---- small helpers

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const text = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
/** Every address a send names, whatever shape the input has (a bad one is refused later, with its own words). */
const addressesOf = (input: { to?: unknown; cc?: unknown; bcc?: unknown }): string[] =>
  [input.to, input.cc, input.bcc]
    .flatMap((l) => (Array.isArray(l) ? l : []))
    .flatMap((p) => (typeof (p as Party)?.address === "string" ? [(p as Party).address] : []));
/** Every refusal here is made before the provider is asked: nothing left, so the same yes may be given again once the reason is gone. */
const refuse = (ctx: SendCtx, message: string): never => {
  throw noEffect(fail("validation.precondition_failed", ctx.trace.traceId, { message }));
};
const domainOf = (address: string): string => address.split("@")[1] ?? "";

async function setting<T>(ctx: SendCtx, key: string, fallback: T, ok: (v: unknown) => v is T): Promise<T> {
  try {
    const value = obj(obj(await ctx.call("settings.get", { key })).row).value;
    return ok(value) ? value : fallback;
  } catch (e) {
    // no such setting: the company never chose. Anything else: a rule that can not be read must not be skipped
    if (e instanceof HostError && e.error.code === "validation.not_found") return fallback;
    return refuse(ctx, RULES_UNREAD);
  }
}

const zoneOk = (v: unknown): v is string =>
  typeof v === "string" &&
  v !== "" &&
  (() => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: v });
      return true;
    } catch {
      return false;
    }
  })();

/** The Space sending limits; a setting the settings service does not give stands at its manifest default. */
async function limitsOf(ctx: SendCtx): Promise<SendLimits> {
  return {
    cap: await setting(ctx, "send.cap", DEFAULT_LIMITS.cap, capOk),
    window: await setting(ctx, "send.window", DEFAULT_LIMITS.window, windowOk),
    perMinute: await setting(ctx, "send.throttle", DEFAULT_LIMITS.perMinute, throttleOk),
  };
}

/**
 * Checks one message against the Space's daily limit, sending window and speed limit (CONSOLE-WIRING.md gap 7). Over the daily limit it refuses with reason send_cap_reached and the time sending opens again.
 * Otherwise it returns the time the message may leave and takes that slot; a time later than the one asked for means the message is held (queued), not dropped. A person is not made to wait.
 * A queued message coming back at its time already holds its slot, so it is not checked again.
 */
async function reserveSlot(
  ctx: SendCtx,
  p: Plan,
  wanted: number,
  id: string,
  mayHold = true,
  ownRetry = false,
): Promise<{ at: number; note: string | null }> {
  // the sender's own time zone, not a company rule: an Automation has no profile and counts in UTC
  const zone = await setting<string>(ctx, "profile.timezone", "UTC", zoneOk).catch(() => "UTC");
  const ticks: number[] = [];
  for (const r of rowsOf(ctx.db.all(`SELECT * FROM mail_send_tick`))) {
    if (num(r, "at") < p.now - 2 * DAY) ctx.db.run(`DELETE FROM mail_send_tick WHERE id = ?`, str(r, "id"));
    else ticks.push(num(r, "at"));
  }
  const plan = planSend({
    now: p.now,
    wanted,
    zone,
    limits: await limitsOf(ctx),
    ticks,
    bulk: mayHold && !ownRetry && p.actor !== "person", // our own retry of a message that already passed the window is not made to wait again
  });
  if (!plan.ok) {
    throw noEffect(fail("validation.precondition_failed", ctx.trace.traceId, {
      message: capMessage(plan.limit, plan.resetAt, zone),
      details: { reason: plan.reason, limit: plan.limit, resetAt: plan.resetAt },
    }));
  }
  ctx.db.run(`INSERT INTO mail_send_tick (id, at) VALUES (?, ?)`, id, plan.at);
  return { at: plan.at, note: plan.held ? heldText(plan.held, plan.at, zone) : null };
}

type SpaceProvider = "resend" | "mailgun" | "smtp";
const providerOk = (v: unknown): v is SpaceProvider => v === "resend" || v === "mailgun" || v === "smtp";
const PROVIDER_NAME: Readonly<Record<SpaceProvider, string>> = { resend: "Resend", mailgun: "Mailgun", smtp: "SMTP" };
const boolOk = (v: unknown): v is boolean => typeof v === "boolean";
// ---- recipients

function cleanParties(ctx: SendCtx, list: unknown, label: string): Party[] {
  if (list === undefined) return [];
  if (!Array.isArray(list)) return bad(ctx, `${label} must be a list.`);
  return list.map((raw: unknown) => {
    const p = obj(raw);
    const address = normalizeEmail(typeof p.address === "string" ? p.address : "");
    if (!EMAIL.test(address)) bad(ctx, `${label} has an address that is not an email.`);
    const out: Party = { address };
    if (typeof p.name === "string" && p.name) out.name = p.name;
    if (p.contactId !== undefined) {
      if (!isId("rec", p.contactId)) bad(ctx, "Contact id is not valid.");
      out.contactId = p.contactId as string;
    }
    return out;
  });
}

/** One recipient field everywhere (spec 2.18): an address appears once, To before Cc before Bcc. */
function dedupe(to: Party[], cc: Party[], bcc: Party[]): { to: Party[]; cc: Party[]; bcc: Party[] } {
  const seen = new Set<string>();
  const keep = (list: Party[]): Party[] =>
    list.filter((p) => {
      if (seen.has(p.address)) return false;
      seen.add(p.address);
      return true;
    });
  const a = keep(to);
  const b = keep(cc);
  return { to: a, cc: b, bcc: keep(bcc) };
}

interface Composed {
  to: Party[];
  cc: Party[];
  bcc: Party[];
  subject: string;
  text: string | undefined;
  html: string | undefined;
  files: string[];
  contactId: string | undefined;
  /** The address of this person's unsubscribe link, once the message carries one. */
  listUnsubscribe?: string;
}

function compose(ctx: SendCtx, input: SendAsIn | SendIn, draft: Row | null): Composed {
  if (!isId("mbx", input.mailboxId)) bad(ctx, "Mailbox id is not valid.");
  if (typeof input.subject !== "string") bad(ctx, "Subject is required.");
  const to = cleanParties(ctx, input.to, "To");
  if (to.length === 0) bad(ctx, "At least one recipient is required.");
  const lists = dedupe(to, cleanParties(ctx, input.cc, "Cc"), cleanParties(ctx, input.bcc, "Bcc"));
  const body = draft ? bodyOf(ctx, str(draft, "id")) : null;
  const textBody = input.text ?? strOrNull(body, "text") ?? undefined;
  const kept = strOrNull(body, "html") ?? undefined;
  // words typed over a formatted draft make its formatted version new, so both say the same
  const typed = input.html === undefined && input.text !== undefined && kept !== undefined;
  const htmlBody =
    input.html ?? (typed && input.text !== (strOrNull(body, "text") ?? htmlAsWords(kept)) ? wordsAsHtml(input.text ?? "") : kept);
  if (!textBody && !htmlBody) bad(ctx, "A message needs a text or an html body.");
  const files = input.attachments ?? [];
  for (const f of files) if (!isId("fil", f)) bad(ctx, "Attachment id is not valid.");
  if (input.contactId !== undefined && !isId("rec", input.contactId)) bad(ctx, "Contact id is not valid.");
  // A top-level contact names the first To recipient when that recipient carries none.
  const firstTo = lists.to[0];
  if (input.contactId && firstTo && !firstTo.contactId) firstTo.contactId = input.contactId;
  return {
    ...lists,
    subject: input.subject,
    text: textBody,
    html: htmlBody,
    files,
    contactId: input.contactId ?? strOrNull(draft, "contactId") ?? undefined,
  };
}

/**
 * The Gate and the approval card judge the recipients the request names, and a stored draft goes to its own. When an agent or an automation sends one, the request must name everybody the draft reaches,
 * or a yes for one person would carry the mail to another. The same for a request a person approved on a card: the card showed the request, not the draft. A person pressing Send sees the draft itself.
 */
function namesAll(ctx: SendCtx, asked: SendIn, stored: SendIn): SendIn {
  if (actorOf(ctx.principal.kind, ctx.origin) === "person" && ctx.approvedBy === undefined) return stored;
  const named = new Set(addressesOf(asked).map(normalizeEmail));
  const unnamed = addressesOf(stored).filter((a) => !named.has(normalizeEmail(a)));
  if (unnamed.length > 0)
    refuse(ctx, `Not sent. This draft also goes to ${unnamed.join(", ")}. Name everyone it goes to, or change the draft.`);
  return stored;
}

/** A body that ends in a cut-off marker: a preview or a draft cut short, never a finished email. */
const CUT_OFF = /(?:\.\.\.|\u2026)\s*$/;

/**
 * The send input of an agent's draft, from the draft itself: its recipients, Cc, Bcc, subject and body. A draft an agent wrote and no person has edited (version 1) whose body ends in a cut-off marker is
 * refused: that is a preview or a truncation, not words anyone chose. After a person has saved it (mail.draft), what they kept is theirs.
 */
function asStored(ctx: SendCtx, input: SendIn, draft: Row): SendIn {
  const body = bodyOf(ctx, str(draft, "id"));
  const text = strOrNull(body, "text") ?? strOrNull(body, "html") ?? "";
  if (CUT_OFF.test(text) && num(draft, "version") <= 1 && strOrNull(draft, "draftedByAgent"))
    refuse(
      ctx,
      "This draft ends in a cut-off marker, so it looks like a preview, not a finished email. Open it, finish it and send again. Nothing was sent.",
    );
  const { text: _t, html: _h, stamp: _s, attachments: _a, ...rest } = input;
  const { files } = draftRead(ctx.db, str(draft, "id"));
  return {
    ...rest,
    ...(files.length ? { attachments: files } : {}),
    to: readParties(str(draft, "toAddresses")),
    cc: readParties(str(draft, "ccAddresses")),
    bcc: readParties(strOrNull(body, "bcc") ?? "[]"),
    subject: str(draft, "subject"),
    ...(strOrNull(body, "text") ? { text: str(body, "text") } : {}),
    ...(strOrNull(body, "html") ? { html: str(body, "html") } : {}),
    ...(strOrNull(draft, "contactId") ? { contactId: str(draft, "contactId") } : {}),
  };
}

/** Refuses a Send that would take out more than the request shows (shown-all.ts). */
function mustHaveShownAll(ctx: SendCtx, asked: SendIn, leaving: SendIn, draftId: string): void {
  const read = draftRead(ctx.db, draftId);
  const why = refusedSend(asked, {
    to: leaving.to ?? [],
    cc: leaving.cc ?? [],
    bcc: leaving.bcc ?? [],
    subject: leaving.subject ?? "",
    text: leaving.text ?? read.text,
    html: leaving.html ?? read.html,
    files: leaving.attachments ?? [],
  });
  if (why) refuse(ctx, why);
}

/** The send with its words written out again (lib/clean-mail.ts), so no unseen sign, link, picture or second wording goes with them. */
function asWords<T extends SendIn>(ctx: SendCtx, input: T, draftId: string): T {
  const read = draftRead(ctx.db, draftId);
  if ((input.html ?? read.html) === undefined) {
    // a plain mail is written out too, so nothing unseen rides behind its words. No draft id on this call: it must not gain a formatted copy
    const { draftId: _draft, ...plain } = { ...input, text: input.text ?? read.text ?? "" };
    return { ...(cleanCall(plain as Record<string, unknown>) as unknown as T), draftId };
  }
  const text = input.text ?? (input.html === undefined ? (read.text ?? "") : undefined);
  const call: object = { ...input, ...(text === undefined ? {} : { text, html: "" }) };
  return cleanCall(call as Record<string, unknown>) as unknown as T;
}

/** Send pressed on a draft somebody read: refuse if it changed or already waits to go, and save what the person typed over it. */
async function asShown(ctx: SendCtx, input: SendIn): Promise<void> {
  const id = input.draftId;
  if (id === undefined || input.stamp === undefined) return bad(ctx, "A stamp goes with a draft.");
  if (str(loadPending(ctx, id, input.mailboxId), "status") !== "draft") refuse(ctx, "It is already on its way.");
  await mustBeAsRead(ctx, id, input.stamp);
  const typed = input.text;
  if (typed === undefined || actorOf(ctx.principal.kind, ctx.origin) !== "person" || ctx.approvedBy !== undefined) return;
  if (typed === draftRead(ctx.db, id).text) return;
  await draft(ctx, { mailboxId: input.mailboxId, draftId: id, text: typed, idempotencyKey: `${input.idempotencyKey}:edit` });
}

async function asRead(ctx: SendCtx, pending: Row | null): Promise<void> {
  const same = pending && readWords(ctx, str(pending, "id"));
  if (same && !(await same())) refuse(ctx, "This draft changed after you read it. Nothing was sent. Open it and send it again.");
}

function bodyOf(ctx: SendCtx, id: string): Row | null {
  return first(ctx.db.all(`SELECT * FROM mail_body WHERE "messageId" = ?`, id));
}

const flat = (c: Pick<Composed, "to" | "cc" | "bcc">): Party[] => [...c.to, ...c.cc, ...c.bcc];

// ---- mailbox, route, sender

function loadMailbox(ctx: SendCtx, id: string): Row {
  const box = first(ctx.db.all(`SELECT * FROM mail_mailbox WHERE id = ? AND deleted_at IS NULL`, id));
  return box ?? missing(ctx, "Mailbox does not exist.");
}

/** Use of the mailbox, plus comms.shared_send on a shared inbox. An agent acting for a person sends from what that person may send from (the kernel's ceiling); a Space rule can turn agent sending off. */
function authorizeSender(ctx: SendCtx, box: Row): void {
  // the confirmation of a public booking: the module's own call, from one of the Space's addresses, for a visitor who holds no grant (callerCap is the pipeline's own)
  if (ctx.callerCap === "bookings.book" && ["service", "shared"].includes(str(box, "kind"))) return;
  // a Space Automation holds `use` on the mailboxes a person's press gave it (modules/automations/grants.ts), so that grant is the whole answer: it has no role to carry comms.shared_send
  const perm = str(box, "kind") === "shared" && !isTenantService(ctx.principal) ? "comms.shared_send" : null;
  const resource = { type: "mailbox", id: str(box, "id") };
  if (!perm) return allow(ctx, "use", resource);
  const decision = ctx.authorize({ perm, level: "use" }, resource);
  if (decision.effect === "allow") return;
  // Per-address control (owner, 19 Nov 2026): a share of this one inbox at use level (access.share) is enough to send as it. comms.shared_send stays the blanket for people who run every shared inbox.
  // `direct` counts only a grant on this inbox itself (or owning it): the Space role a Member holds reaches every inbox under the Space, and type-wide grants reach all of them, so without it
  // every Member could send as every shared inbox. A share to one address therefore never lets anyone send as another.
  if (ctx.authorize({ perm: null, level: "use", direct: true }, resource).effect === "allow") return;
  throw noEffect(fail("permission.no_grant", ctx.trace.traceId, { details: { perm } }));
}

const memberProvider = (box: Row): boolean => ["google", "microsoft"].includes(str(box, "provider"));

function resolveRoute(ctx: SendCtx, box: Row, actor: Actor, requested: Route | undefined): Route {
  if (requested !== undefined && requested !== "mailbox" && requested !== "space_domain")
    bad(ctx, "Route is not valid.");
  if (requested === "mailbox") {
    if (!memberProvider(box)) refuse(ctx, "This mailbox cannot send mail. Send through the Space domain instead.");
    return "mailbox";
  }
  if (requested === "space_domain") return "space_domain";
  // a Personal Automation runs as its owner, so their own Gmail or Outlook is theirs to send from; a Space Automation goes through the Space domain
  const asked = ctx.principal.kind === "agent" && ctx.actingFor === strOrNull(box, "ownerId"); // an agent sends from its person's own Gmail or Outlook as that person would
  return memberProvider(box) && (actor === "person" || ctx.principal.kind === "person" || asked)
    ? "mailbox"
    : "space_domain";
}

function pickDomain(ctx: SendCtx, provider: string, mailboxAddress: string): Row | null {
  const rows = rowsOf(ctx.db.all(`SELECT * FROM mail_domain WHERE verified = ? AND deleted_at IS NULL`, 1)).filter(
    (r) => str(r, "provider") === provider,
  );
  const host = domainOf(mailboxAddress);
  return rows.find((r) => str(r, "name") === host) ?? rows.find((r) => num(r, "isDefault") === 1) ?? rows[0] ?? null;
}

// ---- suppression and consent (spec 2.18: one Suppression list is consulted by the single send API for every sender)

async function screen(ctx: SendCtx, parties: Party[]): Promise<{ address: string; reason: string }[]> {
  const refused = new Map<string, string>();
  const checked = obj(
    await ctx.call("contacts.suppression.check", { channel: "email", addresses: parties.map((p) => p.address) }),
  );
  for (const row of Array.isArray(checked.suppressed) ? checked.suppressed : []) {
    const r = obj(row);
    if (typeof r.address === "string")
      refused.set(normalizeEmail(r.address), typeof r.reason === "string" ? r.reason : "suppressed");
  }
  const prefsOf = new Map<string, Record<string, unknown> | null>();
  for (const p of parties) {
    if (refused.has(p.address) || !p.contactId) continue;
    if (!prefsOf.has(p.contactId)) {
      try {
        prefsOf.set(p.contactId, obj(await ctx.call("contacts.preferences.get", { contactId: p.contactId })));
      } catch (e) {
        if (!(e instanceof HostError) || e.error.code !== "validation.not_found") throw e; // a missing record has no preferences; any other failure stops the send
        prefsOf.set(p.contactId, null);
      }
    }
    const prefs = prefsOf.get(p.contactId);
    if (!prefs) continue;
    if (prefs.doNotContact === true) refused.set(p.address, "do_not_contact");
    else if (prefs.emailConsent === "denied") refused.set(p.address, "consent_denied");
    else if (Array.isArray(prefs.optedOut) && prefs.optedOut.includes("email")) refused.set(p.address, "opted_out");
  }
  return parties
    .filter((p) => refused.has(p.address))
    .map((p) => ({ address: p.address, reason: refused.get(p.address) ?? "suppressed" }));
}

// ---- the plan: everything decided before a byte leaves

interface Plan {
  box: Row;
  actor: Actor;
  route: Route;
  composed: Composed;
  allowed: Party[];
  suppressed: { address: string; reason: string }[];
  /** the Space sending domain row and provider, when the route is space_domain */
  domain: Row | null;
  provider: SpaceProvider;
  now: number;
}

/** A sender chosen from comms.senders.list must still be there, allowed and connected at send time; the refusal says what to do. A connection still waiting for its first sync can send (the first send proves it). */
function checkChosenSender(ctx: SendCtx, box: Row): void {
  const state = str(box, "state");
  if (state === "disconnected")
    refuse(ctx, "That sender is disconnected. Connect it again in Console, Comms, or pick another sender.");
  if (state === "paused" || num(box, "paused") === 1)
    refuse(ctx, "That sender is paused. Resume it in Console, Comms, or pick another sender.");
  if (state === "error")
    refuse(ctx, "That sender needs to be reconnected. Sign in again in Console, Comms, or pick another sender.");
}

/** senderId is the mailbox id for email; naming two different ones is a mistake, not a choice. */
function agreeSender(ctx: SendCtx, input: { mailboxId: string; senderId?: string }): void {
  if (input.senderId === undefined) return;
  if (!isId("mbx", input.senderId))
    bad(ctx, "That sender is not an email sender. Pick one from the list of senders for email.");
  if (input.senderId !== input.mailboxId)
    bad(ctx, "The sender and the mailbox name different senders. Pass the same id for both.");
}

/** May this caller send from this mailbox: asked by the send itself, and before anybody is asked for a yes about one (askChecks in impl.ts). */
export async function maySend(ctx: SendCtx, input: { mailboxId: string }): Promise<Row> {
  const box = loadMailbox(ctx, input.mailboxId);
  if (
    ctx.principal.kind === "agent" &&
    !(await setting(ctx, "comms.agents_may_send", true, (v): v is boolean => typeof v === "boolean"))
  )
    refuse(ctx, "Agent sending is off in this Space. An admin can turn it on in Console.");
  // our own retry, run by the host: the send was authorized when the person or Automation made it; the host service holds no grant on any mailbox
  if (!ownRetry(ctx, (input as { idempotencyKey?: string }).idempotencyKey)) authorizeSender(ctx, box);
  return box;
}

async function makePlan(
  ctx: SendCtx,
  input: SendIn | PreviewIn | SendAsIn,
  composed: Composed,
  requested: Route | undefined,
  enforce: boolean,
): Promise<Plan> {
  agreeSender(ctx, input);
  const box = await maySend(ctx, input);
  if (input.senderId !== undefined && enforce) checkChosenSender(ctx, box);
  const actor = actorOf(ctx.principal.kind, ctx.origin);
  const route = resolveRoute(ctx, box, actor, requested);
  if (route === "mailbox" && enforce) {
    if (["paused", "disconnected", "error"].includes(str(box, "state")) || num(box, "paused") === 1)
      refuse(ctx, "This mailbox is not connected. Resume or reconnect it first.");
    if (!strOrNull(box, "connectionId")) refuse(ctx, "This mailbox has no connection to send through.");
  }
  const provider = await setting<SpaceProvider>(ctx, "mail.provider", "resend", providerOk);
  const domain = route === "space_domain" ? pickDomain(ctx, provider, str(box, "address")) : null;
  const suppressed = await screen(ctx, flat(composed));
  const refusedSet = new Set(suppressed.map((s) => s.address));
  return {
    box,
    actor,
    route,
    composed,
    allowed: flat(composed).filter((p) => !refusedSet.has(p.address)),
    suppressed,
    domain,
    provider,
    now: ctx.now(),
  };
}

// ---- mail.send_preview

export async function sendPreview(ctx: SendCtx, input: PreviewIn): Promise<PreviewOut> {
  ensureSend(ctx);
  if (!isId("mbx", input.mailboxId)) bad(ctx, "Mailbox id is not valid.");
  const to = cleanParties(ctx, input.to, "To");
  if (to.length === 0) bad(ctx, "At least one recipient is required.");
  const composed: Composed = {
    to: dedupe(to, [], []).to,
    cc: [],
    bcc: [],
    subject: "",
    text: undefined,
    html: undefined,
    files: [],
    contactId: undefined,
  };
  const p = await makePlan(ctx, input, composed, undefined, false);
  return { allowed: p.allowed.map((a) => a.address), suppressed: p.suppressed, providerRoute: p.route };
}

// ---- mail.send

export async function send(ctx: SendCtx, input: SendIn): Promise<SendOut> {
  return sendIt(ctx, input, false);
}

/** `single`: one person's own copy of a message that goes out once per recipient. */
async function sendIt(ctx: SendCtx, input: SendIn, single: boolean): Promise<SendOut> {
  ensureSend(ctx);
  if (typeof input.idempotencyKey !== "string" || input.idempotencyKey.length === 0)
    bad(ctx, "Idempotency key is required.");
  if (input.sendAt !== undefined && !isInt(input.sendAt)) bad(ctx, "Send time is not valid.");
  if (input.holdFor !== undefined && (!isInt(input.holdFor) || input.holdFor < 0 || input.holdFor > MAX_HOLD_S))
    bad(ctx, `Hold time is a whole number of seconds, 0 to ${MAX_HOLD_S}.`);
  const prior = strOrNull(
    first(ctx.db.all(`SELECT "refId" FROM mail_idem WHERE "idemKey" = ? AND kind = ?`, ownKey(ctx, input.idempotencyKey), "send")),
    "refId",
  );
  if (prior) return JSON.parse(prior) as SendOut;
  const takenBack = undoneBeforeDue(ctx, input);
  if (takenBack) return takenBack;
  // the time to undo it passed or it was undone: a message that was cancelled comes back at its time and sends nothing
  if (input.draftId !== undefined && isId("eml", input.draftId)) {
    const undone = first(
      ctx.db.all(`SELECT id, status FROM mail_message WHERE id = ? AND deleted_at IS NULL`, input.draftId),
    );
    if (undone && str(undone, "status") === "cancelled")
      return remember(ctx, input.idempotencyKey, {
        messageId: input.draftId,
        status: "suppressed",
        suppressed: [],
        note: "Cancelled before it went out.",
      });
  }
  // a template becomes a subject and a body here, once, so a message held for later carries its words and does not fill again
  if (input.templateKey !== undefined) input = await fillSend(ctx, input);
  else if (typeof input.subject !== "string") bad(ctx, "Subject is required.");
  const asked = input; // what the card or screen says it showed

  if (input.stamp !== undefined) await asShown(ctx, input);
  const pending = input.draftId === undefined ? null : loadPending(ctx, input.draftId, input.mailboxId);
  // only the scheduled call (its key ends :due) brings a waiting mail out. Send pressed again leaves it waiting, with its time to undo
  const due = input.idempotencyKey.endsWith(":due");
  if (pending && str(pending, "status") === "queued" && !due && input.holdFor === undefined && input.sendAt === undefined && !ownRetry(ctx, input.idempotencyKey))
    return remember(ctx, input.idempotencyKey, { messageId: str(pending, "id"), status: "queued", suppressed: [] });
  // An agent's draft goes out as it is stored: its own words, recipients, Cc and subject, whatever a composer or a card holds at the moment of Send (the person edits it with mail.draft first). Never a preview.
  if (pending && (strOrNull(pending, "draftedByAgent") || input.stamp !== undefined) && str(pending, "status") === "draft") {
    const stored = asStored(ctx, input, pending);
    // a yes on a card sends what the card showed, edits made there included, and the check below refuses a draft that changed since
    if (!isPinned(str(pending, "id"))) input = namesAll(ctx, input, stored);
  }
  // a yes covers the files the draft held when it was read, so those are the files that go, whatever the request names
  if (pending && str(pending, "status") === "draft" && isPinned(str(pending, "id"))) {
    const { attachments: _named, ...rest } = input;
    const { files } = draftRead(ctx.db, str(pending, "id"));
    input = files.length ? { ...rest, attachments: files } : rest;
  }
  // a person who presses Send on a draft read words, so the formatted copy is written from those words and nothing else
  if (pending && str(pending, "status") === "draft" && ctx.approvedBy === undefined && actorOf(ctx.principal.kind, ctx.origin) === "person") {
    mustHaveShownAll(ctx, asked, input, str(pending, "id"));
    input = asWords(ctx, input, str(pending, "id"));
  }
  const parent = input.replyToMessageId === undefined ? null : loadParent(ctx, input.replyToMessageId, input.mailboxId);
  // an Automation or an agent never answers machine-made mail (an auto-reply, a delivery report, a list, a no-reply sender) by itself: that is how a loop starts
  // Exempt: our own retry in flight (a resend of what a person or Automation already sent), and a held message coming back at its time (the guard ran, with the real actor, when it was composed).
  const actor = actorOf(ctx.principal.kind, ctx.origin);
  const comingBack = due && pending !== null && str(pending, "status") === "queued";
  let stop: string | null = null;
  if (!comingBack && !ownRetry(ctx, input.idempotencyKey)) {
    stop = autoReplyGuard(ctx, input.replyToMessageId, actor, addressesOf(input));
  }
  // a mail back at its time goes only with the files as they were at the yes; otherwise it stays as a held draft that says why
  const kept = comingBack ? await filesNow(ctx, str(pending!, "id")) : null;
  if (kept?.changed) stop = kept.changed;
  const composed = compose(ctx, input, pending);
  await asRead(ctx, pending);
  const p = await makePlan(ctx, input, composed, input.route, true);
  const now = p.now;
  if (stop) {
    // at most MAX_HELD open held drafts per sender and mailbox: past it the reply is refused, naming the oldest, and nothing is dropped silently
    const mine = openHeld(ctx, str(p.box, "id"), ctx.principal.id);
    if (!comingBack && mine.length >= MAX_HELD)
      refuse(
        ctx,
        `Not sent. ${mine.length} automatic replies from this sender are already held in this mailbox. Send or delete them first. The oldest: ${mine
          .slice(0, 3)
          .map((h) => `${h.subject || "(no subject)"} (${h.id})`)
          .join(", ")}.`,
      );
    // never silent: the message is kept as a draft marked held, with the reason on its trail and in the answer (the Automation's run shows it); a person who may use the mailbox sends it with one press
    const held = pending ? str(pending, "id") : newId("eml", now);
    writeRow(ctx, p, composed, parent, pending, held, "draft", now, null);
    recordTrail(ctx, held, { kind: "held", at: now, detail: stop }, `held|${held}|${input.idempotencyKey}`);
    recordHeld(ctx, held, str(p.box, "id"), ctx.principal.id, stop);
    return remember(ctx, input.idempotencyKey, {
      messageId: held,
      status: "held",
      suppressed: [],
      note: `Held, not sent. ${stop} Open the draft and send it if it is right.`,
    });
  }

  // everyone suppressed: nothing is sent, nothing is stored; the refusal is an event per address
  for (const s of p.suppressed) {
    ctx.emit("message.suppressed", `address/${s.address}`, { channel: "email", address: s.address, reason: s.reason });
  }
  const refused = p.suppressed.map((s) => s.address);
  if (p.allowed.length === 0) {
    // a queued message whose recipients were all suppressed while it waited will never leave: it is marked failed, not left queued
    if (pending && str(pending, "status") === "queued")
      ctx.db.run(
        `UPDATE mail_message SET status = ?, version = ?, updated_at = ? WHERE id = ?`,
        "failed",
        num(pending, "version") + 1,
        now,
        str(pending, "id"),
      );
    return remember(ctx, input.idempotencyKey, { status: "suppressed", suppressed: refused });
  }

  const sendable: Composed = narrow(composed, p.allowed);
  if (p.route === "space_domain" && !p.domain)
    refuse(ctx, `No verified ${PROVIDER_NAME[p.provider]} sending domain. Add and verify one in Console, Comms.`);

  // a link is one person's, so a message that carries links goes out once per recipient. Tried again it may have one person left, so one is looked up too: they may have it from the first try
  const own = (party: Party) => `${input.idempotencyKey}:${party.address}`;
  if (
    input.unsubscribe === true &&
    !pending &&
    !single &&
    (p.allowed.length > 1 || ctx.once !== undefined || p.allowed.some((a) => answered(ctx, ownKey(ctx, own(a)), "send") !== null))
  ) {
    if (p.allowed.length > 1 && !hasPublicAddress())
      refuse(ctx, "This Space has no public address yet, so its emails could not carry an unsubscribe link.");
    const { cc: _cc, bcc: _bcc, ...one } = input;
    const each: SendOut[] = [];
    for (const party of p.allowed) {
      const had = hasIt(ctx, party.address);
      if (had) {
        each.push(had);
        continue;
      }
      const went = await sendIt(ctx, { ...one, to: [party], idempotencyKey: own(party) }, true).catch((e: unknown) => {
          const gone = p.allowed.slice(0, each.length).map((a) => a.address);
          if (gone.length === 0 || !(e instanceof HostError)) throw e;
          // a new error without the promise that nothing left: some of them have it, so the same yes may not send again
          throw fail(e.error.code, ctx.trace.traceId, {
            message: `Already on its way to ${gone.join(", ")}. Not sent to ${party.address}: ${e.error.message}`,
            // a step knows by its own mark who has it already (hasIt), so its next try reaches only the others
            details: { ...(e.error.details ?? {}), ...(ctx.once !== undefined && isMarkedNoEffect(e) ? { restOnly: true } : {}) },
          });
        });
      noteHasIt(ctx, party.address, went);
      each.push(went);
    }
    if (each.length === 1) return remember(ctx, input.idempotencyKey, { ...(each[0] as SendOut), suppressed: refused });
    const lead = each.find((e) => e.messageId !== undefined)?.messageId;
    return remember(ctx, input.idempotencyKey, {
      ...(lead ? { messageId: lead } : {}),
      status: each.some((e) => e.status === "sent") ? "sent" : "queued",
      suppressed: refused,
    });
  }

  if (!comingBack && !ownRetry(ctx, input.idempotencyKey))
    noteAutoSend(
      ctx,
      actor,
      input.replyToMessageId,
      p.allowed.map((a) => a.address),
    );
  // the hold: a person at a screen gets a few seconds to undo (and only where a scheduled call can bring the message back); a message coming back at its time has had its hold
  const holdS = comingBack
    ? 0
    : (input.holdFor ?? (ctx.origin === "user" && actor === "person" && ctx.schedule ? DEFAULT_HOLD_S : 0));
  let when = Math.max(now + holdS * 1000, input.sendAt ?? now);
  const row = pending ? str(pending, "id") : newId("eml", now);
  // the Space's sending limits; a queued message coming back at its time already holds its slot
  let note: string | null = null;
  if (!(pending && str(pending, "status") === "queued")) {
    const slot = await reserveSlot(ctx, p, when, row, true, ownRetry(ctx, input.idempotencyKey));
    when = slot.at;
    note = slot.note;
  }

  if (when > now) {
    // scheduled: the message waits as a queued row and a scheduled call delivers it
    if (!ctx.schedule)
      throw fail("internal.unavailable", ctx.trace.traceId, { message: "Scheduling is not available right now." });
    const moved = await keepFiles(ctx, row, sendable.files);
    if (moved) refuse(ctx, moved);
    writeRow(ctx, p, sendable, parent, pending, row, "queued", when, null);
    // the message is part of it: two people may use the same key, and the note that one message was taken back must not push out the other's
    const dueKey = `${input.idempotencyKey}:${row}:due`;
    const again: Record<string, unknown> = {
      ...stripUndefined(input),
      to: sendable.to,
      cc: sendable.cc,
      bcc: sendable.bcc,
      draftId: row,
      idempotencyKey: dueKey,
    };
    delete again.sendAt;
    delete again.holdFor;
    delete again.stamp; // checked when Send was pressed; the queued row is what was read
    recordSentBy(ctx, row); // who asked, now: the one who may undo it is known before it leaves
    await ctx.schedule(when, "mail.send", again);
    if (pending) keepForUndo(ctx, row, ownKey(ctx, input.idempotencyKey), dueKey);
    return remember(ctx, input.idempotencyKey, {
      messageId: row,
      status: "queued",
      holdUntil: when,
      suppressed: refused,
      ...(note ? { note } : {}),
    });
  }

  // pinned while it goes: whoever loads a file bytes refuses one that moves under the send
  const unpin = pinFiles(kept?.pins ?? []);
  let sent: Delivered;
  try {
    sent = await deliver(
      ctx,
      p,
      sendable,
      parent,
      pending,
      row,
      input.unsubscribe === true,
      ownRetry(ctx, input.idempotencyKey) ? input.idempotencyKey : undefined,
    );
  } catch (e) {
    // a waiting mail has nobody in front of it: it waits again, or the one who sent it is told
    if (!due || !pending || str(pending, "status") !== "queued") throw e;
    return await couldNotGo(ctx, input, sendable, row, e, (out) => remember(ctx, input.idempotencyKey, out));
  } finally {
    unpin();
  }
  forgetFiles(ctx, row);
  return remember(ctx, input.idempotencyKey, { messageId: sent.messageId, status: "sent", suppressed: refused });
}

function answered(ctx: SendCtx, key: string, kind: string): SendOut | null {
  const kept = strOrNull(first(ctx.db.all(`SELECT "refId" FROM mail_idem WHERE "idemKey" = ? AND kind = ?`, key, kind)), "refId");
  return kept === null ? null : (JSON.parse(kept) as SendOut);
}

/** What this person got from an earlier try of the same automation step. A message that failed, was called back or went back to a draft never reached them. One that was erased since did. */
function hasIt(ctx: SendCtx, address: string): SendOut | null {
  const out = ctx.once === undefined ? null : answered(ctx, `${ctx.once}:${address}`, "once");
  if (!out?.messageId) return null;
  const row = first(ctx.db.all(`SELECT status FROM mail_message WHERE id = ?`, out.messageId));
  return row && ["failed", "cancelled", "draft"].includes(str(row, "status")) ? null : out;
}

function noteHasIt(ctx: SendCtx, address: string, out: SendOut): void {
  if (ctx.once === undefined || out.messageId === undefined || (out.status !== "sent" && out.status !== "queued")) return;
  const key = `${ctx.once}:${address}`;
  ctx.db.run(`DELETE FROM mail_idem WHERE "idemKey" = ? AND kind = ?`, key, "once");
  ctx.db.run(`INSERT INTO mail_idem ("idemKey", kind, "refId") VALUES (?, ?, ?)`, key, "once", JSON.stringify(out));
}

function narrow(c: Composed, allowed: Party[]): Composed {
  const keep = new Set(allowed.map((a) => a.address));
  return {
    ...c,
    to: c.to.filter((p) => keep.has(p.address)),
    cc: c.cc.filter((p) => keep.has(p.address)),
    bcc: c.bcc.filter((p) => keep.has(p.address)),
  };
}

function stripUndefined(input: SendIn): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
}

function remember(ctx: SendCtx, key: string, out: SendOut): SendOut {
  ctx.db.run(
    `INSERT OR IGNORE INTO mail_idem ("idemKey", kind, "refId") VALUES (?, ?, ?)`,
    ownKey(ctx, key),
    "send",
    JSON.stringify(out),
  );
  return out;
}

function loadPending(ctx: SendCtx, id: string, mailboxId: string): Row {
  if (!isId("eml", id)) bad(ctx, "Draft id is not valid.");
  const row = first(ctx.db.all(`SELECT * FROM mail_message WHERE id = ? AND deleted_at IS NULL`, id));
  if (!row) return missing(ctx, "Draft does not exist.");
  if (str(row, "mailboxId") !== mailboxId) bad(ctx, "That draft belongs to another mailbox.");
  if (!["draft", "queued"].includes(str(row, "status"))) refuse(ctx, "That message was already sent.");
  return row;
}

function loadParent(ctx: SendCtx, id: string, mailboxId: string): Row {
  if (!isId("eml", id)) bad(ctx, "Reply target id is not valid.");
  const parent = first(ctx.db.all(`SELECT * FROM mail_message WHERE id = ? AND deleted_at IS NULL`, id));
  if (!parent || !readStrings(str(parent, "inboxIds")).includes(mailboxId))
    return missing(ctx, "The message you are replying to is not in this mailbox.");
  return parent;
}

// ---- delivery

interface Delivered {
  messageId: string;
  providerId: string | null;
}

/** Write the row for a message, send it through the route's provider and settle the row. */
async function deliver(
  ctx: SendCtx,
  p: Plan,
  c: Composed,
  parent: Row | null,
  pending: Row | null,
  id: string,
  unsubscribe = false,
  retryKey?: string,
): Promise<Delivered> {
  const agentLine = (await agentLabelOn(ctx)) && (p.actor === "agent" || strOrNull(pending, "draftedByAgent") !== null);
  const signed: Composed = agentLine
    ? {
        ...c,
        text: c.text === undefined ? undefined : c.text + AGENT_TEXT,
        html: c.html === undefined ? undefined : withAgentHtml(c.html),
      }
    : c;
  if (agentLine && signed.text === undefined && signed.html === undefined)
    bad(ctx, "A message needs a text or an html body.");
  const everyone = flat(signed);
  const link = unsubscribe && everyone.length === 1 ? await unsubscribeLink(ctx, (everyone[0] as Party).address) : null;
  const final: Composed =
    link === null
      ? signed
      : {
          ...signed,
          listUnsubscribe: link,
          text: signed.text === undefined ? undefined : signed.text + footerText(link),
          html: signed.html === undefined ? undefined : beforeBodyEnd(signed.html, footerHtml(link)),
        };
  const domain = p.domain ? str(p.domain, "name") : domainOf(str(p.box, "address"));
  const rfcId = p.route === "space_domain" ? `<${id}@${domain}>` : null;
  const now = ctx.now();
  const putBack = pending ? keepDraft(ctx, id) : null;
  writeRow(ctx, p, final, parent, pending, id, "queued", now, rfcId);
  recordSentBy(ctx, id); // who asked, kept as data: the first record stands
  // our own retry: tied to what it retries and credited to the original sender before the provider is called, so a failure after the provider accepts it can be told from one before
  if (retryKey) adoptChild(ctx, id, retryKey);
  let providerId: string | null;
  try {
    providerId =
      p.route === "space_domain"
        ? await viaSpaceDomain(ctx, p, final, parent, id, rfcId, retryKey ? providerKeyOf(retryKey) : undefined)
        : await viaMailbox(ctx, p.box, final, id, parent);
  } catch (e) {
    // the provider said no or was never reached, so nothing left: the next yes may send. After anything else it may have gone, and the repeat stays refused.
    if (e instanceof HostError && (saidNo(e) || nothingLeft(e))) noEffect(e);
    if (putBack) putBack();
    else
      ctx.db.run(
        `UPDATE mail_message SET status = ?, version = ?, updated_at = ? WHERE id = ?`,
        "failed",
        nextVersion(ctx, id),
        ctx.now(),
        id,
      );
    ctx.log.warn("mail.send failed", { messageId: id, route: p.route, traceId: ctx.trace.traceId });
    throw e;
  }
  settle(ctx, p, final, id, providerId, rfcId);
  return { messageId: id, providerId };
}

function nextVersion(ctx: SendCtx, id: string): number {
  return num(first(ctx.db.all(`SELECT version FROM mail_message WHERE id = ?`, id)), "version") + 1;
}

async function agentLabelOn(ctx: SendCtx): Promise<boolean> {
  return setting<boolean>(ctx, "gate.drafted_by_label", true, boolOk);
}

function beforeBodyEnd(html: string, tail: string): string {
  const at = html.toLowerCase().lastIndexOf("</body>");
  return at < 0 ? html + tail : html.slice(0, at) + tail + html.slice(at);
}

function withAgentHtml(html: string): string {
  return beforeBodyEnd(html, AGENT_HTML);
}

/** Insert the message row, or turn the draft or queued row into this message. */
function writeRow(
  ctx: SendCtx,
  p: Plan,
  c: Composed,
  parent: Row | null,
  pending: Row | null,
  id: string,
  status: string,
  at: number,
  rfcId: string | null,
): void {
  const now = ctx.now();
  const agentId = ctx.principal.kind === "agent" && isId("agt", ctx.principal.id) ? ctx.principal.id : null;
  const draftedBy = strOrNull(pending, "draftedByAgent") ?? (p.actor === "agent" ? agentId : null);
  const contactId = c.contactId ?? c.to[0]?.contactId ?? null;
  const own = str(p.box, "address");
  const threadId = strOrNull(pending, "threadId") ?? strOrNull(parent, "threadId") ?? id;
  const headers = JSON.stringify(outHeaders(ctx, parent, rfcId));
  const files = JSON.stringify(c.files.map((fileId) => ({ fileId })));
  const bodyText = c.text ?? c.html ?? "";
  if (pending) {
    ctx.db.run(
      `UPDATE mail_message SET status = ?, "fromAddress" = ?, "toAddresses" = ?, "ccAddresses" = ?, subject = ?, snippet = ?, body = ?, "sentAt" = ?, "contactId" = ?,
        attachments = ?, "draftedByAgent" = ?, "traceId" = ?, "rfcMessageId" = ?, version = ?, updated_at = ? WHERE id = ?`,
      status,
      own,
      partyJson(c.to),
      partyJson(c.cc),
      c.subject,
      snippetOf(c.text, c.subject),
      bodyText,
      at,
      contactId,
      files,
      draftedBy,
      ctx.trace.traceId,
      rfcId,
      num(pending, "version") + 1,
      now,
      id,
    );
    ctx.db.run(
      `UPDATE mail_body SET text = ?, html = ?, bcc = ?, headers = ? WHERE "messageId" = ?`,
      c.text ?? null,
      c.html ?? null,
      partyJson(c.bcc),
      headers,
      id,
    );
    return;
  }
  ctx.db.run(
    `INSERT INTO mail_message (
      id, "mailboxId", "inboxIds", "providerId", "rfcMessageId", "threadId", direction, status,
      "fromAddress", "toAddresses", "ccAddresses", subject, snippet, body, "sentAt", "contactId",
      "isPrivate", attachments, "draftedByAgent", "traceId", version, updated_at, deleted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    str(p.box, "id"),
    JSON.stringify([str(p.box, "id")]),
    null,
    rfcId,
    threadId,
    "out",
    status,
    own,
    partyJson(c.to),
    partyJson(c.cc),
    c.subject,
    snippetOf(c.text, c.subject),
    bodyText,
    at,
    contactId,
    str(p.box, "privacy") === "private" ? 1 : 0,
    files,
    draftedBy,
    ctx.trace.traceId,
    1,
    now,
    null,
  );
  ctx.db.run(
    `INSERT INTO mail_body ("messageId", text, html, "fromName", bcc, headers) VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    c.text ?? null,
    c.html ?? null,
    null,
    partyJson(c.bcc),
    headers,
  );
}

/** In-Reply-To is the message answered; References is its References with it added, oldest first, so every mail program threads the reply. */
function replyIds(ctx: SendCtx, parent: Row | null): { inReplyTo: string; references: string } | null {
  const parentRfc = strOrNull(parent, "rfcMessageId");
  if (!parent || !parentRfc) return null;
  let refs: string[] = [];
  try {
    const h = JSON.parse(
      str(first(ctx.db.all(`SELECT headers FROM mail_body WHERE "messageId" = ?`, str(parent, "id"))), "headers") ||
        "{}",
    ) as Record<string, unknown>;
    const v = h.references ?? h.References;
    if (typeof v === "string") refs = v.split(/\s+/).filter((x) => /^<[^<>\s]+>$/.test(x));
  } catch {
    /* no stored headers: the parent alone */
  }
  const chain = [...refs.filter((x) => x.toLowerCase() !== parentRfc.toLowerCase()), parentRfc].slice(-20);
  return { inReplyTo: parentRfc, references: chain.join(" ") };
}

function outHeaders(ctx: SendCtx, parent: Row | null, rfcId: string | null): Record<string, string> {
  const headers: Record<string, string> = { [TRACE_HEADER]: ctx.trace.traceId };
  if (rfcId) headers["Message-ID"] = rfcId;
  const ids = replyIds(ctx, parent);
  if (ids) {
    headers["In-Reply-To"] = ids.inReplyTo;
    headers.References = ids.references;
  }
  return headers;
}

async function attachmentsOf(ctx: SendCtx, files: string[]): Promise<{ name: string; fileId: string }[]> {
  const out: { name: string; fileId: string }[] = [];
  for (const fileId of files) {
    const meta = obj(obj(await ctx.call("files.get", { fileId })).file);
    out.push({ name: text(meta.name) ?? fileId, fileId });
  }
  return out;
}

async function viaSpaceDomain(
  ctx: SendCtx,
  p: Plan,
  c: Composed,
  parent: Row | null,
  id: string,
  rfcId: string | null,
  providerKey?: string,
): Promise<string> {
  const domain = p.domain ? str(p.domain, "name") : "";
  const own = str(p.box, "address");
  const from = domainOf(own) === domain ? own : `${own.split("@")[0] ?? "mail"}@${domain}`;
  const title = str(p.box, "title");
  const body: Record<string, unknown> = {
    mailboxId: str(p.box, "id"),
    from,
    to: c.to.map((x) => x.address),
    subject: c.subject,
    headers: {
      ...outHeaders(ctx, parent, rfcId),
      ...(c.listUnsubscribe
        ? { "List-Unsubscribe": `<${c.listUnsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }
        : {}),
    },
    // the provider capabilities need a key. A retry uses one key for every attempt (the message it retries and the address), so a provider that dedupes on it never sends twice; any other send uses its message id
    idempotencyKey: providerKey ?? id,
  };
  if (title && title !== own) body.fromName = title;
  if (c.cc.length) body.cc = c.cc.map((x) => x.address);
  if (c.bcc.length) body.bcc = c.bcc.map((x) => x.address);
  if (from !== own) body.replyTo = own;
  if (c.text !== undefined) body.text = c.text;
  if (c.html !== undefined) body.html = c.html;
  if (c.files.length) body.attachments = await attachmentsOf(ctx, c.files);
  if (p.provider === "smtp") {
    const { mailboxId: _box, idempotencyKey: _key, ...mail } = body;
    const dkim = p.domain ? dkimOf(p.domain) : null;
    return smtpDeliver(ctx, {
      ...(mail as Omit<Parameters<typeof smtpDeliver>[1], "messageId" | "dkim">),
      messageId: rfcId ?? `<${id}@${domain}>`,
      rowId: id,
      ...(p.domain ? { domainId: str(p.domain, "id") } : {}),
      ...(dkim ? { dkim: { domain, ...dkim } } : {}),
    });
  }
  const tags = [{ name: "message_id", value: id }];
  if (p.provider === "resend") {
    body.tags = tags;
    return acceptedId(ctx, await ctx.call("resend.send_email", body));
  }
  body.domain = domain;
  body.tags = tags.map((t) => `${t.name}:${t.value}`);
  return acceptedId(ctx, await ctx.call("mailgun.send_email", body));
}

function acceptedId(ctx: SendCtx, result: unknown): string {
  return (
    text(obj(result).providerId) ??
    (() => {
      throw fail("provider.bad_response", ctx.trace.traceId, {
        message: "The sending provider did not return a message id.",
      });
    })()
  );
}

/**
 * Send through the member's own Gmail or Graph mailbox, as the member. IMAP has no send path in v1. A reply carries what the provider needs to keep it in the
 * thread: Gmail gets the thread id of this mailbox's copy plus In-Reply-To and References; Graph gets this mailbox's id of the message answered (createReply).
 */
async function viaMailbox(ctx: SendCtx, box: Row, c: Composed, id: string, parent: Row | null): Promise<string | null> {
  const body: Record<string, unknown> = {
    connectionId: str(box, "connectionId"),
    as: str(box, "address"),
    to: c.to.map((x) => x.address),
    subject: c.subject,
    idempotencyKey: id,
  };
  if (parent) {
    const copy = first(
      ctx.db.all(
        `SELECT "providerId", "threadKey" FROM mail_copy WHERE "messageId" = ? AND "mailboxId" = ?`,
        str(parent, "id"),
        str(box, "id"),
      ),
    );
    if (str(box, "provider") === "google") {
      const ids = replyIds(ctx, parent);
      if (ids) {
        body.inReplyTo = ids.inReplyTo;
        body.references = ids.references;
      }
      const thread = strOrNull(copy, "threadKey");
      if (thread) body.threadId = thread;
    } else if (str(box, "provider") === "microsoft") {
      const graphId = strOrNull(copy, "providerId");
      if (graphId) body.replyTo = graphId;
    }
  }
  if (c.cc.length) body.cc = c.cc.map((x) => x.address);
  if (c.bcc.length) body.bcc = c.bcc.map((x) => x.address);
  if (c.text !== undefined) body.text = c.text;
  if (c.html !== undefined) body.html = c.html;
  if (c.files.length) body.attachments = c.files;
  // a mailbox made by a person's own sign-in sends through that account (google.user.*, ms.user.*), not through the Space's delegation
  const own = /^(gua|mua)_/.test(str(box, "connectionId"));
  if (own) {
    const { connectionId, as: _as, ...rest } = body;
    const mine = { ...rest, accountId: connectionId };
    if (str(box, "provider") === "google")
      return gmailSent(ctx, box, id, await ctx.call("google.user.send_message", mine));
    await ctx.call("ms.user.send_message", mine);
    return null;
  }
  if (str(box, "provider") === "google")
    return gmailSent(ctx, box, id, await ctx.call("google.gmail.send_message", body));
  await ctx.call("ms.mail.send_message", body); // Graph answers sent: true and no id; the Sent folder copy arrives through sync
  return null;
}

/** Gmail answers the sent message's id and thread: this mailbox's copy, so the next reply from here stays in the thread. */
function gmailSent(ctx: SendCtx, box: Row, id: string, result: unknown): string | null {
  const r = obj(result),
    providerId = text(r.id) ?? null,
    thread = text(r.threadId);
  if (providerId)
    ctx.db.run(
      `INSERT OR IGNORE INTO mail_copy ("messageId", "mailboxId", source, "providerId", "threadKey") VALUES (?, ?, ?, ?, ?)`,
      id,
      str(box, "id"),
      "google",
      providerId,
      thread || null,
    );
  return providerId;
}

/** The provider accepted the message: the row becomes sent, the counters move, the event goes out. */
function settle(ctx: SendCtx, p: Plan, c: Composed, id: string, providerId: string | null, rfcId: string | null): void {
  const now = ctx.now();
  ctx.db.run(
    `UPDATE mail_message SET status = ?, "providerId" = ?, "sentAt" = ?, version = ?, updated_at = ? WHERE id = ?`,
    "sent",
    providerId,
    now,
    nextVersion(ctx, id),
    now,
    id,
  );
  if (rfcId) ctx.db.run(`INSERT OR IGNORE INTO mail_rfc ("rfcMessageId", "messageId") VALUES (?, ?)`, rfcId, id);
  if (providerId)
    ctx.db.run(
      `INSERT OR IGNORE INTO mail_seen (source, "providerId", "messageId") VALUES (?, ?, ?)`,
      p.route === "space_domain" ? p.provider : str(p.box, "provider"),
      providerId,
      id,
    );
  const payload: { messageId: string; channel: "email"; mailboxId: string; contactId?: string } = {
    messageId: id,
    channel: "email",
    mailboxId: str(p.box, "id"),
  };
  const contactId = c.contactId ?? c.to[0]?.contactId;
  if (contactId) payload.contactId = contactId;
  ctx.emit("message.sent", `mail_message/${id}`, payload);
}

// ---- mail.send_as

/**
 * Send through a member's own Gmail, Graph or IMAP mailbox: the door for replies and for a person's own mail. Suppression and consent
 * still apply, because one list is consulted for every sender; a suppressed recipient refuses the send instead of being dropped from
 * a reply without the person noticing.
 */
export async function sendAs(ctx: SendCtx, input: SendAsIn): Promise<{ messageId: string; providerId?: string }> {
  ensureSend(ctx);
  if (typeof input.idempotencyKey !== "string" || input.idempotencyKey.length === 0)
    bad(ctx, "Idempotency key is required.");
  const prior = strOrNull(
    first(
      ctx.db.all(`SELECT "refId" FROM mail_idem WHERE "idemKey" = ? AND kind = ?`, ownKey(ctx, input.idempotencyKey), "send_as"),
    ),
    "refId",
  );
  if (prior) return JSON.parse(prior) as { messageId: string; providerId?: string };
  try {
    const pending = input.draftId === undefined ? null : loadPending(ctx, input.draftId, input.mailboxId);
    const parent =
      input.replyToMessageId === undefined ? null : loadParent(ctx, input.replyToMessageId, input.mailboxId);
    const asActor = actorOf(ctx.principal.kind, ctx.origin);
    const asStop = autoReplyGuard(ctx, input.replyToMessageId, asActor, addressesOf(input));
    if (asStop) refuse(ctx, `Not sent. ${asStop}`);
    const composed = compose(ctx, input, pending);
    await asRead(ctx, pending);
    const p = await makePlan(ctx, input, composed, "mailbox", true);
    if (p.suppressed.length > 0) {
      // nothing is sent and nothing is stored; the refusal names the addresses (mail.send_as declares no message.suppressed event)
      refuse(ctx, `Not sent. ${p.suppressed.map((s) => `${s.address} (${s.reason})`).join(", ")} cannot be emailed.`);
    }
    const id = pending ? str(pending, "id") : newId("eml", p.now);
    // a reply from a member's own mailbox is never held (it has nowhere to wait), but it counts toward the Space's daily limit and is refused over it
    if (!(pending && str(pending, "status") === "queued")) await reserveSlot(ctx, p, p.now, id, false);
    const sent = await deliver(ctx, p, composed, parent, pending, id);
    noteAutoSend(ctx, asActor, input.replyToMessageId, addressesOf(input)); // counted once it has gone, not when it was merely asked for
    const out = sent.providerId
      ? { messageId: sent.messageId, providerId: sent.providerId }
      : { messageId: sent.messageId };
    ctx.db.run(
      `INSERT OR IGNORE INTO mail_idem ("idemKey", kind, "refId") VALUES (?, ?, ?)`,
      ownKey(ctx, input.idempotencyKey),
      "send_as",
      JSON.stringify(out),
    );
    return out;
  } catch (e) {
    // mail.send_as declares bad_input but not precondition_failed: the caller gets the same message under the declared code
    if (e instanceof HostError && e.error.code === "validation.precondition_failed") {
      const said = fail("validation.bad_input", ctx.trace.traceId, { message: e.error.message });
      throw isMarkedNoEffect(e) ? noEffect(said) : said;
    }
    throw e;
  }
}
