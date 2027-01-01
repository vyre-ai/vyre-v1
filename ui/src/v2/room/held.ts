// The held call as its task carries it, in a person's words. The same task fields and the same reading as the 1.0 approval card (apps/app chats conversation approval-model.ts); written here
// because that file reaches modules that only run on a server (lib/mcp-hubs.ts, lib/hold-words.ts import node:net), and a surface is bundled for the browser.
import { shownCommand } from "../../../../lib/shown-command.ts";
import type { Later } from "../../../../lib/later-words.ts";
import { goalDraftLines, goalTermLines } from "../../../../lib/goal-terms.ts";
import { cardRows } from "../../../../lib/hold-rows.ts";
import { readable } from "../../../../lib/hold-fold.ts";
import { forumPostRows } from "../../../../lib/forum-post-rows.ts";
import { visibleWords } from "../../../../lib/visible-text.ts";
import { COMMAND_CAP, KEY_CAP, keyCommandRows } from "../../../../lib/key-command.ts";
import { GONE, goneId } from "../../../../lib/gone-words.ts";
import { GONE_PHRASES, HOLD_PHRASES } from "../../../../lib/hold-phrases.ts";
import { appName, hubById } from "../../../../lib/mcp-hubs.ts";
import type { Outward } from "../../../../lib/outward.ts";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const text = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "");

export interface Held {
  cap: string;
  act: string;
  input: Obj;
  /** the held message in a person's words, when the Gate wrote it */
  outward?: Outward;
  /** a plan: the call runs at this time or on this schedule, not now */
  later?: Later;
  /** an outside agent asked the person: what happens, in the capability's own words */
  what?: string;
  /** a plain yes or no from an agent of a teammate: nothing runs as the reader */
  plain?: true;
  detail?: string;
  /** a sentence the server wrote for this hold, shown quietly */
  note?: string;
  /** what the agent wants to do, in the server's words with names (a change of members) */
  wants?: string;
  /** the name of the one thing it deletes, looked up by the server */
  gone?: string;
  /** what the server wrote for this step, row by row, in the names people see (lib/hold-rows.ts) */
  rows?: { label: string; text: string }[];
}

/** The capability and input a hold's task carries in its first block. */
export function heldOf(blocks: readonly { type: string; data: unknown }[]): Held {
  const d = obj(blocks[0]?.data);
  const ow = obj(d["outward"]);
  const later = obj(d["later"]);
  const rows = cardRows(d["cap"], d["rows"]);
  return {
    cap: text(d["cap"]),
    act: text(d["act"]),
    input: obj(d["input"]),
    ...(Object.keys(later).length > 0 ? { later: later as Later } : {}),
    ...(Object.keys(ow).length > 0 && Array.isArray(ow["to"]) ? { outward: ow as unknown as Outward } : {}),
    ...(text(obj(d["ask"])["what"]) ? { what: text(obj(d["ask"])["what"]) } : {}),
    ...(text(d["wants"]) ? { wants: text(d["wants"]).slice(0, rows.length > 0 ? 1000 : 200) } : {}),
    ...(text(d["gone"]) ? { gone: text(d["gone"]) } : {}),
    ...(rows.length > 0 ? { rows } : {}),
    ...(d["plain"] === true ? { plain: true as const, detail: text(d["text"]) } : {}),
    ...(text(d["note"]) ? { note: text(d["note"]).slice(0, 400) } : {}),
  };
}

/** "Mira asks you to: send the invoices". */
export const askLine = (agent: string, what: string): string => `${agent} asks you to: ${what.charAt(0).toLowerCase()}${what.slice(1)}`;

/** A change made through an outside tool server: "send message in Slack" for a hub tool (the hub names the app in the tool), the tool's own words for any other server. */
function outsideTool(input: Obj): { phrase: string; hub?: string; fields: Obj } | null {
  const tool = text(input["tool"]);
  if (!tool) return null;
  const hub = hubById(text(input["server"]));
  const words = (hub ? tool.replace(/^[A-Za-z0-9]+[_-]/, "") : tool).replace(/[_-]+/g, " ").trim().toLowerCase();
  return { phrase: hub ? `${words} in ${appName(hub.appOf(tool))}` : words, ...(hub ? { hub: hub.name } : {}), fields: obj(input["input"]) };
}

/** The app has its own words for this step and they say what it is done to. Not so for an outside tool, a name we do not know, or a step that carries only ids. */
export const saysAll = (cap: string, input: Obj, rows: number): boolean => cap !== "engine.mcp.call" && !!(HOLD_PHRASES[cap] ?? GONE_PHRASES[cap]) && (rows > 0 || Object.keys(input).length === 0);

/** "Mira wants to send an email": a known step in plain words, an outside tool or an install by what it is, any other by the words of its name. */
export function wantsLine(agent: string, cap: string, input: Obj = {}): string {
  const outside = cap === "engine.mcp.call" ? outsideTool(input) : null;
  if (outside) return `${agent} wants to ${outside.phrase}`;
  const card = obj(input["card"]);
  if (cap === "install.apply" && text(card["name"])) return `${agent} wants to install ${text(card["name"])}`;
  const parts = cap.split(".").filter(Boolean);
  const own = HOLD_PHRASES[cap] ?? GONE_PHRASES[cap] ?? (cap === "" ? "do something Vyre can not describe" : (parts[parts.length - 1] ?? cap).replace(/[_-]+/g, " "));
  return `${agent} wants to ${own}`;
}

const KIND: Record<string, string> = { skill: "a skill", plugin: "a plugin", mcp_local: "a local MCP server", mcp_remote: "a remote MCP server", site: "a site" };
const FOR: Record<string, string> = { me: "Just you", agent: "This agent", space: "Everyone in the Space" };
/** The held install, from the card the plan put in the act: what it is, what it does, what it needs, the exact commit and who gets it. */
function installLines(input: Obj): { label: string; text: string; whole?: boolean }[] {
  const c = obj(input["card"]);
  const needs = obj(c["needs"]);
  const list = (v: unknown): string => (Array.isArray(v) ? v.map(text).filter(Boolean).join(", ") : "") || "none";
  const commit = text(c["commit"]);
  return [
    { label: "What", text: `${text(c["name"])} (${KIND[text(c["kind"])] ?? text(c["kind"])})` },
    ...(c["runs"] ? [{ label: "Runs this command", text: shownCommand(c["runs"] as { command: string; args: string[] }), whole: true }] : []),
    { label: "It does", text: text(c["summary"]) },
    { label: "Needs", text: `Network: ${list(needs["domains"])}. Vault: ${list(needs["vaultKeys"])}.` },
    { label: commit ? "Pinned to" : "Version", text: commit ? commit.slice(0, 7) : "Not pinned. It is their server." },
    { label: "For", text: FOR[text(input["for"])] ?? text(input["for"]) },
  ];
}

/** An address a key may be sent to, in the words a person reads: a pattern reads as what it allows, an exact host stays as it is. */
export function hostWords(entry: string): string {
  const m = /^(?:domain:)?(\*\.)?([^:/\s]+)(?::(\d{1,5}))?$/.exec(entry.trim().toLowerCase());
  if (!m) return entry;
  const port = m[3] && m[3] !== "443" ? ` on port ${m[3]}` : "";
  return m[1] ? `any address ending in .${m[2]}${port}` : `${m[2]}${port}`;
}

/** The host a connector's test read would send a key to, as the request names it (the first listed domain with a path, or an https address): never what the agent wrote for the key itself. */
export function keyReadHostOf(input: Obj): string | null {
  const path = text(input["path"]).trim();
  const first = Array.isArray(input["domains"]) ? text(input["domains"][0]).trim() : "";
  const url = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path) ? path : first && path.startsWith("/") ? `https://${first}${path}` : "";
  const u = url && URL.canParse(url) ? new URL(url) : null;
  return u && u.protocol === "https:" && !u.username && !u.password ? u.hostname.toLowerCase().replace(/\.$/, "") : null;
}

const SKIP = new Set(["idempotencyKey", "reason", "baseVersion", "as"]);
const label = (k: string): string => {
  if (k === "url") return "Link";
  const w = k.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

/** A delete on a card: which one it is when the server could not say its name, and every other word marked as the asker's own. */
export function goneLines(held: Held, agent: string): { label: string; text: string }[] {
  const id = goneId(held.cap, held.input);
  const typed = excerptLines(held.input, held.cap).filter((r) => !(held.gone && GONE[held.cap]?.with?.includes(r.label.toLowerCase())));
  return [
    ...(held.gone || !GONE[held.cap] ? [] : [{ label: "Which one", text: `Vyre could not read its name${id ? `. Its id is ${visibleWords(id)}` : ""}` }]),
    ...typed.map((r) => ({ label: `${r.label}, says ${agent}`, text: visibleWords(r.text) })),
  ];
}

/** Everything an outside tool is given, and the app it runs through. */
function outsideLines(input: Obj): { label: string; text: string }[] {
  const hub = outsideTool(input)?.hub;
  const sent = input["input"];
  const fields = sent !== null && typeof sent === "object" && !Array.isArray(sent) ? Object.entries(sent) : [["input", sent] as const];
  const out = fields.map(([k, v]) => ({ label: label(k), text: readable(v, "empty") }));
  return hub ? [...out, { label: "Runs through", text: hub }] : out;
}

/** What the step carries, every field of it and each one to its last word (a long one is folded by the card, never cut): the new text of a file, a mail's subject and body, or the plain fields of any other. Ids and keys are left out. */
export function excerptLines(input: Obj, cap?: string): { label: string; text: string; whole?: boolean }[] {
  // an outside app's tool takes whatever it likes under whatever name: every field it is sent is shown, none passed over for what it is called
  if (cap === "engine.mcp.call" && outsideTool(input)) return outsideLines(input);
  if (cap === "install.apply" && text(obj(input["card"])["name"])) return installLines(input);
  if (cap === "goals.confirm" || cap === "goals.resume") return goalTermLines(input["shown"]);
  if (cap === KEY_CAP || cap === COMMAND_CAP) return keyCommandRows(input);
  if (cap === "forum.post") return forumPostRows(input);
  const out: { label: string; text: string; whole?: boolean }[] = [];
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
  const goal = cap === "goals.create" || cap === "goals.update" ? goalDraftLines(input) : {};
  for (const [k, v] of Object.entries(input)) {
    const said = goal[k];
    if (said) {
      out.push(said);
      continue;
    }
    if (SKIP.has(k) || (k === "content" && body) || /Id$/.test(k) || k === "id") continue;
    const t = readable(v);
    // what a new agent will be told is read here before the yes: nothing in it may hide
    if (t) out.push({ label: label(k), text: cap === "agents.create" ? visibleWords(t) : t });
  }
  return out;
}

export interface DiffLine {
  kind: "add" | "del";
  text: string;
}

/** The lines taken out and the lines put in, in order, with the unchanged lines left out. At most `max` show; `more` counts the rest. A file over 400 lines is not compared. */
export function diffLines(before: string, after: string, max = 8): { lines: DiffLine[]; more: number } {
  // too long to compare line by line: no lines, so the card shows the new text whole instead of a part of the changes
  if (before.split("\n").length > 400 || after.split("\n").length > 400) return { lines: [], more: 0 };
  const a = before.split("\n");
  const b = after.split("\n");
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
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
