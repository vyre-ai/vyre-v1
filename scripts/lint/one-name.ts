// One name for each thing (owner, 29 Dec 2026): a button, title or label may not use a word from the `never` lists of lib/words/terms.ts.
//   Read: the words a person sees, as a whole string or tag text ("Deny", >Retry<), with a colon ("Approve: ..."), or as the start of a short label of up to three words ("Confirm restart").
//   A button tag is read whatever its length. The code word in small letters ("retry") is fine, and so is a comparison with an old word.
//   What is there today stands per file in one-name.baseline.json and only goes down; one-name.test.ts holds the whole tree to it, run.ts holds the changed files to it.
//   An exception stands on the same line, with a reason and an owner:  // standard-ok: one-name, <reason>, owner: <name>
// Out of reach: a longer sentence, a label built from parts, and "Delete" or "Cancel" used for the wrong act: a word list cannot see what a button does.
import { readFileSync } from "node:fs";
import { TERMS } from "../../lib/words/terms.ts";
import { finding, type Finding } from "./finding.ts";

export const ROOTS: readonly string[] = ["ui/src/v2", "lib", "manifests", "modules", "host/src", "apps/iphone"];
const HOME = "lib/words/terms.ts";
const TESTS = /(\.test\.|\.support\.|\/[Tt]ests\/|\/testing\/|Tests\/)/;

/** Each word that must not stand on a button, with the words to use instead. */
const NEVER: ReadonlyMap<string, readonly string[]> = (() => {
  const out = new Map<string, string[]>();
  for (const [key, t] of Object.entries(TERMS))
    for (const word of t.never) out.set(word, [...(out.get(word) ?? []), `"${t.screen}" (TERMS.${key})`]);
  return out;
})();
/** Also the name of a place, and right there: only a button that says it as an act is wrong. */
const ALSO_A_PLACE: ReadonlySet<string> = new Set(["Trash"]);

const WORDS = [...NEVER.keys()].sort((a, b) => b.length - a.length).join("|");
const ANY = new RegExp(`\\b(?:${WORDS})\\b`);
const LABEL = new RegExp(`(["'\`>])\\s*(${WORDS})(?![\\w-])([^"'\`<\\n]*)(["'\`<]?)`, "g");
const COMPARED = /(?:[=!]==?|\bcase)\s*$/;
const EXCEPTION = /standard-ok:\s*one-name\b(.*)$/;

export const appliesOneName = (file: string): boolean =>
  ROOTS.some((r) => file.startsWith(`${r}/`)) && /\.(ts|tsx|swift|html)$/.test(file) && file !== HOME && !TESTS.test(file);

const blank = (s: string): string => s.replace(/[^\n]/g, " ");
/** The source with its comments blanked, so every place keeps its line and column. */
const withoutComments = (s: string): string =>
  s.replace(/(^|[\s({[;,>])\/\*[\s\S]*?\*\//g, blank).replace(/(^|[^:"'`\\])\/\/[^\n]*/gm, (all, lead: string) => lead + blank(all.slice(lead.length)));

function isLabel(word: string, rest: string, close: string, button: boolean): boolean {
  if (ALSO_A_PLACE.has(word)) return button || /^ (?:it|this|them)\b/.test(rest);
  if (button || rest.startsWith(":")) return true;
  if (!close) return false;
  const text = rest.trim();
  return !/[.!]$/.test(text) && (text === "" || text.split(/\s+/).length <= 2);
}

/** Every wrong word in one file, also the ones the baseline still allows. */
export function checkOneName(file: string, source: string): Finding[] {
  if (!ANY.test(source)) return [];
  const src = withoutComments(source);
  const lines = source.split("\n");
  const out: Finding[] = [];
  for (const m of src.matchAll(LABEL)) {
    const [, open, word, rest, close] = m as unknown as [string, string, string, string, string];
    const before = src.slice(Math.max(0, m.index - 600), m.index + 1);
    const button = open === ">" && /<button\b[^<]*>$/.test(before);
    if (COMPARED.test(before.slice(0, -1)) || !isLabel(word, rest, close, button)) continue;
    const hit = finding("one-name", file, source, m.index + m[0].indexOf(word), `"${word}" is not a word for this. Use ${NEVER.get(word)!.join(" or ")}, or the act itself, such as "Send".`);
    const said = EXCEPTION.exec(lines[hit.line - 1]!)?.[1];
    if (said === undefined) out.push(hit);
    else if (!hasReasonAndOwner(said)) out.push({ ...hit, message: `${hit.message} An exception needs a reason and an owner: standard-ok: one-name, <reason>, owner: <name>` });
  }
  return out;
}

const OWNER = /\bowner:\s*[a-z][\w-]*/;
/** An exception says why, and who takes it out again. */
export const hasReasonAndOwner = (text: string): boolean => OWNER.test(text) && /\w{2,}/.test(text.replace(OWNER, ""));

export type Known = Readonly<Record<string, number>>;
export const BASELINE = new URL("./one-name.baseline.json", import.meta.url);
let known: Known | undefined;
export const knownToday = (): Known => (known ??= JSON.parse(readFileSync(BASELINE, "utf8")) as Known);

/** For run.ts: a file shows its wrong words once it has more of them than the baseline allows. */
export function checkNewNames(file: string, source: string, allowed: Known = knownToday()): Finding[] {
  const hits = checkOneName(file, source);
  return hits.length > (allowed[file] ?? 0) ? hits : [];
}
