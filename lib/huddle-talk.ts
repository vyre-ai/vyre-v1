// What is said in a huddle, read by code and never by a model: who a sentence is put to, and whether a sound is a real interruption. Pure.
export interface Named {
  id: string;
  name: string;
}
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What may follow a name that opens a sentence for it to be a call: nothing, a mark, a question or a request. "Dex said that" is about Dex. Speech often comes without commas. */
const CALLS =
  "(?:\\s*(?:[,.:;!?]|$)|\\s+(?:(?:can|could|will|would|do|did|are|have|were|should|shall)\\s+(?:you|we|i)|is\\s+(?:that|it|this)|is\\s+there\\s+(?:a|an|any|anything)|i\\s+(?:need|want|would)|what(?:'?s)?|where(?:'?s)?|how(?:'?s)?|who|which|when|why|any|please|give|show|tell|check|find|send|make|draft|write|read|look|summari[sz]e|pull|add|remind|let|go|help|take|run|open|update|stop|wait)(?![\\p{L}\\p{N}_]))";
/** Where a sentence may begin: the start, or after a mark that ends the one before. */
const OPENS = "(?:^|[.?!;:])\\s*";

/** Is this name spoken TO, not about: opening a sentence with a call ("Sage, ...", "Sage can you", "hey Sage"), or set off at the end ("..., Sage?"). "I asked Sage, and they said no" is about Sage. */
export function addressed(text: string, name: string): boolean {
  const first = name.trim().split(/\s+/)[0] ?? "";
  if (first === "") return false;
  const n = esc(first);
  const edge = "(?![\\p{L}\\p{N}_])";
  return [
    `${OPENS}(?:hey|hi)[,\\s]+${n}${edge}`,
    `${OPENS}(?:(?:ok|okay|and|so|thanks)[,\\s]+)?${n}${edge}${CALLS}`,
    `,\\s*${n}\\s*(?:[.?!]|$)`,
    `(?<![\\p{L}\\p{N}_])${n}\\s*\\?\\s*$`,
  ].some((p) => new RegExp(p, "iu").test(text));
}

/**
 * Who a spoken line is put to, as chat mentions: the agents spoken to by name; else the people spoken to by name (the chat then wakes nobody: people are talking to each other);
 * else nobody is named, and the chat answers as it does for typed words (the lead, or every agent for "both of you").
 */
export function spokenMentions(text: string, agents: readonly Named[], people: readonly Named[]): Array<{ kind: "agent" | "person"; id: string }> {
  const a = agents.filter((x) => addressed(text, x.name));
  if (a.length > 0) return a.map((x) => ({ kind: "agent" as const, id: x.id }));
  return people.filter((x) => addressed(text, x.name)).map((x) => ({ kind: "person" as const, id: x.id }));
}

const BACKCHANNEL = new Set(["mm", "mmm", "mhm", "hm", "hmm", "uh", "um", "ah", "oh", "yeah", "yes", "yep", "ok", "okay", "right", "sure", "cool", "nice", "huh"]);
/** Is what has been heard so far enough to stop an agent that is speaking? A cough or an "mm, yeah" is not; "stop" or two real words are. */
export function isInterruption(partial: string): boolean {
  const words: string[] = partial.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.some((w) => w === "stop" || w === "wait")) return true;
  return words.filter((w) => !BACKCHANNEL.has(w)).length >= 2;
}
