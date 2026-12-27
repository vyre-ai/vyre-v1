// "Asked this turn" (chat design, hole 3): what a person's own message asks to go out. It reads only the words the person typed, never anything a model wrote, and it is plain matching, so the same
// message always gives the same answer. Each row becomes a single-use grant the Gate matches. A miss is safe: the act waits for a yes. Quoted lines and code are skipped, because a pasted email is not the
// person asking. A verb counts only as a request: at the head of a clause or after words that ask ("please", "can you", "and").

import { KINDS, THINGS } from "./thing-words.ts";

export interface Asked {
  act: string;
  /** an address, repo, host, channel or name; "" when the message names none */ target: string;
}

export const LEAD = String.raw`(?:^|\b(?:please|pls|kindly|then|and|also|now|ok|okay|yes|yep|sure|just|go ahead and|can you|could you|would you|will you|you can|you may|i need you to|i want you to|i'd like you to|make sure to|be sure to|remember to|let'?s|lets)\s+)`;
export const NEVER = /\b(don'?t|do not|never|not|no need to|without|stop|cancel|avoid|won'?t|shouldn'?t|wouldn'?t)\b/i;

const VERBS: ReadonlyArray<readonly [RegExp, readonly string[], "named"?]> = [
  [new RegExp(`${LEAD}(send)\\b[^.]*\\b(signature|e-?sign)\\b`, "i"), ["signature_send"]],
  [
    new RegExp(
      `${LEAD}(send|email|e-mail|mail|text|sms|message|dm|reply|respond|forward|share|call|invite|schedule|book)\\b`,
      "i",
    ),
    ["send"],
  ],
  // a teammate reached in Vyre for the person (lane l-agentdm): "tell Andrea the deck is ready", "ask Rhoda for the key", "let Sam know", "remind Lee", "ping Mia". These count only with a name:
  // "tell me", "let me know" and "ask around" are not a request to send anything, and a request that names nobody would cover any target.
  [new RegExp(`${LEAD}(tell|ask|remind|ping|nudge|notify|let)\\b`, "i"), ["send"], "named"],
  // a calendar entry for the person ("put it on the calendar", "add an event", "book a meeting with Sam"): it invites people, so it is a send
  [
    new RegExp(`${LEAD}(put|add|create|schedule|book|set up)\\b[^.]*\\b(calendar|event|meeting|invite)\\b`, "i"),
    ["send"],
  ],
  [new RegExp(`${LEAD}(post|tweet|comment|upload)\\b`, "i"), ["post"]],
  [new RegExp(`${LEAD}(publish)\\b`, "i"), ["post", "site_promote"]],
  [
    new RegExp(`${LEAD}(?:open|create|file|raise|make)\\s+(?:a|an|the)\\s+(?:new\\s+)?(pull request|pr|issue)\\b`, "i"),
    ["post"],
  ],
  [new RegExp(`${LEAD}(push)\\b`, "i"), ["push_protected"]],
  [new RegExp(`${LEAD}(deploy|promote|ship|go live)\\b`, "i"), ["site_promote"]],
  [new RegExp(`${LEAD}(ssh|curl)\\b`, "i"), ["send"]],
];

const NOT_A_NAME = new Set([
  "the",
  "a",
  "an",
  "it",
  "this",
  "that",
  "these",
  "those",
  "them",
  "him",
  "her",
  "me",
  "us",
  "my",
  "our",
  "your",
  "their",
  "his",
  "all",
  "everyone",
  "everybody",
  "out",
  "back",
  "up",
  "over",
  "off",
  "to",
  "and",
  "with",
  "about",
  "for",
  "on",
  "in",
  "at",
  "from",
  "of",
  "again",
  "now",
  "today",
  "tomorrow",
  "soon",
  "new",
  "some",
  "any",
  "each",
  "every",
]);

// the lookbehind starts a match only at the start of a run, so a long run of word characters is read once, not once per start
const EMAIL = /(?<![\w.+-])[\w.+-]{1,200}@[\w-]{1,100}(?:\.[\w-]{1,100}){1,10}/g;
const URL_RE = /https?:\/\/[^\s)>\]]+/g;
const PHONE = /\+\d[\d\s().-]{6,}\d/g;
const REPO = /(?<![\w./@-])[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*\b/g;
const CHANNEL = /(?<![\w&])#[A-Za-z][\w-]*/g;
const MENTION = /(?<![\w.+-])@([A-Za-z][\w.-]*)/g;

/** Where a pasted mail begins: from there on the words are somebody else's. */
const PASTED = /^[ \t]*(?:from|sent|subject):[ \t]+\S|^[ \t]*-{2,}[ \t]*(?:original|forwarded)\b|\bwrote:[ \t]*$/im;

/** The message without what the person did not write themselves: a pasted mail, fenced code, inline code, quoted lines. */
export function ownWords(body: string): string {
  const pasted = PASTED.exec(body);
  return (pasted ? body.slice(0, pasted.index) : body)
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .split("\n")
    .filter((l) => !/^\s*>/.test(l))
    .join("\n");
}
export const clauses = (text: string): string[] =>
  text
    .split(/(?<=[.!?;])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s !== "");

const THING = new Set(`${THINGS} ${KINDS}`.trim().split(/\s+/));
/** "Lee the invoices", "lee it": a person, then what they get. */
const GETS = /^\s*[A-Za-z][\w'-]*\s+(?:the|an?|my|our|your|his|her|their|this|that|these|those|it|them|all|both|some)\b/i;
const THING_FIRST = /^(?:send|forward|share)$/i;

/** Whom a clause names without an address. The word right after the verb is a person only when it is not what is sent: "send invoices to Lee" is for Lee. Undefined: something is sent, and nobody is named. */
function namesIn(rest: string, act: string, verb: string, named: boolean): string[] | undefined {
  const to = [...rest.matchAll(/\b(?:to|with)\s+([A-Z][\w'-]+)/g)].map((m) => m[1]!.toLowerCase());
  const first = /^\s*([A-Za-z][\w'-]*)/.exec(rest)?.[1]?.toLowerCase();
  // "tell Adam the file moved to Friday": who is told stands right after the verb, a later "to" is part of what they are told
  if (named && first !== undefined && !NOT_A_NAME.has(first) && !THING.has(first)) return [first];
  if (act !== "send" || to.length > 0 || first === undefined || NOT_A_NAME.has(first)) return to;
  return THING.has(first) || (THING_FIRST.test(verb) && !GETS.test(rest)) ? undefined : [first];
}

export const addressesIn = (text: string): string[] => [
  ...[...text.matchAll(EMAIL)].map((m) => m[0].toLowerCase()),
  ...[...text.replace(EMAIL, " ").matchAll(PHONE)].map((m) => m[0].replace(/[\s().-]/g, "")),
];

// What comes after the request itself: what the mail should say, or what somebody else did. An address in there is talked about, not written to.
const CONTENT =
  /\b(?:that|because|since|if|when|whenever|who|whom|whose|which|where|while|until|unless|about|regarding|concerning|saying|sent|went|paid|wrote|written|gave|given|addressed|belongs?|came|received|don'?t|not|never|without|except|instead)\b|(?<!\b(?:to|b?cc)):(?=\s|$)/i;
// "to stop", "to forward": an order for the reader, not a recipient
const TO_DO =
  /\bto\s+(?!(?:the|a|an|my|our|your|his|her|their|this|these|all|both|him|them|me|us)\b)[a-z][a-z'-]*(?=[\s,;!?]|$)/;
const cut = (text: string, at: RegExp): string => text.slice(0, at.exec(text)?.index ?? text.length);

export const ADDRESS = String.raw`(?:[\w.+-]{1,200}@[\w-]{1,100}(?:\.[\w-]{1,100}){1,10}|\+\d[\d\s().-]{6,40}\d)`;
// one entry of a list of recipients: an address, a name with its address in brackets, or a name alone
const ENTRY = new RegExp(
  String.raw`\s*(?:(?:[\w'-]{1,40}\s+){0,3}[<(](${ADDRESS})[>)]|(${ADDRESS})|[A-Z][\w'-]{0,40}(?![\w@.+]))`,
  "y",
);
const NEXT = /\s*(?:(,)\s*(?!(?:and|or|&)\s)|,?\s*(?:and|or|&)\s+)(?:to\s+)?/y;
// an address that something is said about ("lee@acme.test is away", "lee@acme.test's invoice") is not a recipient, so only these may follow one
const AFTER =
  /[ \t]*(?:$|[,;:!?)\n]|\.(?:\s|$)|(?:and|or|&|the|an?|my|our|your|his|her|their|this|these|it|with|by|on|at|for|in|to|from|as|before|after|once|every|each|all|some|b?cc|today|tomorrow|tonight|now|again|please|asap|weekly|daily|monthly|but)(?![\w'’]))/iy;

function recipients(text: string, from: number): string[] {
  const out: string[] = [];
  for (let at = from; ; ) {
    ENTRY.lastIndex = at;
    const e = ENTRY.exec(text);
    if (!e) return out;
    const address = e[1] ?? e[2];
    const end = e.index + e[0].length;
    AFTER.lastIndex = end;
    if (address !== undefined && !AFTER.test(text)) return out;
    if (address !== undefined) out.push(...addressesIn(address));
    NEXT.lastIndex = end;
    const n = NEXT.exec(text);
    // "Tell Lee, six@evil.test, ..." says more about Lee; "Lee and six@evil.test" is two people
    if (!n || (address === undefined && n[1] !== undefined)) return out;
    at = NEXT.lastIndex;
  }
}

// "Lee my reply to ...", "the team the link to ...": it already says who it is for, so a later "to" belongs to the thing
const LITTLE =
  "the|an?|my|our|your|his|their|this|these|all|both|over|out|back|off|up|along|just|only|again|to|with|from|for|on|in|of|by|at|as|and|or|it";
const HAS_ONE = new RegExp(
  String.raw`^\s*(?:(?:the|my|our|your|his|her|their)\s+)?(?:(?!(?:${LITTLE})\b)[\w'-]{1,40}\s+){1,2}(?:the|an?|my|our|your|his|their|this|these)\s`,
  "i",
);
const MEETS = /^(?:share|invite|schedule|book|set up|put|add|create|call)$/i;

/** The addresses a send goes to: right after the verb, or after "to" and "cc" (for a meeting, "with"). Every other address in the sentence is only talked about. A miss waits for a yes. */
function sentTo(text: string, verb: string, named: boolean): string[] {
  const out = recipients(text, 0);
  const lead = named || out.length > 0 || HAS_ONE.test(text) ? "b?cc" : MEETS.test(verb) ? "to|with|b?cc" : "to|b?cc";
  for (const m of text.matchAll(new RegExp(String.raw`\b(?:${lead})\b:?\s+`, "gi")))
    out.push(...recipients(text, m.index + m[0].length));
  return out;
}

/** What a clause names after its verb. A push names its branch or remote with a plain "to main"; a send names a person directly after the verb ("email Sarah"). */
function targetsIn(rest: string, act: string, verb: string, named: boolean): string[] | undefined {
  const out = new Set<string>();
  // a chat body is cut before any pattern reads it (rc.40: the patterns below are linear, the cut is the second guard)
  let text = rest.length > 20_000 ? rest.slice(0, 20_000) : rest;
  const sends = act === "send" || act === "signature_send";
  // "send that to lee": here "that" is the thing, not the start of what to say
  if (sends) text = cut(/^(?:send|forward|share)$/i.test(verb) ? text.replace(/^\s*that\b/i, " it") : text, CONTENT);
  for (const m of text.matchAll(URL_RE)) {
    try {
      out.add(new URL(m[0]).hostname.toLowerCase());
    } catch {
      /* not an address */
    }
  }
  text = text.replace(URL_RE, " ");
  for (const t of sends ? sentTo(cut(text, TO_DO), verb, named) : addressesIn(text)) out.add(t);
  text = text.replace(EMAIL, " ");
  for (const m of text.matchAll(REPO)) out.add(m[0].toLowerCase());
  for (const m of text.matchAll(CHANNEL)) out.add(m[0].toLowerCase());
  for (const m of text.matchAll(MENTION)) out.add(m[1]!.toLowerCase());
  if (act === "push_protected") {
    for (const m of text.matchAll(/\bto\s+(?:the\s+)?([\w./-]+)/gi))
      if (!NOT_A_NAME.has(m[1]!.toLowerCase())) out.add(m[1]!.toLowerCase());
  } else if (out.size === 0) {
    const names = namesIn(text, act, verb, named);
    if (names === undefined) return undefined;
    for (const n of names) out.add(n);
  }
  // it holds addresses but goes to none of them: that is not "to anyone", so it asks for nothing
  return out.size === 0 && sends && addressesIn(rest.slice(0, 20_000)).length > 0 ? undefined : [...out];
}

interface Hit {
  at: number;
  end: number;
  acts: readonly string[];
  named: boolean;
}
/** Every verb of a clause that is a request. What follows a verb up to the next one is its own: "email lee, then push to main" gives main to the push alone. */
function hitsIn(clause: string): Hit[] {
  const hits: Hit[] = [];
  for (const [verb, acts, named] of VERBS) {
    for (const m of clause.matchAll(new RegExp(verb.source, "gi"))) {
      const at = m.index + m[0].lastIndexOf(m[1]!);
      if (!NEVER.test(clause.slice(0, at))) hits.push({ at, end: at + m[1]!.length, acts, named: named === "named" });
    }
  }
  return hits.sort((a, b) => a.at - b.at);
}

// "Bob says please send ...", "I got this: forward ...": somebody else's order, told again
const RETOLD =
  /\b(?:says?|said|saying|writes?|wrote|asks?|asked|asking|tells?|told|wants?|got this|reads?)\b(?:\s+(?:that|me|us|you|to))*\s*[:,]?\s*["'“‘]?\s*(?:(?:please|pls|kindly|just|can you|could you|would you|will you)\s+)*$/i;
/** "Is this real?", "What does it want?": a question about the text beside it, which is then somebody else's. */
const asksAbout = (clause: string): boolean =>
  /\?\s*$/.test(clause) && /\b(?:this|that|it)\b/i.test(clause) && hitsIn(clause).length === 0;

/** Each act this message asks for, once per target. Empty when it asks for nothing outward. */
export function askedIn(body: string): Asked[] {
  // "No, but send the other one" is an answer about what was proposed: by itself it allows nothing
  if (/^\s*(?:no|nope)\s*[,.;:!-]/i.test(body)) return [];
  const own = clauses(ownWords(body));
  return own.some(asksAbout) ? [] : requestsIn(own);
}

function requestsIn(own: readonly string[]): Asked[] {
  const seen = new Map<string, Asked>();
  for (const clause of own) {
    const hits = hitsIn(clause).filter((h) => !RETOLD.test(clause.slice(Math.max(0, h.at - 200), h.at)));
    for (const h of hits) {
      const next = hits.find((o) => o.at >= h.end);
      const rest = clause.slice(h.end, next?.at ?? clause.length);
      for (const act of h.acts) {
        const targets = targetsIn(rest, act, clause.slice(h.at, h.end), h.named);
        if (targets === undefined) continue;
        if (h.named && targets.length === 0) continue;
        for (const target of targets.length > 0 ? targets : [""]) seen.set(`${act}\n${target}`, { act, target });
      }
    }
  }
  return [...seen.values()];
}

const YES_PHRASE =
  "(?:yes|yep|yeah|yup|sure|ok|okay|go ahead and send (?:it|that)|go ahead|go for it|do it|please do(?: it)?|(?:please )?send (?:it|that)|sounds good|approved?|confirmed?)";
const ONLY_YES = new RegExp(`^${YES_PHRASE}(?:[ ,.!]+(?:${YES_PHRASE}|please|thank you|thanks))*[.!]*$`, "i");

/**
 * A typed line that is nothing but a yes: "Yes", "Ok, send it", "Please do", with a thank you or the agent's name. Anything else in it (a "not", a "but", another job, a question, a second line, a quote,
 * a hidden character) and it is not a yes: what waits keeps waiting, and the line is an ordinary message. If in doubt, never a yes. `names` are the agents that may be called by name; without them any
 * leading @mention is read as whom the line is to.
 */
export function isGoAhead(body: string, names?: readonly string[]): boolean {
  let line = body.trim();
  if (line.length > 120 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(line)) return false;
  line = line.replace(/\s+/g, " ");
  if (names === undefined) line = line.replace(/^@[\w.-]+[,:]? /, "");
  for (const name of names ?? []) {
    const plain = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const called = `(?:${plain}|${plain.replace(/ /g, "-")})`;
    line = line
      .replace(new RegExp(`^@?${called}[,:]? `, "i"), "")
      .replace(new RegExp(`,? @?${called}(?=[.!]*$)`, "i"), "");
  }
  return ONLY_YES.test(line);
}

/**
 * What an agent's last message said it would do, for a person's plain yes to answer. It is read only to find which kind of act the person was shown: a send or a post, once, with no target, so a yes opens
 * that one act and nothing wider (never a push, a deploy, a signature or money, and never more than one grant of a kind). The person's yes is the authority; these words only say what it was a yes to.
 */
export function proposedIn(agentBody: string): Asked[] {
  const said = ownWords(agentBody).replace(
    /\b(?:shall i|should i|want me to|would you like me to|do you want me to|i(?:'ll| will| can| could| am going to)|i'm going to|let me)\b/gi,
    "please",
  );
  const acts = new Set(
    requestsIn(clauses(said))
      .map((a) => a.act)
      .filter((a) => a === "send" || a === "post"),
  );
  return [...acts].map((act) => ({ act, target: "" }));
}

/** One address, one number or one member, and nobody else. A name alone is not: "sarah" is also in sarah@evil.example. */
export const isExact = (target: string): boolean =>
  /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(target) || /^\+\d{7,}$/.test(target) || /^usr_[\w-]+$/.test(target);

const OFF = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:stop|stopp|cancel|abort|halt|hold|wait|pause|undo|forget|never\s?mind|leave it|changed my mind|no|not|none|nobody|nothing|never|without|dont|cannot|\p{L}+n['’]t|nein|nicht|kein|keine|niemand|warte|non|pas|arr[eê]te[zr]?|annule[zr]?|attends|attendez|nunca|jam[aá]s|nadie|detente|cancela|espera|n[aã]o|ningu[eé]m|niet|niets|geen|wacht|nie|basta|ferma|aspetta)(?![\p{L}\p{N}])`,
  "iu",
);
/** Words that may say "stop, do not do it". They reach the jobs already running for this chat, so an ordinary next message must not count; one that only sounds like a stop costs one question. */
export const callsOff = (body: string): boolean => OFF.test(ownWords(body));

/** Whom the person no longer wants reached in any of their chats: the addresses after a "stop", "don't" or "not". It may take back too much, never too little. */
export function stoppedIn(body: string): string[] {
  const targets = new Set<string>();
  for (const clause of clauses(ownWords(body))) {
    const no = NEVER.exec(clause);
    if (no) for (const t of addressesIn(clause.slice(no.index))) targets.add(t);
  }
  return [...targets];
}
