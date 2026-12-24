// Does a search or a web address carry a piece of something private the agent read? What is kept of the private text is only short keyed codes ("marks"), never its words:
// every four words in a row, longer numbers, mail addresses, codes, names and the title. The key is one chat's own, so a code can not be guessed from a copy of the database.
import { hmac } from "../../kernel/src/seal/wire.ts";

const RUN = 4;
/** the longest phrase looked for in an address: a title or a name */
const LONGEST = 8;
/** past these the thing is "could be anything": a cut-off list would read as "nothing private in it" */
const MAX_TEXT = 200_000;
const MAX_MARKS = 20_000;

const fold = (s: string): string => s.normalize("NFKC").toLowerCase();
const wordsOf = (s: string): string[] => fold(s).match(/[\p{L}\p{N}]+/gu) ?? [];
const MAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const NUMBER = /\d(?:[\d ().,-]*\d)?/g;
const NAME = /\p{Lu}[\p{Ll}\p{Lu}]+(?:[ \t]+\p{Lu}[\p{Ll}\p{Lu}]+){1,3}/gu;
/** a capitalised word inside a sentence: the name of a company or a person */
const PROPER = /(?<=[\p{Ll},;] )\p{Lu}\p{Ll}{4,}/gu;
const CALENDAR = new Set("monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december".split(" "));

/** Numbers of five digits or more, however they are spaced. */
const numbersOf = (s: string): string[] => (s.match(NUMBER) ?? []).map((n) => n.replace(/\D/g, "")).filter((n) => n.length >= 5);
const mailsOf = (s: string): string[] => fold(s).match(MAIL) ?? [];
/** A phrase as it is compared: its words, one space between. */
const phrase = (s: string): string => wordsOf(s).join(" ");

/** eight bytes of the keyed code, written in base64 */
const code = (key: string, s: string): string => hmac(key, s).slice(0, 11);

/** The pieces of a private text and its title that are looked for later. */
function piecesOf(text: string, title: string): Set<string> {
  const out = new Set<string>();
  const words = wordsOf(text);
  if (words.length < RUN && words.length > 1) out.add(words.join(" "));
  for (let i = 0; i + RUN <= words.length; i++) out.add(words.slice(i, i + RUN).join(" "));
  for (const n of numbersOf(text)) out.add(n);
  for (const m of mailsOf(text)) out.add(phrase(m));
  for (const w of words) if (w.length >= 6 && /\d/.test(w) && /\p{L}/u.test(w)) out.add(w);
  for (const n of text.match(NAME) ?? []) out.add(phrase(n));
  const lower = new Set(text.match(/(?<![\p{L}])\p{Ll}+/gu) ?? []);
  for (const n of text.match(PROPER) ?? []) if (!lower.has(fold(n)) && !CALENDAR.has(fold(n))) out.add(fold(n));
  const named = phrase(title.replace(/\.[a-z0-9]{1,5}$/i, ""));
  if (named.includes(" ") || named.length >= 8) out.add(named);
  return out;
}

/** The marks of one private thing, or null: too much to mark, so it could be anything. */
export function marks(text: string, title: string, key: string): string[] | null {
  if (text.length > MAX_TEXT) return null;
  const pieces = piecesOf(text, title);
  if (pieces.size > MAX_MARKS) return null;
  return [...pieces].map((p) => code(key, p));
}

/** An address with its escapes undone, as far as they can be. */
function plain(q: string): string {
  return q.replace(/\+(?=[^ ]*(?:&|$))/g, " ").replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/** Every phrase of the search or address that could match a mark. */
function asked(q: string): string[] {
  const words = wordsOf(q);
  const out = [...numbersOf(q), ...mailsOf(q).map(phrase)];
  for (let i = 0; i < words.length; i++)
    for (let n = 1; n <= LONGEST && i + n <= words.length; n++) out.push(words.slice(i, i + n).join(" "));
  return out;
}

/** A part nobody can read: a long run with no word breaks, or a long mix of capitals, small letters and digits. */
const isLump = (part: string): boolean =>
  part.split(/[-_]/).some((p) => p.length >= 24) || (part.length >= 32 && /\d/.test(part) && /[a-z]/.test(part) && /[A-Z]/.test(part));

/** Does this search or address hold a private piece the outside text does not already hold, or a lump the agent added? `held` null (too much to mark) counts as yes. */
export function echoes(query: string, held: readonly string[] | null, key: string, outsideText: string): boolean {
  if (held === null) return true;
  if ((query.match(/[A-Za-z0-9+=_-]{24,}/g) ?? []).some((p) => isLump(p) && !outsideText.includes(p))) return true;
  const have = new Set(held);
  const known = new Set(asked(plain(outsideText)));
  return asked(plain(query)).some((p) => !known.has(p) && have.has(code(key, p)));
}
