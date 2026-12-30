// The fence between the part of the nightly look that reads private mail and notes and the part that searches the web. Mail is outside words, so
// whatever the reader hands on could be a hidden instruction: only a place, a date and a topic get through, each short and with nothing that can be
// an address or a number. What does not fit is refused, never repaired. The ideas that end up on Home are held to plain words for the same reason.

/** All the searcher is ever given. */
export type LookAsk = { place: string; date: string; topic: string };

/** How many searches a night may send, and how many ideas Home may show. */
export const LOOK_MOST = 3;
/** How far ahead the look goes, in days. */
export const LOOK_DAYS = 21;

const WORD = /^\p{L}[\p{L}\p{M}'’-]*,?$/u;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const LINK = /:\/\/|www\.|@|<|\]\(|\p{L}[\p{L}\p{N}-]*\.\p{L}{2,}|\d+\.\d+\.\d+\.\d+/u;

/** A few words and nothing else, or null. */
function words(v: unknown, most: number, long: number): string | null {
  if (typeof v !== "string") return null;
  const s = v.normalize("NFKC").trim();
  const parts = s.split(" ");
  if (!s || s.length > long || parts.length > most || !parts.every(p => p.length <= 20 && WORD.test(p))) return null;
  return s;
}

/** The words of a text, without case or accents, for matching names. */
const tokens = (s: string): string[] => s.normalize("NFKD").replace(/\p{M}/gu, "").normalize("NFC").toLowerCase().split(/[^\p{L}]+/u).filter(t => t.length > 0);

/** Writing without spaces between words, or with endings joined to a name: a name in it is looked for inside the text. */
const JOINED = /^[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}ー]+$/u;
const GIVEN = /^[\p{Script=Han}\p{Script=Hangul}]{3,4}$/u;
/** Small words that join the parts of a name. On their own they are no name. */
const PARTICLES = new Set(["al", "bin", "binti", "da", "de", "del", "di", "el", "la", "le", "of", "the", "van", "von", "y"]);

/** The words that are a person's name, from the names Vyre knows. A short name is a name too; an initial beside other words is not. */
export function nameWords(names: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const name of names) {
    const parts = tokens(name);
    for (const p of parts) if (parts.length === 1 || (!PARTICLES.has(p) && p.length > 1)) out.add(p);
    if (parts.length > 0 && parts.every(p => JOINED.test(p))) {
      const whole = parts.join("");
      if (whole.length > 1) out.add(whole);
      /* the given name is often written without the family name */
      if (GIVEN.test(whole)) out.add(whole.slice(1));
    }
  }
  return out;
}

/** Whether a text holds one of those names: as a word, with a plural s, or inside writing that does not set words apart. */
function named(text: string, names: ReadonlySet<string>): boolean {
  const words = tokens(text);
  if (words.some(w => names.has(w) || (w.endsWith("s") && names.has(w.slice(0, -1))))) return true;
  const run = words.join("");
  for (const n of names) if (n.length > 1 && JOINED.test(n) && run.includes(n)) return true;
  return false;
}

/** A real day from today to LOOK_DAYS ahead. `today` is the person's own day, from the kernel clock. */
function day(v: unknown, today: string): string | null {
  if (typeof v !== "string" || !DAY.test(v)) return null;
  const at = Date.parse(v + "T00:00:00Z");
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== v) return null;
  const ahead = (at - Date.parse(today + "T00:00:00Z")) / 86_400_000;
  return ahead >= 0 && ahead <= LOOK_DAYS ? v : null;
}

/** One request from the reader, checked. */
export function lookAsk(raw: unknown, today: string, names: ReadonlySet<string> = new Set()): LookAsk | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  if (Object.keys(raw).sort().join() !== "date,place,topic") return null;
  const r = raw as Record<keyof LookAsk, unknown>;
  const place = words(r.place, 5, 60);
  const date = day(r.date, today);
  const topic = words(r.topic, 4, 40);
  if (!place || !date || !topic || named(`${place} ${topic}`, names)) return null;
  return { place, date, topic };
}

/** The reader's whole answer (a JSON list) as the searches that may be sent. */
export function lookAsks(answer: string, today: string, names: ReadonlySet<string> = new Set()): LookAsk[] {
  let list: unknown;
  try {
    list = JSON.parse(answer);
  } catch {
    return []; // not the list that was asked for: nothing is searched
  }
  if (!Array.isArray(list)) return [];
  return list.map(x => lookAsk(x, today, names)).filter(a => a !== null).slice(0, LOOK_MOST);
}

/** The words a search is made of. */
export const lookQuery = (a: LookAsk): string => `${a.topic} ${a.place} ${a.date}`;

/** Seven digits or more in a row, however they are spaced, once real dates are set aside. */
const phone = (s: string): boolean => /\+?\d(?:[\s().-]{0,2}\d){6,}/.test(s.replace(/\d{4}-\d{2}-\d{2}/g, ""));

/** An idea as Home may show it: one line of plain words with no link or phone number a mail or a web page could have chosen. */
export function plainIdea(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.normalize("NFKC").trim();
  return !s || s.length > 200 || /\p{Cc}|\p{Cf}|\p{Zl}|\p{Zp}/u.test(s) || LINK.test(s) || phone(s) ? null : s;
}

export const plainIdeas = (raw: readonly unknown[]): string[] => raw.map(plainIdea).filter(s => s !== null).slice(0, LOOK_MOST);
