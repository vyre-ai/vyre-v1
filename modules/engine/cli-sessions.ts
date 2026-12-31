// What a chat keeps between engine sessions (lane l-sessions):
//   engine_cli_sessions   the CLI engine's own session id per chat, agent and engine (one session for an agent in a chat, whoever wrote to it: migrations/0025_session_rekey.sql) (Claude Code `--resume <id>`, Codex `exec resume <id>`, Grok `--resume <id>`), written each time the
//                         engine names a new one and read when the chat's next session opens, so a daemon restart or a pool eviction resumes the engine's own context instead of starting over.
//                         The session files the CLI keeps live in the person's engine home (<scratch>/home, sandbox.ts), which outlives turns and restarts.
//   engine_compact_keep   "Keep this every time" of a chat: what every compaction of it keeps, the person's own and the engine's automatic ones.
//   engine_compactions    the latest compaction of a chat for one agent: how it was done (the engine's own, or Vyre's summary), what stands for the turns before it, and the context it left, for the meter.
//   engine_session_rows   the engine loop's own log of a chat for one agent and person (agent/src/engine/store.ts), append-only: one row per entry (a chat message, an assistant step, a tool
//                         result) and a `mark` row per compaction. A step's save is the insert of its rows; a load reads from the newest mark on, and a mark removes the rows before it. So a
//                         key session goes on after a restart instead of being rebuilt from the chat. An edit or a delete in the chat erases the log that holds the message or was
//                         summarised from it (followEdit, followDelete), and the next send builds a new one from the chat. Forgotten with the engine session ids.
//   engine_session_covered  which chat messages a log's compaction summary was made from (written when a mark removes their rows): an edit, a delete or a retention purge of one of
//                         them erases that log, even when the chat and the engine no longer know where the message was.
//   engine_session_blobs  a tool result over 32 KB, kept once by its hash; its row holds the hash. Pictures are never in a row: a user row names its files by id.
// The tables are created here with CREATE TABLE IF NOT EXISTS, the way the other engine_* helper tables are (handlers/usage.ts), so no migration list changes. No value here is a secret.
import type { Db } from "./projections.ts";
import { sha256b64 } from "../../kernel/src/seal/wire.ts";
import { StaleLog } from "../../agent/src/engine/store.ts";
import { eraseChatTables, eraseConversationTables, eraseMessageRows } from "./erase.ts";
import type { LogKey, LogRow, SessionStore } from "../../agent/src/engine/store.ts";

const ready = new WeakSet<object>();
function ensure(db: Db): void {
  if (ready.has(db)) return;
  db.run(
    "CREATE TABLE IF NOT EXISTS engine_cli_sessions (thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, person TEXT NOT NULL DEFAULT '', driver TEXT NOT NULL, session_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (thread_id, agent_id, driver))",
  );
  try {
    db.all("SELECT shape FROM engine_cli_sessions WHERE thread_id = ?", "probe");
  } catch {
    db.run("ALTER TABLE engine_cli_sessions ADD COLUMN shape INTEGER NOT NULL DEFAULT 0");
  }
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
  db.run(
    "CREATE TABLE IF NOT EXISTS engine_session_gen (thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, gen INTEGER NOT NULL, PRIMARY KEY (thread_id, agent_id))",
  );
  ready.add(db);
}

/** The agent part of a generation that stands for every agent of a chat (an edit or delete bumps it, whichever agents have a log yet). */
const ANY_AGENT = "*";

function bump(db: Db, threadId: string, agentId: string): void {
  db.run(
    "INSERT INTO engine_session_gen (thread_id, agent_id, gen) VALUES (?, ?, 1) ON CONFLICT (thread_id, agent_id) DO UPDATE SET gen = gen + 1",
    threadId,
    agentId,
  );
}

/**
 * How many times the conversation of this agent in this chat has been erased. A turn reads it before it loads its log and every append carries it: an append that finds the number
 * changed is refused (StaleLog), so a turn that was running when a message was edited or deleted cannot write its old words back after the erase.
 */
export function generationOf(db: Db, k: { threadId: string; agentId: string }): number {
  ensure(db);
  const r = db.all(
    "SELECT COALESCE(SUM(gen), 0) AS g FROM engine_session_gen WHERE thread_id = ? AND agent_id IN (?, ?)",
    k.threadId,
    k.agentId,
    ANY_AGENT,
  ) as Array<{ g: number }>;
  return Number(r[0]?.g ?? 0);
}

/**
 * Whose engine session it is: one chat, one agent, one engine. It does not name the person: a session is a cache of the conversation, and the conversation's own log (store.ts) is what holds
 * what each person may read, so two people in one chat go on from the same session (DESIGN-threads-data B.5).
 */
export interface SessionKey {
  threadId: string;
  agentId: string;
  driver: string;
}

/** A session that belongs to no chat (an automation's AI step, a one-shot job) is not kept: nothing would resume it. */
export const keepsSession = (k: { threadId: string; tools?: "none" }): boolean =>
  k.tools !== "none" && !k.threadId.startsWith("oneshot_");

/**
 * Raised when Vyre's tools are shown to Claude in another way, or a name leaves the list (agent/src/mcp/server.ts ENGINE_LISTED). Claude's copy of a chat remembers the tools it was told of and, resumed,
 * says the missing ones are gone because their server disconnected, which the agent then tells the person. A chat begun with another number starts a new copy from Vyre's rows instead.
 */
const CLAUDE_SHAPE = 1;

export function resumeId(db: Db, k: SessionKey): string | null {
  ensure(db);
  const r = (
    db.all(
      "SELECT session_id, shape FROM engine_cli_sessions WHERE thread_id = ? AND agent_id = ? AND driver = ?",
      k.threadId,
      k.agentId,
      k.driver,
    ) as Array<{ session_id: string; shape: number }>
  )[0];
  if (!r || (k.driver === "claude_code" && Number(r.shape) !== CLAUDE_SHAPE)) return null;
  return r.session_id;
}

/** Every session of one engine that some chat would still go on in. */
export function resumeIds(db: Db, driver: string): string[] {
  ensure(db);
  const rows = db.all("SELECT session_id FROM engine_cli_sessions WHERE driver = ?", driver) as Array<{
    session_id: string;
  }>;
  return rows.map((r) => r.session_id);
}

/** Keep the engine's session id (null forgets it). */
export function saveResumeId(db: Db, k: SessionKey, sessionId: string | null, now: number): void {
  ensure(db);
  if (sessionId === null || sessionId === "") {
    db.run(
      "DELETE FROM engine_cli_sessions WHERE thread_id = ? AND agent_id = ? AND driver = ?",
      k.threadId,
      k.agentId,
      k.driver,
    );
    return;
  }
  db.run(
    "INSERT OR REPLACE INTO engine_cli_sessions (thread_id, agent_id, driver, session_id, at, shape) VALUES (?, ?, ?, ?, ?, ?)",
    k.threadId,
    k.agentId,
    k.driver,
    sessionId.slice(0, 200),
    now,
    CLAUDE_SHAPE,
  );
}

/** Forget Vyre's summary of an agent's chat (the next turn belongs to another talk). */
export function forgetCompaction(db: Db, threadId: string, agentId: string): void {
  ensure(db);
  db.run("DELETE FROM engine_compactions WHERE thread_id = ? AND agent_id = ?", threadId, agentId);
}

/** Forget every engine session of an agent in a chat (Vyre compacted it, or the people in it changed: the next turn starts a new one from the chat). Returns how many were forgotten. */
export function forgetSessions(db: Db, threadId: string, agentId: string): number {
  ensure(db);
  const ids = db.run("DELETE FROM engine_cli_sessions WHERE thread_id = ? AND agent_id = ?", threadId, agentId).changes;
  const logs = db.run("DELETE FROM engine_session_rows WHERE thread_id = ? AND agent_id = ?", threadId, agentId).changes;
  db.run("DELETE FROM engine_session_covered WHERE thread_id = ? AND agent_id = ?", threadId, agentId);
  bump(db, threadId, agentId);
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
export function appendRows(db: Db, k: LogKey, rows: readonly LogRow[], now: number, gen?: number): void {
  ensure(db);
  const batch = (db as Db & { batch?: <T>(fn: () => T) => T }).batch;
  const go = (): void => {
    // checked inside the transaction that writes: an erase that came after the turn read its log is seen here, and nothing is written
    if (gen !== undefined && generationOf(db, k) !== gen) throw new StaleLog();
    appendEach(db, k, rows, now);
  };
  if (batch) batch.call(db, go);
  else go();
}

function appendEach(db: Db, k: LogKey, rows: readonly LogRow[], now: number): void {
  for (const row of rows) {
    let blob: string | null = null;
    let body: LogRow = row;
    if (row.kind === "msg" && row.msg.role === "tool" && row.msg.content.length > BLOB_OVER) {
      blob = sha256b64(row.msg.content);
      // the kept body may have been cut for its age (cutOldResults): the same result read today is whole again
      db.run("INSERT INTO engine_session_blobs (hash, body, at) VALUES (?, ?, ?) ON CONFLICT (hash) DO UPDATE SET body = excluded.body, at = excluded.at", blob, row.msg.content, now);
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

/**
 * A chat message was edited. Like a delete, it ends every log that holds the old words: the log is erased whole (rows, summaries, what they covered) and the next send builds a
 * fresh one from the chat as it now stands, so the old words are in none of the tables the engine keeps for it: the log, its summaries, the compaction summary and the program's session ids (eraseConversation; what the engine copies of the chat itself, engine_messages, is the chat's own mirror and follows the chat) (DESIGN-engine-2 part 12 item 2). Before, the row that held the message
 * was rewritten in place, which edits history under a model that binds its reasoning to the conversation that made it. The words are not needed: the chat is the source. Returns how many rows went.
 */
export function followEdit(db: Db, threadId: string, messageId: string, body?: string): number {
  return erase(db, { messageIds: [messageId], threadId }, body ?? "");
}

/**
 * The one way a conversation's stored state is erased. It walks the registry of everything the engine stores about a conversation (erase.ts CONTENT, which a test keeps complete): the loop's log
 * with its marks, covered ids and loose blobs, the compaction summary Vyre wrote for a program engine, the program's session ids, and the room digest. It also bumps the conversation's
 * generation, so a turn that was running cannot write its old words back. Without `person` it is every person's log of the agent in that chat. An edit, a delete, an erased chat and a retention
 * purge all end here. The chat's "Keep this every time" (engine_compact_keep) is the person's own setting, not words of the chat, and stays. Returns the log rows that went.
 */
export function eraseConversation(db: Db, k: { threadId: string; agentId: string; person?: string }): number {
  ensure(db);
  const n = eraseConversationTables(db, k);
  bump(db, k.threadId, k.agentId);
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
let warmDrop: ((threadId: string) => void) | null = null;
/** The runtime says how to close the warm engine processes of a chat: an erase calls it for every chat it reaches, so a program that still holds the old words in memory does not go on with them. */
export function onConversationErased(fn: ((threadId: string) => void) | null): void {
  warmDrop = fn;
}
/** Close the warm engine processes of a chat, best effort: its stored state is already gone. */
export function closeWarm(threadId: string): void {
  try {
    warmDrop?.(threadId);
  } catch { // standard-ok: best effort by design: what failed is already handled, the comment says how
    /* the process ends by itself later */
  }
}
let messageHook: ((threadId: string, messageId: string, body?: string) => void) | null = null;
/**
 * The runtime says how to change the open chat's own copy of the words (the turn engine holds the chat in memory): called with the new body for an edit, with none for a delete or a purge.
 * Without it the next turn would read the old words again from memory after the log was rebuilt.
 */
export function onMessageChanged(fn: ((threadId: string, messageId: string, body?: string) => void) | null): void {
  messageHook = fn;
}

let reloadHook: ((threadId: string) => void) | null = null;
/** The runtime says how to make an open chat read its messages again from the engine's copy (a fold moved some). */
export function onThreadReload(fn: ((threadId: string) => void) | null): void {
  reloadHook = fn;
}
export function notifyThreadReload(threadId: string): void {
  try {
    reloadHook?.(threadId);
  } catch { // standard-ok: closing a warm process is best effort, its stored state is already gone
    /* the chat is read again when it is next opened */
  }
}

function erase(
  db: Db,
  what: { threadId: string } | { messageIds: readonly string[]; threadId?: string },
  edited?: string,
): number {
  ensure(db);
  const whole = new Set<string>(); // chats where every agent's conversation goes: named by the change, or found from the engine's copy of the message
  const keys = new Map<string, { thread_id: string; agent_id: string; person: string }>();
  const add = (rows: unknown[]): void => {
    for (const r of rows as Array<{ thread_id: string; agent_id: string; person: string }>)
      keys.set(`${r.thread_id}|${r.agent_id}|${r.person}`, r);
  };
  const ids = "messageIds" in what ? what.messageIds : [];
  const named = "messageIds" in what ? what.threadId : what.threadId;
  if (named !== undefined && named !== "") whole.add(named);
  const home = new Map<string, string>(); // message id -> its chat, where known
  for (const id of ids) {
    const a = authorOf(db, id);
    if (a) {
      whole.add(a.threadId);
      home.set(id, a.threadId);
    }
    // a message the engine never copied is found by where a log row or a summary held it
    add(db.all("SELECT DISTINCT thread_id, agent_id, person FROM engine_session_rows WHERE message_id = ?", id));
    add(db.all("SELECT thread_id, agent_id, person FROM engine_session_covered WHERE message_id = ?", id));
  }
  let n = 0;
  const agentsOf = (t: string): string[] => {
    const out = new Set<string>();
    for (const tbl of ["engine_session_rows", "engine_compactions", "engine_cli_sessions", "engine_room_digest"])
      try {
        for (const r of db.all(`SELECT DISTINCT agent_id FROM ${tbl} WHERE thread_id = ?`, t) as Array<{ agent_id: string }>) out.add(r.agent_id);
      } catch { // standard-ok: best effort by design: what failed is already handled, the comment says how
        /* a table not made yet holds nothing */
      }
    return [...out];
  };
  for (const t of whole) for (const a of agentsOf(t)) n += eraseConversation(db, { threadId: t, agentId: a });
  for (const k of keys.values()) if (!whole.has(k.thread_id)) n += eraseConversation(db, { threadId: k.thread_id, agentId: k.agent_id, person: k.person });
  const reached = new Set<string>([...whole, ...[...keys.values()].map((k) => k.thread_id)]);
  for (const t of reached) bump(db, t, ANY_AGENT);
  for (const id of ids) db.run("DELETE FROM engine_session_covered WHERE message_id = ?", id);
  if (edited === undefined) {
    // a delete or a purge: the engine's own copy of the message goes, and the open chat forgets it; a whole chat erased goes with what the engine kept per chat
    for (const id of ids) eraseMessageRows(db, id);
    if (!("messageIds" in what)) eraseChatTables(db, what.threadId);
  }
  for (const t of reached) closeWarm(t);
  for (const id of ids) {
    const t = home.get(id) ?? named;
    if (t === undefined) continue;
    try {
      messageHook?.(t, id, edited);
    } catch { // standard-ok: best effort by design: what failed is already handled, the comment says how
      /* the open chat is rebuilt from the engine's copy at its next opening */
    }
  }
  return n;
}

/**
 * Chat messages were deleted or purged, or a whole chat was erased. The engine's copy of each message goes, and so does everything stored from it, whole: when the chat is known (the change names it,
 * or the engine's copy says) every agent's conversation in it is erased, a log, a summary, a digest or a program session that only quotes the words included; when it is not known, the logs that held
 * the message by row or by summary. The next send builds from the chat as it now stands. Returns how many log rows went.
 */
export function followDelete(
  db: Db,
  what: { threadId: string } | { messageIds: readonly string[]; threadId?: string },
): number {
  return erase(db, what);
}

/** The engine loop's store over this database. */
export const logStore = (db: Db, now: () => number): SessionStore => ({
  load: (k) => loadRows(db, k),
  generation: (k) => generationOf(db, k),
  append: (k, rows, gen) => appendRows(db, k, rows, now(), gen),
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

/** How long full tool results stay before they are cut, in days. 0 keeps them for good. */
export const TOOL_DAYS_SETTING = "engine.chat_tool_days";
export async function chatToolDays(call: (cap: string, input: unknown) => Promise<unknown>): Promise<number> {
  const out = (await call("settings.get", { key: TOOL_DAYS_SETTING })) as { row?: { value?: unknown } } | undefined;
  const n = out?.row?.value;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : 30;
}

/** The same rule for an API key session's own log: a long tool result older than `days` is cut to its first 2000 letters. */
export function cutOldResults(db: Db, now: number, days: number): void {
  ensure(db);
  if (days <= 0) return;
  db.run(
    "UPDATE engine_session_blobs SET body = substr(body, 1, 2000) || ? WHERE length(body) > 2100 AND hash IN (SELECT blob FROM engine_session_rows WHERE blob IS NOT NULL GROUP BY blob HAVING MAX(at) < ?)",
    "\n[The rest of this result was removed because it is old.]",
    now - days * 24 * 3600 * 1000,
  );
}

const SLIM_TABLE = "CREATE TABLE IF NOT EXISTS engine_slim (home TEXT PRIMARY KEY, bytes INTEGER NOT NULL, freed INTEGER NOT NULL, at INTEGER NOT NULL)";

/** What the last run of one engine home left, and how much has been freed there in all. */
export function noteSlimmed(db: Db, home: string, did: { files: number; before: number; after: number }, now: number): void {
  if (did.files === 0) return;
  db.run(SLIM_TABLE);
  db.run(
    "INSERT INTO engine_slim (home, bytes, freed, at) VALUES (?, ?, ?, ?) ON CONFLICT (home) DO UPDATE SET bytes = excluded.bytes, freed = freed + excluded.freed, at = excluded.at",
    home,
    did.after,
    did.before - did.after,
    now,
  );
}

export function slimTotals(db: Db): { bytes: number; freed: number } {
  db.run(SLIM_TABLE);
  const [row] = db.all("SELECT COALESCE(SUM(bytes), 0) AS bytes, COALESCE(SUM(freed), 0) AS freed FROM engine_slim") as Array<{ bytes: number; freed: number }>;
  return { bytes: row?.bytes ?? 0, freed: row?.freed ?? 0 };
}
