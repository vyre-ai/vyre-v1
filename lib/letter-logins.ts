// The logins written in a letter. Saving one into the Vault and hiding them from an agent both read this file, so what can be saved is always also hidden.
// Saving takes only what is `sure`: the site, the user name and the password, each on a line with its own label, in this order. Hiding takes everything that may be a password: too much rather than too little.
import { hostOfUrl } from "./key-target.ts";

export const HIDDEN = "[password hidden]";

export interface LetterLogin {
  /** The host of the site the letter names for it; null when it names none, or more than one. */
  site: string | null;
  user: string | null;
  password: string;
  /** Where the password begins and ends is plain. */
  clear: boolean;
  /** Site, user name and password each stand on a line of their own, and no other password may be meant. */
  sure: boolean;
}

interface Span {
  at: number;
  end: number;
  value: string;
  clear: boolean;
}

const GAP = String.raw`[^\S\n]{0,8}`;
const MARK = String.raw`[*_]{0,3}`;
const LONG = String.raw`pass[ -]?word|pass[ -]?code|pass[ -]?phrase|passwd|passwort|kennwort|contraseña|mot de passe|senha`;
const SHORT = String.raw`pass|pwd|pw`;
const USER = String.raw`user[ -]?name|user[ -]?id|user|log[ -]?in|e-?mail(?: address)?|account`;
const START = String.raw`(?<![\p{L}\p{N}])`;
const NOTE = String.raw`(?:\([^()\n]{0,40}\)${GAP})?`;

const COLON = new RegExp(`${START}(?:${LONG}|${SHORT})${MARK}${GAP}${NOTE}(?:[:=]|->|→)${MARK}${GAP}`, "giu");
const SAID = new RegExp(`${START}(?:${LONG})${GAP}(?:is|was|ist|es|est|–|-)[^\\S\\n]{1,8}`, "giu");
const ALONE = new RegExp(`(?<=^[>\\s*_-]{0,12})(?:${LONG}|${SHORT})[*_]{0,3}[^\\S\\n]{1,8}(?=\\S+[^\\S\\n]{0,8}$)`, "gimu");
const HEADING = new RegExp(`(?<=^[>\\s*_-]{0,12})(?:${LONG})[*_]{0,3}[^\\S\\n]{0,8}$`, "gimu");
const PAIR = /(?<![\w.+-])[\w.+-]{1,100}@[\w-]{1,60}(?:\.[\w-]{1,60}){1,6}[^\S\n]{0,8}[/|][^\S\n]{0,8}(?=\S)/gu;
const IN_ADDRESS = /(?<=:\/\/[^\s/:@]{1,100}:)[^\s/@]{1,200}(?=@)/gu;
const USER_LABEL = new RegExp(`${START}(?:${USER})${MARK}${GAP}${NOTE}[:=]${MARK}${GAP}`, "giu");
/** The next thing with a name of its own ends a value written on the same line. */
const NEXT = new RegExp(String.raw`\s(?=(?:${LONG}|${SHORT}|${USER}|site|website|url|link)${MARK}${GAP}[:=]|https?://)`, "iu");
/** "Your password is about to expire": a sentence about a password, not one that gives it. */
const TALK =
  /^(?:about|above|an?|already|at|attached|being|below|case|changed|correct|due|expired|expiring|for|going|in|incorrect|invalid|missing|needed|no|not|now|ok|okay|on|only|out|required|reset|secure|sent|set|still|the|too|valid|weak|wrong|your)(?![\p{L}\p{N}])/iu;
const SITE = /(?<![\w@.+-])(?:https?:\/\/[^\s<>"')\]]{1,2000}|(?:[a-z0-9-]{1,63}\.){1,6}[a-z]{2,24}(?![\w@-])(?:\/[^\s<>"')\]]{0,2000})?)/giu;
const MAX = 400;

const lineEnd = (text: string, from: number): number => {
  const n = text.indexOf("\n", from);
  return n < 0 ? text.length : n;
};
const isHidden = (value: string): boolean => value.startsWith(HIDDEN);

/** What stands after a label: the rest of its line up to the next label, or the next written line when its own is empty. */
function after(text: string, from: number): Span | null {
  let at = from;
  let end = lineEnd(text, at);
  for (let empty = 0; /^[>\s*_]*$/u.test(text.slice(at, Math.min(end, at + MAX))) && end < text.length && empty < 3; empty++) {
    at = end + 1;
    end = lineEnd(text, at);
  }
  at += /^[>\s]*/u.exec(text.slice(at, Math.min(end, at + MAX)))![0].length;
  const line = text.slice(at, Math.min(end, at + MAX));
  const value = line.slice(0, NEXT.exec(` ${line}`)?.index ?? line.length).trimEnd();
  if (value === "" || isHidden(value)) return null;
  return { at, end: at + value.length, value, clear: /^[^\s\p{C}]{4,200}$/u.test(value) && !/^["'“‘`*_<([]|["'”’`*_>)\].,;]$/u.test(value) };
}

function token(text: string, from: number): Span | null {
  const rest = text.slice(from, Math.min(lineEnd(text, from), from + MAX));
  const value = (/^(["'“‘`])[^"'”’`]{1,200}["'”’`]/u.exec(rest) ?? /^\S+/u.exec(rest))?.[0];
  return value === undefined || isHidden(value) ? null : { at: from, end: from + value.length, value, clear: false };
}

function passwordSpans(text: string): Span[] {
  const all: Span[] = [];
  const add = (s: Span | null): void => {
    if (s) all.push(s);
  };
  for (const m of text.matchAll(COLON)) add(after(text, m.index + m[0].length));
  for (const m of text.matchAll(HEADING)) {
    const s = after(text, m.index + m[0].length);
    if (s && /^\S+$/u.test(s.value) && /[\d\p{P}\p{S}]/u.test(s.value)) add({ ...s, clear: false });
  }
  for (const m of text.matchAll(SAID)) {
    const s = token(text, m.index + m[0].length);
    if (s && !TALK.test(s.value)) add(s);
  }
  for (const m of text.matchAll(ALONE)) {
    const s = token(text, m.index + m[0].length);
    if (s && /[\d\p{P}\p{S}]/u.test(s.value) && !/^[:=]/.test(s.value)) add(s);
  }
  for (const m of text.matchAll(PAIR)) {
    const s = token(text, m.index + m[0].length);
    if (s && !/^[\w.+-]+@/.test(s.value)) add(s);
  }
  for (const m of text.matchAll(IN_ADDRESS)) add({ at: m.index, end: m.index + m[0].length, value: m[0], clear: false });
  all.sort((a, b) => a.at - b.at || b.end - a.end);
  const out: Span[] = [];
  for (const s of all) {
    const last = out.at(-1);
    if (!last || s.at >= last.end) out.push(s);
    else if (s.end > last.end) out[out.length - 1] = { at: last.at, end: s.end, value: text.slice(last.at, s.end), clear: false };
  }
  return out;
}

/** Every text in the letter that may be a password. */
export const passwordsIn = (text: string): string[] => [...new Set(passwordSpans(text).map((s) => s.value))];

const DIGITS = /^(?:\d{4,8}|\d{3}[ -]\d{3})[.!]?$/u;
/** The words right before the value: its own label, or the label on the line above. Only a label that itself says code counts. */
const CODE_LABEL = /(?<![\p{L}])(?:pass[ -]?code|one[ -]?time (?:pass[ -]?(?:word|code)|code|pin)|verification (?:code|pass[ -]?code)|security code|(?:sign|log)[ -]?in code)[*_]{0,3}[^\S\n]{0,8}(?:is|[:=]|->|→|-|–)?[*_]{0,3}[>\s*_]{0,12}$/iu;
/** A short number its own label calls a passcode or a one-time password: a mailed code, not a password somebody keeps. */
const isMailedCode = (text: string, s: Span): boolean => DIGITS.test(s.value) && CODE_LABEL.test(text.slice(Math.max(0, s.at - 80), s.at));

// A PIN, the code of a door or a safe, and a "pass" for something are hidden too. They are not in passwordSpans: that also decides what the Vault saves as a login.
const PIN_WORD = String.raw`(?<![\p{L}\p{N}])(?:pin(?:[ _-]?(?:code|number|no\.))?|(?:door|gate|alarm|safe|entry|lock|keypad|building)[ -]?(?:code|combination|combo)|(?:code|combination|combo)[^\S\n]+(?:for|to|of)(?:[^\S\n]+[\p{L}'’-]+){0,3}?[^\S\n]+(?:door|gate|alarm|safe|lock|keypad|building|garage))(?![\p{L}])`;
const JOINS = String.raw`(?:[^\S\n]{0,8}(?:[:=]|->|→|—|–)|[^\S\n]+(?:-|is|was|are|will be|to)(?![\p{L}]))`;
const PIN = new RegExp(String.raw`${PIN_WORD}["'”’*_\]]{0,3}(?:(?:[^\S\n]+[\p{L}'’-]+){0,6}?${JOINS}(?:[^\S\n]+(?:still|now|actually|currently|just|set to|changed to)(?![\p{L}]))*)?[^\S\n]{0,8}["'“‘*_]{0,3}(\d{3,12}#?)(?![\p{L}\p{N}]|[.,:/-]\d)`, "giu");
const PIN_BEFORE = new RegExp(String.raw`(?<![\p{L}\p{N}.,:/-])(\d{3,12}#?)(?=[^\S\n]+(?:is|was)[^\S\n]+(?:(?:the|my|our|your|their)[^\S\n]+)?(?:[\p{L}-]+[^\S\n]+){0,2}?${PIN_WORD})`, "giu");
/** The value alone on the line under its label. A line with other words, as an order number has, is not it. */
const PIN_UNDER = new RegExp(String.raw`${PIN_WORD}["'”’*_\]]{0,3}(?:(?:[^\S\n]+[\p{L}'’-]+){0,4}?(?:[^\S\n]*[:=]|[^\S\n]+is(?![\p{L}])))?[*_]{0,3}[^\S\n]*\n(?:[^\S\n]*\n){0,2}(?:[^\S\n]|[>*_"'“‘]){0,8}(\d{3,12}#?)(?=[*_"'”’.!]{0,3}[^\S\n]*(?:\n|$))`, "giu");
const VALUE = String.raw`["'“‘]?([^\s"'“”]{3,200})`;
const NET = String.raw`(?:wi-?fi|network|router|hotspot)`;
/** "the wifi pass is sunflower": the pass of a network, whatever the word. */
const NET_PASS = new RegExp(String.raw`(?<![\p{L}])(?:${NET}[^\S\n]+pass|pass[^\S\n]+(?:for|to)(?:[^\S\n]+[\p{L}'’-]+){0,3}?[^\S\n]+${NET})${JOINS}[^\S\n]{0,8}${VALUE}`, "giu");
/** "the pass for the printer is X": a museum has passes too, so only a word that looks made up to be a password. */
const PASS_FOR = new RegExp(String.raw`(?<![\p{L}])pass[^\S\n]+(?:for|to)(?:[^\S\n]+[\p{L}\p{N}'’_.-]+){1,4}?${JOINS}[^\S\n]{0,8}${VALUE}`, "giu");
/** "the wifi password for the studio is X": what it is for stands between the label and the value. */
const LONG_FOR = new RegExp(String.raw`(?<![\p{L}])(?:${LONG})[*_]{0,3}[^\S\n]+(?:for|to|of|on)(?:[^\S\n]+[\p{L}\p{N}'’_-]+(?:\.[\p{L}\p{N}]+)*){1,6}?(?:[^\S\n]{0,8}(?:[:=]|->|→|—|–)|[^\S\n]+(?:is|was|are|will be)(?![\p{L}]))(?:[^\S\n]+(?:still|now|actually|currently|just|set to|changed to)(?![\p{L}]))*[^\S\n]{0,8}${VALUE}`, "giu");
/** "the password is now X". */
const LONG_NOW = new RegExp(String.raw`(?<![\p{L}])(?:${LONG})[^\S\n]+(?:is|was)(?:[^\S\n]+(?:still|now|actually|currently|just|set to|changed to)(?![\p{L}]))+[^\S\n]{0,8}${VALUE}`, "giu");
/** What stands there is not talk, a link or what an earlier pass left; six digits after "passcode" are a mailed code, which `passwordSpans` judges. */
const saidValue = (v: string, said: string): boolean =>
  !TALK.test(v) && !/^(?:https?:|\[password)/iu.test(v) && !(/^\d+$/u.test(v) && /^(?:pass[ -]?code|one[ -]?time)/iu.test(said));
const MADE = /^(?=.*\p{L})(?=.*[\p{N}!@#$%^&*+=~|]).{4,}$/u;

function spokenSpans(text: string): Span[] {
  const rules: [RegExp, (value: string, said: string) => boolean][] = [
    [PIN, () => true],
    [PIN_BEFORE, () => true],
    [PIN_UNDER, () => true],
    [NET_PASS, (v) => !TALK.test(v)],
    [PASS_FOR, (v) => MADE.test(v)],
    [LONG_FOR, saidValue],
    [LONG_NOW, saidValue],
  ];
  const out: Span[] = [];
  for (const [rule, ok] of rules) {
    for (const m of text.matchAll(rule)) {
      const at = m.index + m[0].length - m[1]!.length;
      const value = m[1]!.replace(/["'”’),.;:!?]+$/u, "");
      if (value !== "" && !isHidden(value) && ok(value, m[0])) out.push({ at, end: at + value.length, value, clear: false });
    }
  }
  return out;
}

/** The letter as an agent may read it. `keepCodes` leaves mailed codes readable: an agent signs in with them until the Vault can fill them. */
export function hideLogins(text: string, { keepCodes = false } = {}): string {
  let out = "";
  let from = 0;
  for (const s of [...passwordSpans(text), ...spokenSpans(text)].sort((a, b) => a.at - b.at || b.end - a.end)) {
    // found by two rules: hidden once, to the end of the longer
    if (s.at < from) {
      from = Math.max(from, s.end);
      continue;
    }
    if (keepCodes && isMailedCode(text, s)) continue;
    out += text.slice(from, s.at) + HIDDEN;
    from = s.end;
  }
  return from === 0 ? text : out + text.slice(from);
}

/** The hosts a text names; an empty name for an address that is no host. */
export function sitesIn(text: string): string[] {
  const hosts = new Set<string>();
  for (const m of text.matchAll(SITE)) {
    const host = hostOfUrl(/^https?:/i.test(m[0]) ? m[0] : `https://${m[0]}`);
    hosts.add(host !== null && /^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(host) ? host : "");
  }
  return [...hosts];
}

/** Where the lines around `at` begin: the last empty line before it, or `floor`. */
function blockStart(text: string, at: number, floor: number): number {
  let start = floor;
  for (const m of text.slice(floor, at).matchAll(/\n[>\t ]*(?=\n)/gu)) start = floor + m.index + m[0].length;
  return start;
}

const EDGE = String.raw`^[\s*_•-]{0,12}`;
const LINE = String.raw`[*_]{0,3}[^\S\n]{0,8}[:=][*_]{0,3}[^\S\n]{0,8}(\S{1,2000})$`;
const SITE_LINE = new RegExp(`${EDGE}([\\p{L}\\p{N}-]{2,30}|web site|log-?in page)${LINE}`, "iu");
const USER_LINE = new RegExp(`${EDGE}(?:${USER})${LINE}`, "iu");
const PASSWORD_LINE = new RegExp(`${EDGE}(?:${LONG}|${SHORT})${LINE}`, "iu");
const SITE_WORD = /^(?:site|web ?site|url|link|log-?in page)$/iu;
const FILE = /\.(?:7z|csv|docx?|gif|html?|jpe?g|json|key|md|mov|mp[34]|numbers|pages|pdf|png|pptx?|rtf|txt|xlsx?|xml|zip)$/iu;
/** "sent-separately", "unchanged", "same-as-2024": words where a value should be. */
const STAND_IN = /^(?:above|as|ask|below|call|changed|email|n\/a|none|null|on|same|see|sent|tbd|text|to|todo|unchanged|unknown|user|username|your|yours)(?![\p{L}\p{N}])/iu;
/** A line above the site that takes the login back, or calls it an old one. */
const TAKES_BACK = /(?<![\p{L}\p{N}])(?:before|don'?t|don’t|expired|former|invalid|never|no|not|old|older|outdated|previous|until|was|were|wrong)(?![\p{L}\p{N}])/iu;

/** Said right above or right under a login, these take it back. A short list on purpose (lead, 28 Dec): a card too many is worse than an old password saved for its own site. "Tell me if it does not work" takes nothing back. */
const CHANGED =
  /(?<![\p{L}\p{N}])(?<!(?<![\p{L}\p{N}])if\s[^.!?:;,\n]{0,80})(?:(?<!be\s{1,8})(?:changed|replaced|expired|closed)|no\s{1,8}longer|old\s{1,8}(?:one|ones|password|login|logins)|(?:not|don['’]?t|doesn['’]?t)\s{1,8}(?:work|use|save|valid))(?![\p{L}\p{N}])/iu;
const BESIDE = 200;
/** Something that looks like a password and stands under no label: maybe the new one. */
const looksSecret = (word: string): boolean =>
  word.length >= 8 && !/[@/]/.test(word) && /\p{Ll}/u.test(word) && /\p{N}/u.test(word) && /[^\p{L}\p{N}]/u.test(word) && !FILE.test(word) && sitesIn(word).length === 0;

/** The nearest paragraph on each side of the lines of a login, without the passwords the letter gives. */
function takenBack(text: string, spans: readonly Span[], i: number): boolean {
  const p = spans[i]!;
  const start = blockStart(text, p.at, spans[i - 1]?.end ?? 0);
  const above = text.slice(Math.max(spans[i - 1]?.end ?? 0, start - BESIDE), start).trimEnd().split(/\n[>\t ]*\n/u).at(-1)!;
  const below = text.slice(p.end, Math.min(spans[i + 1]?.at ?? text.length, p.end + BESIDE)).trimStart().split(/\n[>\t ]*\n/u)[0]!;
  // the lines of the next login are its own
  return [above, below].some((near) => {
    const said = near.split("\n").filter((l) => !SITE_LINE.test(l.trim()) && !USER_LINE.test(l.trim())).join("\n");
    return CHANGED.test(said) || said.split(/\s+/).some((w) => looksSecret(w.replace(/^[^\p{L}\p{N}]+|[.,;:!?)"'”’*_]+$/gu, "")));
  });
}

/** The login around a password when it stands in lines of its own: the site, right under it the user name, right under that the password, and then an empty line or the end. At most one line of heading above. */
function plainLogin(text: string, p: Span): { site: string; user: string } | null {
  const from = blockStart(text, p.at, 0);
  const rest = /\n[>\t ]*(?=\n)/u.exec(text.slice(p.end));
  const lines = text.slice(from, rest ? p.end + rest.index : text.length).trim().split("\n").map((l) => l.trim());
  if (lines.length < 3 || lines.length > 4) return null;
  const [siteLine, userLine, passwordLine] = lines.slice(-3).map((l, i) => [SITE_LINE, USER_LINE, PASSWORD_LINE][i]!.exec(l));
  if (!siteLine || !userLine || !passwordLine || passwordLine[1] !== p.value) return null;
  const heading = lines.length === 4 ? lines[0]! : "";
  if (heading.length > 60 || /[@=]|:./u.test(heading) || TAKES_BACK.test(heading) || sitesIn(heading).length > 0) return null;
  const label = siteLine[1]!;
  const address = siteLine[2]!;
  const sites = sitesIn(address);
  const site = sites.length === 1 ? sites[0]! : "";
  if (site === "" || FILE.test(site)) return null;
  // the whole value is the address, with no name before an @ and nothing after it
  const bare = address.replace(/^https?:\/\//i, "");
  if (!/^[^\s<>"'()[\]@]+$/u.test(bare) || bare.split("/")[0]!.toLowerCase() !== site) return null;
  // "CRM: https://app.crm.example.com": a name of its own only when the address says that name too
  if (!SITE_WORD.test(label) && !(/^https:\/\//i.test(address) && site.split(/[.-]/).includes(label.toLowerCase()))) return null;
  const user = userLine[1]!;
  if (user.length > 200 || /[\p{C}<>()[\]"'“”‘’*,;]|[.:]$|:\/\//u.test(user) || STAND_IN.test(user) || user.includes(p.value)) return null;
  return { site, user };
}

/** A password with a letter and a digit in it, and not one that is starred out: "unchanged" and "********" are no passwords. */
const isValue = (p: Span): boolean =>
  p.clear && /\p{L}/u.test(p.value) && /\p{N}/u.test(p.value) && !/[*•●…]{2}|\.{3}/u.test(p.value) && !STAND_IN.test(p.value);

/** The letter from the password before it to the one after it: where the site and user name of login `n` (from 1) can stand. */
export function besideLogin(text: string, n: number): string {
  const spans = passwordSpans(text);
  const p = spans[n - 1];
  return p ? `${text.slice(spans[n - 2]?.end ?? 0, p.at)}\n${text.slice(p.end, spans[n]?.at ?? text.length)}` : "";
}

/** What the lines around a password seem to say, for whoever works it out. */
function roughLogin(text: string, spans: readonly Span[], i: number): { site: string | null; user: string | null } {
  const p = spans[i]!;
  const floor = spans[i - 1]?.end ?? 0;
  const start = blockStart(text, p.at, floor);
  const own = text.slice(start, p.at);
  const users: Span[] = [];
  // a user name with a dot in it ("mia.admin") is not a site
  let rest = own;
  for (const m of own.matchAll(USER_LABEL)) {
    const s = after(own, m.index + m[0].length);
    if (!s || /^https?:/i.test(s.value)) continue;
    users.push(s);
    rest = rest.slice(0, s.at) + " ".repeat(s.end - s.at) + rest.slice(s.end);
  }
  let sites = sitesIn(rest);
  if (sites.length === 0) {
    const stop = Math.min(spans[i + 1]?.at ?? text.length, p.end + 2000);
    const blank = /\n[>\t ]*\n/u.exec(text.slice(p.end, stop));
    sites = sitesIn(text.slice(p.end, blank ? p.end + blank.index : stop));
  }
  // "Here is the CRM: https://..." on its own, and the login right under it
  if (sites.length === 0 && start > floor) sites = sitesIn(text.slice(blockStart(text, start - 1, floor), start));
  const names = new Set(users.map((u) => u.value));
  return { site: sites.length === 1 && sites[0] !== "" ? sites[0]! : null, user: names.size === 1 ? users[0]!.value : null };
}

export function loginsIn(text: string): LetterLogin[] {
  const spans = passwordSpans(text);
  const all = spans.map((p, i): LetterLogin => {
    const plain = isValue(p) && !takenBack(text, spans, i) ? plainLogin(text, p) : null;
    return { ...(plain ?? roughLogin(text, spans, i)), password: p.value, clear: p.clear, sure: plain !== null };
  });
  // another password that may be for the same login: nobody can tell which one holds
  const key = (l: LetterLogin): string => JSON.stringify([l.site, l.user]);
  const given = new Map<string, Set<string>>();
  for (const l of all) given.set(key(l), (given.get(key(l)) ?? new Set()).add(l.password));
  const rival = (l: LetterLogin): boolean =>
    [[l.site, l.user], [l.site, null], [null, l.user], [null, null]].some((k) => [...(given.get(JSON.stringify(k)) ?? [])].some((w) => w !== l.password));
  return all.map((l) => (l.sure && rival(l) ? { ...l, sure: false } : l));
}
