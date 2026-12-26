// A new talk in a chat (#adk4agpw): words said from Home begin something new, with a line above them, and the agent starts clean below that line. The chat says where a talk starts (chat.talk); the turn
// engine cuts the messages. This file does the rest: what remembers the older talk between turns (the program's own session and its warm process, the engine's log, Vyre's summary of a long chat) is
// forgotten when a turn opens for another talk than the last one did. Going back to an older talk (a card answered late) is a change too. The new talk is written down only after the old one is gone, so a
// server that stops in between forgets again.
import type { EngineOptions } from "../../agent/src/turn-engine/engine.ts";
import type { EngineSession, OpenSession } from "../../agent/src/turn-engine/types.ts";
import { forgetCompaction, forgetSessions, keepsSession } from "./cli-sessions.ts";
import type { Db } from "./projections.ts";

type Call = (cap: string, input: unknown, as?: string) => Promise<unknown>;

const ready = new WeakSet<object>();
function ensure(db: Db): void {
  if (ready.has(db)) return;
  db.run(
    "CREATE TABLE IF NOT EXISTS engine_talks (thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, first_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (thread_id, agent_id))",
  );
  ready.add(db);
}

/** The first message of the talk this agent's session holds. Empty: the chat as it was before any line. */
export function heldTalk(db: Db, threadId: string, agentId: string): string {
  ensure(db);
  const rows = db.all(
    "SELECT first_id FROM engine_talks WHERE thread_id = ? AND agent_id = ?",
    threadId,
    agentId,
  ) as Array<{ first_id: string }>;
  return rows[0]?.first_id ?? "";
}

/** Where the talk of a message starts and ends, asked of the chat by the server itself. When the chat can not say, the talk the agent was in stands. */
export function talkReader(
  db: Db,
  call: Call,
  log?: (msg: string, attrs?: Record<string, unknown>) => void,
): NonNullable<EngineOptions["talkOf"]> {
  return async ({ threadId, agentId, messageId }) => {
    try {
      return (await call("chat.talk", { threadId, ...(messageId === undefined ? {} : { messageId }) })) as {
        first?: string;
        until?: string;
      };
    } catch (e) {
      log?.("the start of a talk could not be read: the agent stays in the talk it was in", {
        threadId,
        error: e instanceof Error ? e.message : String(e),
      });
      const first = heldTalk(db, threadId, agentId);
      return first === "" ? {} : { first };
    }
  };
}

export interface FreshTalkDeps {
  db: Db;
  now(): number;
  /** Close the chat's idle warm processes (the pool's drop). */
  drop?(threadId: string): Promise<number>;
  log?(msg: string, attrs?: Record<string, unknown>): void;
}

export function withFreshTalk(open: OpenSession, d: FreshTalkDeps): OpenSession {
  return async (spec) => {
    const { talkFrom, threadId } = spec;
    const agentId = spec.agent.id;
    if (talkFrom !== undefined && keepsSession(spec) && heldTalk(d.db, threadId, agentId) !== talkFrom) {
      forgetSessions(d.db, threadId, agentId);
      forgetCompaction(d.db, threadId, agentId);
      try {
        await d.drop?.(threadId);
        d.db.run(
          "INSERT OR REPLACE INTO engine_talks (thread_id, agent_id, first_id, at) VALUES (?, ?, ?, ?)",
          threadId,
          agentId,
          talkFrom,
          d.now(),
        );
      } catch (e) {
        // the turn is not held up; the talk is not written down, so the next turn forgets again
        d.log?.("the older talk could not be forgotten whole; the next turn tries again", {
          threadId,
          agentId,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    return open(spec) as Promise<EngineSession>;
  };
}
