// Agents never call a tool to see if it works, and never post placeholder content (owner, 4 Nov 2026: "Agents shouldnt be throwing random test boxes or example.com boxes/cards in chat. That kills the trust").
// A call whose arguments are placeholders is refused before it runs, so nothing reaches the chat: no card, no hold, no task, no message. The model gets a plain sentence back.

export const PROBE_MESSAGE =
  "Don't call tools to test them. Call with the real thing the person asked for, or don't call.";
export const PROBE_RULE =
  "Never call a tool to see if it works, and never post placeholder or test content unless the person asked for a test. When they did, make the details up yourself (a name, an example.com email, a phone number that reaches nobody) and fill them in without asking the person for any. If you have tried and can't do something, say so in one sentence.";

const WHOLE =
  /^(?:test|testing|tests|test\s?\d*|foo|bar|foo\s+bar|foobar|baz|asdf|qwerty|xxx|placeholder|dummy|sample|example|todo|tbd|n\/a|none|null|undefined|lorem(?:\s+ipsum)?)$/i;
const HOST = /\b(?:[a-z0-9-]+\.)*example\.(?:com|org|net)\b/i;
const PROBE_ID =
  /(?:^|_)(?:probe|none|nonexistent|nothing|fake|dummy)(?:_|$)|^[a-z]{2,6}_(?:test|example|placeholder)\w*$/i;
const LOREM = /lorem ipsum/i;
/** Search arguments may be any words: someone can ask for "test". */
const FREE = new Set(["q", "query", "search", "term", "pattern", "filter", "keyword", "keywords", "text_search"]);

/** The placeholder in a value, as the words that show it, or null. Walks objects and lists; a field named for searching is left alone. */
export function probeIn(v: unknown, key = "", said = "", schema?: unknown): string | null {
  const sc = (schema ?? {}) as { enum?: unknown[]; properties?: Record<string, unknown>; items?: unknown };
  if (typeof v === "string") {
    const s = v.trim();
    // a value the tool's own schema lists as a choice ("none" for a cursor kind) is the tool's word, not a placeholder
    if (Array.isArray(sc.enum) && sc.enum.includes(v)) return null;
    // a value the person typed themselves is theirs to ask for ("make a task called test", "open example.com")
    const mine = (what: string): boolean => said !== "" && said.toLowerCase().includes(what.toLowerCase());
    if (FREE.has(key)) return null;
    if (s === "") return null; // an empty required field is the schema's refusal, with its own message
    if (/__probe/i.test(s)) return s;
    if (WHOLE.test(s)) return mine(s) ? null : s;
    if (LOREM.test(s)) return mine(s) ? null : s;
    const host = HOST.exec(s);
    if (host) return mine(host[0]) ? null : s;
    if (s.length < 80 && !s.includes(" ") && PROBE_ID.test(s)) return mine(s) ? null : s;
    return null;
  }
  if (Array.isArray(v)) {
    for (const x of v) {
      const p = probeIn(x, key, said, sc.items);
      if (p !== null) return p;
    }
    return null;
  }
  if (v !== null && typeof v === "object") {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (k === "idempotencyKey") continue;
      const p = probeIn(x, k, said, sc.properties?.[k]);
      if (p !== null) return p;
    }
  }
  return null;
}

// A test the person asked for, in the browser: made-up details are what a form test is filled with (owner, 2 Jan 2027). Only the browser and screen tools: cards and messages in chat keep the rule.
const TEST_ASKED = /\b(?:test(?:ing)?|dummy|fake|made[- ]?up|make (?:some(?:thing)? )?up|placeholder|sample (?:data|details)|any (?:details|values|data))\b/i;
const FORM_TOOL = /^(?:chrome|screen)_/;
// steps_test and automations_test are dry runs (writes and sends are stubbed), so sample data is what it is for: nothing it is given reaches a chat or anyone.
const DRY_RUN = new Set(["steps_test", "automations_test"]);
export const testAsked = (tool: string, said: string): boolean => DRY_RUN.has(tool) || (FORM_TOOL.test(tool) && TEST_ASKED.test(said));

// ---- people's words

export const PEOPLE_RULE =
  'Never say "Gate", "hold" or other internal words to people. Say "an approval is waiting for you" and what it is for.';

/** Internal words made into people's words in what a model reads from a tool: "held at the Gate" is "waiting for approval", "the Gate" is "approval", a hold is an approval. */
export function peopleWords(text: string): string {
  return text
    .replace(/\b(?:held|waiting|stopped|parked) (?:at|by|in) the Gate\b/gi, "waiting for approval")
    .replace(/\bthe Gate(?:'s)?\b/g, "approval")
    .replace(/\bGate\b/g, "approval")
    .replace(/\b(?:a|the|this) (?:gate )?hold\b/gi, (m) => `${m.split(" ")[0]} approval`)
    .replace(/\bapproval holds?\b/gi, "approval")
    .replace(/\bholds\b/gi, "approvals");
}
