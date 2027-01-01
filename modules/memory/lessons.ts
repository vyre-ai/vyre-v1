// Lessons (owner approval 3 Nov 2026, "Learn from every correction"): when a person corrects an agent (edits its draft, says no, undoes or declines what it did, rewrites its answer) the agent keeps
// a short lesson and does better next time. A lesson is an ordinary memory fact of kind "lesson": a person-layer fact kept by that agent, sealed under the person's own key, shown in the Learned feed
// with Undo, recalled on every later turn of that agent for that person, and only ever the person's own. There is no second store.
// Privacy: a lesson is private to the person who corrected (a person-layer fact is never read into a chat other people read). Sharing one goes through memory.promote, so a person accepts it. In a chat
// other people read, a lesson may only use words that chat already shows, so no private fact can ride along. With the switch (setting memory.lessons) off nothing is kept.
import { readIn } from "./read-words.ts";
import { styleLesson } from "./style.ts";
import { emitAccepted, emitLearned, emitProposed, insertFact, normal } from "./factcore.ts";
import { actorOf, readFact, rowsOf, str } from "./projections.ts";
import type { Fact, FactStatus, MemCtx } from "./projections.ts";
import type { Who } from "./trail.ts";

export const LESSON = "lesson";
export type How = "edit" | "refuse" | "reverse" | "rewrite";
/** How a lesson came to be: a correction, or a heart on an answer (handlers/hearts.ts). */
export type LessonHow = How | "heart";
export const HOWS: ReadonlySet<string> = new Set(["edit", "refuse", "reverse", "rewrite"]);

/** The switch "Learn from my corrections" (Settings, Memory): on unless the person turned it off. A setting that cannot be read leaves it on, as the person last saw it. */
export async function lessonsOn(ctx: Pick<MemCtx, "call">): Promise<boolean> {
  try {
    const r = (await ctx.call("settings.get", { key: "memory.lessons" })) as
      | { row?: { value?: unknown } }
      | null
      | undefined;
    return r?.row?.value !== false;
  } catch {
    return true;
  }
}

// ---- the free rules: a correction in the person's own words

const SENTENCES = (s: string): string[] =>
  s
    .split(/(?<=[.!?])\s+|\n+/)
    .map((x) => x.trim())
    .filter((x) => x !== "");
/** A "no" that stands on its own ("No, use euros."). In "No emojis please." it belongs to the word behind it: cut off, the rule would say the opposite. */
const NO = /^(?:(?:no|nope|nah)(?:\s*[,.:;!\u2013\u2014]+\s*|\s+-+\s+|$)|(?:nope|nah)\s+|no\s+(?=(?:don'?t|do not|never|not|please|that'?s|it'?s|i|you|we)\b))/i;
/** "No emojis please.", "No calls before nine.": a thing the person does not want. */
const NONE = /^no\s+\w/i;
/** Words that open like an order or a rule and are neither ("No need to search.", "Don't worry about it.", "Never got the mail.", "Always a pleasure, thanks!"). */
const CHATTER =
  /^(?:no (?:need|problem|worr(?:y|ies)|thanks?|idea|rush|hurry|doubt|way|matter|wonder|luck|clue|longer|pressure|big deal)\b|no (?:news|answer|reply|word)\b.*\b(?:from|yet|so far)\b|no one (?!(?:should|may|must|can)\b)|no (?:changes?|comments?|questions?)(?: from me| needed)?[.!]*$|(?:please )?(?:don'?t|do not) worry\b|never (?:got|had|saw|heard|received|knew|met|was|been)\b|always (?:a pleasure|nice|good to|happy to|glad)\b)/i;
const REVERSE = /^(?:undo|revert|roll (?:it|that|this) back|take (?:it|that|this) back|put (?:it|that|this) back)\b/i;
const REFUSE =
  /^(?:don'?t|do not|never|stop|please (?:don'?t|do not|never|stop)|not (?:like that|so|too)\b|that'?s (?:wrong|not right|not what i)|wrong\b|show me\b.{0,60}\bfirst)/i;
const REWRITE =
  /^(?:rewrite|redo|re-?do|make (?:it|that|this)|keep (?:it|them)|shorten|too (?:long|short|formal|casual|wordy)|shorter|instead|actually)\b/i;

/** Words that say a correction holds for later work too, wherever in the message it stands. */
const LASTING =
  /\b(?:from now on|going forward|in (?:the )?future|next time|always|never(?! ?mind)|every time|whenever)\b/i;
const FROM_NOW = /^(?:from now on|going forward|in (?:the )?future|next time)\b[\s,:]*/i;
/** News, not an order, behind "from now on" ("From now on it is Sara who runs the shop.", "In future years the rent goes up."). */
const NEWS = /^(?:it|we|the|they|he|she|this|that|there|i|my|our|years?|\w+ (?:is|are|will|may|has|goes|runs))\b/i;
/** A standing wish that starts with no other sign ("Please always put the number first.", "I always want the short version."). */
const STANDING = /^(?:please )?always\b|^i (?:always|never) (?:want|need|like)\b|^(?:whenever|every time) you (?!(?:are|have|can|want|like|feel)\b)[^,]{3,60}, \w/i;
/** A short word before the correction ("Good. But don't send it yet."): the message still starts with the correction. */
const ACK = /^(?:ok(?:ay)?|thanks?|thank you|good|great|nice|fine|cool|perfect|yes|yeah|hi|hey|hello|sorry|wait)\b.{0,20}$/i;

/** A new request, or a question, before the order: the order behind it is about that request ("Tell me what you found. Do not search again."). A remark before it is not one ("I read it. Too long."). */
const REQUEST =
  /\?$|(?:^|[,:]\s*)(?:(?:now|then|next|and|so|ok(?:ay)?|please|just|first)\s+)*(?:(?:can|could|will|would) you|i (?:need|want|would like)|i'?d like|let'?s|add|ask|book|build|call|check|collect|compare|copy|count|create|do|draft|fill|find|fix|get|give|go|help|list|look|make|move|open|pick|plan|post|prepare|pull|put|read|remind|reply|run|schedule|search|send|set|share|show|sort|start|sum|summari[sz]e|tell|translate|try|turn|update|use|write)\b/i;
/** An order for this moment only: "Do not search again.", "Stop searching.", "Don't do that.", "Not now, skip that one." It is no rule for later work, unless it also says what to do first. */
const MOMENT =
  /\b(?:again|any ?more|yet|now|for now|today|tonight|this time|this one|that one)\b|^(?:don'?t|do not|stop|please (?:don'?t|stop))\s+[\w-]+(?:\s+(?:it|that|this|them|these|those))?(?:[\s,]+please)?[.!]*$|^(?:(?:actually|ok(?:ay)?)[\s,]+)?(?:skip|leave|forget|cancel|never ?mind)\b|^actually\b.*\?$|^(?:not like that|wrong|that'?s (?:wrong|not right))[.!]*$|^(?:please )?stop(?: the \w*[^\Ws])?(?:[\s,]+please)?[.!]*$|^(?:the (?:other|first|second|last|next|new|old) \w+|tomorrow|later)[.!]*$/i;
/** "Not like that. Put the total on top.": the second sentence says how it should be. */
const NOT_SO = /^not like that[.!]*$/i;
/** An undo and nothing else ("Undo that, please."): it is about what was just done. */
const BARE_UNDO = /^\w+(?:\s+(?:it|that|this|them|back|all))*(?:[\s,]+please)?[.!]*$/i;
/** What makes an order for the moment a way of working: what the agent does before it acts. */
const FIRST = /\b(?:first|before|without|unless|until)\b/i;

export interface Spotted {
  how: How;
  text: string;
}

/** What a person's line says about what the agent just did, when it is a correction: the words they used, trimmed to one short lesson. Null when it is not one.
 *  A correction opens the message. An order behind a new request ("Tell me what you found. Do not search again.") is about that request only, and an order for the moment ("Do not search again.") is
 *  about that moment only: both count only when their words say they last. */
export function correctionOf(body: string): Spotted | null {
  // a line break ends a sentence (it was collapsed to a space first, so two lines of one message read as one run-on: "...here first And you are not my agent")
  const sentences = SENTENCES(body)
    .map((x) => x.replace(/\s+/g, " ").trim())
    .filter((x) => x !== "");
  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i]!;
    const bare = bareOf(s);
    const startsNo = NO.test(s);
    const act = bare.replace(FROM_NOW, "");
    if (CHATTER.test(act)) continue;
    const how: How | null = REVERSE.test(act)
      ? "reverse"
      : startsNo || NONE.test(act) || REFUSE.test(act)
        ? "refuse"
        : REWRITE.test(act) || STANDING.test(act) || (act !== bare && !NEWS.test(act))
          ? "rewrite"
          : null;
    if (how === null) continue;
    const lasts = LASTING.test(s);
    if (!lasts && sentences.slice(0, i).some((x) => !ACK.test(x) && REQUEST.test(x))) continue;
    // the correction and, when it is a short one, the sentence that finishes it ("Don't send it yet. Show me first.")
    const next = sentences[i + 1];
    // two sentences keep their punctuation, so they read as two ("Show me the draft first. And you are not my automation agent."): a sentence the person wrote with none gets its full stop
    const stop = (x: string): string => (/[.!?]$/.test(x) ? x : `${x}.`);
    const passing = (x: string): boolean => MOMENT.test(x) && !LASTING.test(x) && !FIRST.test(x);
    const second = next !== undefined && next.length <= 80 && !next.endsWith("?") && !passing(next) && !CHATTER.test(next) ? next : "";
    const moment = how === "reverse" ? BARE_UNDO.test(act) : passing(act) && !(NOT_SO.test(act) && REQUEST.test(second));
    if (!lasts && moment && !FIRST.test(`${s} ${second}`) && !LASTING.test(second)) continue;
    const text = (second !== "" ? [stop(bare), stop(`${second.slice(0, 1).toUpperCase()}${second.slice(1)}`)] : [bare])
      .join(" ")
      .trim();
    if (text.length < 8) continue;
    const out = `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`.slice(0, 200);
    return { how, text: out };
  }
  return null;
}

/** The words of a correction without the "No," or "But" in front of them. */
export const bareOf = (s: string): string =>
  s
    .replace(NO, "")
    .replace(/^(?:but|and|so|well)\b[\s,]*/i, "")
    .trim();

/** A no in other words. It says nothing the press on the button did not say. Screens of older apps send "Not allowed." and "Not now" by themselves. */
const ONLY_NO =
  /^(?:(?:no|nope|nah)\b[\s,.!]*)*(?:no reason(?: given)?|not (?:allowed|approved|ok(?:ay)?|this|that|like that|right|good)|denied|declined?|rejected|refused|cancel(?:l?ed)?|that'?s (?:wrong|not right)|i said no|change it|(?:don'?t|do not) (?:allow|send|run|buy|pay|post)(?: (?:it|this|that))?|(?:i )?(?:don'?t|do not) (?:want|like) (?:it|this|that))?[\s,.!]*$/i;
/** A note that is only about when, for this one time: "Wait until Monday", "Maybe later", "Let's do this next week". A time inside a rule is part of the rule ("Do not mail clients later than 8 pm"). */
const ONCE = String.raw`(?:later(?: on)?|tomorrow|(?:next|this) (?:week|month|year)|next (?:mon|tues|wednes|thurs|fri|satur|sun)day)`;
/** A day or an hour that also comes back every week. */
const OFTEN = String.raw`(?:(?:on )?(?:mon|tues|wednes|thurs|fri|satur|sun)day|after (?:lunch|noon|work|the (?:meeting|call|weekend|holidays?)))`;
const END = String.raw`(?:[\s,]+please)?[.!]*$`;
const NOT_YET = new RegExp(
  [
    String.raw`^(?:(?:please|maybe|perhaps|rather|better|not|but|ask(?: me)?|try|wait|hold on|until|till)\b[\s,]*)*(?:${ONCE}|${OFTEN}|(?<=\b(?:wait|hold on)[\s,]*)(?:a (?:bit|moment|minute|while|day|week))?)(?:[\s,]+(?:please|maybe|perhaps))*[\s.!]*$`,
    String.raw`\b(?:it|this|that|them)\b.*\b${ONCE}${END}`,
    String.raw`\b(?:it|this|that)\b.*\b${OFTEN}${END}`,
    // "Do not call them on Sunday" and "We send them on Monday" are about every week: "them" is people or a kind of thing, "it" is what waits now
    String.raw`^(?!(?:please )?(?:don'?t|do not|we|they)\b).*\bthem\b.*\b${OFTEN}${END}`,
  ].join("|"),
  "i",
);
/** What is wrong this time, or what the person did or does themselves: "Wrong person", "Already done", "I will do it myself". "I have said this before: use euros" is not that. */
const THIS_TIME =
  /^(?:the )?wrong \w+[.!]*$|^(?:(?:it|this|that)(?:'s| is| was) )?already \w+[.!]*$|^i changed my mind\b|^i(?:'ll|'ve| will| have| did| already| just)\b(?!.*\b(?:said|told|asked)\b).*\b(?:it|this|that|them|the \w+ (?:myself|already))\b/i;
/** A question is no rule, unless it is a polite way to ask for one ("Could you ask me first?"). */
const ASKS = /^(?!(?:please|can|could|will|would)\b).*\?$/i;
/** What to do before it acts: a way of working, also when the note starts with "not now". */
const RULE = /\b(?:first|without|unless|before (?:you|any))\b/i;

/** What a person's note teaches: its sentences without the ones that only say no or are about this moment. Empty when nothing is left. */
function taughtBy(note: string): string {
  // a phone types a curved apostrophe
  const kept = SENTENCES(note.replace(/\u2019/g, "'")).filter((s) => {
    if (ONLY_NO.test(s) || CHATTER.test(s) || ASKS.test(s)) return false;
    if (LASTING.test(s) || RULE.test(s)) return true;
    // "Do not mail this client again" is a rule in a note on a Deny; only "again" is read differently there than in a chat
    const act = bareOf(s).replace(/\s+(?:again|any ?more)\b/gi, "");
    return !ONLY_NO.test(act) && !MOMENT.test(act) && !NOT_YET.test(act) && !THIS_TIME.test(act);
  });
  const text = bareOf(kept.join(" ").replace(/\s+/g, " "));
  return text.length >= 8 && /\p{L}{2}/u.test(text) ? `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`.slice(0, 200) : "";
}

/** The lesson a correction made outside the chat leaves when no model words it: the person's own note, else the plainest sentence the facts allow. Null: nothing safe to say. */
export function lessonText(i: { how: How; was?: string; now?: string; note?: string }, shared: boolean): string | null {
  const note = taughtBy(i.note ?? "");
  if (note !== "") return note;
  // a no without a reason means not now: one press never becomes a rule for every later chat
  if (i.how === "refuse") return null;
  // an edited draft teaches how the person writes, in fixed words (style.ts): safe in any chat, and never what the mail said
  if (i.how === "edit") return styleLesson(i.was ?? "", i.now ?? "");
  // a chat other people read: the draft and the action may hold their words, so with no note of the person's own there is nothing to keep
  if (shared) return null;
  const was = (i.was ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const now = (i.now ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
  switch (i.how) {
    case "rewrite":
      return now.length >= 8 ? `Answer the way I rewrote it: "${now}"` : null;
    case "reverse":
      return was.length >= 4 ? `I undid this, so check with me before you do it again: ${was}` : null;
  }
}

/** In a chat other people read: every word of five letters or more in the lesson must already be on the screen, so nothing from private memory can ride along. */
export function groundedIn(text: string, visible: readonly string[]): boolean {
  const seen = new Set(
    visible
      .join(" ")
      .toLowerCase()
      .match(/[a-z0-9']{5,}/g) ?? [],
  );
  return (text.toLowerCase().match(/[a-z0-9']{5,}/g) ?? []).every((w) => seen.has(w));
}

// ---- writing

export interface LessonIn {
  agentId: string;
  how: LessonHow;
  text: string;
  who: Who;
  key: string;
  /** The chat the correction was made in, and the line, when there is one. */
  threadId?: string | undefined;
  messageId?: string | undefined;
  sourceKind: "chat" | "channel" | "manual";
  /** What the chat's audience adds (the default seam in learn.ts): the people who heard it said. */
  audience: Array<[string, string]>;
  /** The agent's capture mode: propose leaves the lesson for the person to accept; anything else keeps it at once (it is only theirs). */
  propose: boolean;
}

/** Keep one lesson. Null when this correction already made one or the person already has the same words. */
export function writeLesson(ctx: MemCtx, l: LessonIn): Fact | null {
  const me = actorOf(ctx);
  if (rowsOf(ctx.db, "SELECT fact_id FROM memory_fact_links WHERE kind = 'capture' AND ref = ?", l.key)[0]) return null;
  const want = normal(l.text);
  const live = rowsOf(
    ctx.db,
    "SELECT * FROM memory_facts WHERE layer = 'person' AND owner_ref = ? AND agent_id = ? AND kind = ? AND status IN ('current', 'proposed')",
    me,
    l.agentId,
    LESSON,
  ).map((r) => readFact(ctx, r));
  if (live.some((f) => normal(f.text) === want)) return null;
  const status: FactStatus = l.propose ? "proposed" : "current";
  const sourceRef = l.threadId ?? l.agentId;
  const fact = insertFact(ctx, {
    layer: "person",
    ownerRef: me,
    agentId: l.agentId,
    projectId: null,
    kind: LESSON,
    text: l.text,
    validFrom: ctx.now(),
    sourceKind: l.sourceKind,
    sourceRef,
    sourcePerson: me,
    proposedBy: ctx.principal.id,
    status,
    lowRisk: false,
    links: [
      ["capture", l.key],
      ["how", l.how],
      ...(l.messageId ? ([["message", l.messageId]] as Array<[string, string]>) : []),
      ...l.audience,
    ],
    ...(l.threadId && l.messageId
      ? { sourceLink: `/chats/${l.threadId}#${l.messageId}`, msgId: l.messageId }
      : l.threadId
        ? { sourceLink: `/chats/${l.threadId}` }
        : {}),
    how: "learn",
    who: l.who,
    ...(l.threadId ? { reads: readIn(l.threadId, l.agentId) } : {}),
    why: `lesson:${l.how}`,
  });
  emitProposed(ctx, fact);
  emitLearned(ctx, fact, status === "current", l.who);
  if (status === "current") emitAccepted(ctx, fact, true);
  return fact;
}

// ---- reading: what a lesson row carries beyond a fact

export interface LessonExtras {
  how?: LessonHow;
  used: number;
  scope: "you" | "proposed" | "space";
  /** Whether it is put in front of the agent at the start of every chat. The newest go first and only so many fit (lessonsThatFit); the rest wait, and Knows says so. */
  sent?: boolean;
}

/** The part of a chat's first pointer block lessons may fill, in tokens; the rest of the 350 is left for facts that match the message. */
export const LESSON_TOKENS = 250;
/** What one lesson costs in the pointer block: its title, its words (cut at 160 letters), its path and the line's frame, at four letters a token. The pointer and Knows both use this, so what Knows says is what is sent. */
export const lessonCost = (text: string): number =>
  Math.ceil(("Lesson".length + Math.min(text.length, 160) + "memory/person".length + 12) / 4);
/** How many of these lessons (newest first) fit in the budget. */
export function lessonsThatFit(texts: readonly string[]): number {
  let used = 0;
  let n = 0;
  for (const t of texts) {
    used += lessonCost(t);
    if (used > LESSON_TOKENS) break;
    n++;
  }
  return Math.max(n, texts.length > 0 ? 1 : 0);
}

/** How the lesson came to be, how many answers used the lesson, and who may read it: only the person, waiting for a person to accept sharing it, or kept for the Space. */
export function lessonExtras(ctx: MemCtx, f: Pick<Fact, "id">): LessonExtras {
  const how = str(
    rowsOf(ctx.db, "SELECT ref FROM memory_fact_links WHERE fact_id = ? AND kind = 'how' LIMIT 1", f.id)[0]?.["ref"],
  );
  let used = 0;
  try {
    used = Number(
      rowsOf(
        ctx.db,
        "SELECT COUNT(DISTINCT message_id) AS n FROM memory_recall_log WHERE kind = 'fact' AND ref = ?",
        f.id,
      )[0]?.["n"] ?? 0,
    );
  } catch {
    used = 0;
  }
  const promo = rowsOf(
    ctx.db,
    "SELECT status FROM memory_promotions WHERE fact_id = ? ORDER BY requested_at DESC LIMIT 1",
    f.id,
  )[0];
  // a lesson from a heart in a shared chat lives with the agent, for everybody who reads that chat
  const layer = str(rowsOf(ctx.db, "SELECT layer FROM memory_facts WHERE id = ?", f.id)[0]?.["layer"]);
  const scope = layer === "agent" ? "space" : promo
    ? str(promo["status"]) === "approved"
      ? "space"
      : str(promo["status"]) === "pending"
        ? "proposed"
        : "you"
    : "you";
  // is it among the ones sent to every chat: the person's current lessons for this agent, newest first, as many as fit
  let sent: boolean | undefined;
  const mine = rowsOf(
    ctx.db,
    "SELECT * FROM memory_facts WHERE layer = 'person' AND owner_ref = (SELECT owner_ref FROM memory_facts WHERE id = ?) AND agent_id = (SELECT agent_id FROM memory_facts WHERE id = ?) AND kind = ? AND status = 'current'",
    f.id,
    f.id,
    LESSON,
  );
  if (mine.length > 0) {
    const live = mine
      .map((r) => readFact(ctx, r))
      .sort((a, b) => b.learnedAt - a.learnedAt || a.id.localeCompare(b.id));
    const at = live.findIndex((x) => x.id === f.id);
    if (at >= 0) sent = at < lessonsThatFit(live.map((x) => x.text));
  }
  return { ...(HOWS.has(how) || how === "heart" ? { how: how as LessonHow } : {}), used, scope, ...(sent !== undefined ? { sent } : {}) };
}
