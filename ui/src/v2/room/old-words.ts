// A chat brought in from another tool goes on in Vyre with its old words in the first message, written for the AI (lib/old-chat.ts). A person sees them as the chat they were.
import { NEXT } from "../../../../lib/old-chat.ts";
import { IMPORTED_PREAMBLE } from "../../../../lib/recall-intent.ts";
import { mdNodes } from "../md.ts";
import { bubble, onlyEmoji } from "./emoji.ts";
import { h } from "./vnode.ts";
import type { VNode } from "./vnode.ts";

/** One thing said in the old chat. `did`: what the AI used while it answered, in short. */
export interface OldTurn {
  /** the import message id this old line came from, when the full old chat is known */
  id?: string;
  mine: boolean;
  text: string;
  did: string[];
}
export interface OldArchiveTool {
  name: string;
  summary?: string;
  ok?: boolean;
}
export interface OldArchiveMessage {
  messageId: string;
  role: string;
  text: string;
  tools?: readonly OldArchiveTool[];
}
export interface OldWords {
  turns: OldTurn[];
  /** the start of a very long chat was left out */
  cut: boolean;
  /** what the person asked when they went on with it */
  next: string;
}

const TOOL = /^\[tool (.+)\]$/;
/** How many of the old words show before a press. */
export const SHOWN = 4;
export const CUT = "The start of this chat was too long to bring along.";
export const GOES_ON = "Goes on in Vyre from here";

function turnOf(role: string, said: string): OldTurn {
  const mine = role === "user";
  const lines = said.split("\n");
  const did = mine ? [] : lines.flatMap((l) => TOOL.exec(l)?.[1] ?? []);
  return { mine, text: (mine ? lines : lines.filter((l) => !TOOL.test(l))).join("\n").trim(), did };
}

/** The whole old chat from its archive, each line keeping the import message id a search can name. */
export function oldWordsFromMessages(messages: readonly OldArchiveMessage[], next = ""): OldWords {
  const turns: OldTurn[] = [];
  for (const m of messages) {
    const mine = m.role === "user";
    const did = mine
      ? []
      : (m.tools ?? []).map((t) => `${t.summary || t.name}${t.ok === false ? ", failed" : ""}`).filter((line) => line !== "");
    const text = m.text.trim();
    if (text !== "" || did.length > 0) turns.push({ id: m.messageId, mine, text, did });
  }
  return { turns, cut: false, next };
}

/** The old chat in such a message; undefined for every other message. */
export function oldWords(body: string): OldWords | undefined {
  const start = body.indexOf("\n\n");
  if (start < 0 || !IMPORTED_PREAMBLE.test(body)) return undefined;
  const all = body.slice(start);
  const at = all.indexOf(NEXT);
  const [before = "", ...parts] = (at < 0 ? all : all.slice(0, at)).split(/\n\n(user|assistant): /);
  const turns: OldTurn[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) turns.push(turnOf(parts[i]!, parts[i + 1]!));
  const said = turns.filter((t) => t.text !== "" || t.did.length > 0);
  return said.length ? { turns: said, cut: before.trim() !== "", next: at < 0 ? "" : all.slice(at + NEXT.length).trim() } : undefined;
}

const quiet = (words: string, id?: string): VNode => h("div", { cls: "ref quiet", ...(id ? { data: { "old-mk": id } } : {}) }, h("em", null, words));
/** What the AI used for an answer, in one short line. */
export const used = (did: string[]): string => did.slice(0, 3).join(", ") + (did.length > 3 ? ` and ${did.length - 3} more` : "");

function turnView(t: OldTurn): VNode[] {
  const mark = t.id ? { data: { "old-mk": t.id } } : {};
  if (t.mine) return [h("div", { cls: "msg mine", ...mark }, h("div", null, bubble(t.text)))];
  const words = t.text ? [h("div", { cls: "msg", ...mark }, h("div", { cls: "bd" }, h("div", { cls: onlyEmoji(t.text) ? "md big" : "md" }, mdNodes(t.text, { emoji: true }))))] : [];
  return t.did.length ? [...words, quiet(used(t.did), t.text ? undefined : t.id)] : words;
}

/** The last few things said; the rest opens where it was pressed. */
export function oldView(id: string, old: OldWords, open: boolean, day: string, under: VNode | null = null): VNode {
  const more = old.turns.length - SHOWN;
  const fold =
    more > 0
      ? h("button", { cls: "undo rm-oldmore", act: "note", data: { id }, attrs: { type: "button", id: "rm-oldmore", "aria-expanded": String(open) } }, open ? "Show less" : `Show ${more} earlier`)
      : null;
  return h(
    "section",
    { cls: "rm-old", data: { mk: id }, attrs: { "aria-label": "The old chat" } },
    fold,
    old.cut && (open || more <= 0) ? quiet(CUT) : null,
    (open ? old.turns : old.turns.slice(-SHOWN)).flatMap(turnView),
    h("div", { cls: "rm-oldend" }, h("span", null, GOES_ON)),
    under,
    old.next ? h("div", { cls: "day" }, day) : null,
    old.next ? turnView({ mine: true, text: old.next, did: [] }) : null,
  );
}
