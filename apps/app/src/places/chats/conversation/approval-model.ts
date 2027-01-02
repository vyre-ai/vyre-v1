// The approval card of a chat (rc.8): when a turn parks on a hold the person answers it in the chat, with what the agent wants to do, a short excerpt, and Allow or Deny. This file is the words,
// without a renderer. The hold is a task of kind approve (tasks.get); its first block carries { act, cap, input }; the actions are approve and reject.
import { shownCommand } from "../../../../../../lib/shown-command.ts";
import { cardRows } from "../../../../../../lib/hold-rows.ts";
import { goalTermLines } from "../../../../../../lib/goal-terms.ts";
import { readable } from "../../../../../../lib/hold-fold.ts";
import { forumPostRows } from "../../../../../../lib/forum-post-rows.ts";
import { COMMAND_CAP, KEY_CAP, keyCommandRows } from "../../../../../../lib/key-command.ts";
import { appName, hubById } from "../../../../../../lib/mcp-hubs.ts";
import type { Outward } from "../../../../../../lib/outward.ts";
import { WANTS, capPhrase, verbPhrase, wantsFromInput } from "../../../../../../lib/hold-words.ts";
export { verbPhrase };
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const text = (v: unknown): string =>
  typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "";

export interface Held {
  /** the card is for a plan: the step happens then, not on Allow */
  later?: { at?: number; cron?: string; tz?: string };
  /** the held message in a person's words, when the Gate wrote it (lib/outward.ts) */ outward?: Outward;
  holdId?: string;
  cap: string;
  act: string;
  input: Obj;
  /** An outside agent asked the person (docs/ask-the-person.md): what happens, in the capability's own words. */ what?: string;
  /** a plain yes or no from an agent of a teammate (lane l-agentdm): nothing runs as the reader */ plain?: true;
  detail?: string;
  /** a sentence the server wrote for this hold (a preview copy that is not the exact one): shown quietly under the title */ note?: string;
  /** the names the held send goes to, shown apart from the note */ noteSigners?: string[];
  /** the step in the server's words with the names people see, and every part of it as a row (lib/hold-rows.ts) */ wants?: string;
  rows?: { label: string; text: string }[];
}

/** The capability and input a hold's task carries in its first block, or an empty hold when it carries none. */
export function heldOf(blocks: readonly { type: string; data: unknown }[]): Held {
  const d = obj(blocks[0]?.data);
  const later = obj(d["later"]);
  const what = text(obj(d["ask"])["what"]);
  // an agent asking a teammate in their direct chat to approve something (lane l-agentdm): a plain yes or no, nothing runs as them
  const ow = obj(d["outward"]);
  const rows = cardRows(d["cap"], d["rows"]);
  return {
    cap: text(d["cap"]),
    act: text(d["act"]),
    input: obj(d["input"]),
    ...(Object.keys(later).length > 0 ? { later: { ...(typeof later["at"] === "number" ? { at: later["at"] } : {}), ...(typeof later["cron"] === "string" ? { cron: later["cron"] } : {}), ...(typeof later["tz"] === "string" ? { tz: later["tz"] } : {}) } } : {}),
    ...(Object.keys(ow).length > 0 && Array.isArray(ow["to"]) ? { outward: ow as unknown as Outward } : {}),
    ...(rows.length > 0 ? { wants: text(d["wants"]).slice(0, 1000), rows } : {}),
    ...(text(d["holdId"]) ? { holdId: text(d["holdId"]) } : {}),
    ...(what ? { what } : {}),
    ...(d["plain"] === true ? { plain: true, detail: text(d["text"]) } : {}),
    ...(text(d["note"]) ? { note: text(d["note"]).slice(0, 20_000) } : {}),
    ...(Array.isArray(d["noteSigners"])
      ? { noteSigners: (d["noteSigners"] as unknown[]).filter((n): n is string => typeof n === "string").slice(0, 6) }
      : {}),
  };
}

/** The lines of a plain ask: its detail, when it has one. */
export const plainRows = (h: Held): Array<{ label: string; text: string }> =>
  h.detail ? [{ label: "Detail", text: h.detail }] : [];

/** The first line of an ask: who asks and what happens, in the capability's own words. */
export function askLine(agent: string, what: string): string {
  return `${agent} asks you to: ${what.charAt(0).toLowerCase()}${what.slice(1)}`;
}

/** The lines of an ask: that it runs as you, once, then every input exactly as the card in Needs you shows it (secrets are handles by then). */
export function askRows(blocks: readonly { type: string; data: unknown }[]): Array<{ label: string; text: string }> {
  const table = obj(blocks.find((b) => b.type === "table")?.data);
  const inputs = Array.isArray(table["rows"])
    ? (table["rows"] as unknown[]).map((r) => (Array.isArray(r) ? r.map(text) : [])).filter((r) => r.length >= 2)
    : [];
  return [
    { label: "If you allow it", text: "It is done in your name, one time, exactly as shown" },
    ...inputs.map((r) => ({ label: label(r[0]!), text: r[1]! })),
  ];
}

/** The phrase after "<Agent> wants to": a known step reads in plain words, any other is its name spelled out. */
export function wantsPhrase(cap: string, subject?: string, input?: Obj): string {
  const outside = cap === "engine.mcp.call" && input ? outsideTool(input) : null;
  if (outside) return outside.phrase;
  // "Send this to Rhoda?": the teammate's name, read when the card opens (lane l-agentdm)
  if (cap === "chat.message_person" && subject) return `send this to ${subject}`;
  if ((cap === "access.share" || cap === "vault.share") && subject) return `share ${subject}`;
  // an install from a link: the held act carries the plan's card, so the card names what is being installed
  if (cap === "install.apply" && input) {
    const c = obj(input["card"]);
    if (text(c["name"])) return `install ${text(c["name"])}`;
  }
  const base = wantsFromInput(cap, input) ?? WANTS[cap] ?? (cap === "" ? "do something Vyre can not describe" : capPhrase(cap));
  const fileStep = cap.startsWith("files.") && cap !== "files.folder.create";
  return subject && (fileStep || cap === "records.update" || cap === "records.delete") ? `${base} ${subject}` : base;
}

/** The first line of the card: who wants what. */
export function wantsLine(agent: string, cap: string, subject?: string, input?: Obj): string {
  return `${agent} wants to ${wantsPhrase(cap, subject, input)}`;
}

/** A change made through an outside tool server: "send message in Slack" for a hub tool (the hub names the app in the tool), the tool's own words for any other server. */
function outsideTool(input: Obj): { phrase: string; hub?: string; fields: Obj } | null {
  const tool = text(input["tool"]);
  if (!tool) return null;
  const hub = hubById(text(input["server"]));
  const words = verbPhrase((hub ? tool.replace(/^[A-Za-z0-9]+[_-]/, "") : tool).replace(/[_-]+/g, " "));
  return {
    phrase: hub ? `${words} in ${appName(hub.appOf(tool))}` : words,
    ...(hub ? { hub: hub.name } : {}),
    fields: obj(input["input"]),
  };
}

const SKIP = new Set(["idempotencyKey", "reason", "baseVersion", "as"]);
const label = (k: string): string => {
  if (k === "url") return "Link";
  const w = k
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

/** Everything an outside tool is given, and the app it runs through. */
function outsideLines(input: Obj): Array<{ label: string; text: string }> {
  const hub = outsideTool(input)?.hub;
  const sent = input["input"];
  const fields = sent !== null && typeof sent === "object" && !Array.isArray(sent) ? Object.entries(sent) : [["input", sent] as const];
  const out = fields.map(([k, v]) => ({ label: label(k), text: readable(v, "empty") }));
  return hub ? [...out, { label: "Runs through", text: hub }] : out;
}

/** What the step carries, every field of it and each one to its last word (a long one is folded by the card, never cut): the new text of a file, a mail's subject and body, or the plain fields of any other. Ids and keys are left out. */
export function excerptLines(input: Obj, cap?: string): Array<{ label: string; text: string; whole?: boolean }> {
  // an outside app's tool takes whatever it likes under whatever name: every field it is sent is shown, none passed over for what it is called
  if (cap === "engine.mcp.call" && outsideTool(input)) return outsideLines(input);
  if (cap === "install.apply" && text(obj(input["card"])["name"])) return installLines(input);
  if (cap === "goals.confirm" || cap === "goals.resume") return goalTermLines(input["shown"]);
  if (cap === KEY_CAP || cap === COMMAND_CAP) return keyCommandRows(input);
  if (cap === "forum.post") return forumPostRows(input);
  const out: Array<{ label: string; text: string; whole?: boolean }> = [];
  const content = obj(input["content"]);
  const body = Object.keys(content).length === 1 ? text(content["text"]) : "";
  if (body)
    out.push({
      label: "New text",
      text: body
        .split("\n")
        .filter((l) => l.trim() !== "")
        .join("\n"),
    });
  for (const [k, v] of Object.entries(input)) {
    if (SKIP.has(k) || (k === "content" && body) || /Id$/.test(k) || k === "id") continue;
    if (cap === "chat.message_person" && k === "to") continue; // the headline names the teammate; their id is no line to read
    const t = readable(v);
    if (t) out.push({ label: label(k), text: t });
  }
  return out;
}

const KIND: Record<string, string> = {
  skill: "a skill",
  plugin: "a plugin",
  mcp_local: "a tool that runs on your computer",
  mcp_remote: "a tool that runs on someone else's server",
  site: "a site",
};
const FOR: Record<string, string> = { me: "Just you", agent: "This agent", space: "Everyone in the Space" };
/** The held install, from the card the plan put in the act: what it is, what it does, what it needs, the exact commit and who gets it. */
function installLines(input: Obj): Array<{ label: string; text: string }> {
  const c = obj(input["card"]);
  const needs = obj(c["needs"]);
  const list = (v: unknown): string => (Array.isArray(v) ? v.map(text).filter(Boolean).join(", ") : "") || "none";
  const commit = text(c["commit"]);
  return [
    { label: "What", text: `${text(c["name"])} (${KIND[text(c["kind"])] ?? text(c["kind"])})` },
    ...(c["runs"] ? [{ label: "Runs this command", text: shownCommand(c["runs"] as { command: string; args: string[] }) }] : []),
    { label: "It does", text: text(c["summary"]) },
    { label: "Needs", text: `Connects to: ${list(needs["domains"])}. Keys it uses: ${list(needs["vaultKeys"])}.` },
    { label: commit ? "Exact version" : "Version", text: commit ? commit.slice(0, 7) : "Can change at any time. It runs on their server." },
    { label: "For", text: FOR[text(input["for"])] ?? text(input["for"]) },
  ];
}

/** The one-line row an answered card collapses to: "Allowed · edit Q4 pricing.docx". */
export function doneLine(outcome: "allowed" | "denied", cap: string, subject?: string, input?: Obj): string {
  return `${outcome === "allowed" ? "Allowed" : "Denied"} · ${wantsPhrase(cap, subject, input)}`;
}

/** A message to a teammate, answered: "Sent to Noah Berg", and how when the person said yes in words ("approved in chat"). */
export function sentLine(outcome: "allowed" | "denied", subject?: string, inChat = false): string {
  const who = subject ?? "your teammate";
  return outcome === "allowed" ? `Sent to ${who}${inChat ? " · approved in chat" : ""}` : `Not sent to ${who}`;
}

/** What goes back to the agent with a Deny: the person's own words, or nothing. Never words of ours: the agent would learn them as the person's. */
export const denyNote = (reason: string): string | undefined => reason.trim() || undefined;

/** The outcome of a task that has already ended, read from its state. */
export const outcomeOf = (state: string): "allowed" | "denied" | null =>
  state === "done" ? "allowed" : state === "canceled" || state === "doing" ? "denied" : null; // a held call sent back rests in doing

export interface DiffLine {
  kind: "add" | "del";
  text: string;
}

/** A compact diff of an edit: the lines taken out and the lines put in, in order, with the unchanged lines left out. At most `max` lines show; `more` counts the rest. A file over 400 lines is not compared. */
export function diffLines(before: string, after: string, max = 8): { lines: DiffLine[]; more: number } {
  // too long to compare line by line: no lines, so the card shows the new text whole instead of a part of the changes
  if (before.split("\n").length > 400 || after.split("\n").length > 400) return { lines: [], more: 0 };
  const a = before.split("\n");
  const b = after.split("\n");
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
    } else if (i < a.length && (j === b.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      if (a[i]!.trim() !== "") out.push({ kind: "del", text: a[i]! });
      i++;
    } else {
      if (b[j]!.trim() !== "") out.push({ kind: "add", text: b[j]! });
      j++;
    }
  }
  return { lines: out.slice(0, max), more: Math.max(0, out.length - max) };
}
