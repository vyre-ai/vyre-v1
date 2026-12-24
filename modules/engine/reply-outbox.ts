// An agent's answers on their way to the chat (0030_reply_outbox.sql). Saved in the step that marks the work done, taken out when the chat has them, and posted again at the next start when a killed server left them.
import type { AgentPost } from "./handlers/bridge.ts";
import { ensure } from "./projections.ts";
import type { Db } from "./projections.ts";

export interface OutReply {
  agentId: string;
  turnId: string;
  /** complete: who it speaks for and what pays are in it, because after a restart nobody remembers */
  post: AgentPost;
  /** ids of the messages for the cards that do not fit in the first one */
  moreIds: string[];
}
export interface ReplyOutbox {
  save(r: OutReply): void;
  drop(messageId: string): void;
  left(): OutReply[];
}

/** An answer nobody could post for this long is let go: its chat is gone, or its agent may not speak there any more. */
const KEEP_MS = 7 * 24 * 3600 * 1000;

export function sqlReplyOutbox(db: Db, now: () => number): ReplyOutbox {
  ensure(db);
  return {
    save(r) {
      db.run(
        "INSERT OR REPLACE INTO engine_reply_outbox (message_id, thread_id, agent_id, turn_id, post, more_ids, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        r.post.clientId,
        r.post.threadId,
        r.agentId,
        r.turnId,
        JSON.stringify(r.post),
        JSON.stringify(r.moreIds),
        now(),
      );
    },
    drop(messageId) {
      db.run("DELETE FROM engine_reply_outbox WHERE message_id = ?", messageId);
    },
    left() {
      db.run("DELETE FROM engine_reply_outbox WHERE at < ?", now() - KEEP_MS);
      const rows = db.all(
        "SELECT agent_id, turn_id, post, more_ids FROM engine_reply_outbox ORDER BY at, rowid",
      ) as Array<{ agent_id: string; turn_id: string; post: string; more_ids: string }>;
      return rows.map((r) => ({
        agentId: r.agent_id,
        turnId: r.turn_id,
        post: JSON.parse(r.post) as AgentPost,
        moreIds: JSON.parse(r.more_ids) as string[],
      }));
    },
  };
}
