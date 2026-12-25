// Which message a person answers (slide to answer), for the agent that gets the turn. Read each turn as the person who asks, never kept: a message that was deleted, or that they may not read, is not told.
import { labelFrame } from "../../lib/helper-result.ts";
import type { StoredMessage } from "../../agent/src/turn-engine/types.ts";

interface Read {
  body?: string;
  replyTo?: string;
  author?: { id?: string };
}
/** The newest messages of one turn that are looked up. */
const LOOKED_AT = 5;

export async function answeredMessages(
  messages: readonly (StoredMessage | null)[],
  /** The chat the turn is in, then the one it hangs in: a turn in a thread may have been asked for in the chat above. */
  threads: readonly string[],
  /** One message as the person who asks, or nothing. */
  read: (threadId: string, messageId: string) => Promise<Read | undefined>,
  who: (id: string) => string,
  short: (text: string, most: number) => string,
): Promise<string> {
  const lineOf = async (m: StoredMessage): Promise<string | undefined> => {
    for (const threadId of threads) {
      const own = await read(threadId, m.id);
      if (!own) continue;
      const to = own.replyTo === undefined ? undefined : await read(threadId, own.replyTo);
      const words = short(to?.body ?? "", 600);
      return words === "" ? undefined : `"${short(m.body, 80)}" answers what ${who(to?.author?.id ?? "")} wrote: ${words}`;
    }
    return undefined;
  };
  const typed = messages.filter((m): m is StoredMessage => m?.author.kind === "person").slice(-LOOKED_AT);
  const lines = (await Promise.all(typed.map(lineOf))).filter((l) => l !== undefined);
  return lines.length === 0 ? "" : labelFrame("answered", "A message in this turn answers an earlier one.", lines.join("\n"));
}

/** What a message answers, for an agent that gets it while it works: such a message joins a turn whose context is already built. In memory only: after a restart the turn runs again and its context tells it. */
interface Answered {
  /** who wrote the answered message */
  agentId: string;
  text: string;
}
const waiting = new Map<string, Answered>();
const WAITING_MOST = 200;
export function noteAnswered(messageId: string, a: Answered): void {
  waiting.set(messageId, a);
  for (const old of waiting.keys()) {
    if (waiting.size <= WAITING_MOST) break;
    waiting.delete(old);
  }
}
/** The note that goes in just before the message, or nothing. An agent's words, never the person's: a file named in the quote is no file of theirs. */
export function answeredNote(m: StoredMessage): StoredMessage | undefined {
  const a = waiting.get(m.id);
  if (!a) return undefined;
  return { id: `answers:${m.id}`, threadId: m.threadId, threadSeq: 0, author: { kind: "agent", id: a.agentId }, mentions: [], depth: 0, body: a.text };
}
