// mail.draft, mail.drafts.list, mail.drafts.discard (spec 2.18 Views: "Draft (an agent drafts; Send, Edit, Discard, with a Gate line)").
// A draft is a mail_message row with status 'draft' and direction 'out'. Nothing leaves the Space from here: sending is mail.send / mail.send_as.
// An agent draft carries a Gate line that tells the person why the send waits for approval. A person editing the draft does not clear who drafted it.
import { fail } from "../../../host/src/routes/errors.ts";
import {
  allow,
  bad,
  can,
  EMAIL,
  ensure,
  first,
  isId,
  missing,
  newId,
  normalizeEmail,
  num,
  partyJson,
  readParties,
  readStrings,
  rowsOf,
  snippetOf,
  str,
  strOrNull,
} from "../projections.ts";
import type { MailCtx, Party, Row } from "../projections.ts";
import { draftRead, htmlAsWords, mustBeAsRead, stampOf, wordsAsHtml } from "./draft-read.ts";
import { ownKey } from "../../../lib/own-key.ts";

export interface DraftIn {
  mailboxId: string;
  to?: Party[];
  cc?: Party[];
  bcc?: Party[];
  subject?: string;
  text?: string;
  html?: string;
  attachments?: string[];
  replyToMessageId?: string;
  contactId?: string;
  draftId?: string;
  /** The mark from mail.message.get: the save is refused when the draft changed since. */
  stamp?: string;
  idempotencyKey: string;
}

export interface DraftOut {
  draftId: string;
  gateLine?: string;
  stamp?: string;
}

export interface MessageRowOut {
  id: string;
  mailboxId: string;
  inboxIds: string[];
  threadId: string;
  direction: "in" | "out";
  status: string;
  from: Party;
  to: Party[];
  cc: Party[];
  subject: string;
  snippet: string;
  sentAt: number;
  contactId?: string;
  isPrivate: boolean;
  draftedByAgent?: string;
  earlier?: { at: number; text: string; subject: string };
}

/** What an agent's draft said before the same agent drafted again on the same thread: one pending draft per thread per agent, the earlier text one click away. */
const PRIOR =
  'CREATE TABLE IF NOT EXISTS "mail_draft_prior" ("draftId" TEXT PRIMARY KEY, "at" INTEGER NOT NULL, "subject" TEXT NOT NULL, "text" TEXT NOT NULL)';
const priorReady = new WeakSet<object>();
function ensurePrior(ctx: MailCtx): void {
  if (priorReady.has(ctx.db)) return;
  ctx.db.run(PRIOR);
  priorReady.add(ctx.db);
}

const GATE_LINE = "An agent wrote this draft. It is sent only after a person approves.";
const DEFAULT_LIMIT = 50;

/** A subject as two drafts of one email share it: reply and forward marks, case and spacing aside. */
export function subjectKey(subject: string): string {
  let s = subject.trim();
  for (let i = 0; i < 8; i++) {
    const next = s.replace(/^(re|fw|fwd|aw|wg)\s*:\s*/i, "");
    if (next === s) break;
    s = next;
  }
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

/** The people in To as one key: their addresses, lower case, in order of the alphabet. */
export function toKey(to: readonly { address: string }[]): string {
  return [...new Set(to.map((p) => p.address.trim().toLowerCase()))].sort().join(",");
}

export async function draft(ctx: MailCtx, input: DraftIn): Promise<DraftOut> {
  ensure(ctx);
  if (!isId("mbx", input.mailboxId)) bad(ctx, "Mailbox id is not valid.");
  if (typeof input.idempotencyKey !== "string" || input.idempotencyKey.length === 0)
    bad(ctx, "Idempotency key is required.");
  const box = first(ctx.db.all(`SELECT * FROM mail_mailbox WHERE id = ? AND deleted_at IS NULL`, input.mailboxId));
  if (!box) missing(ctx, "Mailbox does not exist.");

  const prior = strOrNull(
    first(ctx.db.all(`SELECT "refId" FROM mail_idem WHERE "idemKey" = ? AND kind = ?`, ownKey(ctx, input.idempotencyKey), "draft")),
    "refId",
  );
  if (prior) return { ...answer(ctx, prior), stamp: await stampOf(draftRead(ctx.db, prior)) };
  if (input.stamp !== undefined && input.draftId !== undefined) await mustBeAsRead(ctx, input.draftId, input.stamp);

  let existing = input.draftId === undefined ? null : loadDraft(ctx, input.draftId);
  if (input.draftId !== undefined) {
    if (!existing) missing(ctx, "Draft does not exist.");
    if (str(existing, "mailboxId") !== input.mailboxId) bad(ctx, "That draft belongs to another mailbox.");
  }

  const parent = input.replyToMessageId === undefined ? null : loadParent(ctx, input, box);
  // ONE pending agent draft per reply. A new draft by an agent takes the place of the pending agent draft it repeats, which is kept as the earlier text, so a person is
  // never asked to allow two versions of the same email (owner's Inbox, 16 Nov 2026: two cards to one person with one subject and different wording). It repeats one when:
  //   it answers the same thread from the same mailbox, or
  //   it names no message it answers, and a pending draft of the same agent in that mailbox has the same subject (Re: and Fwd: aside) and the same people in To.
  // Always the same agent's own earlier draft: a person's draft, another agent's draft and a draft the caller named (draftId) are never replaced.
  const drafting = ctx.principal.kind === "agent" && isId("agt", ctx.principal.id) ? ctx.principal.id : null;
  let replaced: Row | null = null;
  if (!existing && drafting && parent) {
    replaced =
      first(
        ctx.db.all(
          `SELECT * FROM mail_message WHERE "threadId" = ? AND "draftedByAgent" = ? AND status = ? AND "mailboxId" = ? AND deleted_at IS NULL ORDER BY updated_at DESC`,
          str(parent, "threadId"),
          drafting,
          "draft",
          input.mailboxId,
        ),
      ) ?? null;
    if (replaced) existing = replaced;
  }
  if (
    !existing &&
    drafting &&
    !parent &&
    input.subject !== undefined &&
    input.to !== undefined &&
    input.to.length > 0
  ) {
    const wantSubject = subjectKey(input.subject);
    const wantTo = toKey(cleanParties(ctx, input.to));
    if (wantSubject !== "" && wantTo !== "") {
      replaced =
        rowsOf(
          ctx.db.all(
            `SELECT * FROM mail_message WHERE "draftedByAgent" = ? AND status = ? AND "mailboxId" = ? AND deleted_at IS NULL ORDER BY updated_at DESC`,
            drafting,
            "draft",
            input.mailboxId,
          ),
        )
          .slice(0, 200) // an agent's pending drafts in one mailbox: the newest two hundred are looked at
          .find(
            (r) =>
              subjectKey(str(r, "subject")) === wantSubject && toKey(readParties(str(r, "toAddresses"))) === wantTo,
          ) ?? null;
      if (replaced) existing = replaced;
    }
  }
  const own = str(box, "address");
  const text = input.text;
  const to = cleanParties(
    ctx,
    input.to ?? (parent ? replyTargets(parent, own) : existing ? readParties(str(existing, "toAddresses")) : []),
  );
  const cc = cleanParties(ctx, input.cc ?? (existing ? readParties(str(existing, "ccAddresses")) : []));
  const bcc = cleanParties(ctx, input.bcc ?? (existing ? readParties(bccOf(ctx, str(existing, "id"))) : []));
  const lists = dedupeRecipients(to, cc, bcc);
  if (input.contactId !== undefined && !isId("rec", input.contactId)) bad(ctx, "Contact id is not valid.");
  const files = input.attachments ?? (existing ? attachmentIds(str(existing, "attachments")) : []);
  for (const f of files) if (!isId("fil", f)) bad(ctx, "Attachment id is not valid.");

  const subject =
    input.subject ?? (existing ? str(existing, "subject") : parent ? replySubject(str(parent, "subject")) : "");
  // one text, not two: the formatted version and the plain one always say the same
  const oldText = existing ? textOf(ctx, str(existing, "id")) : undefined;
  const oldHtml = existing ? htmlOf(ctx, str(existing, "id")) : undefined;
  const fromHtml = input.html !== undefined && (text === undefined || ctx.principal.kind === "agent");
  const bodyText = fromHtml ? htmlAsWords(input.html ?? "") : (text ?? (input.html === undefined ? oldText : undefined));
  const rewritten =
    text !== undefined && oldHtml !== undefined && text !== (oldText ?? htmlAsWords(oldHtml)) ? text : undefined;
  const bodyHtml = input.html ?? (rewritten === undefined ? oldHtml : wordsAsHtml(rewritten));
  const contactId = contactFor(
    ctx,
    [input.contactId ?? null, strOrNull(existing, "contactId"), strOrNull(parent, "contactId")],
    lists.to,
    parent,
  );
  const agentId = ctx.principal.kind === "agent" && isId("agt", ctx.principal.id) ? ctx.principal.id : null;
  const now = ctx.now();
  const draftId = existing ? str(existing, "id") : newId("eml", now);
  const threadId = existing ? str(existing, "threadId") : (strOrNull(parent, "threadId") ?? draftId);
  const draftedBy = strOrNull(existing, "draftedByAgent") ?? agentId;

  const was = existing ? textOf(ctx, str(existing, "id")) : undefined;
  if (replaced) {
    ensurePrior(ctx);
    ctx.db.run(
      'INSERT OR IGNORE INTO "mail_draft_prior" ("draftId", "at", "subject", "text") VALUES (?, ?, ?, ?)',
      str(replaced, "id"),
      num(replaced, "updated_at"),
      str(replaced, "subject"),
      was ?? "",
    );
    ctx.db.run(
      'UPDATE "mail_draft_prior" SET "at" = ?, "subject" = ?, "text" = ? WHERE "draftId" = ?',
      num(replaced, "updated_at"),
      str(replaced, "subject"),
      was ?? "",
      str(replaced, "id"),
    );
  }
  if (existing) {
    ctx.db.run(
      `UPDATE mail_message SET "toAddresses" = ?, "ccAddresses" = ?, subject = ?, snippet = ?, body = ?, "sentAt" = ?, "contactId" = ?,
        attachments = ?, "draftedByAgent" = ?, version = ?, updated_at = ? WHERE id = ?`,
      partyJson(lists.to),
      partyJson(lists.cc),
      subject,
      snippetOf(bodyText ?? (bodyHtml === undefined ? undefined : htmlAsWords(bodyHtml)), subject),
      bodyText ?? bodyHtml ?? "",
      now,
      contactId,
      JSON.stringify(files.map((fileId) => ({ fileId }))),
      draftedBy,
      num(existing, "version") + 1,
      now,
      draftId,
    );
    ctx.db.run(
      `UPDATE mail_body SET text = ?, html = ?, bcc = ? WHERE "messageId" = ?`,
      bodyText ?? null,
      bodyHtml ?? null,
      partyJson(lists.bcc),
      draftId,
    );
  } else {
    ctx.db.run(
      `INSERT INTO mail_message (
        id, "mailboxId", "inboxIds", "providerId", "rfcMessageId", "threadId", direction, status,
        "fromAddress", "toAddresses", "ccAddresses", subject, snippet, body, "sentAt", "contactId",
        "isPrivate", attachments, "draftedByAgent", "traceId", version, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      draftId,
      input.mailboxId,
      JSON.stringify([input.mailboxId]),
      null,
      null,
      threadId,
      "out",
      "draft",
      own,
      partyJson(lists.to),
      partyJson(lists.cc),
      subject,
      snippetOf(bodyText ?? (bodyHtml === undefined ? undefined : htmlAsWords(bodyHtml)), subject),
      bodyText ?? bodyHtml ?? "",
      now,
      contactId,
      str(box, "privacy") === "private" ? 1 : 0,
      JSON.stringify(files.map((fileId) => ({ fileId }))),
      draftedBy,
      ctx.trace.traceId,
      1,
      now,
      null,
    );
    ctx.db.run(
      `INSERT INTO mail_body ("messageId", text, html, "fromName", bcc, headers) VALUES (?, ?, ?, ?, ?, ?)`,
      draftId,
      bodyText ?? null,
      bodyHtml ?? null,
      null,
      partyJson(lists.bcc),
      null,
    );
  }
  ctx.db.run(
    `INSERT OR IGNORE INTO mail_idem ("idemKey", kind, "refId") VALUES (?, ?, ?)`,
    ownKey(ctx, input.idempotencyKey),
    "draft",
    draftId,
  );

  // a person edits what an agent drafted: memory keeps a lesson from it (memory.corrections.record, as the person), when their switch is on. A failing memory never holds the save up.
  if (
    existing &&
    draftedBy &&
    ctx.principal.kind === "person" &&
    was !== undefined &&
    bodyText !== undefined &&
    was.trim() !== bodyText.trim() &&
    bodyText.trim() !== ""
  ) {
    try {
      await ctx.call("memory.corrections.record", {
        agentId: draftedBy,
        how: "edit",
        was,
        now: bodyText,
        ref: `${draftId}:v${num(existing, "version")}`,
      });
    } catch {
      /* the draft is saved; the lesson is a courtesy */
    }
  }
  const payload: { draftId: string; mailboxId: string; byAgent?: string; contactId?: string } = {
    draftId,
    mailboxId: input.mailboxId,
  };
  if (draftedBy) payload.byAgent = draftedBy;
  if (contactId) payload.contactId = contactId;
  ctx.emit("mail_draft.saved", `mail_message/${draftId}`, payload);
  return { ...answer(ctx, draftId), stamp: await stampOf(draftRead(ctx.db, draftId)) };
}

export async function draftsList(
  ctx: MailCtx,
  input: { mailboxId?: string; contactId?: string; address?: string; cursor?: string; limit?: number },
): Promise<{ drafts: MessageRowOut[]; next?: string; total: number }> {
  ensure(ctx);
  if (input.mailboxId !== undefined && !isId("mbx", input.mailboxId)) bad(ctx, "Mailbox id is not valid.");
  if (input.contactId !== undefined && !isId("rec", input.contactId)) bad(ctx, "Contact id is not valid.");
  const limit = input.limit === undefined ? DEFAULT_LIMIT : input.limit;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) bad(ctx, "Limit must be from 1 to 500.");
  const offset = input.cursor === undefined ? 0 : Number(input.cursor);
  if (!Number.isSafeInteger(offset) || offset < 0) bad(ctx, "Cursor is not valid.");

  const where = [`status = ?`, `deleted_at IS NULL`];
  const args: unknown[] = ["draft"];
  if (input.mailboxId) {
    where.push(`"mailboxId" = ?`);
    args.push(input.mailboxId);
  }
  if (input.contactId) {
    where.push(`"contactId" = ?`);
    args.push(input.contactId);
  }
  const rows = rowsOf(
    ctx.db.all(`SELECT * FROM mail_message WHERE ${where.join(" AND ")} ORDER BY updated_at DESC`, ...args),
  );

  // Drafts are mail: a caller sees the drafts of mailboxes they may read.
  const verdict = new Map<string, boolean>();
  // By contact shows only what is to or from that contact: a draft filed under a contact by mistake (to someone else) is left out
  const ofContact = input.contactId
    ? rows.filter(
        (r) => contactFor(ctx, [input.contactId!], readParties(str(r, "toAddresses")), null) === input.contactId,
      )
    : rows;
  // By address: a conversation with someone who is not a contact yet shows only the drafts written to that address (To or Cc). Without this a conversation opened by its
  // id asked for every draft and showed drafts for other people (owner's Inbox, 16 Nov 2026).
  const addr = typeof input.address === "string" ? input.address.trim().toLowerCase() : "";
  const scoped =
    input.address === undefined
      ? ofContact
      : ofContact.filter((r) =>
          [...readParties(str(r, "toAddresses")), ...readParties(str(r, "ccAddresses"))].some(
            (p) => p.address.trim().toLowerCase() === addr,
          ),
        );
  const visible = scoped.filter((r) => {
    const id = str(r, "mailboxId");
    if (!verdict.has(id)) verdict.set(id, can(ctx, "view", { type: "mailbox", id }));
    return verdict.get(id) === true;
  });
  const page = visible.slice(offset, offset + limit);
  const out: { drafts: MessageRowOut[]; next?: string; total: number } = {
    drafts: page.map((r) => rowOut(r, ctx)),
    total: visible.length,
  };
  if (offset + limit < visible.length) out.next = String(offset + limit);
  return out;
}

export async function draftsDiscard(ctx: MailCtx, input: { draftId: string }): Promise<{ discarded: boolean }> {
  ensure(ctx);
  if (!isId("eml", input.draftId)) bad(ctx, "Draft id is not valid.");
  const row = first(ctx.db.all(`SELECT * FROM mail_message WHERE id = ? AND deleted_at IS NULL`, input.draftId));
  if (!row) missing(ctx, "Draft does not exist.");
  allow(ctx, "use", { type: "mailbox", id: str(row, "mailboxId") });
  if (str(row, "status") !== "draft") {
    throw fail("validation.precondition_failed", ctx.trace.traceId, { message: "Only a draft can be discarded." });
  }
  ctx.db.run(
    `UPDATE mail_message SET deleted_at = ?, version = ?, updated_at = ? WHERE id = ?`,
    ctx.now(),
    num(row, "version") + 1,
    ctx.now(),
    input.draftId,
  );
  ctx.emit("mail_draft.discarded", `mail_message/${input.draftId}`, { draftId: input.draftId });
  return { discarded: true };
}

// ---- helpers

function answer(ctx: MailCtx, draftId: string): DraftOut {
  const row = first(ctx.db.all(`SELECT "draftedByAgent" FROM mail_message WHERE id = ?`, draftId));
  const out: DraftOut = { draftId };
  if (strOrNull(row, "draftedByAgent")) out.gateLine = GATE_LINE;
  return out;
}

function loadDraft(ctx: MailCtx, id: string): Row | null {
  if (!isId("eml", id)) bad(ctx, "Draft id is not valid.");
  const row = first(ctx.db.all(`SELECT * FROM mail_message WHERE id = ? AND deleted_at IS NULL`, id));
  if (row && str(row, "status") !== "draft") {
    throw fail("validation.precondition_failed", ctx.trace.traceId, { message: "That message is no longer a draft." });
  }
  return row;
}

function loadParent(ctx: MailCtx, input: DraftIn, box: Row): Row {
  const id = input.replyToMessageId ?? "";
  if (!isId("eml", id)) bad(ctx, "Reply target id is not valid.");
  const parent = first(ctx.db.all(`SELECT * FROM mail_message WHERE id = ? AND deleted_at IS NULL`, id));
  // The reply goes out from an inbox the message sits in; a message in none of the caller's mailboxes is not theirs to answer.
  if (!parent || !readStrings(str(parent, "inboxIds")).includes(str(box, "id")))
    missing(ctx, "The message you are replying to is not in this mailbox.");
  return parent;
}

/** Who a reply goes to: the sender of mail we received, the recipients of mail we sent. Never this mailbox itself. */
function replyTargets(parent: Row, own: string): Party[] {
  const sentByUs = str(parent, "direction") === "out";
  const people: Party[] = sentByUs
    ? readParties(str(parent, "toAddresses"))
    : [{ address: str(parent, "fromAddress") }];
  return people.filter((p) => normalizeEmail(p.address) !== normalizeEmail(own));
}

const replySubject = (s: string): string => (/^re:\s/i.test(s) ? s : `Re: ${s}`);

function cleanParties(ctx: MailCtx, parties: Party[]): Party[] {
  if (!Array.isArray(parties)) bad(ctx, "Recipients must be a list.");
  return parties.map((p) => {
    const address = normalizeEmail(p?.address ?? "");
    if (!EMAIL.test(address)) bad(ctx, "Address is not an email.");
    if (p.contactId !== undefined && !isId("rec", p.contactId)) bad(ctx, "Contact id is not valid.");
    const out: Party = { address };
    if (p.name) out.name = p.name;
    if (p.contactId) out.contactId = p.contactId;
    return out;
  });
}

/** One recipient field everywhere (spec 2.18): an address appears once, in To before Cc before Bcc. */
function dedupeRecipients(to: Party[], cc: Party[], bcc: Party[]): { to: Party[]; cc: Party[]; bcc: Party[] } {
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

function bodyRow(ctx: MailCtx, id: string): Row | null {
  return first(ctx.db.all(`SELECT * FROM mail_body WHERE "messageId" = ?`, id));
}
const bccOf = (ctx: MailCtx, id: string): string => str(bodyRow(ctx, id), "bcc");
const textOf = (ctx: MailCtx, id: string): string | undefined => strOrNull(bodyRow(ctx, id), "text") ?? undefined;
const htmlOf = (ctx: MailCtx, id: string): string | undefined => strOrNull(bodyRow(ctx, id), "html") ?? undefined;

function attachmentIds(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: string[] = [];
    for (const item of parsed)
      if (item && typeof item === "object" && typeof (item as { fileId?: unknown }).fileId === "string")
        out.push((item as { fileId: string }).fileId);
    return out;
  } catch {
    return [];
  }
}

function rowOut(row: Row, ctx?: MailCtx): MessageRowOut {
  const out: MessageRowOut = {
    id: str(row, "id"),
    mailboxId: str(row, "mailboxId"),
    inboxIds: readStrings(str(row, "inboxIds")),
    threadId: str(row, "threadId"),
    direction: str(row, "direction") === "in" ? "in" : "out",
    status: str(row, "status"),
    from: { address: str(row, "fromAddress") },
    to: readParties(str(row, "toAddresses")),
    cc: readParties(str(row, "ccAddresses")),
    subject: str(row, "subject"),
    snippet: str(row, "snippet"),
    sentAt: num(row, "sentAt"),
    isPrivate: num(row, "isPrivate") === 1,
  };
  const contactId = strOrNull(row, "contactId");
  const agent = strOrNull(row, "draftedByAgent");
  if (contactId) out.contactId = contactId;
  if (agent) out.draftedByAgent = agent;
  if (ctx && agent && str(row, "status") === "draft") {
    ensurePrior(ctx);
    const prior = first(
      ctx.db.all('SELECT "at", "subject", "text" FROM "mail_draft_prior" WHERE "draftId" = ?', str(row, "id")),
    );
    if (prior) out.earlier = { at: num(prior, "at"), subject: str(prior, "subject"), text: str(prior, "text") };
  }
  return out;
}

/**
 * The contact a draft belongs to (By contact shows only messages and drafts to or from that contact). A recipient that already carries a contact says which; otherwise the contact the draft came
 * with (the agent's own, or the thread's) holds only if a TO recipient is an address that contact has written from or been written to at; a draft to someone else belongs to no one's view but its thread.
 * Only the people a draft is addressed to count: someone on Cc (Alina, copied on two contacts' threads) never files it under herself or under the other contact.
 */
export function contactFor(
  ctx: MailCtx,
  candidates: readonly (string | null)[],
  recipients: readonly Party[],
  parent: Row | null,
): string | null {
  const named = recipients.find((p) => typeof (p as { contactId?: unknown }).contactId === "string");
  if (named) return (named as { contactId: string }).contactId;
  const to = new Set(recipients.map((p) => p.address.toLowerCase()));
  for (const candidate of [...new Set(candidates.filter((c): c is string => typeof c === "string" && c !== ""))]) {
    if (to.size === 0) return candidate;
    const known = new Set<string>();
    const add = (v: unknown): void => {
      if (typeof v === "string" && v !== "")
        for (const a of v.match(/[^\s"<>,;\[\]{}:]+@[^\s"<>,;\[\]{}:]+/g) ?? [])
          known.add(a.toLowerCase().replace(/[.,;]+$/, ""));
    };
    for (const r of ctx.db.all(
      `SELECT "fromAddress", "toAddresses", direction, status FROM mail_message WHERE "contactId" = ? AND deleted_at IS NULL`,
      candidate,
    ) as Row[]) {
      if (r["status"] === "draft") continue;
      if (r["direction"] === "in") add(r["fromAddress"]);
      else add(r["toAddresses"]);
    } // the contact is who wrote in, or who we wrote to: never someone only copied

    if (parent && strOrNull(parent, "contactId") === candidate) {
      if (str(parent, "direction") === "in") add(parent["fromAddress"]);
      else add(parent["toAddresses"]);
    }
    // a contact with no mail on record yet cannot be checked: the draft keeps what it was given
    if (known.size === 0) return candidate;
    for (const a of to) if (known.has(a)) return candidate;
  }
  return null;
}
