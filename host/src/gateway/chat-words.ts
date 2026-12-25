// An agent from outside posts in a chat. Its words reach the people who read that chat, not the whole company, so the door asks about them alone (tasks.words_shut with `chat`). And a stranger's words stay where
// the stranger is: carried from one chat to another they wait for a yes, however open both are.
import { alwaysOutside, fromOutside } from "../../../lib/text-from.ts";

interface Reads {
  all(sql: string, ...args: unknown[]): unknown[];
}
type Read = { type: string; id: string | null };

/** The calls that only put words in a chat: a new message, other words in an old one, another title, what came out of a done thread. Each with all it may hold; anything more (a file, a card) may open something to the readers, and keeps the strict question. */
const PLAIN: ReadonlyMap<string, { words: string; holds: ReadonlySet<string> }> = new Map([
  ["chat.post", { words: "body", holds: new Set(["threadId", "body", "idempotencyKey"]) }],
  ["chat.edit", { words: "body", holds: new Set(["threadId", "messageId", "body", "idempotencyKey"]) }],
  ["threads.close", { words: "result", holds: new Set(["threadId", "how", "result", "idempotencyKey"]) }],
  ["threads.update", { words: "title", holds: new Set(["threadId", "title", "idempotencyKey"]) }],
]);

/** The chat this call only puts words in; null for every other call. */
export function plainPost(cap: string, input: unknown): string | null {
  const plain = PLAIN.get(cap);
  if (plain === undefined || typeof input !== "object" || input === null) return null;
  const given = input as Record<string, unknown>;
  const { threadId } = given;
  if (typeof threadId !== "string" || typeof given[plain.words] !== "string") return null;
  return Object.entries(given).every(([k, v]) => v === undefined || plain.holds.has(k)) ? threadId : null;
}

/** Can the person say yes to these words? The call then runs as them, and nobody changes a message somebody else wrote: so a change is refused at once, and nobody is asked for nothing. */
export const mayBeAsked = (cap: string): boolean => cap !== "chat.edit";

/** Did the agent read a stranger's words anywhere but in this chat? `chain`: a chat and those it hangs under. */
export function strangersElsewhere(db: Reads, reads: readonly Read[], threadId: string, chain: (id: string) => string[]): boolean {
  const here = new Set(chain(threadId));
  const ids = reads.flatMap((r) => (r.id === null || (r.type === "thread" && chain(r.id).some((x) => here.has(x))) ? [] : [r.id]));
  // a chat a stranger's words came into is marked itself (gate_taint), so the messages in it need no look of their own
  return ids.some(alwaysOutside) || fromOutside(db, ids).size > 0;
}
