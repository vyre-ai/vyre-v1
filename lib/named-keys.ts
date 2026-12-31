// A key a person names in their own message is a key they gave: the agent they wrote to may use it, in that chat, for that person's turns (Req.named; kernel/src/authorize/lent.ts).
// The person's own access stays the ceiling, so naming a key that is not theirs gives nothing. Only words they typed count: the engine reads them, never a mail, a page or an agent's text.
import { ownWords } from "./asked.ts";
import { DOUBT } from "./named.ts";
import { handlesIn } from "./vault-use/handles.ts";
import { itemOfHandle } from "./vault-check.ts";

type Rows = { all(sql: string, ...args: unknown[]): unknown[] };

/** The name of a key, without "#", the field after it or capitals. */
export const keyName = (handle: string): string => itemOfHandle(handle).slice(1).toLowerCase();

const NO = /\b(stop|never|do not|don['\u2019]t|no longer|take back|forget|without|not)\b/i;

// A key is given only by a sentence that plainly asks for it. Anything else gives nothing: the person can still share the key.
const LONGEST = 400;
const ASK = String.raw`(?:(?:please|pls|yes|ok|okay|now|then|also|and|can you|could you|will you),?\s)*`;
const TO = String.raw`(?:@[\w.-]{1,60}(?:\s[A-Z][\w.-]{0,40}){0,2}[,:]?\s)?`;
const KEY = String.raw`(?:(?:the|my|its)\s(?:api\s)?key\s)?#K(?:(?:,|\sand)\s#K)*`;
const END = String.raw`(?:,?\s(?:for\s(?:this|that|it)|here|too|please|pls|thanks))*[.!?]?$`;
const DO = String.raw`(?:read|check|open|sync|import|bring|pull|fetch|list|update|connect|look\sat)`;
const PLAIN = [
  String.raw`^${TO}${ASK}use\s${KEY}(?:\s(?:to|and)\s${DO}\s[^#,;]{0,60}?)?${END}`,
  String.raw`^(?:[^#?]{0,120}[,;]\s)?(?:its|the|my)\s(?:api\s)?key(?:\sfor\s(?:it|this))?(?:\sis|:)(?:\sin\s(?:the|my)\svault)?(?:\s(?:as|called|named))?:?\s#K${END}`,
  String.raw`^${TO}${ASK}${DO}\s[^#?,;]{0,80}?\s(?:with|using)\s${KEY}${END}`,
].map((form) => new RegExp(form, "iu"));
const CAN_YOU = new RegExp(`^${TO}(?:(?:please|and|also),?\\s)*(?:can|could|will) you\\b`, "i");
/** Words that are somebody else`s, told again. */
const TOLD = /\b(?:says?|said|saying|writes?|wrote|told|tells?|asks?|asked|reads|mentions?)\b|["\u201c\u201d\u00ab\u00bb]/i;

function asked(body: string): string[] {
  const text = body.trim();
  // more than one line may be a paste, and an answer on a card carries the agent`s words
  if (text.length > LONGEST || text.includes("\n") || /^answered:/i.test(text) || TOLD.test(text)) return [];
  const give: string[] = [];
  for (const sentence of ownWords(text).replace(/\s+/g, " ").split(/(?<=[.!?;])\s+/)) {
    const handles = handlesIn(sentence);
    let bare = sentence;
    for (const h of handles) bare = bare.replace(h, "#K");
    // a question is not a request, unless it is "can you"
    if (bare.endsWith("?") && !CAN_YOU.test(bare)) return [];
    // a sentence that only refuses another key leaves the rest standing: what it names is taken off by `stop`
    if (NO.test(sentence) && handles.length > 0) continue;
    if (DOUBT.test(bare.replace(/#K/g, " ").replace(/\b(?:can|could|will) you\b/i, " "))) return [];
    if (PLAIN.some((form) => form.test(bare))) give.push(...handles.map(keyName));
  }
  return give;
}

/** The keys a person asks for in their own words, and those they say not to use. Stopping is heard widely, giving narrowly. */
export function keysNamed(body: string): { give: string[]; stop: string[] } {
  const stop = new Set<string>();
  for (const sentence of ownWords(body).split(/(?<=[.!?;])\s+|\n+/))
    if (NO.test(sentence)) for (const handle of handlesIn(sentence)) stop.add(keyName(handle));
  return { give: [...new Set(asked(body))].filter((name) => !stop.has(name)), stop: [...stop] };
}

/** The keys named to this agent by this person, in this chat or one it was started in. */
export function namedKeys(db: Rows, threadId: string, agent: string, person: string): string[] {
  const found = new Set<string>();
  const seen = new Set<string>();
  for (let at: string | null = threadId; at !== null && !seen.has(at); ) {
    seen.add(at);
    for (const r of db.all("SELECT item FROM engine_named_key WHERE thread = ? AND agent = ? AND person = ?", at, agent, person) as { item: string }[])
      found.add(r.item);
    at = (db.all("SELECT parentThreadId AS parent FROM chat_thread WHERE id = ?", at)[0] as { parent: string | null } | undefined)?.parent ?? null;
  }
  return [...found];
}
