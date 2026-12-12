// What a chat keeps between engine sessions (lane l-sessions):
//   engine_cli_sessions   the CLI engine's own session id per chat, agent, person and engine (Claude Code `--resume <id>`, Codex `exec resume <id>`, Grok `--resume <id>`), written each time the
//                         engine names a new one and read when the chat's next session opens, so a daemon restart or a pool eviction resumes the engine's own context instead of starting over.
//                         The session files the CLI keeps live in the person's engine home (<scratch>/home, sandbox.ts), which outlives turns and restarts.
//   engine_compact_keep   "Keep this every time" of a chat: what every compaction of it keeps, the person's own and the engine's automatic ones.
//   engine_compactions    the latest compaction of a chat for one agent: how it was done (the engine's own, or Vyre's summary), what stands for the turns before it, and the context it left, for the meter.
//   engine_session_rows   the engine loop's own log of a chat for one agent and person (agent/src/engine/store.ts), append-only: one row per entry (a chat message, an assistant step, a tool
//                         result) and a `mark` row per compaction. A step's save is the insert of its rows; a load reads from the newest mark on, and a mark removes the rows before it. So a
//                         key session goes on after a restart instead of being rebuilt from the chat. An edit or a delete in the chat changes or removes the row that holds the message
//                         (followEdit, followDelete); a message a summary was made from erases that log instead, since a summary cannot be edited. Forgotten with the engine session ids.
//   engine_session_covered  which chat messages a log's compaction summary was made from (written when a mark removes their rows): an edit, a delete or a retention purge of one of
//                         them erases that log, even when the chat and the engine no longer know where the message was.
//   engine_session_blobs  a tool result over 32 KB, kept once by its hash; its row holds the hash. Pictures are never in a row: a user row names its files by id.
// The tables are created here with CREATE TABLE IF NOT EXISTS, the way the other engine_* helper tables are (handlers/usage.ts), so no migration list changes. No value here is a secret.
import type { Db } from "./projections.ts";
import { sha256b64 } from "../../kernel/src/seal/wire.ts";
import type { LogKey, LogRow, SessionStore } from "../../agent/src/engine/store.ts";
import type { Msg } from "../../agent/src/drivers/api/types.ts";
import { attachedFiles } from "../../agent/src/turn-engine/attached.ts";

const ready = new WeakSet<object>();
function ensure(db: Db): void {
  if (ready.has(db)) return;
  db.run(
    "CREATE TABLE IF NOT EXISTS engine_cli_sessions (thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, person TEXT NOT NULL, driver TEXT NOT NULL, session_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (thread_id, agent_id, person, driver))",
  );
  db.run(
    "CREATE TABLE IF NOT EXISTS engine_compact_keep (thread_id TEXT PRIMARY KEY, keep TEXT NOT NULL, by_principal TEXT NOT NULL, at INTEGER NOT NULL)",
  );
  db.run(
    "CREATE TABLE IF NOT EXISTS engine_compactions (thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, how TEXT NOT NULL, up_to_seq INTEGER NOT NULL, summary TEXT NOT NULL, keep TEXT NOT NULL, used INTEGER, win INTEGER, at INTEGER NOT NULL, PRIMARY KEY (thread_id, agent_id))",
  );
  db.run(
    "CREATE TABLE IF NOT EXISTS engine_session_rows (thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, person TEXT NOT NULL, n INTEGER NOT NULL, kind TEXT NOT NULL, message_id TEXT, chat_seq INTEGER, blob TEXT, body TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (thread_id, agent_id, person, n))",
  );
  db.run(
    "CREATE INDEX IF NOT EXISTS engine_session_rows_kind ON engine_session_rows (thread_id, agent_id, person, kind, n)",
  );
  db.run(
    "CREATE INDEX IF NOT EXISTS engine_session_rows_message ON engine_session_rows (message_id) WHERE message_id IS NOT NULL",
  );
  db.run("CREATE INDEX IF NOT EXISTS engine_session_rows_blob ON engine_session_rows (blob) WHERE blob IS NOT NULL");
  db.run(
    "CREATE TABLE IF NOT EXISTS engine_session_covered (thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, person TEXT NOT NULL, message_id TEXT NOT NULL, PRIMARY KEY (thread_id, agent_id, person, message_id))",
  );
  db.run("CREATE INDEX IF NOT EXISTS engine_session_covered_message ON engine_session_covered (message_id)");
  db.run(
    "CREATE TABLE IF NOT EXISTS engine_session_blobs (hash TEXT PRIMARY KEY, body TEXT NOT NULL, at INTEGER NOT NULL)",
  );
  ready.add(db);
}

/** Whose engine session it is: one chat, one agent, the person it runs for, one engine. Two people in one chat never share an engine session (their access differs). */
export interface SessionKey {
  threadId: string;
  agentId: string;
  person: string;
  driver: string;
}

/** A session that belongs to no chat (an automation's AI step, a one-shot job) is not kept: nothing would resume it. */
export const keepsSession = (k: { threadId: string; tools?: "none" }): boolean =>
  k.tools !== "none" && !k.threadId.startsWith("oneshot_");

export function resumeId(db: Db, k: SessionKey): string | null {
  ensure(db);
  const r = (
    db.all(
      "SELECT session_id FROM engine_cli_sessions WHERE thread_id = ? AND agent_id = ? AND person = ? AND driver = ?",
      k.threadId,
      k.agentId,
      k.person,
      k.driver,
    ) as Array<{ session_id: string }>
  )[0];
  return r ? r.session_id : null;
}

/** Keep the engine's session id (null forgets it). */
export function saveResumeId(db: Db, k: SessionKey, sessionId: string | null, now: number): void {
  ensure(db);
  if (sessionId === null || sessionId === "") {
    db.run(
      "DELETE FROM engine_cli_sessions WHERE thread_id = ? AND agent_id = ? AND person = ? AND driver = ?",
      k.threadId,
      k.agentId,
      k.person,
      k.driver,
    );
    return;
  }
  db.run(
    "INSERT OR REPLACE INTO engine_cli_sessions (thread_id, agent_id, person, driver, session_id, at) VALUES (?, ?, ?, ?, ?, ?)",
    k.threadId,
    k.agentId,
    k.person,
    k.driver,
    sessionId.slice(0, 200),
    now,
  );
}

/** Forget every engine session of an agent in a chat (Vyre compacted it, or the people in it changed: the next turn starts a new one from the chat). Returns how many were forgotten. */
export function forgetSessions(db: Db, threadId: string, agentId: string): number {
  ensure(db);
  const ids = db.run("DELETE FROM engine_cli_sessions WHERE thread_id = ? AND agent_id = ?", threadId, agentId).changes;
  const logs = db.run("DELETE FROM engine_session_rows WHERE thread_id = ? AND agent_id = ?", threadId, agentId).changes;
  db.run("DELETE FROM engine_session_covered WHERE thread_id = ? AND agent_id = ?", threadId, agentId);
  if (logs > 0) dropLooseBlobs(db);
  return ids + logs;
}

/** A tool result longer than this is kept once in engine_session_blobs and its row names it. */
export const BLOB_OVER = 32 * 1024;

const KEY = "thread_id = ? AND agent_id = ? AND person = ?";
const keyArgs = (k: LogKey): unknown[] => [k.threadId, k.agentId, k.person];

/** The rows of a log from its newest mark on, oldest first; null when there is none. */
export function loadRows(db: Db, k: LogKey): LogRow[] | null {
  ensure(db);
  const got = db.all(
    `SELECT r.kind, r.body, r.blob, b.body AS big FROM engine_session_rows r LEFT JOIN engine_session_blobs b ON b.hash = r.blob
     WHERE r.${KEY.replace(/ AND /g, " AND r.")} AND r.n >= COALESCE((SELECT MAX(n) FROM engine_session_rows WHERE ${KEY} AND kind = 'mark'), 0) ORDER BY r.n`,
    ...keyArgs(k),
    ...keyArgs(k),
  ) as Array<{ kind: string; body: string; blob: string | null; big: string | null }>;
  if (got.length === 0) return null;
  const out: LogRow[] = [];
  for (const g of got) {
    try {
      const row = JSON.parse(g.body) as LogRow;
      if (g.blob !== null && row.kind === "msg" && row.msg.role === "tool") {
        // a result whose blob is gone (an erase between the two reads) reads as empty, never as a fault
        row.msg = { ...row.msg, content: g.big ?? "" };
      }
      out.push(row);
    } catch {
      // a row this version cannot read: the loop counts the log as unreadable and the next send builds from the chat
      throw new Error("a session log row could not be read");
    }
  }
  return out;
}

/**
 * Adds rows at the end of a log: one small insert each, whatever the log's length. A mark removes the rows before it. One append is all or nothing, one transaction through the
 * module database's batch (host/src/ctx/db.ts): a process killed between an assistant step and its tool results leaves neither, never a call with no result. A database with no
 * transactions has no batch; there the loop's settle at load (engine/loop.ts) is what keeps an unanswered call from being sent.
 */
export function appendRows(db: Db, k: LogKey, rows: readonly LogRow[], now: number): void {
  ensure(db);
  const batch = (db as Db & { batch?: <T>(fn: () => T) => T }).batch;
  if (batch) batch.call(db, () => appendEach(db, k, rows, now));
  else appendEach(db, k, rows, now);
}

function appendEach(db: Db, k: LogKey, rows: readonly LogRow[], now: number): void {
  for (const row of rows) {
    let blob: string | null = null;
    let body: LogRow = row;
    if (row.kind === "msg" && row.msg.role === "tool" && row.msg.content.length > BLOB_OVER) {
      blob = sha256b64(row.msg.content);
      db.run("INSERT OR IGNORE INTO engine_session_blobs (hash, body, at) VALUES (?, ?, ?)", blob, row.msg.content, now);
      body = { ...row, msg: { ...row.msg, content: "" } };
    }
    db.run(
      `INSERT INTO engine_session_rows (thread_id, agent_id, person, n, kind, message_id, chat_seq, blob, body, at)
       VALUES (?, ?, ?, (SELECT COALESCE(MAX(n), 0) + 1 FROM engine_session_rows WHERE ${KEY}), ?, ?, ?, ?, ?, ?)`,
      ...keyArgs(k),
      ...keyArgs(k),
      row.kind,
      row.kind === "msg" ? (row.messageId ?? null) : null,
      row.chatSeq ?? null,
      blob,
      JSON.stringify(body),
      now,
    );
    if (row.kind === "mark") {
      // the messages whose rows this mark removes: its summary was made from them (a mark with nothing in it only makes an old log unread, and what it covered goes)
      if (row.base.length === 0) db.run(`DELETE FROM engine_session_covered WHERE ${KEY}`, ...keyArgs(k));
      else
        db.run(
          `INSERT OR IGNORE INTO engine_session_covered (thread_id, agent_id, person, message_id)
           SELECT thread_id, agent_id, person, message_id FROM engine_session_rows
           WHERE ${KEY} AND message_id IS NOT NULL AND n < (SELECT MAX(n) FROM engine_session_rows WHERE ${KEY} AND kind = 'mark')`,
          ...keyArgs(k),
          ...keyArgs(k),
        );
      db.run(
        `DELETE FROM engine_session_rows WHERE ${KEY} AND n < (SELECT MAX(n) FROM engine_session_rows WHERE ${KEY} AND kind = 'mark')`,
        ...keyArgs(k),
        ...keyArgs(k),
      );
      dropLooseBlobs(db);
    }
  }
}

function dropLooseBlobs(db: Db): void {
  db.run(
    "DELETE FROM engine_session_blobs WHERE NOT EXISTS (SELECT 1 FROM engine_session_rows r WHERE r.blob = engine_session_blobs.hash)",
  );
}

/** Every log whose summary was made from this message is erased (rows and what they covered): a summary cannot be edited, so the next send builds from the chat. */
function eraseCovered(db: Db, messageId: string): number {
  const keys = db.all(
    "SELECT thread_id, agent_id, person FROM engine_session_covered WHERE message_id = ?",
    messageId,
  ) as Array<{ thread_id: string; agent_id: string; person: string }>;
  let n = 0;
  for (const k of keys) {
    const args = [k.thread_id, k.agent_id, k.person];
    n += db.run(`DELETE FROM engine_session_rows WHERE ${KEY}`, ...args).changes;
    db.run(`DELETE FROM engine_session_covered WHERE ${KEY}`, ...args);
  }
  return n;
}

/**
 * A chat message was edited: every log row that holds it reads the new words (the words in front of it, "Ana: ", stay), and a log whose summary was made from it is erased.
 * Returns how many rows changed or went.
 */
export function followEdit(db: Db, threadId: string, messageId: string, body: string): number {
  ensure(db);
  const rows = db.all(
    "SELECT thread_id, agent_id, person, n, body FROM engine_session_rows WHERE thread_id = ? AND message_id = ?",
    threadId,
    messageId,
  ) as Array<{ thread_id: string; agent_id: string; person: string; n: number; body: string }>;
  let changed = 0;
  for (const r of rows) {
    const row = JSON.parse(r.body) as LogRow;
    if (row.kind !== "msg" || row.msg.role === "tool") continue;
    const text = `${row.prefix ?? ""}${body}`;
    let msg: Msg;
    if (row.msg.role === "user") {
      // a row that carried the asker's files reads them from the edited words: an attachment line taken out goes with it
      const { files: had, ...rest } = row.msg;
      const files = had !== undefined ? attachedFiles(body) : [];
      msg = { ...rest, text, ...(files.length > 0 ? { files } : {}) };
    } else msg = { ...row.msg, text };
    const next: LogRow = { ...row, msg };
    changed += db.run(
      "UPDATE engine_session_rows SET body = ? WHERE thread_id = ? AND agent_id = ? AND person = ? AND n = ?",
      JSON.stringify(next),
      r.thread_id,
      r.agent_id,
      r.person,
      r.n,
    ).changes;
  }
  return changed + eraseCovered(db, messageId);
}

/** A whole log goes: its rows and what its summaries covered. */
function eraseLog(db: Db, k: { thread_id: string; agent_id: string; person: string }): number {
  const args = [k.thread_id, k.agent_id, k.person];
  const n = db.run(`DELETE FROM engine_session_rows WHERE ${KEY}`, ...args).changes;
  db.run(`DELETE FROM engine_session_covered WHERE ${KEY}`, ...args);
  return n;
}

/** Who wrote a chat message and where, from the engine's own copy of the chat (engine_messages); null when the engine never had it. */
function authorOf(db: Db, messageId: string): { threadId: string; kind: string; id: string } | null {
  try {
    const r = db.all("SELECT thread_id, author_kind, author_id FROM engine_messages WHERE id = ?", messageId) as Array<{
      thread_id: string;
      author_kind: string;
      author_id: string;
    }>;
    return r[0] ? { threadId: r[0].thread_id, kind: r[0].author_kind, id: r[0].author_id } : null;
  } catch {
    return null;
  }
}

/**
 * Chat messages were deleted or purged, or a whole chat was erased. Any log the change touches is erased whole, and its next send builds from the chat as it now stands (what
 * main always did), so nothing deleted survives in a row, a summary, a tool result or a blob:
 *   - a log holding a row of the message, or whose summary was made from it (engine_session_covered);
 *   - every log of the agent in that chat, when the agent wrote the message: its own replies and tool results carry no message id, so they are found by author (read from
 *     the engine's copy of the chat, which still has the message when this runs);
 *   - every log of the chat, when the change names the chat (a delete names it, an erased chat is the chat).
 * Returns how many rows went.
 */
export function followDelete(
  db: Db,
  what: { threadId: string } | { messageIds: readonly string[]; threadId?: string },
): number {
  ensure(db);
  const keys = new Map<string, { thread_id: string; agent_id: string; person: string }>();
  const add = (rows: unknown[]): void => {
    for (const r of rows as Array<{ thread_id: string; agent_id: string; person: string }>)
      keys.set(`${r.thread_id}|${r.agent_id}|${r.person}`, r);
  };
  const whole = (threadId: string): void =>
    add(db.all("SELECT DISTINCT thread_id, agent_id, person FROM engine_session_rows WHERE thread_id = ?", threadId));
  if (!("messageIds" in what)) whole(what.threadId);
  else {
    if (what.threadId !== undefined && what.threadId !== "") whole(what.threadId);
    for (const id of what.messageIds) {
      add(db.all("SELECT DISTINCT thread_id, agent_id, person FROM engine_session_rows WHERE message_id = ?", id));
      add(db.all("SELECT thread_id, agent_id, person FROM engine_session_covered WHERE message_id = ?", id));
      const a = authorOf(db, id);
      if (a && a.kind === "agent")
        add(
          db.all(
            "SELECT DISTINCT thread_id, agent_id, person FROM engine_session_rows WHERE thread_id = ? AND agent_id = ?",
            a.threadId,
            a.id,
          ),
        );
    }
  }
  let n = 0;
  for (const k of keys.values()) n += eraseLog(db, k);
  if ("messageIds" in what) for (const id of what.messageIds) db.run("DELETE FROM engine_session_covered WHERE message_id = ?", id);
  if (n > 0) dropLooseBlobs(db);
  return n;
}

/** The engine loop's store over this database. */
export const logStore = (db: Db, now: () => number): SessionStore => ({
  load: (k) => loadRows(db, k),
  append: (k, rows) => appendRows(db, k, rows, now()),
});

export const KEEP_MAX = 2_000;

/** "Keep this every time" of a chat, or "" when none is set. */
export function keepEvery(db: Db, threadId: string): string {
  ensure(db);
  const r = (
    db.all("SELECT keep FROM engine_compact_keep WHERE thread_id = ?", threadId) as Array<{ keep: string }>
  )[0];
  return r ? r.keep : "";
}

/** Set it; empty clears it. */
export function setKeepEvery(db: Db, threadId: string, keep: string, by: string, now: number): string {
  ensure(db);
  const k = keep.trim().slice(0, KEEP_MAX);
  if (k === "") db.run("DELETE FROM engine_compact_keep WHERE thread_id = ?", threadId);
  else
    db.run(
      "INSERT OR REPLACE INTO engine_compact_keep (thread_id, keep, by_principal, at) VALUES (?, ?, ?, ?)",
      threadId,
      k,
      by,
      now,
    );
  return k;
}

/** What one compaction keeps: the words asked for this time, then the chat's standing ones when they say something else. */
export function keepFor(now: string | undefined, every: string): string {
  const parts = [now?.trim() ?? "", every.trim()].filter((x) => x !== "");
  return [...new Set(parts)].join("; ").slice(0, KEEP_MAX);
}

/**
 * The latest compaction of a chat for one agent. `engine`: the engine compacted its own context (Claude Code), and nothing about the turns changes. `vyre`: Vyre wrote the summary and the engine
 * session was restarted from it; from then on what an engine is sent of the chat starts after `upToSeq`, with `summary` standing for the rest.
 */
export interface Compaction {
  threadId: string;
  agentId: string;
  how: "engine" | "vyre";
  upToSeq: number;
  summary: string;
  keep: string;
  used: number | null;
  window: number | null;
  at: number;
}

export function lastCompaction(db: Db, threadId: string, agentId: string): Compaction | null {
  ensure(db);
  const r = (
    db.all("SELECT * FROM engine_compactions WHERE thread_id = ? AND agent_id = ?", threadId, agentId) as Array<
      Record<string, unknown>
    >
  )[0];
  if (!r) return null;
  const n = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
  return {
    threadId,
    agentId,
    how: r["how"] === "engine" ? "engine" : "vyre",
    upToSeq: Number(r["up_to_seq"] ?? 0),
    summary: String(r["summary"] ?? ""),
    keep: String(r["keep"] ?? ""),
    used: n(r["used"]),
    window: n(r["win"]),
    at: Number(r["at"] ?? 0),
  };
}

export function saveCompaction(db: Db, c: Compaction): void {
  ensure(db);
  db.run(
    "INSERT OR REPLACE INTO engine_compactions (thread_id, agent_id, how, up_to_seq, summary, keep, used, win, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    c.threadId,
    c.agentId,
    c.how,
    Math.trunc(c.upToSeq),
    c.summary,
    c.keep,
    c.used === null ? null : Math.trunc(c.used),
    c.window === null ? null : Math.trunc(c.window),
    c.at,
  );
}
