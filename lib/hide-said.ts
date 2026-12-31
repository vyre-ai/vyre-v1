// "Hide confidential info from AI" (the Space switch privacy.hide_confidential): what a model is given of people's words, with the passwords written in them hidden.
// Every road to a model reads the same two things here: whether the switch is on, and what the hidden text looks like. No stored copy is rewritten.
import { HIDDEN, hideLogins } from "./letter-logins.ts";

export const HIDE_SETTING = "privacy.hide_confidential";

/** Who said a line, as a chat writes it before the words: "Maya: ", "#3 Maya: ". The password patterns read from the start of a line, so the words are read again without it. */
const SPEAKER = /^(\s*(?:#\d+\s+)?[^:=\n]{1,60}:[^\S\n]+)(.+)$/u;

// People write passwords in a chat in far more ways than a letter does, so chat has a wider rule of its own on top of the letter's: it hides too much rather than too little.
// It is kept here and not in letter-logins, which also decides what mail hides and what the Vault saves.
const WORD = String.raw`(?<![A-Za-z\[])(?:pass[ -]?words?|pass[ -]?codes?|pass[ -]?phrases?|passwd|pwd|pw|passwort|kennwort|contraseña|mot de passe|senha)(?![A-Za-z])`;
const FOREIGN = /รหัสผ่าน|парол[ьяюеи]|密码|密碼|口令/iu;
const VALUE = String.raw`("[^"\n]{1,200}"|'[^'\n]{1,200}'|“[^”\n]{1,200}”|\x60[^\x60\n]{1,200}\x60|[^\s"'“”\x60]\S*)`;
/** "the password for the CRM is X", "pwd: X", "password's X", "\"password\": \"X\"". */
const AFTER = new RegExp(
  String.raw`${WORD}["'”’\x60*_\]]{0,3}(?:[^\S\n]+[\p{L}\p{N}_'’./@-]+){0,6}?(?:[^\S\n]*(?:[:=：]|->|→|—|–)|[^\S\n]+(?:-|is|was|are|will be|ist|es|est)(?![\p{L}])|['’]s(?![\p{L}]))(?:[^\S\n]*(?:(?:still|now|actually|currently|just|set to|changed to)(?![\p{L}])|[:=：]))*[^\S\n]*${VALUE}`,
  "giu",
);
/** "here is the password X", and "CRM password X" at the end of a line. */
const HERE = new RegExp(String.raw`(?<![\p{L}])here(?:['’]s| is| are)[^.!?\n]{0,40}?${WORD}[^\S\n]+${VALUE}`, "giu");
const LAST = new RegExp(String.raw`${WORD}[^\S\n]+${VALUE}(?=[^\S\n]*[.!?]?[^\S\n]*$)`, "gimu");
/** "X is the password". */
const BEFORE = new RegExp(String.raw`${VALUE}(?=[^\S\n]+(?:is|was|=)[^\S\n]+(?:(?:the|my|our|your|their|his|her|its)[^\S\n]+)?(?:[\p{L}\p{N}_-]+[^\S\n]+){0,2}?${WORD})`, "giu");
/** In Thai, Russian or Chinese: the word after "is" or a colon. */
const FOREIGN_SAID = new RegExp(String.raw`(?:รหัสผ่าน|пароль|密码|密碼|口令)[^\S\n]*(?:คือ|เป็น|是|为|為|[:=：]|—|–|-)[^\S\n]*[:：]?[^\S\n]*${VALUE}`, "giu");
/** Words that follow "password is" in talk about a password. */
const TALK = new Set(
  "a an the not no and or to for in on of at with required wrong incorrect correct expired changed reset missing empty weak strong same saved stored set sent ok okay too very being going needed invalid valid secure new old your my our their his her its this that it here there yesterday today tonight tomorrow now again please soon later online".split(" "),
);
const ADDRESS = /^(?:https?:\/\/|www\.)|^[\w.+-]+@[\w-]+\.[\w.]+[,.;:!?]?$/iu;
/** Looks made up to be a password: letters with numbers, or with a sign no word holds. */
const made = (t: string): boolean => t.length >= 4 && !ADDRESS.test(t) && ((/\p{L}/u.test(t) && /\d/.test(t)) || /[!@#$%^&*+=~|](?=.)/.test(t));
const MARKED = "\u0000";

function widen(line: string): string {
  if (!new RegExp(WORD, "iu").test(line) && !FOREIGN.test(line)) return line;
  const spans: [number, number][] = [];
  const take = (at: number, value: string): void => {
    const bare = value.replace(/^["'“‘\x60(]+|["'”’\x60),.;:!?]+$/gu, "");
    if (bare === "" || bare.includes(MARKED) || TALK.has(bare.toLowerCase())) return;
    const from = at + value.indexOf(bare);
    spans.push([from, from + bare.length]);
  };
  for (const rule of [AFTER, HERE, LAST, BEFORE, FOREIGN_SAID]) for (const m of line.matchAll(rule)) take(m.index + m[0].length - m[1]!.length, m[1]!);
  // anything on such a line that looks made up to be a password; beside a Thai, Russian or Chinese word, any run of Latin letters and signs
  for (const m of line.matchAll(/[!-~]+/g)) if (made(m[0]) || (FOREIGN.test(line) && m[0].length >= 3 && !ADDRESS.test(m[0]))) take(m.index, m[0]);
  spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  let out = "";
  let from = 0;
  for (const [at, end] of spans) {
    if (at >= from) out += line.slice(from, at) + HIDDEN;
    from = Math.max(from, end);
  }
  return out + line.slice(from);
}
/** One text with every password hidden. Codes stay, as in mail: the Vault cannot yet type one in for the agent. */
export function hideSaid(text: string): string {
  // what is already hidden is put aside first: read again, its own word "password" would be taken for a label
  const read = hideLogins(text.split(HIDDEN).join(MARKED), { keepCodes: true })
    .split("\n")
    .map((line) => {
      const m = SPEAKER.exec(line);
      return m ? m[1]! + hideLogins(m[2]!, { keepCodes: true }) : line;
    })
    .join("\n");
  return read.split(HIDDEN).join(MARKED).split("\n").map(widen).join("\n").split(MARKED).join(HIDDEN);
}

/** Every text inside a value, hidden. A new value: what was given is not changed. */
export function hideDeep<T>(v: T): T {
  if (typeof v === "string") return hideSaid(v) as T;
  if (Array.isArray(v)) return v.map(hideDeep) as T;
  if (v && typeof v === "object" && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null))
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, hideDeep(x)])) as T;
  return v;
}

/** When the switch was turned on, or null when it is off. Only a plain "off" answers null: a switch that cannot be read counts as on, since always. */
export async function hidingSince(read: () => Promise<unknown>): Promise<number | null> {
  try {
    const out = (await read()) as { row?: { value?: unknown; floor?: unknown; changedAt?: unknown } } | undefined;
    // an owner floor of "on" holds even where nobody has set the value
    if (out?.row?.value === false && out.row.floor !== true) return null;
    return typeof out?.row?.changedAt === "number" ? out.row.changedAt : 0;
  } catch {
    return 0;
  }
}
