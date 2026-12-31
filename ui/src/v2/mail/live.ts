// The Mail surface on real capabilities: each name of queries.ts mapped to ONE capability, the way the shared live provider reads it
// (ui/src/v2/provider/live.ts). A name with no capability behind it is left out and the provider answers "not available yet" (see GAPS.md).
// A send goes through `mail.send` or `telephony.send_sms`, which the Gate holds when it must; the answer's status is passed on as it is.
import { dateIn, clockIn, deviceZone } from "../../../../lib/zones.ts";
import { wordsOf } from "../../../../lib/clean-mail.ts";
import type { LiveCall, LiveMaps } from "../provider/types.ts";
import type { DayEvent, DayOverview, Found, FoundLetter, Letter, MailOverview, Msg, Need, Person, SendResult, SendIn, TextsOverview } from "./queries.ts";

type Rec = Record<string, unknown>;
const rec = (x: unknown): Rec => (x && typeof x === "object" ? (x as Rec) : {});
const list = (x: unknown): Rec[] => (Array.isArray(x) ? x.map(rec) : []);
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const num = (x: unknown): number => (typeof x === "number" ? x : 0);
const at = (ms: number): string => (ms ? `${dateIn(ms, deviceZone())} ${clockIn(ms, deviceZone())}` : "");
const ago = (ms: number): string => (ms ? dateIn(ms, deviceZone()) : "");

const needOf = (row: Rec, chan: "mail" | "text"): Need => {
  const id = str(row["id"]), name = str(row["displayName"]) || str(row["address"]), preview = str(row["lastPreview"]);
  const t: Msg = { from: name, t: at(num(row["lastMessageAt"])), txt: preview };
  const boxes = Array.isArray(row["mailboxIds"]) ? (row["mailboxIds"] as unknown[]).map(str) : [];
  const n: Need = {
    id, who: name, org: str(row["organisation"]), subj: preview, wait: ago(num(row["lastMessageAt"])), sum: preview,
    why: row["bounced"] === true ? "It did not send" : row["dnd"] === true ? "A rule stopped it" : "A reply is drafted for you",
    thread: [t], draft: "",
    send: { ...(chan === "text" ? { numberId: boxes[0] ?? "" } : { mailboxId: boxes[0] ?? "" }), ...(typeof row["contactId"] === "string" ? { contactId: row["contactId"] } : {}), address: str(row["address"]) },
  };
  if (chan === "text") n.chan = "text";
  if (row["bounced"] === true) { n.amber = true; n.stuck = { bad: str(row["address"]), found: "" }; }
  if (row["dnd"] === true && chan === "text") { n.amber = true; n.held = { rule: "Nobody on the Do not contact list is texted.", because: name + " is on the Do not contact list." }; }
  return n;
};
// a drafted reply is a mail draft, so it makes a mail row need the person, never a text one
const needsOf = (raw: unknown, chan: "mail" | "text"): Need[] =>
  list(rec(raw)["rows"]).filter((r) => (chan === "mail" && r["draftReady"] === true) || r["bounced"] === true || (chan === "text" && r["dnd"] === true)).slice(0, 12).map((r) => needOf(r, chan));

const letterOf = (row: Rec): Letter => ({ id: str(row["id"]), who: str(row["displayName"]) || str(row["address"]), org: str(row["organisation"]), subj: str(row["lastPreview"]), wait: ago(num(row["lastMessageAt"])), unread: num(row["unreadCount"]) > 0 });
/** Every conversation that is not already under Needs you: a letter is never left out because nothing waits on it. */
const lettersOf = (raw: unknown, needs: readonly Need[] = []): Letter[] => { const shown = new Set(needs.map((n) => n.id)); return list(rec(raw)["rows"]).map(letterOf).filter((x) => !shown.has(x.id)); };
const olderOf = (raw: unknown): { older?: string } => (str(rec(raw)["next"]) ? { older: str(rec(raw)["next"]) } : {});
const msgOf = (m: Rec): Msg => {
  const from = rec(m["from"]), files = list(m["attachments"]).map((f) => str(f["name"])).filter(Boolean);
  return { from: str(from["name"]) || str(from["address"]), ...(m["direction"] === "out" ? { me: true } : {}), t: at(num(m["at"])), txt: str(m["body"]), id: str(m["id"]), ...(str(m["html"]) ? { html: str(m["html"]), imagesHeld: num(m["imagesHeld"]) } : {}), ...(files.length ? { files } : {}) };
};

/** The list of conversations says a reply is drafted, not what it says: read the draft itself, so it can be read before it is sent and goes out from its own inbox. */
const withDraft = async (n: Need, call: LiveCall): Promise<void> => {
  const contactId = n.send?.contactId;
  if (!contactId || n.stuck || n.held) return;
  try {
    const d = list(rec(await call("mail.drafts.list", { contactId, limit: 1 }))["drafts"])[0];
    if (!d) return;
    const got = rec(await call("mail.message.get", { messageId: str(d["id"]) })), msg = rec(got["message"]);
    // the words the person reads: the plain ones, else what the formatted one says. Never the subject or the preview in their place
    const text = str(got["text"]) || (str(got["html"]) ? wordsOf(str(got["html"])) : "");
    const who = (x: unknown): string[] => list(x).map((p) => str(p["address"])).filter(Boolean);
    const from = str(rec(msg["from"])["address"]);
    const head = { ...(from ? { from } : {}), to: who(msg["to"] ?? d["to"]), cc: who(msg["cc"] ?? d["cc"]), bcc: who(got["bcc"] ?? msg["bcc"]), files: list(got["attachments"]).map((f) => str(f["name"])).filter(Boolean) };
    const stamp = str(got["stamp"]), fileIds = list(got["attachments"]).map((f) => str(f["fileId"])).filter(Boolean);
    n.draft = text;
    const subject = str(msg["subject"]) || str(d["subject"]);
    if (subject) n.subj = subject;
    n.send = { ...n.send, mailboxId: str(d["mailboxId"]), draftId: str(d["id"]), head, ...(head.to[0] ? { address: head.to[0] } : {}), ...(fileIds.length ? { fileIds } : {}), ...(stamp ? { stamp } : {}) };
  } catch {
    // the row stays and says its draft could not be opened; it offers no Send over an empty box
    n.draft = "";
  }
};

const sendOut = (a: unknown): SendResult => {
  const o = rec(a), status = str(o["status"]);
  return { status: status === "sent" || status === "held" || status === "suppressed" ? status : "queued", ...(typeof o["note"] === "string" ? { note: o["note"] } : {}), ...(typeof o["taskId"] === "string" ? { taskId: o["taskId"] } : {}), ...(typeof o["messageId"] === "string" ? { messageId: o["messageId"] } : {}), ...(typeof o["holdUntil"] === "number" ? { holdUntil: o["holdUntil"] } : {}) };
};
const typed = (addresses: string): { address: string }[] => addresses.split(/[,;\s]+/).filter(Boolean).map((address) => ({ address }));
const party = (i: SendIn): { address: string; name?: string; contactId?: string }[] => !i.to ? typed(i.address ?? i.send?.address ?? "") : [{ address: i.address ?? i.send?.address ?? "", name: i.to, ...(i.send?.contactId ? { contactId: i.send.contactId } : {}) }];

export const maps: LiveMaps = {
  get: {
    "mail.overview": {
      cap: "inbox.list_by_contact",
      input: () => ({ channel: "email", limit: 40 }),
      out: async (raw, _i, _also, call) => {
        const needs = needsOf(raw, "mail");
        if (call) await Promise.all(needs.map((n) => withDraft(n, call)));
        return { needs, letters: lettersOf(raw, needs), ...olderOf(raw), answered: [], filed: [], partial: true, from: "", rules: { topics: { options: [], value: [] }, contracts: { options: [], value: "" }, refunds: { options: [], value: "" }, name: { options: [], value: "" }, attach: { options: [], value: "" }, news: { options: [], value: "" }, custom: [] } } satisfies MailOverview;
      },
    },
    "mail.older": {
      cap: "inbox.list_by_contact",
      input: (i) => ({ channel: "email", limit: 40, cursor: str(rec(i)["cursor"]) }),
      out: (raw) => ({ letters: lettersOf(raw), ...olderOf(raw) }),
    },
    "mail.one": {
      cap: "mail.message.get",
      input: (i) => ({ messageId: str(rec(i)["id"]) }),
      out: async (raw, _i, _also, call): Promise<FoundLetter> => {
        const m = rec(rec(raw)["message"]), subj = str(m["subject"]) || "No subject", threadId = str(m["threadId"]);
        // a draft is not part of the thread yet, so it is shown by itself
        const thread = call && threadId && m["status"] !== "draft" ? list(rec(await call("mail.thread.get", { threadId }))["messages"]) : [];
        return { subj, msgs: thread.length ? thread.map(msgOf) : [msgOf({ ...m, at: m["sentAt"], body: rec(raw)["text"], html: rec(raw)["html"], attachments: rec(raw)["attachments"] })] };
      },
    },
    "mail.conversation": {
      cap: "inbox.threads",
      input: (i) => ({ conversationId: str(rec(i)["id"]) }),
      out: (raw): FoundLetter | null => {
        const threads = list(rec(raw)["threads"]), msgs = threads.flatMap((t) => list(t["messages"]).map((m) => rec(m["message"]))).sort((a, b) => num(a["at"]) - num(b["at"])).map(msgOf);
        return msgs.length ? { subj: str(threads[0]?.["subject"]) || "No subject", msgs } : null;
      },
    },
    "mail.letters": {
      cap: "inbox.threads",
      input: (i) => ({ conversationId: str(rec(i)["id"]) }),
      out: (raw): Msg[] => list(rec(raw)["threads"]).flatMap((t) => list(t["messages"]).map((m) => rec(m["message"]))).sort((a, b) => num(a["at"]) - num(b["at"])).map(msgOf),
    },
    "texts.overview": {
      cap: "inbox.list_by_contact",
      input: () => ({ channel: "sms", limit: 40 }),
      out: (raw) => ({ needs: needsOf(raw, "text"), answered: [], filed: [], partial: true, numbers: [], number: "" }) satisfies TextsOverview,
    },
    "day.overview": {
      cap: "calendar.list_events",
      // the surface says what time it is (ctx.now); the day is that day, from midnight to midnight where the person is
      input: (i) => { const d = new Date(num(rec(i)["now"])); d.setHours(0, 0, 0, 0); const from = d.getTime(); return { from, to: from + 86400000, limit: 50 }; },
      out: (raw, i): DayOverview => {
        const now = num(rec(i)["now"]), d0 = new Date(now); d0.setHours(0, 0, 0, 0);
        const events: DayEvent[] = list(rec(raw)["events"]).filter((e) => str(e["status"]) !== "canceled").map((e, n) => {
          const start = num(e["startsAt"]), min = start ? Math.round((start - d0.getTime()) / 60000) : 0;
          return { id: str(e["id"]) || "e" + n, time: start ? clockIn(start, deviceZone()) : "", min, txt: (str(e["title"]) || "An event").replace(/[.]*$/, "."), done: num(e["endsAt"]) > 0 && num(e["endsAt"]) < now };
        }).sort((x, y) => x.min - y.min);
        return { events, arranged: [], ask: null, nowMin: Math.max(0, Math.round((now - d0.getTime()) / 60000)) };
      },
    },
    "person.get": {
      cap: "inbox.threads",
      input: (i) => ({ contactId: str(rec(i)["id"]), limit: 5 }),
      out: (raw, i): Person | null => {
        const o = rec(raw), conv = rec(o["conversation"]);
        if (!str(conv["displayName"])) return null;
        return { id: str(rec(i)["id"]), name: str(conv["displayName"]), role: str(conv["organisation"]), deal: "", mail: list(o["threads"]).map((t): [string, string] => [str(t["subject"]), at(num(t["lastAt"]))]), texts: [], calls: [], notes: [] };
      },
    },
    "mail.state": { cap: "mail.message.get", input: (i) => ({ messageId: str(rec(i)["messageId"]) }), out: (a) => ({ status: str(rec(rec(a)["message"])["status"]) }) },
    "mail.mine": {
      cap: "mail.mailbox.list",
      input: () => ({ scope: "mine" }),
      out: (raw): { mailboxId: string } | null => { const m = list(rec(raw)["mailboxes"]).find((x) => x["state"] !== "disconnected"); return m ? { mailboxId: str(m["id"]) } : null; },
    },
    "mail.find": {
      cap: "mail.message.search",
      input: (i) => ({ q: str(rec(i)["q"]), limit: 2 }),
      out: (raw): Found[] => list(rec(raw)["messages"]).map((m) => { const f = rec(m["from"]); return { id: str(m["id"]), who: str(f["name"]) || str(f["address"]), org: "", subj: str(m["subject"]), when: at(num(m["sentAt"])), why: "Matches what you described", ex: str(m["snippet"]) }; }),
    },
  },
  act: {
    "mail.read": { cap: "inbox.mark_read", input: (i) => ({ conversationId: str(rec(i)["id"]) }), out: () => ({ ok: true }) },
    "mail.send": {
      cap: "mail.send",
      input: (i0) => {
        const i = i0 as SendIn, sd = i.send;
        // a drafted mail hands back everything that was shown (everybody, subject, words, files) with the mark of what was read
        if (sd?.draftId) {
          const h = sd.head, at = (l: readonly string[]): { address: string }[] => l.map((address) => ({ address }));
          return { mailboxId: sd.mailboxId ?? "", draftId: sd.draftId, ...(sd.stamp ? { stamp: sd.stamp } : {}), to: h && h.to.length ? at(h.to) : party(i), ...(h && h.cc.length ? { cc: at(h.cc) } : {}), ...(h && h.bcc.length ? { bcc: at(h.bcc) } : {}), subject: i.subject ?? "", text: i.body, ...(sd.fileIds ? { attachments: sd.fileIds } : {}), ...(sd.contactId ? { contactId: sd.contactId } : {}), idempotencyKey: i.key };
        }
        return { mailboxId: sd?.mailboxId ?? "", to: party(i), subject: i.subject ?? "", ...(i.body ? { text: i.body } : {}), ...(sd?.replyTo ? { replyToMessageId: sd.replyTo } : {}), ...(sd?.contactId ? { contactId: sd.contactId } : {}), idempotencyKey: i.key };
      },
      out: sendOut,
    },
    "text.send": {
      cap: "telephony.send_sms",
      input: (i0) => { const i = i0 as SendIn; return { numberId: i.send?.numberId ?? "", to: i.address ?? i.send?.address ?? "", body: i.body, ...(i.send?.contactId ? { contactId: i.send.contactId } : {}), idempotencyKey: i.key }; },
      out: sendOut,
    },
    // Undo of a send that is still waiting to leave (status queued, until holdUntil); the product's refusals come back as plain sentences
    "mail.undo": { cap: "mail.send_cancel", input: (i) => ({ messageId: str(rec(i)["messageId"]) }), out: () => ({ ok: true }) },
    // a send the Gate holds is a task of the sender's: withdrawing it takes it back before anyone approves it
    "mail.withdraw": {
      cap: "tasks.withdraw",
      input: (i) => ({ taskId: str(rec(i)["taskId"]), note: "Withdrawn by the sender" }),
      out: (a) => ({ ok: num(rec(a)["withdrawn"]) > 0 }),
    },
    "mail.discard": {
      cap: "mail.drafts.discard",
      input: (i) => ({ draftId: rec(rec(i)["send"])["draftId"] }),
      out: () => ({ ok: true }),
    },
  },
};
