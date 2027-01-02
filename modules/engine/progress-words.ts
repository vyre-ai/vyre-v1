// A finished answer does not keep the lines said on the way to it ("Now I\x27m checking the form."): they were for watching the work (Ivan, 2 Jan 2027). Only a short line that announces a next
// move, written before a step, goes, and only when a full answer follows the last step, so nothing a person needs is lost.
const OPENER = /^(?:now\b|next\b|first\b|then\b|let me\b|i(?:\x27|’)?(?:ll| will)\b|i(?:\x27|’)m (?:now )?\w+ing\b|(?:checking|trying|opening|running|looking|reading|searching)\b)/i;
const SHORT = 200;

const passing = (p: string): boolean =>
  p.length <= SHORT && !p.includes("\n") && !p.endsWith("?") && !/https?:\/\//.test(p) && OPENER.test(p);

/** `body` without those lines. `text` is everything the turn wrote, `cuts` the places in it where words began again after a step. */
export function dropProgress(body: string, text: string, cuts: readonly number[]): string {
  const last = cuts.at(-1);
  if (last === undefined || text.slice(last).trim().length < SHORT) return body;
  let out = body;
  let from = 0;
  for (const cut of cuts) {
    for (const p of text.slice(from, cut).split(/\n{2,}/).map((x) => x.trim()))
      if (p !== "" && passing(p)) out = out.replace(p, "");
    from = cut;
  }
  return out === body ? body : out.replace(/\n{3,}/g, "\n\n").trim();
}
