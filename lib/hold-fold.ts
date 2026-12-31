// What a person says yes to, they can read completely (lead, 23 Dec 2026). Nothing a held step carries is cut: every value is read out whole, and a long one is only folded, with the count of what is
// folded away. The card offers the yes only after it has been opened. Pure, so both chat cards and Needs you can use it.
export const FOLD_CHARS = 400;
export const FOLD_LINES = 8;
/** A press that opens only a little more is a press for nothing: up to this much past the fold, the text is shown whole. */
export const SPARE_CHARS = 200;
export const SPARE_LINES = 4;

/** Every value of a field in words: a list as its entries, a group as "name: value" lines. Nothing is left out. `none` is the word for an empty value, where emptying is itself what the step does. */
export function readable(v: unknown, none = ""): string {
  if (typeof v === "string") return v || none;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) {
    const items = v.map((x) => readable(x, none)).filter((x) => x !== "");
    return items.join(items.some((x) => x.includes("\n") || x.includes(": ")) ? "\n" : ", ") || none;
  }
  if (v === null || typeof v !== "object") return none;
  const lines = Object.entries(v)
    .map(([k, x]): [string, string] => [k, readable(x, none)])
    .filter(([, x]) => x !== "")
    .map(([k, x]) => `${k}: ${x}`);
  return lines.join("\n") || none;
}

/** The first part of a long text and how many characters stay folded; a short text is its own head, with nothing folded. */
export function fold(s: string): { head: string; hidden: number } {
  const lines = s.split("\n");
  if (s.length <= FOLD_CHARS + SPARE_CHARS && lines.length <= FOLD_LINES + SPARE_LINES) return { head: s, hidden: 0 };
  const head = lines.slice(0, FOLD_LINES).join("\n").slice(0, FOLD_CHARS);
  const shown = head.trimEnd();
  return { head: shown, hidden: s.length - shown.length };
}

/** The words of the one press that opens everything folded on a card. */
export const showAllLabel = (hidden: number): string => `Show all (${hidden.toLocaleString("en-US")} more characters)`;
