// The card of a held automation step that can not get a lasting yes: it has a field Vyre does not know, or names no receiver. It says which, and shows what decides where it goes this time.
import { targetsOf } from "../../lib/grants.ts";
import { unknownFields } from "../../lib/step-fields.ts";
import { visibleText } from "../../lib/visible-text.ts";

/** What a step says rather than where it goes, and the ids the server itself needs. */
const NOT_A_RECEIVER: ReadonlySet<string> = new Set([
  "action", "body", "connectionId", "connector", "description", "html", "idempotencyKey", "json", "key", "message", "subject", "summary", "text", "title", "values",
]);
const MOST = 6;
/** How much of one filled value the card shows: its start and its end, so a number at the end of a long link or line is not cut off. */
const HEAD = 200;
const TAIL = 100;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const fields = (v: unknown): string[] =>
  isObj(v)
    ? Object.entries(v).flatMap(([k, x]) =>
        isObj(x) ? fields(x) : NOT_A_RECEIVER.has(k) || (typeof x !== "string" && typeof x !== "number") || x === "" ? [] : [`${visibleText(k, 30)}: ${visibleText(String(x), 60)}`],
      )
    : [];

const whole = (text: string): string =>
  text.length <= HEAD + TAIL ? visibleText(text, HEAD + TAIL) : `${visibleText(text, HEAD)} ... ${visibleText(text.slice(-TAIL), TAIL)}`;

/** Every value the Run hands over, lists too and whatever the field is called: what is not a receiver by its name can still be one inside a link or a piece of code. */
const leaves = (v: unknown, path: string): [path: string, value: string][] => {
  if (Array.isArray(v)) return v.flatMap((x) => leaves(x, path));
  if (isObj(v)) return Object.entries(v).flatMap(([k, x]) => (k === "idempotencyKey" ? [] : leaves(x, path ? `${path}.${k}` : k)));
  return v === null || v === undefined || v === "" ? [] : [[path, String(v)]];
};

/** The filled call as card lines, what names a receiver first. The card has room for `MOST` lines, so it says how many it leaves out. */
function filledLines(value: unknown): string[] {
  const all = leaves(value, "").map(([path, x]) => [path.replace(/^given(\.|$)/, ""), x] as const);
  const says = ([path]: readonly [string, string]): number => (NOT_A_RECEIVER.has(path.split(".").pop() ?? "") ? 1 : 0);
  const lines = [...all].sort((a, b) => says(a) - says(b)).map(([path, x]) => `${visibleText(path || "given", 30)}: ${whole(x)}`);
  return lines.length <= MOST ? lines : [...lines.slice(0, MOST - 1), `and ${lines.length - MOST + 1} more`];
}

/** Nothing when every field is read and the call names its receivers. */
export function unnamedReceiver(input: unknown, cap: string, filled = false): { note: string; noteSigners: string[] } | undefined {
  if (filled) {
    const handed = isObj(input) ? input["handed"] : undefined;
    const note = cap === "automations.code_reach" ? "This code is given values from the run, so it asks every time." : "The run fills in part of the link, so it asks every time.";
    return { note, noteSigners: filledLines(handed === undefined ? input : handed) };
  }
  const unknown = unknownFields(input, cap);
  const first = unknown[0];
  if (first) {
    const short = (path: string): string => visibleText(path.replace(/^input\./, ""), 30);
    return {
      note: first.unread ? `Vyre can't tell everyone "${short(first.path)}" reaches, so it asks every time.` : `This step has a field Vyre doesn't know, "${short(first.path)}", so it asks every time.`,
      noteSigners: unknown.map((f) => `${short(f.path)}: ${visibleText(f.value, 60)}`).slice(0, MOST),
    };
  }
  if (targetsOf(input).length > 0) return undefined;
  return { note: "This step doesn't name who gets it, so it asks every time.", noteSigners: fields(input).slice(0, MOST) };
}
