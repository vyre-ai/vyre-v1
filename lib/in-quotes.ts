// Words from a model, a page or a person, named inside a sentence Vyre writes. A line break, a quote mark or a bracket in them could end the quote, and what follows would read as if somebody else had said it.
// For words that keep their lines, use quote() in agent/src/transcript/rollover.ts.
import { cutHidden } from "./visible-text.ts";

/** Line breaks and other control characters, turned-around writing, quote marks and brackets. An apostrophe stays. */
const ENDS_IT = /[\p{Cc}\p{Z}\u202a-\u202e\u2066-\u2069"`\u201c-\u201f\u00ab\u00bb\u2039\u203a\uff02\p{Ps}\p{Pe}<>]+/gu;

/** The start of a text, at most `most` long, without half a picture at its end. */
export const startOf = (text: string, most: number): string =>
  text.length <= most ? text : text.slice(0, new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text).containing(most)?.index ?? most);

/** The words on one line between quote marks, at most `most` characters of them, without what a person can not see. */
export function inQuotes(text: string, most: number): string {
  const t = cutHidden(text.replace(ENDS_IT, " ")).trim();
  return `"${t.length > most ? `${startOf(t, most - 1)}…` : t}"`;
}
