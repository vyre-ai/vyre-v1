// The keys a person pastes into a message, found by what they look like: the known prefixes of the vendors and a private key block. A password in a sentence is not found, because nothing about it can be told from prose.
import { PATTERNS } from "./secret-scrub.ts";

export interface PastedKey {
  /** what it is, in words: "GitHub token" */
  label: string;
  value: string;
}

// an AWS key id is no secret, and the rules that go by a name in front of a value also match code
const SURE: ReadonlySet<string> = new Set(["digitalocean", "anthropic", "openai", "stripe", "github", "aws-secret", "slack", "slack-app", "google", "sendgrid", "npm", "jwt", "bearer", "pem"]);
const RULES = PATTERNS.filter(([name]) => SURE.has(name));
// "sk-xxxxxxxxxxxxxxxxxxxx" in an example is no key: a real one has many different characters
const FEWEST_DIFFERENT = 10;

// `claude setup-token` prints 108 characters, and a terminal breaks them over lines: the next piece belongs to the token when it makes it whole, or when it looks like no word at all
const SETUP = /sk-ant-oat01-[A-Za-z0-9_-]{4,}/g;
const SETUP_LENGTH = 108;
const GAP = "\\s{0,8}";
const noWord = (s: string): boolean => s.length >= 8 && /\d/.test(s) && /[a-z]/.test(s) && /[A-Z]/.test(s);

/** The text without its Claude setup tokens, each handed to `take` in one piece. */
function takeSetupTokens(text: string, take: (value: string) => boolean): string {
  let out = "";
  let from = 0;
  for (const m of text.matchAll(SETUP)) {
    if (m.index < from) continue;
    let value = m[0];
    let end = m.index + value.length;
    while (value.length < SETUP_LENGTH) {
      const next = /^\s{1,8}([A-Za-z0-9_-]+)/.exec(text.slice(end, end + 8 + SETUP_LENGTH));
      if (!next || value.length + next[1]!.length > SETUP_LENGTH) break;
      if (value.length + next[1]!.length < SETUP_LENGTH && !noWord(next[1]!)) break;
      value += next[1]!;
      end += next[0].length;
    }
    if (value.length === m[0].length || !take(value)) continue; // in one piece: the rules below know it
    out += `${text.slice(from, m.index)} `;
    from = end;
  }
  return out + text.slice(from);
}

/** Each key of the text once, in the order of the rules. What one rule took, no later rule reads again. */
export function pastedKeys(text: string): PastedKey[] {
  const found: PastedKey[] = [];
  let left = takeSetupTokens(text, (value) => {
    if (new Set(value.slice(-40)).size < FEWEST_DIFFERENT) return false;
    if (!found.some((k) => k.value === value)) found.push({ label: "Anthropic key", value });
    return true;
  });
  for (const [, re, label, group] of RULES)
    left = left.replace(re, (whole: string, ...groups: unknown[]) => {
      const value = (group === undefined ? whole : String(groups[group - 1])).replace(/^Bearer\s+/, "");
      if (value.startsWith("pk_") || new Set(value.slice(-40)).size < FEWEST_DIFFERENT) return whole;
      if (!found.some((k) => k.value === value)) found.push({ label, value });
      return whole.replace(value, () => " ");
    });
  return found;
}

/** Finds a key as it was written: a Claude setup token also when it is broken over lines. */
const written = (value: string): string | RegExp => (value.startsWith("sk-ant-oat01-") ? new RegExp([...value].join(GAP), "g") : value);

/** The text with each key replaced by the name it is kept under. The longest goes first: one key can hold another. */
export function nameKeys(text: string, kept: readonly { value: string; name: string }[]): string {
  return [...kept].sort((a, b) => b.value.length - a.value.length).reduce((out, k) => out.replaceAll(written(k.value), () => k.name), text);
}
