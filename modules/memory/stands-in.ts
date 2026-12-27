// Does a fact that Memory handed over stand in what an agent writes? Compares the fact's own numbers and words with the text, in any language, without a model.
// It decides whether a person is asked first, so it leans to yes where the words are close, and stays quiet for a year, a small number or a few common words.
import { stripTags } from "../../lib/html-text.ts";
import { decodeEntities } from "../../lib/mail-parse.ts";
import { STOP, stem } from "./projections.ts";

/** Words in a row that count as said over, and how many of them must carry meaning. */
const ROW = 4;
const ROW_CONTENT = 2;
/** Words everybody writes on every page. In a row of four they carry nothing: "the end of the month" is in half of all texts. */
const EVERYDAY = new Set(
  "end start begin first last next new day week month quarter year today tomorrow time date please need make sure let know look forward thank best regard question one two three way lot part number".split(" ").map(stem),
);
/** The share of a sentence's words that must stand close together, and where that share stops growing for a long sentence. */
const MOST = 0.6;
const MOST_CAP = 6;
const MIN_WINDOW = 10;
const PHONE_DIGITS = 7;

/** Scripts written without spaces between words. */
const UNSPACED = /[\p{Script=Thai}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Lao}\p{Script=Khmer}]/u;
const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

/** The zero of the digit rows people write numbers with besides 0-9: Thai, Arabic, Persian, Devanagari. */
const ZEROS = [0x0e50, 0x0660, 0x06f0, 0x0966];
const plainDigit = (d: string): string => {
  const c = d.codePointAt(0) ?? 0;
  const zero = ZEROS.find((z) => c >= z && c < z + 10);
  return zero === undefined ? d : String(c - zero);
};

/** One spelling for the same text: letters, digits, marks of emphasis and hidden characters. */
const plain = (s: string): string =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{Cf}'\u2019*`~]/gu, "")
    .replace(/[\u0e50-\u0e59\u0660-\u0669\u06f0-\u06f9\u0966-\u096f]/g, plainDigit);

interface Word {
  w: string;
  content: boolean;
}

function wordsIn(s: string): Word[] {
  const out: Word[] = [];
  const add = (raw: string): void => {
    out.push({ w: stem(raw), content: !STOP.has(raw) && (raw.length > 1 || UNSPACED.test(raw)) });
  };
  for (const [raw] of s.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
    if (!UNSPACED.test(raw)) add(raw);
    else for (const part of segmenter.segment(raw)) if (part.isWordLike) add(part.segment);
  }
  return out;
}

const TIMES: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mio: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };
const DATE = /(?<!\d)(?:\d{4}([-./])\d{1,2}\1\d{1,2}|\d{1,2}([-./])\d{1,2}\2\d{4})(?!\d)/g;
const AMOUNT =
  /([$\u20ac\u00a3\u00a5\u0e3f]\s?)?(?<![\p{L}\p{N}_]|\d[.,])(\d{1,3}(?:([., ])\d{3})(?:\3\d{3})*(?!\d)|\d+)(?:[.,](\d{1,2})(?!\d))?(?:\s?(k|thousand|mio|million|m|bn|billion|b)(?![\p{L}\p{N}]))?(\s?(?:[$\u20ac\u00a3\u00a5\u0e3f]|(?:dollar|euro|pound|baht|usd|eur|gbp|thb)s?(?!\p{L})))?/gu;
/** A currency written against its number: EUR4711. */
const CURRENCY = /(?<![\p{L}\p{N}_])(eur|usd|gbp|thb|chf|aud|cad|jpy|cny|inr|sgd|sek|nok|dkk|pln)(?=\d)/gu;
/** A whole number in a row of a table or a list, where the comma before it is not part of it. */
const LISTED = /(?<![\p{L}\p{N}_#])\d{4,}(?![\p{L}\p{N}_])/gu;
/** The start of a bank account number (IBAN), which is enough to know it by. */
const IBAN = /(?<![\p{L}\p{N}_])[a-z]{2}\d{2}(?: ?[a-z0-9]){10}/gu;
const PHONE = /(?<![\p{L}\p{N}_])\+?\(?\d(?:[ ()./-]{0,3}\d){6,17}(?![\p{L}\p{N}_])/gu;

/** The numbers that can tell a fact apart: amounts of three digits and more in one spelling, and phone numbers by their last digits. */
function numbersIn(s: string): Set<string> {
  const out = new Set<string>();
  const text = s.replace(DATE, " ; ").replace(CURRENCY, "$1 ");
  for (const [, before, whole = "", group, cents, times, after] of text.matchAll(AMOUNT)) {
    const value = Number(`${whole.replace(/[., ]/g, "")}.${cents ?? "0"}`) * (times ? (TIMES[times] ?? 1) : 1);
    const n = Math.round(value * 100) / 100;
    const year = n >= 1900 && n <= 2099 && Number.isInteger(n) && !group && !times && !cents && !before && !after;
    if (n >= 100 && !year) out.add(String(n));
    // 4.711k is read both ways: four thousand and some, or four million and some
    if (group && times) out.add(String(Math.round(Number(whole.replace(/[., ]/, ".").replace(/[, ]/g, "")) * (TIMES[times] ?? 1) * 100) / 100));
  }
  for (const [whole] of text.matchAll(LISTED)) if (!(whole.length === 4 && Number(whole) >= 1900 && Number(whole) <= 2099)) out.add(String(Number(whole)));
  for (const [iban] of text.matchAll(IBAN)) out.add(`iban:${iban.replace(/ /g, "")}`);
  for (const [phone] of text.matchAll(PHONE)) out.add(`tel:${phone.replace(/\D/g, "").slice(-PHONE_DIGITS)}`);
  return out;
}

interface View {
  numbers: Set<string>;
  /** Every word in order, with a space on both sides of each. */
  line: string;
  /** Where each word that carries meaning stands. */
  at: Map<string, number[]>;
}

function viewOf(text: string): View {
  const words = wordsIn(text);
  const at = new Map<string, number[]>();
  words.forEach(({ w, content }, i) => {
    if (!content) return;
    const seen = at.get(w);
    if (seen) seen.push(i);
    else at.set(w, [i]);
  });
  return { numbers: numbersIn(text), line: ` ${words.map((x) => x.w).join(" ")} `, at };
}

/** Some of the fact's words stand in the text one after another. A shorter fact counts as a whole. */
function inARow(fact: Word[], view: View): boolean {
  const size = Math.min(ROW, fact.length);
  const need = fact.length < ROW ? 1 : ROW_CONTENT;
  for (let i = 0; i + size <= fact.length; i++) {
    const row = fact.slice(i, i + size);
    if (row.filter((x) => x.content && !(need > 1 && EVERYDAY.has(x.w))).length >= need && view.line.includes(` ${row.map((x) => x.w).join(" ")} `)) return true;
  }
  return false;
}

/** Most of the words that carry one sentence stand close together, in any order. */
function closeBy(sentence: Word[], view: View): boolean {
  const own = [...new Set(sentence.filter((x) => x.content).map((x) => x.w))];
  if (own.length < 2) return false;
  const need = own.length === 2 ? 2 : Math.min(MOST_CAP, Math.max(3, Math.ceil(own.length * MOST)));
  const found = own.filter((w) => view.at.has(w));
  if (found.length < need) return false;
  const span = Math.max(MIN_WINDOW, sentence.length * 2);
  const hits = found.flatMap((w) => (view.at.get(w) ?? []).map((i) => ({ w, i }))).sort((a, b) => a.i - b.i);
  // how often each word stands in the stretch that ends at this hit
  const inside = new Map<string, number>();
  let different = 0;
  let from = 0;
  for (const hit of hits) {
    const had = inside.get(hit.w) ?? 0;
    inside.set(hit.w, had + 1);
    if (had === 0) different++;
    for (let old = hits[from]; old && hit.i - old.i >= span; old = hits[++from]) {
      const left = (inside.get(old.w) ?? 1) - 1;
      inside.set(old.w, left);
      if (left === 0) different--;
    }
    if (different >= need) return true;
  }
  return false;
}

/** What a link holds once it is opened: %34 is a 4. */
const unlinked = (s: string): string =>
  s.replace(/(?:%[0-9a-f]{2})+/gi, (all) => {
    try {
      return decodeURIComponent(all);
    } catch {
      return all; // standard-ok: a percent sign that is not a code stays as it is
    }
  });

/** Reads the text once, then answers for each fact whether it stands in there: one of its numbers, its words in a row, or most of one sentence close together. */
export function textIn(text: string): (fact: string) => boolean {
  // a page is read as it is written and as it is seen: a tag can stand in the middle of a number, or between two words
  const open = unlinked(text);
  const seen = new Set([text, open].flatMap((s) => (s.includes("<") ? [s, stripTags(s), stripTags(s, " ")] : [s])));
  const views = [...new Set([...seen].map((s) => plain(decodeEntities(s))))].map(viewOf);
  return (fact) => {
    const f = plain(fact);
    const words = wordsIn(f);
    const numbers = [...numbersIn(f)];
    const sentences = f.split(/[.!?;]\s+|[\u3002\uff01\uff1f\n]/).map(wordsIn);
    return views.some((v) => numbers.some((n) => v.numbers.has(n)) || inARow(words, v) || sentences.some((s) => closeBy(s, v)));
  };
}

const ID = /^[a-z]{2,6}_[A-Za-z0-9]+$/;
const asText = (base64: string): string => Buffer.from(base64, "base64").toString("utf8");
/** A file written inside a link. */
const INSIDE = /;base64,([A-Za-z0-9+/=]+)/g;

/** Everything a call would write, as one text: each text and number in its input at any depth, also what is sent as base64. Ids say nothing and are left out. */
export function wordsOf(input: unknown): string {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      if (!ID.test(v)) out.push(v, ...[...v.matchAll(INSIDE)].map(([, inside = ""]) => asText(inside)));
    } else if (typeof v === "number") out.push(String(v));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v !== null && typeof v === "object") {
      const encoded = "encoding" in v && v.encoding === "base64";
      for (const [key, x] of Object.entries(v)) walk(typeof x === "string" && (/base64$/i.test(key) || (encoded && key === "content")) ? asText(x) : x);
    }
  };
  walk(input);
  return out.join("\n");
}
