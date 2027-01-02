// What a held approval says before Allow: who it goes to, what it says, when, the lines of an edit, the address of a page. The same task fields and the same words the 1.0 approval card reads
// (lib/outward.ts, held.ts), so a person never approves blind. What "Always allow" would keep is worked out here too.
import { senderOf } from "../../../../lib/grants.ts";
import { askLine, diffLines, excerptLines, goneLines, heldOf, hostWords, keyReadHostOf, saysAll, wantsLine } from "./held.ts";
import { commandDoes, type CommandDoes } from "../../../../lib/command-does.ts";
import { GONE, goneWords, onlyWhich } from "../../../../lib/gone-words.ts";
import { heldMail } from "./mail-edit.ts";
import type { HeldMail } from "./mail-edit.ts";
import type { Was } from "./changed.ts";
import type { DiffLine } from "./held.ts";
import { copyRows, fileRows, outwardOf, scheduleLine, verbOfChannel, whenWords } from "../../../../lib/outward.ts";
import type { Recipient } from "../../../../lib/outward.ts";
import { readable } from "../../../../lib/hold-fold.ts";
import { visibleWords } from "../../../../lib/visible-text.ts";
import { planLine } from "../../../../lib/later-words.ts";
import { clockIn, dayWord, deviceZone } from "../../../../lib/zones.ts";
import type { SurfaceData } from "../surface.ts";
import type { AccessNeed, ConnectNeed, KeyNeed, KeyBind, KeyRead, RawHold } from "./queries.ts";

export interface HoldView {
  /** what the card's "..." offers: its words, and the rule a press keeps. `here`: for this chat only */
  always?: { label: string; rule: { act: string; target: string; sender?: string; recipient?: true; here?: true } };
  /** the one kind of request that may be a slim bar (ask-bar.ts); everything without this mark is read on a card */
  slim?: true;
  /** how long its bar is held, as the server says for this person and this action */
  holdSeconds?: number;
  /** a key an agent is missing: the card is the Vault's request, not an approval */
  need?: KeyNeed;
  /** a service an agent wants to use: the card is the Vault's own */
  connect?: ConnectNeed;
  /** somebody asks for access, and this person may decide */
  access?: AccessNeed;
  /** Talk has no voice key, and whether this person may add it */
  voice?: { provider: string; scope: "mine" | "space"; canAdd: boolean };
  /** it cannot wait: the card says so before its heading */
  urgent?: true;
  /** already decided: the card is not shown */
  closed?: boolean;
  /** it ended while the pointer was on it: the card stays, dead, with this line, until the pointer moves away */
  gone?: string;
  /** the server's word for requests that may show as one card, and the mark of this version of it */
  group?: string;
  ver?: string;
  /** a grouped request that posts rather than sends, or is an email */
  posts?: true;
  emails?: true;
  /** how many times what it asks changed while it waited here */
  changed?: number;
  /** what the last change took away */
  was?: Was[];
  /** the one line that stays in the chat once it is answered */
  result?: string;
  /** it was put off, and this person may open it again; "away" when they put it away themselves */
  again?: true | "away";
  /** the task it is set aside by, when the card goes by another number */
  asked?: string;
  /** it waits for this person, so they may put it away */
  mine?: true;
  /** the card's first line: who wants to do what */
  question: string;
  /** an email that answers one: the heading of its card, "Reply to Dana Kim" (the sentence above stays for lists and the answered line) */
  title?: string;
  /** what its button says, when Allow is not plain enough */
  yes?: string;
  what: string;
  /** who it goes to, by name or address */
  to: string[];
  subject?: string;
  /** an email's copies and hidden copies, under who it goes to */
  copies?: { label: string; text: string }[];
  /** what it says, all of it: the card scrolls */
  body?: string;
  when?: string;
  /** a few lines of what a step carries, when it is not a message */
  rows: { label: string; text: string; whole?: boolean }[];
  /** the whole address of a page that would be opened */
  address?: string;
  /** the lines of an edit; filled in once the file's current text has been read */
  diff?: { lines: DiffLine[]; more: number };
  /** the file whose current text the diff needs */
  needsFile?: { fileId: string; next: string };
  /** a held use of a Vault key: which key and which host the server says, read when the card first shows */
  needsKey?: { kind: "read" | "bind"; input: Record<string, unknown> };
  note?: string;
  /** it deletes something for good: its yes takes longer */
  forever?: true;
  /** its words are our best guess or do not say which one: it is read on a card, never on the slim bar */
  unsure?: true;
  /** a message or a post whose receivers and words all stand on the card: the one kind that may share a card */
  message?: true;
  /** a command an agent wants to run: the card says one sentence and keeps the command itself folded */
  command?: { why?: string; computer?: string; own?: true; does: CommandDoes };
  /** a held mail its card can edit */
  mail?: HeldMail;
}

export interface HoldWords {
  /** the agent's name */
  agent: string;
  /** a name for a person or thread id, or undefined when unknown */
  nameOf(id: string): string | undefined;
  /** a moment in the viewer's own words: "Today 9:00 AM" */
  yours(at: number): string;
  /** the server's clock, for the name a time zone has today */
  now?(): number;
}

/** Money, deleting, access, keys and sign-ins are each their own card, whatever word arrives. Only a send or a post is ever grouped. */
const ALONE = /pay|bill|invoice|wallet|spend|money|vault|key|secret|access|grant|signin|connect|delete|remove|erase/i;

/** A short mark of exactly these words. */
const markOf = (text: string): string => {
  let n = 2166136261;
  for (let i = 0; i < text.length; i++) n = Math.imul(n ^ text.charCodeAt(i), 16777619);
  return (n >>> 0).toString(36);
};

function grouped(hv: HoldView, raw: RawHold): HoldView {
  if (!raw.group || hv.closed || hv.forever || !hv.message || hv.needsKey || hv.needsFile || (!hv.to.length && !hv.body)) return hv;
  const { act, cap } = heldOf(raw.blocks);
  if ((act !== "send" && act !== "post") || ALONE.test(cap ?? "")) return hv;
  return { ...hv, group: raw.group, ver: markOf(JSON.stringify([raw.title, raw.summary, raw.blocks, raw.digest])), ...(act === "post" ? { posts: true as const } : {}), ...(cap?.startsWith("mail.") ? { emails: true as const } : {}) };
}

export function holdView(raw: RawHold, w: HoldWords): HoldView {
  const view: HoldView = { ...grouped(readHold(raw, w), raw), ...(raw.urgent ? { urgent: true as const } : {}), ...(raw.holdSeconds ? { holdSeconds: raw.holdSeconds } : {}) };
  // the server's summary of a hold is often the question itself
  // (the summary may use the agent's longer name: "Anna's Assistant" for "Assistant", and begins the act with a capital letter)
  const said = view.what.replace(/\.$/, "");
  const longer = said.toLowerCase().endsWith(view.question.toLowerCase()) ? said.slice(0, -view.question.length) : null;
  return longer !== null && /^([^.:!?]{0,40} )?$/.test(longer) ? toYou({ ...view, what: "" }, w) : toYou(view, w);
}

/** A request made in your own name, by an automation you turned on, asks you plainly: "Send a request to an outside address?" */
function toYou(hv: HoldView, w: HoldWords): HoldView {
  const start = "You wants to ";
  if (w.agent !== "You" || !hv.question.startsWith(start)) return hv;
  const rest = hv.question.slice(start.length);
  const question = `${rest.charAt(0).toUpperCase()}${rest.slice(1)}`;
  // the summary may be that same sentence, alone or with the person's name before it
  const said = hv.what.replace(/[.?]$/, "");
  const again = said === question || (said.endsWith(` wants to ${rest}`) && !/[.:!?]/.test(said.slice(0, -rest.length)));
  return { ...hv, question: `${question}?`, ...(again ? { what: "" } : {}) };
}

function readHold(raw: RawHold, w: HoldWords): HoldView {
  const held = heldOf(raw.blocks);
  const ow = held.what || held.plain ? null : (held.outward ?? outwardOf(held.cap, held.input));
  const name = (r: Recipient): string => r.name ?? (r.id ? w.nameOf(r.id) : undefined) ?? r.address ?? (r.kind === "thread" ? "a thread" : "someone");
  const deletes = held.act === "delete" || held.act === "agent_erase" || !!GONE[held.cap];
  const named = deletes && !held.what && !held.plain && !held.wants && held.gone ? goneWords(held.cap, held.gone) : "";
  const base = { ...(raw.closed ? { closed: true } : {}), what: (ow && held.note) || held.rows || named ? "" : (raw.summary ?? ""), rows: [] as { label: string; text: string }[], ...(held.note ? { note: held.note } : {}), ...(deletes ? { forever: true as const } : {}) };
  // a plan says when it runs on every card, whatever it does (the server's clock names the zone as it is now)
  const planned = (own: Parameters<typeof planLine>[1], sends: boolean): string | null => (held.later ? planLine(held.later, own, w.yours, w.now?.() ?? held.later.at ?? 0, sends) : null);
  if (ow) {
    const when = ow.event
      ? [planned(undefined, false), whenWords(ow.event)].filter(Boolean).join(". ")
      : (planned(ow.schedule, true) ?? scheduleLine(ow.schedule, { yours: w.yours, theirs: null }));
    const data = raw.blocks[0]?.data as { holdId?: unknown } | undefined;
    const mail = ow.channel === "email" && !raw.closed ? heldMail(String(data?.holdId ?? ""), held.input) : null;
    // the heading, the question and "Always allow" say where it really goes: the name beside an address is whatever the agent wrote
    const real = (r: Recipient): string => (r.id ? w.nameOf(r.id) : undefined) ?? r.address ?? name(r);
    const verb = verbOfChannel(ow, ow.channel === "email" || ow.channel === "text" ? real : name);
    // one agent, one receiver, one kind of act: nothing wider. Never for money, an invite or a plan for later
    const only = !ow.event && ow.to.length === 1 && ow.to[0]!.kind !== "thread" ? (ow.to[0]!.id ?? ow.to[0]!.address ?? "").toLowerCase() : "";
    const always = only && held.act !== "pay" && !held.later && w.agent !== "You" ? { label: `Always allow ${w.agent} to ${verb}`, rule: { act: held.act, target: only, ...(senderOf(held.input) ? { sender: senderOf(held.input) } : {}), recipient: true as const } } : null;
    const reply = !!mail && !!(held.input["inReplyTo"] || held.input["replyToMessageId"]) && verb.startsWith("email ");
    return {
      ...base,
      ...(reply ? { title: `Reply to ${verb.slice("email ".length)}` } : {}),
      // an email's button says what the press does, on a new one and on a reply
      ...(ow.channel === "email" && !when ? { yes: "Send" } : {}),
      // what goes out is read on a card, whatever little it says
      unsure: true,
      ...(always ? { always } : {}),
      ...(ow.channel !== "event" && (ow.to.length || !held.input["to"]) ? { message: true as const } : {}),
      ...(mail ? { mail } : {}),
      question: `${w.agent} wants to ${verb}`,
      to: ow.to.map((r) => (r.name && r.address ? `${r.name} (${r.address})` : name(r))),
      copies: copyRows(ow),
      rows: [
        // a receiver or a place the words above do not say is never left out
        ...(ow.to.length === 0 && ow.channel !== "event" && held.input["to"] ? [{ label: "To", text: readable(held.input["to"]) }] : []),
        ...(ow.channel === "event" && Array.isArray(held.input["attendees"]) && held.input["attendees"].length > ow.to.length ? [{ label: "Guests", text: readable(held.input["attendees"]) }] : []),
        ...(ow.event?.where ? [{ label: "Where", text: visibleWords(ow.event.where) }] : []),
        ...(ow.event?.link ? [{ label: "Link", text: visibleWords(ow.event.link) }] : []),
        ...fileRows(ow),
      ],
      ...(ow.subject ? { subject: ow.subject } : {}),
      ...(ow.body.trim() ? { body: ow.body.trimEnd() } : {}),
      ...(when ? { when } : {}),
    };
  }
  if (held.cap === "computers.chrome.read" && typeof held.input["url"] === "string") {
    const url = String(held.input["url"]);
    const host = hostOf(url);
    const at = planned(undefined, false);
    return { ...base, question: `${w.agent} wants to read a web page on ${host}`, to: [], address: url, ...(at ? { when: at } : {}) };
  }
  const content = held.input["content"] as { text?: unknown } | undefined;
  const next = content?.text;
  const needsFile = held.cap === "files.write" && typeof next === "string" && typeof held.input["fileId"] === "string" ? { fileId: String(held.input["fileId"]), next } : null;
  const keyKind = held.cap === "automations.try_read" ? "read" : held.cap === "connections.create" || held.cap === "connections.set_secret" ? "bind" : null;
  const rows = held.plain ? (held.detail ? [{ label: "Detail", text: held.detail }] : []) : (held.rows ?? (deletes && !held.what ? goneLines(held, w.agent) : excerptLines(held.input, held.cap)));
  // a delete is sure only when the server found the name and the call says nothing else. An agent erased for good is always read on a card
  const sure = deletes ? !!named && held.act === "delete" && onlyWhich(held.cap, held.input) : !!(held.what || held.plain || held.wants) || saysAll(held.cap, held.input, rows.length);
  const here = held.act === "approve" && !deletes && !keyKind && !held.later && held.cap !== "forum.post" && held.cap !== "forum.reply" && w.agent !== "You";
  const view: HoldView = {
    ...base,
    ...(here ? { always: { label: `Always allow ${w.agent} to do this in this chat`, rule: { act: "approve", target: held.cap, here: true as const } } } : {}),
    ...(held.cap === "vault.letter_logins.save" ? { yes: "Save the login from the email" } : {}),
    question: named ? `${w.agent} wants to ${named}` : held.what ? askLine(w.agent, held.what) : held.plain ? `${w.agent} asks: ${raw.title}` : held.wants ? `${w.agent} wants to ${held.wants}` : wantsLine(w.agent, held.cap, held.input),
    to: [],
    rows,
    ...(sure ? {} : { unsure: true as const }),
    // a quote mark in the name could end it early and add words of its own; a plan has a time to read
    ...(sure && named && !held.later && !/["\u201c\u201d\u201e\u201f\u00ab\u00bb\uff02]/.test(held.gone ?? "") ? { slim: true as const } : {}),
    ...(needsFile ? { needsFile } : {}),
    ...(keyKind ? { needsKey: { kind: keyKind, input: held.input } } : {}),
    ...(held.later ? { when: planned(undefined, false)! } : {}),
    // a saved key in a command is read in full before its yes (key-command.ts), so it is not folded
    ...(COMMANDS.has(held.cap) && typeof held.input["command"] === "string" ? { command: commandAbout(held.input) } : {}),
  };
  // a key sent to a host: say so at once from the request's own host, and again with the key the server resolved
  return keyKind === "read" ? keyed(view, "read", null, w) : view;
}

const COMMANDS = new Set(["terminal.run", "terminal.job.start", "terminal.command.allow"]);

/** What the agent said the command is for, the computer when the call names one, and what the command itself does. */
function commandAbout(input: Record<string, unknown>): NonNullable<HoldView["command"]> {
  const line = (v: unknown, most: number): string => (typeof v === "string" ? visibleWords(v).replace(/\s+/g, " ").trim().slice(0, most) : "");
  const why = line(input["why"], 300);
  const computer = line(input["computer"], 80);
  const does = commandDoes(String(input["command"]).slice(0, 20_000));
  return { ...(why ? { why } : {}), ...(computer ? { computer } : {}), ...(input["host"] === "device" ? { own: true as const } : {}), does };
}

export const both = (xs: readonly string[]): string => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : (xs[0] ?? ""));

/** A held key use in the server's words: which key (its handle and name) goes to which host, or which keys a connector may use with which hosts. Never what the agent wrote for the key. */
export function keyed(hv: HoldView, kind: "read" | "bind", res: KeyRead | KeyBind | null, w: HoldWords): HoldView {
  const input = hv.needsKey?.input ?? {};
  if (kind === "read") {
    const r = res as KeyRead | null;
    const host = r?.host ?? keyReadHostOf(input);
    const sentTo = host ? [{ label: "Sent to", text: host }] : [];
    return r?.found
      ? { ...hv, question: `${w.agent} wants to send ${r.handle} (${r.name}) to ${host}`, rows: [{ label: "Key", text: `${r.handle} (${r.name})` }, ...sentTo] }
      : { ...hv, question: `${w.agent} wants to send a key you cannot see${host ? ` to ${host}` : ""}`, rows: sentTo };
  }
  const b = res as KeyBind | null;
  if (!b?.found) return hv;
  const hosts = [...new Set(b.hosts.map(hostWords))];
  return { ...hv, question: `${w.agent} wants to use ${both(b.items.map((i) => i.handle))} with ${both(hosts)}`, rows: [{ label: "Keys", text: b.items.map((i) => `${i.handle} (${i.name})`).join(", ") }, { label: "Sent to", text: hosts.join(", ") }] };
}


/** A moment in the viewer's own words, from the host's clock and the device's zone: "Today, 9:00 AM". */
export const yoursOf =
  (now: () => number) =>
  (at: number): string => {
    const zone = deviceZone();
    return `${dayWord(at, now(), zone)}, ${clockIn(at, zone)}`;
  };

/** Reads a held approval's task (and, for an edit, the file's current text) and tells `onView` what the card should say, first at once and again with the lines of the edit. */
export async function loadHold(data: SurfaceData, task: string, words: HoldWords, onView: (v: HoldView, raw: RawHold) => void): Promise<"not yours" | void> {
  // a read that fails leaves the card as it is (it still asks); it never stops the card from showing
  const read = (q: string, input: unknown): Promise<unknown> => data.get(q, input).catch(() => null);
  // the server shows a request only to those it is about: "not found" means the answer is somebody else's
  let theirs = false;
  const raw = (await data.get("room.hold", { task }).catch((e: unknown) => ((theirs = String((e as { code?: unknown }).code ?? "").endsWith("not_found")), null))) as RawHold | null;
  if (theirs) return "not yours";
  if (!raw) return;
  const hv = holdView(raw, words);
  onView(hv, raw);
  if (hv.needsFile) {
    const cur = await read("room.hold.text", { fileId: hv.needsFile.fileId });
    if (typeof cur === "string") onView({ ...hv, diff: diffLines(cur, hv.needsFile.next, Infinity) }, raw);
  }
  if (hv.needsKey) {
    const res = (await read(hv.needsKey.kind === "read" ? "room.hold.key" : "room.hold.bind", { input: hv.needsKey.input })) as KeyRead | KeyBind | null;
    if (res) onView(toYou(keyed(hv, hv.needsKey.kind, res, words), words), raw);
  }
}

/** The host of an address, or the address whole when it does not parse. */
function hostOf(url: string): string {
  const u = URL.canParse(url) ? new URL(url) : null;
  return u ? u.host : url;
}
