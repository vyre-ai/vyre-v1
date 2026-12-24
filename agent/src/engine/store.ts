// The session's log (team/v1/DESIGN-one-engine.md parts 3 and 8): what the model has seen and done in a chat, step by step, kept on the Space so a session goes on after a server
// restart. The log is append-only: one row per entry (a chat message, an assistant step, a tool result), and a compaction is a `mark` row that holds the compacted head and says
// "read from here". A save is the insert of the rows a step added; a load reads from the newest mark on. The host keeps the rows in SQL (modules/engine/cli-sessions.ts
// engine_session_rows). The log is provider neutral (drivers/api/types.ts Msg), so it follows the person's turn to another account. One log per chat and agent (DESIGN-one-engine
// part 8 item 2, option A): every person in the chat goes on from the same log, the way a colleague in the room keeps the whole conversation. Each row names whose turn made it,
// and a result read for one person is shown to another only when they may read it themselves (engine/loop.ts screenFor).
import { pushMerged } from "../drivers/api/messages.ts";
import type { Msg } from "../drivers/api/types.ts";
import type { SessionSpec } from "../turn-engine/types.ts";

export interface LogKey {
  threadId: string;
  agentId: string;
  person: string;
}

/** One row of the log. */
export type LogRow =
  | {
      kind: "msg";
      msg: Msg;
      /** The chat message this row is (a person's message, or the agent's own reply as the chat holds it): an edit or a delete of it in the chat changes or removes the row. */
      messageId?: string;
      /** That message's place in the chat. The largest one in the log is the last chat message folded in: the next send adds only the ones after it. */
      chatSeq?: number;
      /** Read into the row before it when both are the person's (or both the agent's plain words): rows from the chat are joined this way, the loop's own rows are not. */
      join?: boolean;
      /** The words in front of the message body ("Ana: "), so an edit of the body keeps them. */
      prefix?: string;
      /** Whose message the row's files came from. A send reads a row's files only when it runs for that person (engine/loop.ts ownFiles), so a picture never reaches the model in someone else's turn, whoever shares the log. */
      filesOf?: string;
      /** Whose turn wrote this row: the person it ran for, who paid for the step and whose access its tool results were read with. Absent on rows from the chat. */
      asker?: string;
      /** Set only in a turn's own copy (never stored): this row stands as a line for the person the turn runs for. */
      withheld?: boolean;
      /** The row's words carry something a tool returned (the answer to a call a person approved, a note from a background job): another person's turn reads it only as one line. */
      fromResult?: boolean;
    }
  | {
      kind: "mark";
      /** The conversation up to here, compacted: the rows before this one are never read again. */
      base: Msg[];
      /** The last chat message the compaction covered. */
      chatSeq: number;
      /** The people whose tool results the compacted head was made from: a summary is shown to another person only when it holds nothing read for someone else. */
      askers?: string[];
      /** As on a msg row: set only in a turn's own copy. */
      withheld?: boolean;
      /** What the agent said after that message and before the compaction: in the chat as part of its reply, and in `base` only as summary, so the next send still knows it said it. */
      said?: string;
    };

/** Where logs are kept. Absent: the loop builds the conversation from the chat on every send, as the key route did before. */
export interface SessionStore {
  /** The rows from the newest mark on, oldest first; null or empty when there is no log. */
  load(k: LogKey): readonly LogRow[] | null | Promise<readonly LogRow[] | null>;
  /**
   * Add rows at the end. A mark among them makes every row before it unread (the store may remove those). `gen` is what `generation` said when the turn read its log: a store that
   * keeps one refuses the append with StaleLog when the conversation was erased since, and writes nothing.
   */
  append(k: LogKey, rows: readonly LogRow[], gen?: number): void | Promise<void>;
  /** How many times this conversation has been erased (an edit, a delete, an erased chat, a purge). A turn reads it before it loads. Absent: the store cannot tell. */
  generation?(k: LogKey): number | Promise<number>;
}

/** An append was refused: the conversation was erased after the turn read its log. The turn stops at its next step boundary and the next send builds from the chat. */
export class StaleLog extends Error {
  override name = "StaleLog";
  constructor() {
    super("this conversation was changed while the turn ran");
  }
}

/** The person part of the key of a log every person in the chat shares. */
export const SHARED = "*";

export const logKey = (spec: Pick<SessionSpec, "threadId" | "agent" | "asker">): LogKey => ({
  threadId: spec.threadId,
  agentId: spec.agent.id,
  person: SHARED,
});

/** A one-shot job, an automation's AI step and a lean call keep nothing: nothing would go on from them. */
export const keepsLog = (spec: Pick<SessionSpec, "threadId" | "tools" | "lean">): boolean =>
  spec.tools !== "none" && spec.lean !== true && !spec.threadId.startsWith("oneshot_");

/**
 * A step whose tool calls did not all get a result (Stop while a call ran, a call held for a person's yes) keeps its words and loses the calls, since every provider refuses a call
 * with no result. Results whose call is gone go too. Works on rows so a row keeps what it came from.
 */
export function settleRows(rows: readonly LogRow[]): LogRow[] {
  const out: LogRow[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.kind === "mark") {
      out.push(r);
      continue;
    }
    const m = r.msg;
    if (m.role === "tool") continue; // a result is kept only with the step that asked for it, below
    if (m.role === "user" || m.calls.length === 0) {
      out.push(r);
      continue;
    }
    const results: LogRow[] = [];
    while (true) {
      const next = rows[i + 1];
      if (!next || next.kind !== "msg" || next.msg.role !== "tool") break;
      i += 1;
      results.push(next);
    }
    const answered = new Set(results.map((x) => (x.kind === "msg" && x.msg.role === "tool" ? x.msg.callId : "")));
    if (m.calls.every((c) => answered.has(c.id))) {
      out.push(
        r,
        ...results.filter((x) => {
          const id = x.kind === "msg" && x.msg.role === "tool" ? x.msg.callId : null;
          return id !== null && m.calls.some((c) => c.id === id);
        }),
      );
    } else if (m.text !== "") out.push({ ...r, msg: { role: "assistant", text: m.text, calls: [] } });
  }
  return out;
}

/** The same rule on bare messages (a log built before rows, a compacted head). */
export function settle(messages: readonly Msg[]): Msg[] {
  return settleRows(messages.map((msg) => ({ kind: "msg", msg }))).map((r) => (r as { msg: Msg }).msg);
}

/** How many rows from the start are finished: every step among them has all of its results. A step still waiting is not saved until it is finished or the send ends. */
export function finishedRows(rows: readonly LogRow[]): number {
  let done = 0;
  let open = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.kind === "msg" && r.msg.role === "assistant" && r.msg.calls.length > 0) {
      if (open.size > 0) return done;
      open = new Set(r.msg.calls.map((c) => c.id));
      continue;
    }
    if (r.kind === "msg" && r.msg.role === "tool") {
      open.delete(r.msg.callId);
      if (open.size === 0) done = i + 1;
      continue;
    }
    if (open.size > 0) return done;
    done = i + 1;
  }
  return open.size > 0 ? done : rows.length;
}

/** The conversation the rows make, as the model reads it. Every provider wants it to open with the user: a chat that opens with the agent's reply reads it as an earlier reply. */
export function conversation(rows: readonly LogRow[]): Msg[] {
  const out: Msg[] = [];
  let fromChat = false;
  for (const r of rows) {
    if (r.kind === "mark") {
      out.length = 0;
      out.push(...r.base);
      fromChat = false;
      continue;
    }
    if (out.length === 0) fromChat = r.join === true;
    if (r.join) pushMerged(out, r.msg); // read the way the chat's messages are (drivers/api/messages.ts)
    else out.push(r.msg);
  }
  const first = out[0];
  if (fromChat && first && first.role === "assistant") out[0] = { role: "user", text: `(earlier reply) ${first.text}` };
  return out;
}

/** The last chat message the rows fold in. */
export function foldedSeq(rows: readonly LogRow[]): number {
  let n = 0;
  for (const r of rows) if (r.chatSeq !== undefined && r.chatSeq > n) n = r.chatSeq;
  return n;
}

/** What the agent said after the last chat message the rows fold in: its own chat messages after that are already in the log as its replies when these words explain them. */
export function saidSince(rows: readonly LogRow[]): string {
  const up = foldedSeq(rows);
  let from = 0;
  let said = "";
  rows.forEach((r, i) => {
    if (r.chatSeq !== undefined && r.chatSeq === up) {
      from = i + 1;
      said = r.kind === "mark" ? (r.said ?? "") : "";
    }
  });
  for (const r of rows.slice(from)) if (r.kind === "msg" && r.msg.role === "assistant") said += r.msg.text;
  return said;
}

/** What the agent posted into the chat with chat_post in the rows: each a message of its own in the chat, in its own words, but in the log only as a call's body. */
export function postedIn(rows: readonly LogRow[]): string[] {
  const out: string[] = [];
  for (const r of rows)
    if (r.kind === "msg" && r.msg.role === "assistant")
      for (const c of r.msg.calls)
        if (c.name === "chat_post") {
          const body = (c.input as { body?: unknown } | null)?.body;
          if (typeof body === "string" && body !== "") out.push(body);
        }
  return out;
}

/** A store in memory, for tests and for a computer with no database: it survives a session, not a process. `written` counts what each append wrote. */
export function createMemoryStore(): SessionStore & {
  rows: Map<string, LogRow[]>;
  written: Array<{ rows: number; bytes: number }>;
  /** Erase a conversation the way an edit or a delete does: its rows go and its generation moves. */
  erase(k: LogKey): void;
} {
  const rows = new Map<string, LogRow[]>();
  const gens = new Map<string, number>();
  const written: Array<{ rows: number; bytes: number }> = [];
  const id = (k: LogKey): string => `${k.threadId}|${k.agentId}|${k.person}`;
  return {
    rows,
    written,
    generation: (k) => gens.get(`${k.threadId}|${k.agentId}`) ?? 0,
    erase(k) {
      for (const key of [...rows.keys()]) if (key.startsWith(`${k.threadId}|${k.agentId}|`)) rows.delete(key);
      gens.set(`${k.threadId}|${k.agentId}`, (gens.get(`${k.threadId}|${k.agentId}`) ?? 0) + 1);
    },
    load(k) {
      const all = rows.get(id(k));
      if (!all) return null;
      let from = 0;
      all.forEach((r, i) => {
        if (r.kind === "mark") from = i;
      });
      return structuredClone(all.slice(from));
    },
    append(k, add, gen) {
      if (gen !== undefined && gen !== (gens.get(`${k.threadId}|${k.agentId}`) ?? 0)) throw new StaleLog();
      written.push({ rows: add.length, bytes: add.reduce((n, r) => n + JSON.stringify(r).length, 0) });
      const all = rows.get(id(k)) ?? [];
      all.push(...structuredClone(add));
      rows.set(id(k), all);
    },
  };
}
