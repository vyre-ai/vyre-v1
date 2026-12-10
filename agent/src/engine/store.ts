// The session's log (team/v1/DESIGN-one-engine.md part 3): what the model has seen and done in a chat, step by step, kept on the Space so a session goes on after a server restart.
// The loop (loop.ts) loads it when a session opens and saves it after every finished step; the host keeps it in SQL (modules/engine/cli-sessions.ts engine_sessions). The log is
// provider neutral (drivers/api/types.ts Msg), so it follows the person's turn to another account. One log per chat, agent and person: two people never share one (their access differs).
import type { Msg } from "../drivers/api/types.ts";
import type { SessionSpec } from "../turn-engine/types.ts";

export interface LogKey {
  threadId: string;
  agentId: string;
  person: string;
}

export interface SessionLog {
  v: 1;
  /** The conversation as the model reads it, compaction included. Every tool call in it has its results. */
  messages: Msg[];
  /** The last chat message folded into the log: the next send adds only the ones after it. */
  upToSeq: number;
  /** What the agent said in the turns since `upToSeq` (its words, joined): its own chat messages after `upToSeq` that this explains are already in the log as its replies. */
  said: string;
  at: number;
}

/** Where logs are kept. Absent: the loop builds the conversation from the chat on every send, as the key route did before. */
export interface SessionStore {
  load(k: LogKey): SessionLog | null | Promise<SessionLog | null>;
  save(k: LogKey, log: SessionLog): void | Promise<void>;
}

export const logKey = (spec: Pick<SessionSpec, "threadId" | "agent" | "asker">): LogKey => ({
  threadId: spec.threadId,
  agentId: spec.agent.id,
  person: spec.asker,
});

/** A one-shot job, an automation's AI step and a lean call keep nothing: nothing would go on from them. */
export const keepsLog = (spec: Pick<SessionSpec, "threadId" | "tools" | "lean">): boolean =>
  spec.tools !== "none" && spec.lean !== true && !spec.threadId.startsWith("oneshot_");

/**
 * The log as it may be sent again: a step whose tool calls did not all get a result (Stop while a call ran, a call held for a person's yes) keeps its words and loses the calls,
 * since every provider refuses a call with no result. Results whose call is gone go too.
 */
export function settle(messages: readonly Msg[]): Msg[] {
  const out: Msg[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m || m.role === "tool") continue; // a result is kept only with the step that asked for it, below
    if (m.role === "user" || m.calls.length === 0) {
      out.push(m);
      continue;
    }
    const results: Msg[] = [];
    while (messages[i + 1]?.role === "tool") {
      i += 1;
      const r = messages[i];
      if (r) results.push(r);
    }
    const answered = new Set(results.map((r) => (r.role === "tool" ? r.callId : "")));
    if (m.calls.every((c) => answered.has(c.id))) {
      out.push(m, ...results.filter((r) => r.role === "tool" && m.calls.some((c) => c.id === r.callId)));
    } else if (m.text !== "") out.push({ role: "assistant", text: m.text, calls: [] });
  }
  return out;
}

/** The stored text back to a log; anything that is not a log of this version is no log (the next send builds from the chat). */
export function decodeLog(text: string | null | undefined): SessionLog | null {
  if (!text) return null;
  try {
    const j = JSON.parse(text) as Partial<SessionLog>;
    if (j.v !== 1 || !Array.isArray(j.messages) || typeof j.upToSeq !== "number") return null;
    return {
      v: 1,
      messages: j.messages,
      upToSeq: j.upToSeq,
      said: typeof j.said === "string" ? j.said : "",
      at: j.at ?? 0,
    };
  } catch {
    return null;
  }
}

export const encodeLog = (log: SessionLog): string => JSON.stringify(log);

/** A store in memory, for tests and for a computer with no database: it survives a session, not a process. */
export function createMemoryStore(): SessionStore & { rows: Map<string, string> } {
  const rows = new Map<string, string>();
  const id = (k: LogKey): string => `${k.threadId}|${k.agentId}|${k.person}`;
  return {
    rows,
    load: (k) => decodeLog(rows.get(id(k))),
    save(k, log) {
      rows.set(id(k), encodeLog(log));
    },
  };
}
