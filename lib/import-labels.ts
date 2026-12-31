// Finds the value behind a label such as "password", "API key" or STRIPE_KEY, in the ways people write one down: bold, in a table, under a heading, in a command, in a sentence.
// It only cuts what looks like a value, so words about a password stay readable. Every line is walked once: each pattern has a fixed longest length.
export const REDACTED = "[REDACTED]";

/** Words that follow "password is" or "password:" in ordinary talk about one. */
export const TALK =
  "wrong|not|required|missing|incorrect|invalid|expired|empty|too|in|the|a|an|no|now|still|reset|changed|correct|never|always|only|stored|kept|saved|set|checked|hashed|encrypted|shared|sent|asked|needed|optional|rotated|at|on|from|for|to|and|or|if|when|with|of|by|as|see|ask|use|get|do|must|should|may|can|string|text|varchar|number|boolean|true|false|null|none|yes|your|my|our|his|her|their|this|that|what|same|different|something|weak|strong|known|unknown|hidden|visible";
const IS_TALK = new RegExp(`^(?:${TALK})$`, "i");

/** A password is cut whatever it looks like, as long as it is no ordinary talk. The other labels also name ordinary things, so their value has to look like a key. */
const SURE = /^(?:password|passwd|passcode|passphrase|pin)$/i;
const LOGIN = /^(?:log ?in|credentials?)$/i;
const WORDS =
  "(?<![A-Za-z])(?:password|passwd|passcode|passphrase|pass|pwd|pw|pin|(?:api|access|secret|private|signing|encryption|auth|service|license|admin|master|deploy)[ _-]?key|session[ _-]?cookie|(?<=[A-Za-z0-9][_-])cookie|(?:access|refresh|auth|api|bearer|bot)[ _-]?token|client[ _-]?secret|secret|token|(?<=[A-Za-z0-9][_-])key|passwords|(?:api|access)[ _-]?keys|tokens|log ?in|credentials?)(?![A-Za-z0-9])";
const LABEL = new RegExp(WORDS, "gi");
const LABEL_LAST = new RegExp(`${WORDS}$`, "i");

const MARK = "[*_`\"'“”]{0,4}";
const S = "[ \\t]{0,8}";
const after = (p: string): RegExp => new RegExp(p, "iy");
/** "**Password:** x", "API key for staging = x", "Password (staging): x", "the password is: x" */
const SET = after(`${MARK}(?:[ \\t](?:for|of|to)[ \\t][^:=|,.\\n]{1,40}|[ \\t][([][^()[\\]|\\n]{1,40}[)\\]]${MARK})?${S}(?:(?:is|are)${S})?(?:=>|:=|[:=]|->|→)(?!//)\\*{0,3}${S}(${MARK})`);
/** "the token is x" */
const IS = after(`${MARK}[ \\t]{1,8}is[ \\t]{1,8}(?:now[ \\t]{1,8})?(${MARK})`);
/** "set CRON_SECRET to x" */
const TO = after(`${MARK}[ \\t]{1,8}to[ \\t]{1,8}(${MARK})`);
/** "password - x", "| password | x |", "with password x" */
const LOOSE = after(`${MARK}(?:[ \\t]{1,8}[-–—][ \\t]{1,8}|${S}\\|${S}|[ \\t]{1,8})(${MARK})`);
/** "Login: name / x" */
const PAIR = after(`${MARK}${S}[:=]\\*{0,3}${S}${MARK}[^\\s/:]{1,80}(?:[ \\t]{1,8}/[ \\t]{1,8}|:)(${MARK})`);

const PLACEHOLDER = /^[<$({%[]/;
const PATH = /^(?:\/|~|\.{1,2}\/)|:\/\//;
const LONGEST = 1000;
/** A | ends a table cell. Behind ":" or "is" it belongs to the value, unless a space follows it. */
const CELL = new RegExp(`[^\\s|,;}]{1,${LONGEST}}`, "y");
const WORD = new RegExp(`(?:[^\\s|,;}]|\\|(?=[^\\s|])){1,${LONGEST}}`, "y");

/** Letters and digits mixed, a capital in the middle, or one very long run. Paths, versions, file names, placeholders and code are none. */
function looksSecret(word: string, least: number): boolean {
  if (word.length < least || PLACEHOLDER.test(word) || PATH.test(word)) return false;
  if (/^-|^v?\d+(?:\.\d+){1,5}$|\(|\.[a-z]{1,4}$|process\.env|environ/.test(word)) return false;
  if (/\d/.test(word) && /[A-Za-z]/.test(word)) return true;
  if (word.length >= 8 && (/[a-z][A-Z]/.test(word) || (/[!@#$%^&*]/.test(word) && /[A-Za-z]/.test(word)))) return true;
  return word.length >= 24 && /^[\w+/=-]+$/.test(word);
}

interface Value {
  to: number;
  from: number;
  words: string;
}

/** The word at `from`, or everything up to the closing quote or backtick when it opened with one. */
function valueAt(line: string, from: number, marks: string, form = WORD): Value | undefined {
  const quote = marks.at(-1) ?? "";
  if (/[`"'“]/.test(quote)) {
    const rest = line.slice(from, from + 200);
    const close = quote === "“" ? "”" : quote;
    let end = rest.indexOf(close);
    while (end >= 0 && /[A-Za-z0-9]/.test(rest[end + 1] ?? "")) end = rest.indexOf(close, end + 1); // a quote inside the value
    if (end > 0) return { from, to: from + end, words: rest.slice(0, end) };
  }
  form.lastIndex = from;
  let to = from + (form.exec(line)?.[0].length ?? 0);
  const tail = /[*_`"'”.:?)\]]{1,8}$/.exec(line.slice(Math.max(from, to - 8), to));
  if (tail) to -= tail[0].length;
  return to > from ? { from, to, words: line.slice(from, to) } : undefined;
}

/** "Password: blue Tulip9River": the value goes on to the first of the next words that looks like one. */
function wider(line: string, v: Value): Value {
  let to = v.to;
  for (let n = 0; n < 3 && line[to] === " "; n++) {
    const next = valueAt(line, to + 1, "");
    if (!next) break;
    if (looksSecret(next.words, 6)) return { ...v, to: next.to };
    to = next.to;
  }
  return v;
}

function behind(line: string, label: string, start: number, end: number): Value | undefined {
  let quoted = false;
  const read = (form: RegExp): Value | undefined => {
    form.lastIndex = end;
    const m = form.exec(line);
    quoted = /[`"'“]$/.test(m?.[1] ?? "");
    return m ? valueAt(line, form.lastIndex, m[1] ?? "", form === LOOSE ? CELL : WORD) : undefined;
  };
  const like = (v: Value | undefined, least: number): Value | undefined => (v && looksSecret(v.words, least) ? v : undefined);
  if (LOGIN.test(label)) return like(read(PAIR), 6);
  const said = (v: Value): boolean => SURE.test(label) && !IS_TALK.test(v.words) && !PLACEHOLDER.test(v.words);
  const set = read(SET);
  if (set) {
    if (said(set)) return wider(line, set);
    const setting = ((line[end] === "=" && label === label.toUpperCase()) || (quoted && !/\s/.test(set.words) && !IS_TALK.test(set.words))) && !PLACEHOLDER.test(set.words) && !PATH.test(set.words);
    return setting ? set : like(set, 6);
  }
  const is = read(IS);
  if (is) return said(is) ? is : like(is, 6);
  const to = like(read(TO), 8);
  if (to) return to;
  const loose = read(LOOSE);
  if (!loose) return undefined;
  const flag = /(?:^|[\s`"'])--(?:[a-z0-9]{1,20}-){0,3}$/i.test(line.slice(Math.max(0, start - 70), start));
  if (flag && !/^-/.test(loose.words) && !PLACEHOLDER.test(loose.words) && !PATH.test(loose.words)) return loose;
  if (/^(?:pin|passcode)$/i.test(label) && /^\d{4,8}$/.test(loose.words)) return loose;
  return /^(?:key|pass|pw|pwd)$/i.test(label) ? undefined : like(loose, 8);
}

/** Cuts the value behind each label on one line. Addresses are left to the rules that know them. */
function cutLine(line: string): string {
  const links = [...line.matchAll(/\b[a-z][a-z0-9+.-]{0,30}:\/\/\S+/gi)].map((m) => [m.index, m.index + m[0].length] as const);
  let out = "";
  let from = 0;
  let link = 0;
  for (const m of line.matchAll(LABEL)) {
    while (link < links.length && links[link]![1] <= m.index) link++;
    if (m.index < from || (link < links.length && links[link]![0] <= m.index)) continue;
    const v = behind(line, m[0], m.index, m.index + m[0].length);
    if (!v) continue;
    out += line.slice(from, v.from) + REDACTED;
    from = v.to;
    if (v.words.length >= LONGEST - 8) while (from < line.length && !/[\s|,;}]/.test(line[from]!)) from++;
  }
  return out + line.slice(from);
}

/** A cell or a line without its list, heading, bold and quote marks. */
const bare = (s: string): string => s.trim().replace(/^[\s>#*_`"'+-]{1,20}/, "").replace(/[\s*_`"':]{1,12}$/, "");
/** The label a heading, a line or a cell ends with, when the value can stand under it. */
function labelOf(s: string): string | undefined {
  const m = s.length <= 80 ? LABEL_LAST.exec(bare(s)) : null;
  return m && !LOGIN.test(m[0]) ? m[0] : undefined;
}
function isValue(label: string, word: string, plain: boolean): boolean {
  if (word === "" || word.length > LONGEST || /\s/.test(word)) return false;
  return looksSecret(word, 6) || (plain && SURE.test(label) && word.length > 3 && !PLACEHOLDER.test(word) && !/^[-:]+$/.test(word) && !IS_TALK.test(word));
}

export function cutLabelled(text: string): string {
  const lines = text.split("\n");
  let columns = new Map<number, string>();
  let above: string | undefined; // the label on the line before, still without its value
  return lines
    .map((raw, i) => {
      if (raw.trim() === "") return raw;
      let line = raw;
      if (!line.includes("|")) columns = new Map();
      else if (/^[\s|:-]{0,1000}-[\s|:-]{0,1000}$/.test(lines[i + 1] ?? "")) {
        columns = new Map();
        line.split("|").forEach((c, n) => {
          const label = labelOf(c);
          if (label) columns.set(n, label);
        });
        return line;
      } else if (columns.size > 0)
        line = line
          .split("|")
          .map((c, n) => {
            const label = columns.get(n);
            return label && isValue(label, bare(c), true) ? c.replace(bare(c), () => REDACTED) : c;
          })
          .join("|");
      if (above && /^\s*(?:```|~~~)/.test(line)) return line; // the value stands in a code block
      const over = above;
      above = undefined;
      const label = labelOf(line);
      if (label && (/^\s*#/.test(line) || /[:*]\s*$/.test(line))) above = label;
      else if (over && isValue(over, bare(line), !/^\s*[-*+] /.test(line))) return line.replace(bare(line), () => REDACTED);
      return cutLine(line);
    })
    .join("\n");
}
