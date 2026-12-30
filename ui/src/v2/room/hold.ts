// What a held approval says before Allow: who it goes to, what it says, when, the lines of an edit, the address of a page. The same task fields and the same words the 1.0 approval card reads
// (lib/outward.ts, held.ts), so a person never approves blind. "Always allow" is not here.
import { askLine, diffLines, excerptLines, heldOf, hostWords, keyReadHostOf, wantsLine } from "./held.ts";
import { heldMail } from "./mail-edit.ts";
import type { HeldMail } from "./mail-edit.ts";
import type { DiffLine } from "./held.ts";
import { copyRows, fileRows, outwardOf, scheduleLine, verbOfChannel, whenWords } from "../../../../lib/outward.ts";
import type { Recipient } from "../../../../lib/outward.ts";
import { planLine } from "../../../../lib/later-words.ts";
import { clockIn, dayWord, deviceZone } from "../../../../lib/zones.ts";
import type { SurfaceData } from "../surface.ts";
import type { AccessNeed, ConnectNeed, KeyNeed, KeyBind, KeyRead, RawHold } from "./queries.ts";

export interface HoldView {
  /** a key an agent is missing: the card is the Vault's request, not an approval */
  need?: KeyNeed;
  /** a service an agent wants to use: the card is the Vault's own */
  connect?: ConnectNeed;
  /** somebody asks for access, and this person may decide */
  access?: AccessNeed;
  /** Talk has no voice key, and whether this person may add it */
  voice?: { provider: string; scope: "mine" | "space"; canAdd: boolean };
  /** already decided: the card is not shown */
  closed?: boolean;
  /** the one line that stays in the chat once it is answered */
  result?: string;
  /** it was put off, and this person may open it again; "away" when they put it away themselves */
  again?: true | "away";
  /** it waits for this person, so they may put it away */
  mine?: true;
  /** the card's first line: who wants to do what */
  question: string;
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

export function holdView(raw: RawHold, w: HoldWords): HoldView {
  const view = readHold(raw, w);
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
  const base = { ...(raw.closed ? { closed: true } : {}), what: (ow && held.note) || held.rows ? "" : (raw.summary ?? ""), rows: [] as { label: string; text: string }[], ...(held.note ? { note: held.note } : {}) };
  // a plan says when it runs on every card, whatever it does (the server's clock names the zone as it is now)
  const planned = (own: Parameters<typeof planLine>[1], sends: boolean): string | null => (held.later ? planLine(held.later, own, w.yours, w.now?.() ?? held.later.at ?? 0, sends) : null);
  if (ow) {
    const when = ow.event
      ? [planned(undefined, false), whenWords(ow.event)].filter(Boolean).join(". ")
      : (planned(ow.schedule, true) ?? scheduleLine(ow.schedule, { yours: w.yours, theirs: null }));
    const data = raw.blocks[0]?.data as { holdId?: unknown } | undefined;
    const mail = ow.channel === "email" && !raw.closed ? heldMail(String(data?.holdId ?? ""), held.input) : null;
    return {
      ...base,
      ...(mail ? { mail } : {}),
      question: `${w.agent} wants to ${verbOfChannel(ow, name)}`,
      to: ow.to.map((r) => (r.name && r.address ? `${r.name} (${r.address})` : name(r))),
      copies: copyRows(ow),
      rows: fileRows(ow),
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
  const view: HoldView = {
    ...base,
    ...(held.cap === "vault.letter_logins.save" ? { yes: "Save the login from the email" } : {}),
    question: held.what ? askLine(w.agent, held.what) : held.plain ? `${w.agent} asks: ${raw.title}` : held.wants ? `${w.agent} wants to ${held.wants}` : wantsLine(w.agent, held.cap, held.input),
    to: [],
    rows: held.plain ? (held.detail ? [{ label: "Detail", text: held.detail }] : []) : (held.rows ?? excerptLines(held.input, held.cap)),
    ...(needsFile ? { needsFile } : {}),
    ...(keyKind ? { needsKey: { kind: keyKind, input: held.input } } : {}),
    ...(held.later ? { when: planned(undefined, false)! } : {}),
  };
  // a key sent to a host: say so at once from the request's own host, and again with the key the server resolved
  return keyKind === "read" ? keyed(view, "read", null, w) : view;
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
