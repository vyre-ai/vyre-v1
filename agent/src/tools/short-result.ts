// What a model reads of a tool result. A long one keeps its start and its end, with plain words saying it was cut and how to get the rest. This is only the model's copy: code reads the whole result.

import { SET_ASIDE_CODE } from "../../../lib/set-aside.ts";
import { GO_ON } from "../../../lib/work-rule.ts";
import { keepResult, keptResult } from "../../../lib/kept-results.ts";
import { cutHidden } from "../../../lib/visible-text.ts";
import { sha256b64 } from "../../../kernel/src/seal/wire.ts";

/** The most characters of one tool result a model is given: about 7,500 tokens, above the longest text a tool cuts for itself (compact.ts READ_TEXT_CAP, 20,000), so those reads stay whole. */
export const TOOL_RESULT_CHARS = 30_000;
/** A helper works through one part and hands back its answer, so it reads less of a long result. Still above a whole file read (READ_TEXT_CAP), and the rest is read back the same way. */
export const HELPER_RESULT_CHARS = 24_000;
/** The limit for what a model cannot use in part and cannot ask for in smaller pieces. */
export const WHOLE_RESULT_CHARS = 100_000;
/** The tools under that larger limit: the tools a search found, with their input schemas, and a skill's instructions. */
const READ_WHOLE: ReadonlySet<string> = new Set(["tool_search", "load_skill"]);

/** A cut result can be read on from memory (lib/kept-results.ts). It opens only for the same agent, acting for the same person, in the same chat: that is who was already given it. */
export const KEPT = "kept:";
export const keptOwner = (threadId: string, agentId: string, asker: string): string => `${threadId}|${agentId}|${asker}`;
const idOf = (text: string): string => `${KEPT}${sha256b64(text).replace(/[^A-Za-z0-9]/g, "").slice(0, 16)}`;
function keep(owner: string, text: string): string | null {
  const id = idOf(text);
  return keepResult(`${owner}|${id}`, text) ? id : null;
}

/** A result this long is worth bringing back after a tidy-up has folded it into the summary. */
const FOLD_CHARS = 4_000;
const CUT_ID = /To read the middle without running the call again: files_read with fileId "(kept:[A-Za-z0-9]+)"/;

/** Keeps a result as it goes into the conversation, so it can be read again once a tidy-up has folded it away. A cut one is already kept whole. */
export function keepForLater(owner: string, content: string): void {
  if (content.length > FOLD_CHARS && !CUT_ID.test(content)) keep(owner, content);
}

/** The words a summary ends with: the long results it folded away, newest last, and how to bring one back. Only the agent that was given one, acting for the same person in the same chat, can open it. */
export function foldedList(results: readonly { role: string; name?: string; content?: string }[]): string {
  const lines = new Set<string>();
  for (const m of results) {
    if (m.role !== "tool" || m.content === undefined || m.content.length <= FOLD_CHARS) continue;
    const id = CUT_ID.exec(m.content)?.[1] ?? idOf(m.content);
    lines.add(`- ${m.name}: files_read with fileId "${id}"`);
  }
  return lines.size === 0 ? "" : `\nLong results folded away. To bring one back without running the call again (if it is no longer there, run the call):\n${[...lines].slice(-10).join("\n")}`;
}

/** A slice of a kept result, or null when it is not this caller's or is no longer kept. */
export function keptSlice(owner: string, id: string, offset: unknown, length: unknown): { text: string; size: number; truncated: boolean } | null {
  const text = keptResult(`${owner}|${id}`);
  if (text === undefined) return null;
  const max = Math.floor((TOOL_RESULT_CHARS * 2) / 3);
  const from = whole(text, Math.min(typeof offset === "number" && offset > 0 ? Math.floor(offset) : 0, text.length));
  const to = whole(text, from + Math.min(typeof length === "number" && length >= 1 ? Math.floor(length) : max, max));
  return { text: text.slice(from, to), size: text.length, truncated: to < text.length };
}

const note = (n: number, id: string | null, from: number): string =>
  id !== null
    ? `\n\n[Vyre cut ${n} characters out of the middle of this result: only its start and end are here, so do not treat or save it as the whole thing. To read the middle without running the call again: files_read with fileId "${id}", offset ${from} and a length. Or call the tool again asking for less.]\n\n`
    :
  `\n\n[Vyre cut ${n} characters out of the middle of this result: only its start and end are here, so do not treat or save it as the whole thing. To get the rest, call the tool again asking for less: a narrower search or filter, a smaller limit, the next page, or an offset and length (files_read takes both).]\n\n`;

/** A UTF-16 index moved back off the middle of a two-unit character. */
const whole = (text: string, at: number): number => {
  const unit = text.charCodeAt(at);
  return unit >= 0xdc00 && unit <= 0xdfff ? at - 1 : at;
};

/** The answer to a call that waited for a person, as the agent is told it: on one line and without hidden words, so nothing in it reads as said by somebody else. */
export function answeredCall(r: { toolName: string; approved: boolean; result: { ok: boolean; content?: unknown } }): string {
  const body = cutHidden(JSON.stringify(r.result.content ?? null)).replace(/\n/g, " ");
  const aside = (r.result.content as { code?: unknown } | null | undefined)?.code === SET_ASIDE_CODE;
  return `(tool ${r.toolName} ${r.approved ? "was approved" : aside ? "was set aside" : "was declined"}; ${r.result.ok ? "result" : "error"}: ${shortResult(r.toolName, body)}${r.approved || aside ? "" : `. ${GO_ON}`})`;
}

export function shortResult(tool: string, text: string, owner?: string, limit = TOOL_RESULT_CHARS): string {
  const max = READ_WHOLE.has(tool) ? WHOLE_RESULT_CHARS : limit;
  if (text.length <= max) return text;
  const head = whole(text, Math.floor((max * 2) / 3));
  const tail = whole(text, text.length - Math.floor(max / 3));
  return `${text.slice(0, head)}${note(tail - head, owner === undefined ? null : keep(owner, text), head)}${text.slice(tail)}`;
}
