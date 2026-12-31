// tool_search: rank the tools a turn may use against what was asked, in a person's words. Whole words only (letters inside a word once let "a" and "the" decide the order), the little words dropped, a word
// that few tools carry worth more than one that hundreds do, and each tool's own search words (search-words.ts) counted like its name. Nothing here is shown to a model, so it costs no tokens.
import { SEARCH_WORDS } from "./search-words.ts";
import type { ToolDef } from "./types.ts";

const SMALL = new Set(
  ("a all an and any are am as at be been but by can could did do does for from had has have he her him his how i if in into is it its just me my no not of on one or our out over please she so " +
    "than that the their them then there these they this those to too up us was we were what when where which who whom why will with would you your need want some something").split(" "),
);

/** One word in the form it is compared in: "meetings", "meeting" and "meet" are one, and so are "stopped" and "stop". Rough on purpose; both sides pass through it. */
export function stem(w: string): string {
  // "settings" is a thing, not the act of setting: cut to "set" it would match every tool that sets something
  if (w === "settings" || w === "setting") return "setting";
  let s = w;
  if (s.length > 4 && s.endsWith("ies")) s = `${s.slice(0, -3)}y`;
  else if (s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
  if (s.length > 5 && s.endsWith("ing")) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith("ed")) s = s.slice(0, -2);
  if (s.length > 3 && s.at(-1) === s.at(-2) && !/[lsz]$/.test(s)) s = s.slice(0, -1);
  return s.length > 3 && s.endsWith("e") ? s.slice(0, -1) : s;
}

export const words = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !SMALL.has(w))
    .map(stem);

interface Known {
  summary: string;
  strong: Set<string>;
  weak: Set<string>;
}
const known = new WeakMap<ToolDef, Known>();
function of(t: ToolDef): Known {
  const had = known.get(t);
  if (had && had.summary === t.summary) return had;
  const k = {
    summary: t.summary,
    strong: new Set(words(`${t.name} ${SEARCH_WORDS[t.name] ?? ""}`)),
    weak: new Set(words(`${t.toolset} ${t.summary}`)),
  };
  known.set(t, k);
  return k;
}

export function searchTools(searchable: readonly ToolDef[], query: string, limit = 8): ToolDef[] {
  const asked = [...new Set(words(query))];
  if (asked.length === 0) return [];
  const all = searchable.map((t) => ({ t, k: of(t) }));
  const worth = asked.map((w) => {
    const n = all.reduce((c, { k }) => c + (k.strong.has(w) || k.weak.has(w) ? 1 : 0), 0);
    return Math.log(1 + all.length / (1 + n));
  });
  // a tool named outright comes first, whatever else the words say
  const named = new Set(query.toLowerCase().split(/[^a-z0-9_]+/));
  const scored: Array<{ t: ToolDef; s: number }> = [];
  for (const { t, k } of all) {
    let s = named.has(t.name) ? 1000 : 0;
    asked.forEach((w, i) => {
      s += (worth[i] as number) * (k.strong.has(w) ? 3 : k.weak.has(w) ? 1 : 0);
    });
    if (s > 0) scored.push({ t, s });
  }
  // of two that answer as well, the plainer one: fewer words in its name (forms_create before forms_link_create)
  scored.sort((a, b) => b.s - a.s || a.t.name.split("_").length - b.t.name.split("_").length || a.t.name.localeCompare(b.t.name));
  return scored.slice(0, limit).map((x) => x.t);
}
