// Have agents really gone back and forth in this chat, not handed over once?
import type { ChatCtx } from "../projections.ts";

/** How far back is looked: more than any count of answers in a row a chat allows. */
const FAR = 100;

/** True when the speaker changed at least twice among the agents' messages since a person last wrote. */
export function backAndForth(db: ChatCtx["db"], threadId: string): boolean {
  const rows = db.all("SELECT author, kind, depth FROM chat_message WHERE thread = ? ORDER BY threadSeq DESC LIMIT ?", threadId, FAR) as Array<{ author: string; kind: string; depth: number | null }>;
  let changes = 0;
  let after: string | undefined;
  for (const m of rows) {
    if (m.kind === "system") continue;
    if (m.kind !== "agent") {
      if ((m.depth ?? 0) === 0) break;
      continue;
    }
    if (after !== undefined && after !== m.author) changes++;
    after = m.author;
  }
  return changes >= 2;
}

/** The round a chat stands at: that of its latest answer of an agent, or 0 once something began the count anew. A line an automation posted for an agent is passed over,
 * so all the lines of one job are one round, however many there are. */
export function roundOf(db: ChatCtx["db"], threadId: string): number {
  const row = db.all("SELECT depth FROM chat_message WHERE thread = ? AND kind <> 'system' AND (kind = 'agent' OR depth IS NULL OR depth = 0) ORDER BY threadSeq DESC LIMIT 1", threadId)[0] as { depth: number | null } | undefined;
  return row?.depth ?? 0;
}
