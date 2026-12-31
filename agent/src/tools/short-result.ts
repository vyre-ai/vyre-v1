// What a model reads of a tool result. A long one keeps its start and its end, with plain words saying it was cut and how to get the rest. This is only the model's copy: code reads the whole result.

import { SET_ASIDE_CODE } from "../../../lib/set-aside.ts";
import { GO_ON } from "../../../lib/work-rule.ts";
import { cutHidden } from "../../../lib/visible-text.ts";

/** The most characters of one tool result a model is given: about 7,500 tokens, above the longest text a tool cuts for itself (compact.ts READ_TEXT_CAP, 20,000), so those reads stay whole. */
export const TOOL_RESULT_CHARS = 30_000;
/** The limit for what a model cannot use in part and cannot ask for in smaller pieces. */
export const WHOLE_RESULT_CHARS = 100_000;
/** The tools under that larger limit: the tools a search found, with their input schemas, and a skill's instructions. */
const READ_WHOLE: ReadonlySet<string> = new Set(["tool_search", "load_skill"]);

const note = (n: number): string =>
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

export function shortResult(tool: string, text: string): string {
  const max = READ_WHOLE.has(tool) ? WHOLE_RESULT_CHARS : TOOL_RESULT_CHARS;
  if (text.length <= max) return text;
  const head = whole(text, Math.floor((max * 2) / 3));
  const tail = whole(text, text.length - Math.floor(max / 3));
  return `${text.slice(0, head)}${note(tail - head)}${text.slice(tail)}`;
}
