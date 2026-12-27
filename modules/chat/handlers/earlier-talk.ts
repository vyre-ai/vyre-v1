// The talk before the one of now, as the list of chats shows it in one small line: its name, and the message it opens at.
import { NAMED, LINE } from "./fresh-context.ts";
import type { ChatCtx } from "../projections.ts";

/** An earlier talk stays in the list this long after its last words; search finds the older ones. */
const SHOWN_MS = 7 * 86_400_000;

export interface EarlierTalk {
  title: string;
  /** Its first message still there. */
  messageId: string;
  /** When something was last said in it. */
  at: number;
}

/** The newest earlier talk that had a name, or null when there is none, when it is too long ago, or when none of its words are left. `floor`: the reader may see nothing from before it, so not the name of a talk that began there either. */
export function earlierTalk(ctx: ChatCtx, threadId: string, floor: number): EarlierTalk | null {
  const line = ctx.db.all(
    "SELECT threadSeq AS seq, body FROM chat_message WHERE thread = ? AND kind = 'system' AND substr(body, 1, ?) = ? AND author LIKE 'usr_%' AND deleted_at IS NULL ORDER BY threadSeq DESC LIMIT 1",
    threadId,
    NAMED.length,
    NAMED,
  )[0] as { seq: number; body: string } | undefined;
  if (!line) return null;
  const from = ctx.db.all(
    "SELECT MAX(threadSeq) AS seq FROM chat_message WHERE thread = ? AND threadSeq < ? AND kind = 'system' AND (body = ? OR substr(body, 1, ?) = ?) AND author LIKE 'usr_%'",
    threadId,
    line.seq,
    LINE,
    NAMED.length,
    NAMED,
  )[0] as { seq: number | null };
  const end = (order: "ASC" | "DESC") =>
    ctx.db.all(
      `SELECT id, createdAt FROM chat_message WHERE thread = ? AND threadSeq > ? AND threadSeq < ? AND kind NOT IN ('system', 'quiet') AND deleted_at IS NULL ORDER BY threadSeq ${order} LIMIT 1`,
      threadId,
      from.seq ?? 0,
      line.seq,
    )[0] as { id: string; createdAt: number } | undefined;
  const first = end("ASC");
  const last = end("DESC");
  if (!first || !last || first.createdAt < floor || last.createdAt < ctx.now() - SHOWN_MS) return null;
  return { title: line.body.slice(NAMED.length), messageId: first.id, at: last.createdAt };
}
