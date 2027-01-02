// Group d of the chat handlers (P-L2_24d): the canonical transcript, plan and question blocks, helpers and the agent handoff.
//   chat.transcript.append / get / read / search / summary / summarize   the provider-neutral transcript rows of a thread (ARCH 6.9), kept in chat_transcript_* tables made on first use
//   chat.question.ask / chat.plan.propose / chat.plan.reject / chat.plan.step_done   the writing half of the blocks that chat.answer_block and chat.approve_plan answer
//   chat.helper.start / chat.helpers.list / chat.handoff   sub-task threads and agent-to-agent threads
// No handler here calls a model. transcript.summarize writes the plain extract of agent/src/transcript (the floor every switch and rollover already uses) and marks the thread as wanting a
// model refresh; search is lexical, because the module holds no embedding index.
import { REVIEW_TITLE, reviewerCheck } from "./reviewer-call.ts";
import { linkReads } from "../../../host/src/seams/answer-reads.ts";
import { hasOwnPlace } from "../../../lib/asker-place.ts";
import { stepClass, stepWords } from "../../../lib/plain-words.ts";
import { modelName } from "../../../lib/model-names.ts";
import { briefJob, tierOf } from "../../../lib/model-tiers.ts";
import { handedBackId, questionBody } from "../../../lib/helper-result.ts";
import { HELPER_ASKED } from "../../../lib/job-card.ts";
import { countOpened } from "./agent-opens.ts";
import { noteBeside } from "./beside.ts";
import { lastJoin, readFloor } from "./floor.ts";
import { pageCards } from "./page-cards.ts";
import { looksLikeOffer } from "./owed.ts";
import { pageTurns } from "./page-words.ts";
import { callKey } from "../call-key.ts";
import { buildPage, createTranscript, redact, refreshSummary, transcriptPath } from "../../../agent/src/transcript/index.ts";
import type { Part, Turn } from "../../../agent/src/transcript/index.ts";
import {
  addAgent,
  addMember,
  agentsOf,
  askerOf,
  blockBy,
  channelBy,
  ensure,
  hopLimit,
  insertBlock,
  insertMessage,
  insertPlan,
  insertThread,
  lastCounted,
  lastMessage,
  lastMessages,
  membersOf,
  messageBy,
  mintId,
  patchBlockInMessage,
  planBy,
  raise,
  refOf,
  threadBy,
  threadOut,
  together,
} from "../projections.ts";
import type { ChatCtx, Db, PlanStep, ThreadRec } from "../projections.ts";
import { mayRecall } from "./history.ts";
import { withoutKeys } from "./pasted.ts";
import { deliver } from "./post.ts";
import { beingMade } from "./continue.ts";
import { handedTo, inTurn, leftSince, takeOut } from "./handed.ts";
import { seatOrTakeBack } from "./continue-seated.ts";
import { stillHere } from "./still-here.ts";
import { answersForTask, canSpeak, chainOf, rootOf } from "./may-read.ts";
import { touch } from "./load.ts";
import { recordNoted } from "./record-reads.ts";
import { keepForLater, neverAsks } from "./never.ts";
import { ALREADY_DECIDED, openAsk, openAskFor, personFor, tellAgent } from "./waiting.ts";
import type { Ask } from "./waiting.ts";

type Row = Record<string, unknown>;

// ---- shared -----------------------------------------------------------------------------------------------------------------------------------------

/** A thread the caller may use, or a not-found. A closed thread takes no new blocks. */
function visible(ctx: ChatCtx, threadId: string): ThreadRec {
  const t = threadBy(ctx.db, threadId);
  if (!t || !canSpeak(ctx, t)) raise(ctx, "validation.not_found", "That chat does not exist or is not yours.");
  return t;
}
function open(ctx: ChatCtx, threadId: string): ThreadRec {
  const t = visible(ctx, threadId);
  if (t.closedAt !== undefined) raise(ctx, "validation.bad_input", "This chat is closed. Reopen it to write in it.");
  return t;
}
const authorKind = (ctx: ChatCtx): "agent" | "text" => (ctx.principal.kind === "agent" ? "agent" : "text");
const author = (ctx: ChatCtx): { kind: ChatCtx["principal"]["kind"]; id: string } => ({
  kind: ctx.principal.kind,
  id: ctx.principal.id,
});

function emitStarted(ctx: ChatCtx, t: ThreadRec): void {
  ctx.emit("thread.started", t.id, {
    threadId: t.id,
    kind: t.kind,
    starter: t.starter ?? ctx.principal.id,
    ...(t.parentThreadId !== undefined ? { parentThreadId: t.parentThreadId } : {}),
    ...(t.channelId !== undefined ? { channelId: t.channelId } : {}),
    ...(t.scopeType !== undefined ? { scopeType: t.scopeType } : {}),
    ...(t.scopeId !== undefined ? { scopeId: t.scopeId } : {}),
    ...(t.listed && t.projectId !== undefined ? { projectId: t.projectId, reach: t.reach } : {}),
  });
}

const json = (raw: unknown): unknown => {
  try {
    return raw === null || raw === undefined ? null : JSON.parse(String(raw));
  } catch {
    return null;
  }
};

// ---- transcript tables ------------------------------------------------------------------------------------------------------------------------------

const MAX_ROWS = 500;
const MAX_CONTENT = 200_000;
const TRANSCRIPT_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS chat_transcript_row (
    thread TEXT NOT NULL, idx INTEGER NOT NULL, turnId TEXT NOT NULL, author TEXT, role TEXT NOT NULL, kind TEXT NOT NULL, content TEXT, toolName TEXT, toolCallId TEXT, at INTEGER NOT NULL,
    PRIMARY KEY (thread, idx)
  )`,
  "CREATE INDEX IF NOT EXISTS chat_transcript_row__turn ON chat_transcript_row (thread, turnId)",
  `CREATE TABLE IF NOT EXISTS chat_transcript_summary (
    thread TEXT PRIMARY KEY, summary TEXT NOT NULL, upToIdx INTEGER NOT NULL, upToTurn INTEGER NOT NULL, updatedAt INTEGER NOT NULL, writer TEXT, requestedAt INTEGER
  )`,
];
const tReady = new WeakSet<object>();
export function ensureTranscript(db: Db): void {
  ensure(db);
  if (tReady.has(db)) return;
  for (const stmt of TRANSCRIPT_SCHEMA) db.run(stmt);
  // SQLite has no ADD COLUMN IF NOT EXISTS: a column that is already there raises and is skipped
  try {
    db.run('ALTER TABLE chat_transcript_row ADD COLUMN "privateTo" TEXT');
  } catch {
    /* already there */
  }
  tReady.add(db);
}

/**
 * What a tool answered is the asker's private turn detail (agent-visibility gap 2): kept for the person whose turn it was, never part of the transcript everyone in the chat reads. The words of a
 * turn and the one-line summary of each call stay shared; the chat shows them anyway. A row written by a service with nobody behind it is kept for nobody.
 */
const isPrivateRow = (r: { role: string; kind: string }): boolean =>
  r.kind === "tool_result" || (r.role.toLowerCase() === "tool" && r.kind !== "tool_call");
const privateOwner = (ctx: ChatCtx): string =>
  ctx.principal.kind === "person" || ctx.principal.kind === "agent" ? askerOf(ctx) : (ctx.actingFor ?? "");

/**
 * What a saved call says to a reader of the chat (F51): which step ran, in plain words, never the one-line summary of what it was asked to touch (a file's name or id, a Vault item, a query). The summary
 * is not shared even by the asker's own transcript view; what the call returned stays the asker's private row. Applied when a row is read, so transcripts written before this rule are served the same way.
 */
export function stepRow(r: Row, mine?: ReadonlySet<string>): Row {
  if (String(r["kind"]) !== "tool_call") return r;
  const name = String(r["toolName"] ?? "");
  return {
    ...r,
    content: JSON.stringify(stepWords(name)),
    // the tool's own name is for the person whose turn it was; anything shared (the summary) passes no set
    ...(name !== "" && !mine?.has(String(r["turnId"])) ? { toolName: stepClass(name) } : {}),
  };
}

/** The turns of a chat this reader asked for: the ones that keep a private row for them. */
function turnsAskedBy(ctx: ChatCtx, threadId: string): ReadonlySet<string> {
  const found = ctx.db.all(
    'SELECT DISTINCT turnId FROM chat_transcript_row WHERE thread = ? AND "privateTo" = ?',
    threadId,
    askerOf(ctx),
  ) as Row[];
  return new Set(found.map((r) => String(r["turnId"])));
}

/** The one row filter of every transcript read: shared rows, and the reader's own private ones. `r` is the row alias. */
export function seenRows(ctx: Pick<ChatCtx, "principal" | "actingFor">, r = "r"): { sql: string; args: unknown[] } {
  return { sql: `(${r}."privateTo" IS NULL OR ${r}."privateTo" = ?)`, args: [askerOf(ctx)] };
}

/** Every string in a value goes through redact(): a credential pasted into a conversation never reaches the stored transcript. */
function clean(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return redact(v).text;
  if (depth > 12 || v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => clean(x, depth + 1));
  return Object.fromEntries(Object.entries(v as Row).map(([k, x]) => [k, clean(x, depth + 1)]));
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (content !== null && typeof content === "object" && typeof (content as Row)["text"] === "string")
    return String((content as Row)["text"]);
  return content === null || content === undefined ? "" : JSON.stringify(content);
}

/** The contract's role words: the transcript module of the agent package says person and agent. */
function roleOf(role: string): "user" | "assistant" | "tool" | "system" {
  const r = role.toLowerCase();
  if (r === "user" || r === "person" || r === "human") return "user";
  if (r === "assistant" || r === "agent") return "assistant";
  if (r === "tool") return "tool";
  return "system";
}

export async function transcriptAppend(
  ctx: ChatCtx,
  input: {
    threadId: string;
    turnId: string;
    rows: Array<{ role: string; kind: string; content: unknown; toolName?: string; toolCallId?: string }>;
    idempotencyKey?: string;
  },
) {
  ensureTranscript(ctx.db);
  const t = threadBy(ctx.db, input.threadId);
  if (!t) raise(ctx, "validation.not_found", "That chat does not exist.");
  // Engines write as services or actors, which the pipeline already checked against the thread; a person or an agent must also belong to a private chat.
  if ((ctx.principal.kind === "person" || ctx.principal.kind === "agent") && !canSpeak(ctx, t))
    raise(ctx, "validation.not_found", "That chat does not exist.");
  if (input.rows.length === 0 || input.rows.length > MAX_ROWS)
    raise(ctx, "validation.bad_input", `A turn has 1 to ${MAX_ROWS} rows.`);
  const stored = input.rows.map((r) => {
    if (r.role.trim() === "" || r.kind.trim() === "")
      raise(ctx, "validation.bad_input", "Every row needs a role and a kind.");
    const content = JSON.stringify(clean(r.content ?? null));
    if (content.length > MAX_CONTENT)
      raise(ctx, "validation.bad_input", `A row can hold at most ${MAX_CONTENT} characters.`);
    return { ...r, content };
  });

  // The same turn written twice (a hook retried, an offline resend) is the same turn.
  const prior = ctx.db.all(
    "SELECT thread, COUNT(*) AS n FROM chat_transcript_row WHERE turnId = ? GROUP BY thread",
    input.turnId,
  ) as Row[];
  const was = prior[0];
  if (was) {
    if (String(was["thread"]) !== t.id) raise(ctx, "validation.bad_input", "That turn id belongs to another chat.");
    return { appended: Number(was["n"]) };
  }
  const top = Number(
    (ctx.db.all("SELECT MAX(idx) AS top FROM chat_transcript_row WHERE thread = ?", t.id) as Row[])[0]?.["top"] ?? 0,
  );
  const by = ctx.principal.id;
  const now = ctx.now();
  const owner = privateOwner(ctx);
  stored.forEach((r, i) => {
    ctx.db.run(
      'INSERT INTO chat_transcript_row (thread, idx, turnId, author, role, kind, content, toolName, toolCallId, at, "privateTo") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      t.id,
      top + i + 1,
      input.turnId,
      by,
      r.role,
      r.kind,
      r.content,
      r.toolName ?? null,
      r.toolCallId ?? null,
      now,
      isPrivateRow(r) ? owner : null,
    );
  });
  return { appended: stored.length };
}

export async function transcriptGet(ctx: ChatCtx, input: { threadId: string; turnId: string }) {
  ensureTranscript(ctx.db);
  const t = visible(ctx, input.threadId);
  const own = seenRows(ctx);
  // a turn whose every row is someone else's private detail is, for this reader, a turn with no rows
  if (
    (
      ctx.db.all(
        "SELECT 1 AS x FROM chat_transcript_row WHERE thread = ? AND turnId = ? LIMIT 1",
        t.id,
        input.turnId,
      ) as Row[]
    ).length === 0
  )
    raise(ctx, "validation.not_found", "That turn is not in this transcript.");
  const rows = ctx.db.all(
    `SELECT * FROM chat_transcript_row r WHERE thread = ? AND turnId = ? AND at >= ? AND ${own.sql} ORDER BY idx`,
    t.id,
    input.turnId,
    readFloor(ctx, t),
    ...own.args,
  ) as Row[];
  const mine = turnsAskedBy(ctx, t.id);
  return {
    turnId: input.turnId,
    rows: rows.map((r) => stepRow(r, mine)).map((r) => ({
      idx: Number(r["idx"]),
      role: String(r["role"]),
      kind: String(r["kind"]),
      content: json(r["content"]),
      ...(r["toolName"] ? { toolName: String(r["toolName"]) } : {}),
      at: Number(r["at"]),
    })),
  };
}

/** chats/<id>/transcript.md as a window: the head only on the first window, `next` is the index to ask for after this one. */
export async function transcriptRead(ctx: ChatCtx, input: { threadId: string; fromIdx?: number; limit?: number }) {
  ensureTranscript(ctx.db);
  const t = visible(ctx, input.threadId);
  const from = Math.max(1, input.fromIdx ?? 1);
  const limit = Math.min(MAX_ROWS, Math.max(1, input.limit ?? 100));
  const own = seenRows(ctx);
  // the file export of a chat holds the reader's own line: nothing from before a newcomer's start
  const rows = ctx.db.all(
    `SELECT * FROM chat_transcript_row r WHERE thread = ? AND idx >= ? AND at >= ? AND ${own.sql} ORDER BY idx LIMIT ?`,
    t.id,
    from,
    readFloor(ctx, t),
    ...own.args,
    limit + 1,
  ) as Row[];
  const shown = rows.slice(0, limit);
  const mine = turnsAskedBy(ctx, t.id);
  const parts = shown.map((r) => stepRow(r, mine)).map((r) => {
    const tool = r["toolName"] ? `, ${String(r["toolName"])}` : "";
    return `## #${Number(r["idx"])} ${String(r["role"])} (${String(r["kind"])}${tool}), ${new Date(Number(r["at"])).toISOString()}\n\n${textOf(json(r["content"]))}\n`;
  });
  const head = from <= 1 ? `# ${t.title ?? "Transcript"}\n\n` : "";
  const more = rows[limit];
  return { markdown: head + parts.join("\n"), ...(more ? { next: Number(more["idx"]) } : {}) };
}

const WORD = /[^\p{L}\p{N}_]+/u;
const wordsOf = (s: string): string[] => [
  ...new Set(
    s
      .toLowerCase()
      .split(WORD)
      .filter((w) => w.length >= 2),
  ),
];

/** Lexical search over the transcripts the asker may see. `mode` semantic and hybrid fall back to the same keyword match: the module has no embedding index. */
export async function transcriptSearch(
  ctx: ChatCtx,
  input: { q: string; mode?: "keyword" | "semantic" | "hybrid"; threadId?: string; agentId?: string; limit?: number },
) {
  ensureTranscript(ctx.db);
  const q = wordsOf(input.q.slice(0, 500));
  if (q.length === 0) raise(ctx, "validation.bad_input", "Search for at least one word.");
  const limit = Math.min(50, Math.max(1, input.limit ?? 10));
  const own = seenRows(ctx);
  const where: string[] = ["t.deleted_at IS NULL", own.sql];
  const args: unknown[] = [...own.args];
  if (input.threadId !== undefined) {
    const t = threadBy(ctx.db, input.threadId);
    if (!t || !canSpeak(ctx, t)) raise(ctx, "validation.bad_input", "That chat does not exist or is not yours.");
    where.push("r.thread = ?");
    args.push(t.id);
  }
  if (input.agentId !== undefined) {
    where.push("r.thread IN (SELECT thread FROM chat_thread_agent WHERE agentId = ? AND deleted_at IS NULL)");
    args.push(input.agentId);
  }
  const rows = (
    ctx.db.all(
      `SELECT r.* FROM chat_transcript_row r JOIN chat_thread t ON t.id = r.thread WHERE ${where.join(" AND ")} ORDER BY r.at DESC, r.idx DESC LIMIT 5000`,
      ...args,
    ) as Row[]
  ).filter((r) => {
    const th = threadBy(ctx.db, String(r["thread"]));
    return th === null || th === undefined || Number(r["at"]) >= readFloor(ctx, th);
  });
  const may = new Map<string, boolean>();
  const allowed = (id: string): boolean => {
    let ok = may.get(id);
    if (ok === undefined) {
      const t = threadBy(ctx.db, id);
      ok = t !== null && canSpeak(ctx, t) && mayRecall(ctx, t);
      may.set(id, ok);
    }
    return ok;
  };
  const hits: Array<{ score: number; hit: Row }> = [];
  for (const raw of rows) {
    const r = stepRow(raw);
    const thread = String(r["thread"]);
    if (!allowed(thread)) continue;
    const text = textOf(json(r["content"]));
    const have = new Set(wordsOf(text));
    const found = q.filter((w) => have.has(w));
    if (found.length === 0) continue;
    const lower = text.toLowerCase();
    const at = lower.indexOf(found[0]!);
    const start = Math.max(0, at - 40);
    hits.push({
      score: found.length / q.length,
      hit: {
        turnId: String(r["turnId"]),
        threadId: thread,
        idx: Number(r["idx"]),
        role: roleOf(String(r["role"])),
        snippet: text
          .slice(start, start + 160)
          .replace(/\s+/g, " ")
          .trim(),
        at: Number(r["at"]),
        link: `${transcriptPath(thread)}#${Number(r["idx"])}`,
      },
    });
  }
  hits.sort((a, b) => b.score - a.score);
  return { hits: hits.slice(0, limit).map((h) => h.hit) };
}

export async function transcriptSummary(ctx: ChatCtx, input: { threadId: string }) {
  ensureTranscript(ctx.db);
  const t = visible(ctx, input.threadId);
  // the summary is made of the whole chat: a reader whose history starts later gets none, so what was hidden from them never reaches an agent working for them
  const r =
    readFloor(ctx, t) > 0
      ? undefined
      : (ctx.db.all("SELECT * FROM chat_transcript_summary WHERE thread = ?", t.id) as Row[])[0];
  return {
    summary: r ? String(r["summary"]) : "",
    upToIdx: r ? Number(r["upToIdx"]) : 0,
    updatedAt: r ? Number(r["updatedAt"]) : 0,
    transcriptPath: transcriptPath(t.id),
  };
}

/** The writer marks a step that failed inside its content ({ text, failed }), so the page can say what not to repeat. */
const failed = (content: unknown): boolean => (json(content) as { failed?: unknown } | null)?.failed === true;

/** The one page of a chat (page.ts), from the messages and saved rows this reader may see and no others: an agent is given it as the person it works for. */
export async function transcriptBrief(ctx: ChatCtx, input: { threadId: string; forAgent?: boolean }) {
  ensureTranscript(ctx.db);
  const t = visible(ctx, input.threadId);
  const own = seenRows(ctx);
  // what an agent is given it may answer with, where the whole room reads it: so it starts where the latest person joined, like the rest of its turn. A person copying keeps their own floor
  const floor = input.forAgent ? Math.max(readFloor(ctx, t), lastJoin(ctx, rootOf(ctx, t).id)) : readFloor(ctx, t);
  const rows = ctx.db.all(
    `SELECT * FROM chat_transcript_row r WHERE thread = ? AND at >= ? AND ${own.sql} ORDER BY idx`,
    t.id,
    floor,
    ...own.args,
  ) as Row[];
  // the answers kept private from this reader, by the step's id only: the page says they are not shown instead of saying none came
  const seen = new Set(rows.filter((r) => r["kind"] === "tool_result").map((r) => String(r["toolCallId"])));
  const answered = ctx.db.all(
    "SELECT toolCallId FROM chat_transcript_row WHERE thread = ? AND at >= ? AND kind = 'tool_result'",
    t.id,
    floor,
  ) as Row[];
  const hidden = new Set(answered.map((r) => String(r["toolCallId"])).filter((id) => !seen.has(id)));
  const turns = pageTurns(ctx.db, t.id, floor, rows, (kept) => turnsOf(kept, t.id).turns);
  return { text: buildPage(turns, { ...(t.title ? { title: t.title } : {}), hidden, ...pageCards(ctx.db, t.id, floor) }) };
}

/** The stored rows of a thread as the agent package's turns: one turn per turn id, in the order written. */
function turnsOf(rows: Row[], threadId: string): { turns: Turn[]; lastIdx: number[] } {
  const groups = new Map<string, Row[]>();
  for (const r of rows.map((row) => stepRow(row))) {
    const id = String(r["turnId"]);
    const g = groups.get(id);
    if (g) g.push(r);
    else groups.set(id, [r]);
  }
  const turns: Turn[] = [];
  const lastIdx: number[] = [];
  for (const g of groups.values()) {
    const first = g[0]!;
    const parts: Part[] = [];
    for (const r of g) {
      const kind = String(r["kind"]);
      const text = textOf(json(r["content"]));
      const name = r["toolName"] ? String(r["toolName"]) : "tool";
      const id = r["toolCallId"] ? String(r["toolCallId"]) : String(r["idx"]);
      if (kind === "tool_call")
        parts.push({
          kind: "tool_call",
          id,
          name,
          tool: name,
          summary: text.replace(/\s+/g, " ").slice(0, 200),
          args: {},
          links: [],
        });
      else if (kind === "tool_result")
        parts.push({ kind: "tool_result", id, ok: !failed(r["content"]), output: text.slice(0, 2000), cut: text.length > 2000 });
      else if (roleOf(String(r["role"])) !== "tool" && text !== "") parts.push({ kind: "text", text });
    }
    turns.push({
      threadId,
      n: turns.length + 1,
      role: roleOf(String(first["role"])) === "user" ? "person" : "agent",
      authorId: String(first["author"] ?? "unknown"),
      engine: null,
      model: null,
      at: Number(first["at"]),
      parts,
      links: [],
      tokens: { in: 0, out: 0 },
    });
    lastIdx.push(Number(g[g.length - 1]!["idx"]));
  }
  return { turns, lastIdx };
}

/**
 * Bring the rolling summary forward with no provider call: the extract of asks and outcomes covers every turn but the newest twenty. The row also records requestedAt, which is the
 * request a background worker with a cheap model picks up to replace the extract. The answer is the row index the summary now reaches.
 */
export async function transcriptSummarize(ctx: ChatCtx, input: { threadId: string; idempotencyKey?: string }) {
  ensureTranscript(ctx.db);
  const t = visible(ctx, input.threadId);
  // the summary is read by everyone in the chat: it is built from the shared rows only, never anyone's private turn detail
  const rows = ctx.db.all(
    'SELECT * FROM chat_transcript_row WHERE thread = ? AND "privateTo" IS NULL ORDER BY idx',
    t.id,
  ) as Row[];
  const cur = (ctx.db.all("SELECT * FROM chat_transcript_summary WHERE thread = ?", t.id) as Row[])[0];
  const now = ctx.now();
  const { turns, lastIdx } = turnsOf(rows, t.id);
  const store = createTranscript();
  for (const turn of turns) store.append({ ...turn });
  if (cur && Number(cur["upToTurn"]) > 0) {
    store.setSummary({
      threadId: t.id,
      text: String(cur["summary"]),
      upTo: Number(cur["upToTurn"]),
      by: String(cur["writer"] ?? "extract"),
      at: Number(cur["updatedAt"]),
    });
  }
  const next = await refreshSummary(store, undefined, {
    threadId: t.id,
    every: 1,
    now: () => ctx.now(),
    by: "extract",
  });
  const upToTurn = next?.upTo ?? 0;
  const upToIdx = upToTurn > 0 ? (lastIdx[upToTurn - 1] ?? 0) : 0;
  const text = next?.text ?? "";
  const changed = next !== null && (!cur || Number(cur["upToTurn"]) !== upToTurn);
  if (!cur) {
    ctx.db.run(
      "INSERT INTO chat_transcript_summary (thread, summary, upToIdx, upToTurn, updatedAt, writer, requestedAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
      t.id,
      text,
      upToIdx,
      upToTurn,
      now,
      next?.by ?? "extract",
      now,
    );
  } else if (changed) {
    ctx.db.run(
      "UPDATE chat_transcript_summary SET summary = ?, upToIdx = ?, upToTurn = ?, updatedAt = ?, writer = ?, requestedAt = ? WHERE thread = ?",
      text,
      upToIdx,
      upToTurn,
      now,
      next?.by ?? "extract",
      now,
      t.id,
    );
  } else {
    ctx.db.run("UPDATE chat_transcript_summary SET requestedAt = ? WHERE thread = ?", now, t.id);
  }
  return { upToIdx: changed || !cur ? upToIdx : Number(cur["upToIdx"]) };
}

// ---- question and plan blocks -----------------------------------------------------------------------------------------------------------------------

export const MAX_PROMPT = 4_000;
const MAX_OPTIONS = 20;
const MAX_STEPS = 50;
const MAX_STEP = 2_000;

/** Under three words, or only a probe word: nothing worth a card on someone's list. */
export function isProbe(prompt: string, hasChoices = false): boolean {
  const words = prompt
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter((w) => w !== "");
  // only a placeholder is refused, never a short real question ("Who signed?", "Which court?"): no words at all, words that are all test words, "question 1", lorem ipsum
  void hasChoices;
  if (words.length === 0) return true;
  if (/^(question|q|prompt|ask)\s*\d*$/.test(words.join(" ")) || /^lorem ipsum\b/.test(words.join(" "))) return true;
  return words.every((w) =>
    /^(test|testing|tests|hi|hello|hey|ping|asdf|foo|bar|ok|okay|placeholder|todo|tbd|xxx|\d+)$/.test(w),
  );
}

/** The agent's own question taken back: its turn ended without waiting for it. The card closes as withdrawn and its task is closed behind it. Only the agent that asked (or a person in the chat) may. */
export async function questionWithdraw(
  ctx: ChatCtx,
  input: { threadId: string; blockId: string },
): Promise<{ withdrawn: boolean }> {
  ensure(ctx.db);
  const block = blockBy(ctx.db, input.blockId);
  const t = threadBy(ctx.db, input.threadId);
  if (!block || !t || block.thread !== t.id || block.type !== "question")
    raise(ctx, "validation.not_found", "That question does not exist.");
  const author = messageBy(ctx.db, block.message)?.author;
  if (ctx.principal.kind === "agent" ? author !== ctx.principal.id : !canSpeak(ctx, t))
    raise(ctx, "permission.no_grant", "Only the one who asked can take a question back.");
  if (block.state === "done") return { withdrawn: false };
  ctx.db.run(
    "UPDATE chat_block SET state = 'done', answer = NULL, answeredBy = NULL, answeredAt = ? WHERE id = ?",
    ctx.now(),
    block.id,
  );
  patchBlockInMessage(ctx.db, block.message, block.id, (b) => ({
    ...b,
    state: "done",
    data: { ...(b["data"] as Record<string, unknown>), withdrawn: true },
  }));
  ctx.emit("block.withdrawn", t.id, { threadId: t.id, blockId: block.id });
  return { withdrawn: true };
}

/** A card a question carries: a command for the person to run (terminal.request), or a sign-in the person does themselves on the agent's computer (terminal.ask_signin, computers.browser.ask_signin). */
export interface ChatCard {
  kind: "terminal" | "signin";
  command?: string;
  host?: string;
  risk?: string;
  surface?: "terminal" | "browser";
  terminalId?: string;
  site?: string;
  agentId?: string;
}

/** What asking gives back: the card, or, in Never ask, why nobody was asked. */
interface Asked {
  blockId?: string;
  messageId: string;
  notAsked?: string;
  /** The card only offers something: nobody is owed an answer and the turn does not wait. */
  offer?: boolean;
}

export async function questionAsk(
  ctx: ChatCtx,
  input: {
    threadId: string;
    prompt: string;
    mode: "single" | "multi" | "free";
    options?: Array<{ key: string; label: string; detail?: string }>;
    allowOther?: boolean;
    suggested?: string;
    card?: ChatCard;
    offer?: boolean;
    idempotencyKey?: string;
  },
): Promise<Asked> {
  ensure(ctx.db);
  return questionIn(ctx, open(ctx, input.threadId), input);
}

/** A question card in a thread the caller has already been let into. `by` is who the card speaks as and who hears the answer; `extra` rides in the block data. */
export async function questionIn(
  ctx: ChatCtx,
  t: ThreadRec,
  input: {
    prompt: string;
    mode: "single" | "multi" | "free";
    options?: Array<{ key: string; label: string; detail?: string }>;
    allowOther?: boolean;
    suggested?: string;
    card?: ChatCard;
    offer?: boolean;
  },
  by?: { id: string; kind: "agent" | "text"; extra?: Record<string, unknown>; gate?: true },
): Promise<Asked> {
  const prompt = input.prompt.trim();
  if (input.card?.kind === "terminal" && (input.card.command ?? "") === "")
    raise(ctx, "validation.bad_input", "A terminal card needs the command to run.");
  if (input.card?.kind === "signin" && input.card.surface === undefined)
    raise(ctx, "validation.bad_input", "A sign-in card needs to say where: the terminal or the browser.");
  if (prompt === "" || prompt.length > MAX_PROMPT)
    raise(ctx, "validation.bad_input", `A question needs words, at most ${MAX_PROMPT} characters.`);
  // a question is a card and a task on a person's list: it needs a real question, not a probe ("test", "hi", one word)
  if (isProbe(prompt, (input.options ?? []).length >= 1))
    raise(
      ctx,
      "validation.bad_input",
      'Ask a real question: say what you need to know. A placeholder ("test", "hi", "question 1") is not put on anyone\'s list.',
    );
  const options = input.options ?? [];
  if (input.mode === "free" && options.length > 0)
    raise(ctx, "validation.bad_input", "A free-text question has no options.");
  if (input.mode !== "free") {
    if (options.length === 0 || options.length > MAX_OPTIONS)
      raise(ctx, "validation.bad_input", `Give 1 to ${MAX_OPTIONS} options.`);
    const keys = new Set<string>();
    for (const o of options) {
      if (o.key.trim() === "" || o.label.trim() === "")
        raise(ctx, "validation.bad_input", "Every option needs a key and a label.");
      if (keys.has(o.key)) raise(ctx, "validation.bad_input", "Two options share a key.", { key: o.key });
      keys.add(o.key);
    }
  }
  // only a person can sign in, so that card stays; a command is kept for the person, every other question the agent answers itself
  // (`gate`: Vyre itself asks before it does something, so a Never ask chat is asked too)
  if (input.card?.kind !== "signin" && !by?.gate && (await neverAsks(ctx, t)))
    return keepForLater(
      ctx,
      t,
      input.card?.command ? "command" : "answer",
      [prompt, ...(input.card?.command ? [input.card.command] : options.map((o) => `- ${o.label}`))].join("\n"),
    );
  // an offer is something the agent can go on without: it takes no place on anyone's list and nothing waits for it. A card a person has to act on is never one
  const offer = input.card === undefined && (input.offer ?? looksLikeOffer(prompt));
  const blockId = mintId("blk", ctx.now());
  const data: Record<string, unknown> = {
    threadId: t.id,
    blockId,
    prompt,
    mode: input.mode,
    options,
    allowOther: input.allowOther ?? false,
    // a mark for one of the offered choices; a key that names none of them is dropped, and "pick several" has no single suggestion
    ...(input.mode === "single" && options.some((o) => o.key === input.suggested) ? { suggested: input.suggested } : {}),
    ...(offer ? { offer: true } : {}),
    ...(input.card ? { card: input.card } : {}),
    ...(by?.extra ?? {}),
  };
  const ask: Ask = { kind: "answer", blockId, block: { type: "question", data }, title: prompt, summary: prompt };
  // a sign-in card reaches every person who can do it, not only whoever the chat has: a routine at 03:00 has nobody reading it. An unreadable answer keeps the chat's ordinary task
  const signin = input.card?.kind === "signin" ? input.card : undefined;
  if (signin) {
    const signer = await signerOf(ctx, signin);
    if (signer !== undefined) data["signer"] = signer;
  }
  const people = signin ? await signinPeople(ctx, data) : [];
  const usual = personFor(ctx, t);
  if (!offer && (people.length === 0 || people.includes(usual ?? ""))) {
    const taskId = await openAsk(ctx, t, ask);
    if (taskId !== undefined) data["taskId"] = taskId;
  }
  for (const person of people)
    if (person !== usual) await openAskFor(ctx, t, person, ask, `signin:${blockId}:${person}`);
  const m = together(ctx, () => {
    const m = insertMessage(ctx, t.id, {
      author: by?.id ?? ctx.principal.id,
      kind: by?.kind ?? authorKind(ctx),
      body: "",
      blocks: [{ type: "question", v: 1, id: blockId, data, state: "waiting", traceId: ctx.trace.traceId }],
    });
    insertBlock(ctx, { id: blockId, thread: t.id, message: m.id, type: "question", data });
    deliver(ctx, t, m, [], by ? { kind: "agent", id: by.id } : author(ctx), { notify: false });
    if (!offer) ctx.emit("block.waiting", t.id, { threadId: t.id, blockId, blockType: "question" });
    return m;
  });
  return { blockId, messageId: m.id, ...(offer ? { offer: true } : {}) };
}

interface SigninCard {
  surface?: string;
  agentId?: string;
}
const shareOf = async (ctx: ChatCtx, agentId: string): Promise<{ class?: string; ownerId?: string }> => {
  try {
    return ((await ctx.call?.("agents.share_class", { agentId })) ?? {}) as { class?: string; ownerId?: string };
  } catch (e) {
    ctx.log.warn("sign-in card: who may take over could not be read", {
      agentId,
      error: e instanceof Error ? e.message : String(e),
    });
    return {};
  }
};

/**
 * The person a sign-in card belongs to alone: somebody who works on a shared agent has a space of their own there (lib/asker-place.ts, the rule of its terminal and its browser), and nobody else is let in, the agent's
 * owner included. Undefined when the agent works in its own space. The chat says it, from who the turn acts for; an agent cannot name anybody.
 */
async function signerOf(ctx: ChatCtx, card: SigninCard): Promise<string | undefined> {
  if (card.agentId === undefined) return undefined;
  const share = await shareOf(ctx, card.agentId);
  // private: an Assistant or an outside agent, which has no spaces for other people
  if (share.class === undefined || share.class === "private") return undefined;
  const asker = askerOf(ctx);
  return hasOwnPlace(share, card.agentId, asker) ? asker : undefined;
}

/**
 * Who can do what a sign-in card asks, and so who is asked and who may answer. In a person's own space: that person. In the agent's own terminal: its owner, the only one let in there (terminal needOwnPlace). In the
 * agent's own browser: its owner, and whoever manages the Space when the agent is shared (the Admin role alone does not; modules/computers/sbrowser/policy.ts).
 */
export async function signinPeople(ctx: ChatCtx, data: Record<string, unknown>): Promise<string[]> {
  if (typeof data["signer"] === "string") return [data["signer"]];
  const card = data["card"] as SigninCard | undefined;
  if (typeof card?.agentId !== "string") return [];
  const share = await shareOf(ctx, card.agentId);
  const out = new Set<string>();
  if (typeof share.ownerId === "string") out.add(share.ownerId);
  if (card.surface === "browser" && (share.class === "shared" || share.class === "space")) {
    try {
      const got = (await ctx.call?.("access.deciders", { resource: { type: "space", id: ctx.space } })) as
        { people?: unknown } | undefined;
      for (const p of Array.isArray(got?.people) ? got.people : [])
        if (typeof p === "string" && p.startsWith("usr_")) out.add(p);
    } catch (e) {
      ctx.log.warn("sign-in card: the Space's admins could not be read", {
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return [...out].sort();
}

export async function planPropose(
  ctx: ChatCtx,
  input: {
    threadId: string;
    title: string;
    steps: Array<{ text: string; detail?: string }>;
    docFileId?: string;
    idempotencyKey?: string;
  },
): Promise<{ planId?: string; blockId?: string; messageId?: string; notAsked?: string }> {
  ensure(ctx.db);
  const t = open(ctx, input.threadId);
  const title = input.title.trim();
  if (title === "" || title.length > 200)
    raise(ctx, "validation.bad_input", "A plan needs a title of up to 200 characters.");
  if (input.steps.length === 0 || input.steps.length > MAX_STEPS)
    raise(ctx, "validation.bad_input", `A plan has 1 to ${MAX_STEPS} steps.`);
  if (input.docFileId !== undefined && !input.docFileId.startsWith("fil_"))
    raise(ctx, "validation.bad_input", "That is not a file.", { id: input.docFileId });
  const now = ctx.now();
  const steps: PlanStep[] = input.steps.map((s) => {
    const text = s.text.trim();
    if (text === "" || text.length > MAX_STEP)
      raise(ctx, "validation.bad_input", `A step needs words, at most ${MAX_STEP} characters.`);
    const detail = s.detail?.trim();
    return { stepId: mintId("stp", now), text, state: "todo", ...(detail ? { detail } : {}) };
  });
  if (await neverAsks(ctx, t))
    return keepForLater(
      ctx,
      t,
      "plan",
      [title, ...steps.map((s, i) => `${i + 1}. ${s.text}${s.detail ? `: ${s.detail}` : ""}`)].join("\n"),
    );
  const planId = mintId("pln", now);
  const blockId = mintId("blk", now);
  const data: Record<string, unknown> = {
    threadId: t.id,
    blockId,
    planId,
    title,
    steps,
    state: "proposed",
    ...(input.docFileId !== undefined ? { docFileId: input.docFileId } : {}),
  };
  const taskId = await openAsk(ctx, t, {
    kind: "approve",
    blockId,
    planId,
    block: { type: "plan", data },
    title,
    summary: steps.map((s, i) => `${i + 1}. ${s.text}`).join("\n"),
  });
  if (taskId !== undefined) data["taskId"] = taskId;
  together(ctx, () => {
    const m = insertMessage(ctx, t.id, {
      author: ctx.principal.id,
      kind: authorKind(ctx),
      body: "",
      blocks: [{ type: "plan", v: 1, id: blockId, data, state: "waiting", traceId: ctx.trace.traceId }],
    });
    insertBlock(ctx, { id: blockId, thread: t.id, message: m.id, type: "plan", data });
    insertPlan(ctx, { id: planId, thread: t.id, block: blockId, title, steps, docFileId: input.docFileId });
    ctx.emit("plan.proposed", t.id, { planId, threadId: t.id, steps: steps.length });
    deliver(ctx, t, m, [], author(ctx), { notify: false });
    ctx.emit("block.waiting", t.id, { threadId: t.id, blockId, blockType: "plan" });
  });
  return { planId, blockId };
}

function planOf(ctx: ChatCtx, threadId: string, planId: string) {
  const t = threadBy(ctx.db, threadId);
  const plan = planBy(ctx.db, planId);
  if (!plan || !t || plan.thread !== t.id || !(canSpeak(ctx, t) || answersForTask(ctx)))
    raise(ctx, "validation.not_found", "That plan does not exist.");
  return { t, plan };
}

export async function planReject(
  ctx: ChatCtx,
  input: { threadId: string; planId: string; note?: string; byReviewer?: boolean; idempotencyKey?: string },
) {
  ensure(ctx.db);
  const open = () => {
    const now = planOf(ctx, input.threadId, input.planId);
    if (now.plan.state !== "proposed" && now.plan.state !== "rejected")
      raise(ctx, "validation.bad_input", ALREADY_DECIDED, { reason: "closed", state: now.plan.state });
    return now;
  };
  planOf(ctx, input.threadId, input.planId);
  if (ctx.principal.kind !== "person") raise(ctx, "validation.bad_input", "A person sends a plan back, not an agent.");
  if (open().plan.state === "rejected") return { ok: true };
  const typed = input.note?.trim() || undefined;
  if (typed !== undefined && typed.length > 4_000)
    raise(ctx, "validation.bad_input", "A note can be at most 4000 characters.");
  const note = typed === undefined ? undefined : await withoutKeys(ctx, typed);
  // it may have been decided while a key was being kept
  const { t, plan } = open();
  if (plan.state === "rejected") return { ok: true };
  const by = askerOf(ctx);
  const now = ctx.now();
  // Plan mode stays on: the thread row is not touched, and the note rides in the answer the wake carries back to the agent.
  ctx.db.run("UPDATE chat_plan SET state = 'rejected', decidedBy = ?, decidedAt = ? WHERE id = ?", by, now, plan.id);
  ctx.db.run(
    "UPDATE chat_block SET state = 'done', answer = ?, answeredBy = ?, answeredAt = ? WHERE id = ?",
    JSON.stringify({ approved: false, ...(note !== undefined ? { note } : {}) }),
    by,
    now,
    plan.block,
  );
  const block = blockBy(ctx.db, plan.block);
  if (block) {
    patchBlockInMessage(ctx.db, block.message, block.id, (b) => ({
      ...b,
      state: "done",
      data: { ...(b["data"] as Record<string, unknown>), state: "rejected", ...(note !== undefined ? { note } : {}) },
    }));
  }
  ctx.emit("plan.rejected", t.id, { planId: plan.id, threadId: t.id, by });
  ctx.emit("block.answered", t.id, { threadId: t.id, blockId: plan.block, by });
  if (block) await tellAgent(ctx, t, block, note !== undefined ? `Plan sent back: ${note}` : input.byReviewer ? "The reviewer sent this plan back. Read what it found above, fix it and put the plan up again." : "Plan sent back.", note !== undefined);
  return { ok: true };
}

export async function planStepDone(ctx: ChatCtx, input: { threadId: string; planId: string; stepId: string }) {
  ensure(ctx.db);
  const { t, plan } = planOf(ctx, input.threadId, input.planId);
  if (plan.state !== "approved" && plan.state !== "done")
    raise(ctx, "validation.bad_input", "Steps tick off once the plan is approved.");
  const i = plan.steps.findIndex((s) => s.stepId === input.stepId);
  if (i < 0) raise(ctx, "validation.bad_input", "That step is not in this plan.", { stepId: input.stepId });
  const view = (steps: PlanStep[]) => ({ plan: { planId: plan.id, steps } });
  if (plan.steps[i]!.state === "done") return view(plan.steps);
  const steps = plan.steps.map((s) => (s.stepId === input.stepId ? { ...s, state: "done" as const } : s));
  const finished = steps.every((s) => s.state === "done" || s.state === "skipped");
  ctx.db.run(
    "UPDATE chat_plan SET steps = ?, state = ? WHERE id = ?",
    JSON.stringify(steps),
    finished ? "done" : plan.state,
    plan.id,
  );
  const block = blockBy(ctx.db, plan.block);
  if (block)
    patchBlockInMessage(ctx.db, block.message, block.id, (b) => ({
      ...b,
      data: { ...(b["data"] as Record<string, unknown>), steps, ...(finished ? { state: "done" } : {}) },
    }));
  ctx.emit("plan.step_done", t.id, { planId: plan.id, threadId: t.id, stepId: input.stepId });
  return view(steps);
}

// ---- helpers and handoff ----------------------------------------------------------------------------------------------------------------------------

/** The agent that works a new thread: the one named, else the caller when it is an agent, else the agent leading the parent. */
function workerFor(ctx: ChatCtx, parent: ThreadRec, named: string | undefined): string {
  if (named !== undefined) {
    if (!named.startsWith("agt_")) raise(ctx, "validation.bad_input", "That is not an agent.", { id: named });
    return named;
  }
  if (ctx.principal.kind === "agent") return ctx.principal.id;
  const list = agentsOf(ctx.db, parent.id);
  const lead = list.find((a) => a.mode === "lead") ?? list[0];
  if (!lead) raise(ctx, "validation.bad_input", "Name the agent that does the work.");
  return lead.agentId;
}

async function bindHelperTask(
  ctx: ChatCtx,
  h: {
    taskId: string | undefined;
    title: string;
    instruction: string;
    agentId: string;
    parentThreadId: string;
    helperThreadId: string;
    lineId: string;
    blockId: string;
  },
): Promise<void> {
  if (!ctx.call) return;
  try {
    // a task made for a job says the job's words, so it is the giver's, like the job's own chat (host/src/gateway/task-home.ts)
    const giver = threadBy(ctx.db, h.helperThreadId)?.starter;
    const taskId =
      h.taskId ??
      (
        (await ctx.call("tasks.create", {
          title: h.title,
          assigned: { kind: "agent", id: h.agentId },
          source: { kind: "chat", id: h.parentThreadId },
          notes: { brief: h.instruction, "worker.kind": "helper", ...(giver?.startsWith("usr_") ? { "job.giver": giver } : {}) },
          idempotencyKey: `helper-task:${h.helperThreadId}`,
        })) as { task?: { id?: string } }
      ).task?.id;
    if (!taskId) return;
    if (h.taskId) await ctx.call("tasks.working_notes.set", { taskId, key: "worker.kind", value: "helper" });
    await ctx.call("tasks.update", { taskId, workerThread: h.helperThreadId });
    patchBlockInMessage(ctx.db, h.lineId, h.blockId, (b) => ({
      ...b,
      data: { ...(b["data"] as Record<string, unknown>), taskId },
    }));
  } catch {
    /* the helper goes on; only the task is missing */
  }
}

interface Picked {
  account: string;
  provider: string;
  model: string;
  pick: Record<string, unknown>;
}

/**
 * The model and account a helper runs on, when the agent named one (or its rule asks it to). Only accounts the person may use are ever found: an account they may not use is refused, never guessed. A model that is
 * not available falls back to the nearest available one of the same account and the pick says which it asked for. The agent's own setting decides how free it is: its provider only (the default), any provider
 * when the person asked, or always ask first.
 */
async function chooseHelperModel(
  ctx: ChatCtx,
  parentId: string,
  askingAgent: string,
  input: { model?: string; provider?: string; account?: string; why?: string },
  brief?: string,
): Promise<Picked | null> {
  if (!ctx.call) return null;
  type Cat = {
    accounts: Array<{
      ref: string;
      provider: string;
      label: string;
      models: Array<{ model: string; tier: string; available: boolean }>;
    }>;
    parent: { provider?: string; model?: string };
    policy: "same_provider" | "any" | "ask";
    suggest?: { read?: { account: string; model: string } | null };
  };
  let cat: Cat | null = null;
  try {
    cat = (await ctx.call("engine.helper_models", { threadId: parentId, agentId: askingAgent })) as Cat;
  } catch {
    cat = null;
  }
  if (cat === null) return null;
  if (cat.policy === "ask" && input.model === undefined && input.account === undefined)
    raise(
      ctx,
      "validation.precondition_failed",
      "Ask the person which model this helper should use, with the choices, before you start it.",
      { reason: "ask_first" },
    );
  // a plain read, search or extraction goes to the fast model of the parent's own account by itself (r42-runtime-tokens): shown on the helper's row as the pick, and changed with Change model like any other.
  // Only a brief that is plainly reading (lib/model-tiers.ts briefJob), only when the agent did not choose, never above the parent's own tier, and never when the agent must ask first.
  let auto = false;
  if (
    input.model === undefined &&
    input.account === undefined &&
    input.provider === undefined &&
    input.why === undefined &&
    brief !== undefined &&
    briefJob(brief) === "read"
  ) {
    const read = cat.suggest?.read;
    if (read && tierOf(read.model) === "cheap" && !(cat.parent.model && tierOf(cat.parent.model) === "cheap")) {
      input = { ...input, model: read.model, account: read.account };
      auto = true;
    }
  }
  if (input.model === undefined && input.account === undefined) return null;
  const account =
    input.account !== undefined
      ? cat.accounts.find((a) => a.ref === input.account || a.label === input.account)
      : (cat.accounts.find((a) => a.models.some((m) => m.model === input.model && m.available)) ??
        cat.accounts.find((a) => a.models.some((m) => m.model === input.model)));
  if (!account)
    raise(
      ctx,
      "permission.no_grant",
      "That account is not one you can use for this person. Read models_for_helpers for the accounts you can.",
      { reason: "account_not_theirs" },
    );
  if (
    cat.policy === "same_provider" &&
    cat.parent.provider &&
    account.provider !== cat.parent.provider &&
    input.why !== "you asked"
  ) {
    raise(
      ctx,
      "validation.precondition_failed",
      `Stay with ${cat.parent.provider} unless the person asked for another provider. If they did, say why: "you asked".`,
      { reason: "other_provider" },
    );
  }
  const asked = input.model ?? account.models.find((m) => m.available)?.model;
  if (!asked) raise(ctx, "validation.not_found", "That account has no model to use right now.");
  const have = account.models.find((m) => m.model === asked);
  let model = asked,
    fellBackFrom: string | undefined;
  if (!have || !have.available) {
    const same = have ? account.models.filter((m) => m.available && m.tier === have.tier) : [];
    const next = same[0] ?? account.models.find((m) => m.available);
    if (!next) raise(ctx, "provider.unavailable", "No model of that account is available right now.");
    fellBackFrom = asked;
    model = next.model;
  }
  return {
    account: account.ref,
    provider: account.provider,
    model,
    pick: {
      accountRef: account.ref,
      accountLabel: account.label,
      provider: account.provider,
      model,
      ...(auto ? { why: "plain lookup, so the faster model" } : input.why ? { why: input.why } : {}),
      ...(fellBackFrom ? { fellBackFrom } : {}),
    },
  };
}

export async function helperStart(
  ctx: ChatCtx,
  input: {
    threadId: string;
    title: string;
    instruction: string;
    agentId?: string;
    model?: string;
    provider?: string;
    effort?: string;
    account?: string;
    why?: string;
    crew?: boolean;
    taskId?: string;
    dependsOn?: string[];
    retryOf?: string;
    idempotencyKey?: string;
  },
) {
  ensure(ctx.db);
  const parent = open(ctx, input.threadId);
  // a helper may start helpers of its own, one level and no further; a teammate with its own copy of the code starts from the chat only
  const above = parent.kind === "helper" && parent.parentThreadId !== undefined ? threadBy(ctx.db, parent.parentThreadId) : null;
  if (parent.kind === "helper" && (input.crew === true || above === null || above.kind === "helper"))
    raise(ctx, "validation.bad_input", "This helper cannot start a helper of its own. Do the work yourself, or tell the agent that started you.");
  const title = input.title.trim();
  const instruction = input.instruction.trim();
  if (title === "" || title.length > 120)
    raise(ctx, "validation.bad_input", "A helper needs a title of up to 120 characters.");
  if (instruction === "" || instruction.length > 100_000)
    raise(ctx, "validation.bad_input", "Tell the helper what to do.");
  const agentId = workerFor(ctx, parent, input.agentId);
  const asker = askerOf(ctx);
  const by = author(ctx);
  // helpers of this same chat it starts after, named by title or thread id: each must be there now
  const waitsFor: string[] = [];
  for (const w of new Set((input.dependsOn ?? []).map((x) => x.trim()).filter((x) => x !== ""))) {
    const rows = ctx.db.all(
      "SELECT id FROM chat_thread WHERE parentThreadId = ? AND kind = 'helper' AND deleted_at IS NULL AND (id = ? OR title = ?) ORDER BY createdAt DESC",
      parent.id,
      w,
      w,
    ) as Array<{ id: string }>;
    // a title is the job's own words: one the caller may not read is no title to them, so a right guess is answered like a wrong one. An id names the job without saying anything about it.
    const found = rows.find((r) => {
      if (r.id === w) return true;
      const h = threadBy(ctx.db, r.id);
      return h !== null && canSpeak(ctx, h);
    });
    if (!found)
      raise(ctx, "validation.bad_input", `This chat has no helper called "${w.slice(0, 60)}" to wait for.`, {
        reason: "no_such_helper",
      });
    if (!waitsFor.includes(found!.id)) waitsFor.push(found!.id);
  }
  // a retry names the helper of this chat it starts again: the helpers that waited for it and failed with it go back to waiting
  if (input.retryOf !== undefined) {
    const was = ctx.db.all(
      "SELECT id FROM chat_thread WHERE id = ? AND parentThreadId = ? AND kind = 'helper' AND deleted_at IS NULL",
      input.retryOf,
      parent.id,
    ) as Array<{ id: string }>;
    if (!was[0]) raise(ctx, "validation.bad_input", "That is not a helper of this chat.", { reason: "no_such_helper" });
  }
  // a helper can only wait for work of the same job (the live turn the parent works in): one of an earlier job is refused here, so the agent that asked knows, not started at once as if it had waited
  if (waitsFor.length > 0 && ctx.call) {
    let outside: string | undefined;
    try {
      const f = (await ctx.call("runs.node.find", { threadIds: [parent.id, ...waitsFor] })) as {
        byThread?: Record<string, string>;
      };
      const rootOf = async (t: string): Promise<string | undefined> => {
        const id = f.byThread?.[t];
        return id
          ? ((await ctx.call!("runs.node.get", { runId: id })) as { node?: { rootRun?: string } }).node?.rootRun
          : undefined;
      };
      const mine = await rootOf(parent.id);
      for (const dep of waitsFor) {
        const r = await rootOf(dep);
        if (mine !== undefined && r !== undefined && r !== mine) outside = dep;
      }
    } catch {
      /* runs cannot be asked here: the engine checks again when the helper's node is made */
    }
    if (outside !== undefined)
      raise(
        ctx,
        "validation.bad_input",
        "A helper can only wait for helpers of this same job. That one belongs to earlier work.",
        {
          reason: "no_such_helper",
        },
      );
  }
  // which model the helper runs on: the agent's pick, checked against the accounts the person may use and the agent's own rule (owner, 4 Nov 2026)
  const chosen = await chooseHelperModel(
    ctx,
    parent.id,
    ctx.principal.kind === "agent" ? ctx.principal.id : agentId,
    input,
    input.crew === true ? undefined : instruction,
  );
  if (chosen) {
    input = { ...input, model: chosen.model, provider: chosen.provider, account: chosen.account };
  }

  // Helpers and teammates count against the chat's one budget of agent turns (owner ruling, 3 Nov 2026): an agent's brief is one turn past whatever the chat holds now, and at
  // the limit no helper starts until a person replies or presses Continue. A person starting a helper starts the count again.
  let depth = 0;
  // only the server knows whether a running swarm covers this start (engine.swarm.claim, which no agent can call): the helper it is starting, or a member's own helper
  const swarm =
    ctx.principal.kind === "agent" && ctx.call && (above !== null || input.idempotencyKey?.startsWith("swarm:"))
      ? ((await ctx.call("engine.swarm.claim", { threadId: parent.id, title, instruction, ...(input.idempotencyKey ? { key: input.idempotencyKey } : {}) }).catch(() => null)) as { covered: boolean; refused?: string } | null)
      : null;
  if (swarm?.refused !== undefined) raise(ctx, "validation.bad_input", swarm.refused);
  if (swarm?.covered) depth = lastCounted(ctx.db, parent.id)?.depth ?? 0;
  else if (ctx.principal.kind === "agent") {
    const prev = lastCounted(ctx.db, parent.id);
    depth = (prev?.depth ?? 0) + 1;
    const limit = await hopLimit(ctx);
    // the second level counts against the same budget: the chat at the top, and every helper's helper started there since a person last wrote
    const top = above ?? parent;
    const deeper = ctx.db.all(
      `SELECT COUNT(*) AS n FROM chat_thread g JOIN chat_thread c ON g.parentThreadId = c.id WHERE c.parentThreadId = ? AND c.kind = 'helper' AND g.kind = 'helper'
         AND g.createdAt > COALESCE((SELECT MAX(createdAt) FROM chat_message WHERE "thread" = ? AND kind IN ('text', 'quiet') AND author LIKE 'usr\\_%' ESCAPE '\\' AND depth = 0), 0)`,
      top.id,
      top.id,
    )[0] as { n: number };
    const used = Math.max(depth, above ? (lastCounted(ctx.db, above.id)?.depth ?? 0) + 1 : 0) + deeper.n;
    // validation.bad_input: the code chat.helper.start already declares (the contract is frozen)
    if (used >= limit)
      raise(
        ctx,
        "validation.bad_input",
        `The agents have taken ${limit} turns since a person wrote. A person has to reply or press Continue before another helper starts.`,
        { limit, depth: used },
      );
  }

  // The line in the parent chat that stands for the helper, with its block; the helper thread hangs under that line.
  const blockId = mintId("blk", ctx.now());
  const { helper, lineId } = together(ctx, () => {
    const line = insertMessage(ctx, parent.id, {
      author: ctx.principal.id,
      kind: authorKind(ctx),
      body: "Started a helper.",
      ...(asker.startsWith("usr_") ? { askedBy: asker } : {}),
      depth,
      blocks: [
        {
          type: "helper",
          v: 1,
          id: blockId,
          data: {
            title,
            words: `Started a helper: ${title}`,
            agentId,
            ...(input.model !== undefined ? { model: input.model } : {}),
            ...(chosen ? { pick: chosen.pick } : {}),
            ...(input.crew === true ? { crew: true } : {}),
            ...(waitsFor.length > 0 ? { dependsOn: waitsFor } : {}),
            ...(input.retryOf !== undefined ? { retryOf: input.retryOf } : {}),
          },
          state: "live",
          traceId: ctx.trace.traceId,
        },
      ],
    });
    const helper = insertThread(ctx, {
      kind: "helper",
      title,
      starter: asker,
      parentThreadId: parent.id,
      parentMessageId: line.id,
      listed: false,
      // the reviewer only looks: its chat is in Plan mode, so the door refuses it every change. Anyone else using the title only holds themselves back.
      ...(title === REVIEW_TITLE ? { planMode: true } : {}),
    });
    linkReads(helper.id, parent.id);
    patchBlockInMessage(ctx.db, line.id, blockId, (b) => ({
      ...b,
      data: { ...(b["data"] as Record<string, unknown>), helperThreadId: helper.id },
    }));
    if (asker.startsWith("usr_")) addMember(ctx, helper.id, asker, "owner");
    addAgent(ctx, helper.id, {
      agentId,
      mode: "lead",
      model: input.model,
      provider: input.provider,
      effort: input.effort,
      ...(chosen ? { accountRef: chosen.account } : {}),
      addedBy: asker,
    });

    const first = insertMessage(ctx, helper.id, {
      author: ctx.principal.id,
      kind: authorKind(ctx),
      body: instruction,
      depth: swarm?.covered ? Math.max(1, depth) : depth,
    });
    ctx.emit("helper.started", helper.id, {
      helperThreadId: helper.id,
      parentThreadId: parent.id,
      agentId,
      ...(input.model !== undefined ? { model: input.model } : {}),
    });
    emitStarted(ctx, helper);
    deliver(ctx, parent, messageBy(ctx.db, line.id)!, [], by, { notify: false });
    // a brief from one agent to another is addressed to it: an agent's message reaches another agent only when it names it
    const addressed =
      ctx.principal.kind === "agent" && agentId !== ctx.principal.id ? [{ kind: "agent" as const, id: agentId }] : [];
    // a brief an agent gives itself is a Job's line: it stays the agent's words, and it starts the helper, which an agent's own message never does
    deliver(ctx, helper, first, addressed, by, {
      notify: false,
      job: ctx.principal.kind === "agent" && agentId === ctx.principal.id,
    });
    return { helper, lineId: line.id };
  });
  // A worker that outlives the turn is a task: the one named, else a new one. A crew job binds its own (engine.crew.start). Best effort: the helper runs whether or not this lands.
  if (input.crew !== true)
    await bindHelperTask(ctx, {
      taskId: input.taskId,
      title,
      instruction,
      agentId,
      parentThreadId: parent.id,
      helperThreadId: helper.id,
      lineId,
      blockId,
    });
  return { helper: threadOut(ctx.db, threadBy(ctx.db, helper.id)!), blockId };
}

/**
 * Steer a helper that is working: the person who started it asks it something, in its own chat. A plain helper chat takes no messages through chat.post (it works from its brief); this is the one door, for the
 * person it works for, while it is running. The question reaches the helper's agent as a message from the person.
 */
export async function helperSteer(ctx: ChatCtx, input: { threadId: string; body: string }) {
  ensure(ctx.db);
  const t = threadBy(ctx.db, input.threadId);
  if (!t || t.kind !== "helper") raise(ctx, "validation.not_found", "That is not a helper chat.");
  const asker = askerOf(ctx);
  // any person who can speak in the chat the helper works in may message it (owner, 4 Nov 2026): the words are theirs, the turn runs on their account and within their access, and the chat above sees them
  const root = t.parentThreadId !== undefined ? threadBy(ctx.db, t.parentThreadId) : null;
  if (!asker.startsWith("usr_") || !root || !canSpeak(ctx, root))
    raise(ctx, "validation.precondition_failed", "Only someone in the chat this helper works in can message it.");
  if (t.closedAt !== undefined)
    raise(ctx, "validation.precondition_failed", "This helper has finished. Ask in the chat that started it.");
  // an agent that calls this acts for the person but does not speak as them: its words are kept as its own note. A line in the person's name restarts the count of agent turns.
  if (ctx.principal.kind === "agent") return helperNote(ctx, { threadId: t.id, body: input.body, kind: "followup" });
  const typed = input.body.trim();
  if (typed === "" || typed.length > 20_000) raise(ctx, "validation.bad_input", "Write what to ask it.");
  const lead = agentsOf(ctx.db, t.id)[0];
  if (!lead) raise(ctx, "validation.precondition_failed", "This helper has no agent to ask.");
  const body = await withoutKeys(ctx, typed);
  if (threadBy(ctx.db, t.id)?.closedAt !== undefined)
    raise(ctx, "validation.precondition_failed", "This helper has finished. Ask in the chat that started it.");
  const m = together(ctx, () => {
    const m = insertMessage(ctx, t.id, { author: asker, kind: "text", body });
    deliver(ctx, t, m, [{ kind: "agent", id: lead.agentId }], { kind: "person", id: asker }, { notify: false });
    return m;
  });
  // the chat above sees it, as a line to be read and not answered, so the agent that started the helper knows what it was told
  if (root) {
    together(ctx, () => {
      const seen = insertMessage(ctx, root.id, {
        author: asker,
        kind: "quiet",
        body: `To "${t.title ?? "a helper"}": ${body}`,
        depth: 0,
      });
      deliver(ctx, root, seen, [], { kind: "person", id: asker }, { notify: false, copy: true });
    });
  }
  ctx.emit("helper.note", t.id, { helperThreadId: t.id, direction: "down", kind: "followup", messageId: m.id });
  return { messageId: m.id };
}

// ---- notes between a helper and the agent that started it ------------------------------------------------------------------------------------------

export type NoteKind = "followup" | "progress" | "question" | "result";
const NOTE_KINDS: readonly NoteKind[] = ["followup", "progress", "question", "result"];

/** The notes in a helper chat that a helper asked and nobody has answered yet. */
function openQuestions(ctx: ChatCtx, helperId: string) {
  return lastMessages(ctx.db, helperId, 100).flatMap((m) =>
    m.blocks
      .filter(
        (b) =>
          b["type"] === "helper_note" &&
          (b["data"] as Row)["kind"] === "question" &&
          (b["data"] as Row)["state"] === "open",
      )
      .map((b) => ({ m, b })),
  );
}

/**
 * One note between a helper and the agent that started it, kept in the helper's chat with each side's own identity (the person's steers are theirs, chat.helper.steer). From the parent
 * (or any agent let into the parent chat): a follow-up for the running helper. From the helper itself: progress, a result, or a question. A question goes to the parent agent, which answers it
 * with its next step and the person is not asked. Only when `needsPerson` is set does it become a question card in the parent chat (a task in Needs you); the card speaks as the parent agent,
 * so the answer comes back to the parent, which passes it down as a follow-up.
 */
export async function helperNote(
  ctx: ChatCtx,
  input: {
    threadId: string;
    body: string;
    kind?: NoteKind;
    needsPerson?: boolean;
    options?: Array<{ key: string; label: string }>;
    /** another helper working beside this one, by its name or chat id: the note goes to it, not up or down */
    to?: string;
  },
) {
  ensure(ctx.db);
  const h = threadBy(ctx.db, input.threadId);
  if (!h || h.kind !== "helper" || h.parentThreadId === undefined)
    raise(ctx, "validation.not_found", "That is not a helper chat.");
  const body = input.body.trim();
  if (body === "" || body.length > 20_000) raise(ctx, "validation.bad_input", "Write the note.");
  const kind: NoteKind = input.kind ?? "followup";
  if (!NOTE_KINDS.includes(kind)) raise(ctx, "validation.bad_input", "That is not a kind of note.");
  if (ctx.principal.kind !== "agent")
    raise(ctx, "validation.precondition_failed", "A person asks a helper with chat.helper.steer, as themselves.");
  if (input.to !== undefined) {
    visible(ctx, h.id);
    return noteBeside(ctx, h, input.to.trim(), body, kind);
  }
  // the kind says which way it goes: a follow-up goes down to the helper, the rest go up to the agent that started it (the same agent can be both, when it gave itself the helper)
  const up = kind !== "followup";
  if (up && !agentsOf(ctx.db, h.id).some((a) => a.agentId === ctx.principal.id))
    raise(ctx, "validation.precondition_failed", "Only the helper itself sends progress, a question or a result.");
  const parent = threadBy(ctx.db, h.parentThreadId);
  if (!parent) raise(ctx, "validation.not_found", "The chat this helper belongs to is gone.");
  const blockId = mintId("blk", ctx.now());
  const by = { kind: "agent" as const, id: ctx.principal.id };

  if (!up) {
    // down: the parent speaks to its running helper
    visible(ctx, parent.id);
    if (h.closedAt !== undefined)
      raise(ctx, "validation.precondition_failed", "This helper has finished. Start another, or answer in the chat.");
    const lead = agentsOf(ctx.db, h.id)[0];
    if (!lead) raise(ctx, "validation.precondition_failed", "This helper has no agent to tell.");
    const m = together(ctx, () => {
      const m = insertMessage(ctx, h.id, {
        author: by.id,
        kind: "agent",
        body,
        blocks: [
          {
            type: "helper_note",
            v: 1,
            id: blockId,
            data: { direction: "down", kind, from: by, state: "sent" },
            state: "sent",
            traceId: ctx.trace.traceId,
          },
        ],
      });
      // what the helper asked is now answered, in its chat and in the chat above
      for (const q of openQuestions(ctx, h.id)) {
        const data = q.b["data"] as Row;
        patchBlockInMessage(ctx.db, q.m.id, String(q.b["id"]), (b) => ({
          ...b,
          data: { ...(b["data"] as Row), state: "answered" },
        }));
        if (typeof data["parentMessageId"] === "string" && typeof data["parentBlockId"] === "string")
          patchBlockInMessage(ctx.db, data["parentMessageId"], data["parentBlockId"], (b) => ({
            ...b,
            data: { ...(b["data"] as Row), state: "answered" },
          }));
      }
      ctx.emit("helper.note", h.id, { helperThreadId: h.id, direction: "down", kind, messageId: m.id });
      deliver(ctx, h, m, [{ kind: "agent", id: lead.agentId }], by, { notify: false, job: lead.agentId === by.id });
      return m;
    });
    return { messageId: m.id };
  }

  // up: the helper tells the agent that started it
  const data: Row = { direction: "up", kind, from: by, state: kind === "question" ? "open" : "sent" };
  const m = insertMessage(ctx, h.id, {
    author: by.id,
    kind: "agent",
    body,
    blocks: [{ type: "helper_note", v: 1, id: blockId, data, state: "sent", traceId: ctx.trace.traceId }],
  });
  if (kind === "question") {
    const line = h.parentMessageId !== undefined ? messageBy(ctx.db, h.parentMessageId) : null;
    const parentAgent = line?.author?.startsWith("agt_")
      ? line.author
      : (agentsOf(ctx.db, parent.id).find((a) => a.mode === "lead") ?? agentsOf(ctx.db, parent.id)[0])?.agentId;
    const title = h.title ?? "a helper";
    const giver = h.starter?.startsWith("usr_") ? h.starter : undefined;
    if (parentAgent === undefined) raise(ctx, "validation.precondition_failed", "Nobody in the chat above can answer.");
    // in Never ask nobody is asked: the question goes to the agent that started the helper, which decides
    if (input.needsPerson === true && !(await neverAsks(ctx, parent))) {
      // only the person can say: a card in the chat above, in Needs you; it speaks as the agent that started the helper, so the answer reaches that agent
      const q = await questionIn(
        ctx,
        parent,
        {
          prompt: `A helper asks: ${body}`,
          mode: input.options && input.options.length > 0 ? "single" : "free",
          ...(input.options && input.options.length > 0 ? { options: input.options } : {}),
        },
        { id: parentAgent, kind: "agent", extra: { helperThreadId: h.id, helperNoteId: m.id } },
      );
      // which job asks: kept on the message alone, which is served to each reader (lib/job-card.ts), never on the task or the open card
      if (q.messageId !== undefined && q.blockId !== undefined)
        patchBlockInMessage(ctx.db, q.messageId, q.blockId, (b) => ({ ...b, data: { ...(b["data"] as Row), words: `${title} asks: ${body}` } }));
      if (giver !== undefined && q.messageId !== undefined) ctx.db.run("UPDATE chat_message SET askedBy = ? WHERE id = ?", giver, q.messageId);
      data["needsPerson"] = true;
      data["parentMessageId"] = q.messageId;
      data["parentBlockId"] = q.blockId;
    } else {
      const depth = (lastCounted(ctx.db, parent.id)?.depth ?? 0) + 1;
      if (depth > (await hopLimit(ctx)))
        raise(
          ctx,
          "validation.precondition_failed",
          "The agents have passed this on too many times. A person has to reply first.",
        );
      const pblock = mintId("blk", ctx.now());
      together(ctx, () => {
        const pm = insertMessage(ctx, parent.id, {
          author: by.id,
          kind: "agent",
          body: HELPER_ASKED,
          ...(giver !== undefined ? { askedBy: giver } : {}),
          depth,
          blocks: [
            {
              type: "helper_note",
              v: 1,
              id: pblock,
              data: { direction: "up", kind, from: by, state: "open", helperThreadId: h.id, title, words: questionBody(title, body) },
              state: "sent",
              traceId: ctx.trace.traceId,
            },
          ],
        });
        data["parentMessageId"] = pm.id;
        data["parentBlockId"] = pblock;
        deliver(ctx, parent, pm, [{ kind: "agent", id: parentAgent }], by, { notify: false, job: parentAgent === by.id });
      });
    }
    patchBlockInMessage(ctx.db, m.id, blockId, (b) => ({ ...b, data }));
  }
  ctx.emit("helper.note", h.id, { helperThreadId: h.id, direction: "up", kind, messageId: m.id });
  return { messageId: m.id };
}

/** The helper's agent has read what is waiting for it: every note to it that was not yet seen gets the time. */
/** How many notes one helper may send to the helpers beside it: two of them talking to each other stop here at the latest. */
export async function helperNotesSeen(ctx: ChatCtx, input: { threadId: string }) {
  ensure(ctx.db);
  const h = threadBy(ctx.db, input.threadId);
  if (!h || h.kind !== "helper") raise(ctx, "validation.not_found", "That is not a helper chat.");
  visible(ctx, h.id);
  const at = ctx.now();
  let marked = 0;
  for (const m of lastMessages(ctx.db, h.id, 100)) {
    for (const b of m.blocks) {
      const d = b["data"] as Row | undefined;
      if (b["type"] === "helper_note" && d?.["direction"] === "down" && d["seenAt"] === undefined) {
        patchBlockInMessage(ctx.db, m.id, String(b["id"]), (x) => ({
          ...x,
          data: { ...(x["data"] as Row), seenAt: at, state: "seen" },
        }));
        marked += 1;
      }
    }
  }
  return { marked };
}

export async function helperNotes(ctx: ChatCtx, input: { threadId: string }) {
  ensure(ctx.db);
  const h = threadBy(ctx.db, input.threadId);
  if (!h || h.kind !== "helper") raise(ctx, "validation.not_found", "That is not a helper chat.");
  visible(ctx, h.id);
  const notes = lastMessages(ctx.db, h.id, 200).map((m, i) => {
    const b = m.blocks.find((x) => x["type"] === "helper_note");
    const d = (b?.["data"] as Row | undefined) ?? {};
    // the three voices: the person (a steer, or the brief), the agent that started it, and the helper
    const who =
      i === 0 && !b
        ? "brief"
        : m.author.startsWith("usr_")
          ? "person"
          : d["direction"] === "down"
            ? "parent"
            : "helper";
    return {
      messageId: m.id,
      authorId: m.author,
      who,
      body: m.body,
      ...(b
        ? {
            kind: d["kind"],
            state: d["state"],
            ...(d["seenAt"] !== undefined ? { seenAt: d["seenAt"] } : {}),
            ...(d["restart"] === true
              ? { restart: true, ...(typeof d["model"] === "string" ? { model: d["model"] } : {}) }
              : {}),
          }
        : {}),
    };
  });
  return { notes };
}

/**
 * Start a helper again on another model (owner, 4 Nov 2026, "Change model" in the peek): the person it works for picks an account and a model; the choice goes through the same check as a new helper (an
 * account they may use, a model that is available, or the nearest one that is), the helper's agent takes it, and the brief is given again as a fresh job, so the helper starts over on the new model. What it
 * had used so far stays on its row; the new work is billed to the person as any other.
 */
export async function helperRestart(
  ctx: ChatCtx,
  input: { threadId: string; helperId: string; model?: string; account?: string; provider?: string },
) {
  ensure(ctx.db);
  // the capability is on the chat the helper works in (threadId), which is always there; the helper is named by helperId
  const t = threadBy(ctx.db, input.helperId);
  if (!t || t.kind !== "helper" || t.parentThreadId === undefined || t.parentThreadId !== input.threadId)
    raise(ctx, "validation.not_found", "That is not a helper of this chat.");
  const asker = askerOf(ctx);
  // the restart line is written in the person's name, so only the person presses it
  if (ctx.principal.kind === "agent" || !asker.startsWith("usr_") || t.starter !== asker)
    raise(ctx, "validation.precondition_failed", "Only the person the helper works for can change its model.");
  if (input.model === undefined && input.account === undefined)
    raise(ctx, "validation.bad_input", "Say which model to use.");
  const lead = agentsOf(ctx.db, t.id)[0];
  if (!lead) raise(ctx, "validation.precondition_failed", "This helper has no agent to restart.");
  const chosen = await chooseHelperModel(ctx, t.parentThreadId, lead.agentId, { ...input, why: "you asked" });
  if (!chosen) raise(ctx, "validation.precondition_failed", "That model could not be checked. Try again.");
  const brief = lastMessages(ctx.db, t.id, 200)[0];
  if (!brief) raise(ctx, "validation.precondition_failed", "This helper has no brief to start again from.");
  ctx.db.run(
    "UPDATE chat_thread_agent SET model = ?, provider = ?, accountRef = ?, version = version + 1, updated_at = ? WHERE thread = ? AND agentId = ? AND deleted_at IS NULL",
    chosen.model,
    chosen.provider,
    chosen.account,
    ctx.now(),
    t.id,
    lead.agentId,
  );
  if (t.closedAt !== undefined) touch(ctx, t.id, "closedAt = NULL");
  const blockId = mintId("blk", ctx.now());
  const word = chosen.pick["fellBackFrom"]
    ? `Starting again on ${modelName(chosen.model)} (${modelName(String(chosen.pick["fellBackFrom"]))} is not available). `
    : `Starting again on ${modelName(chosen.model)}. `;
  const m = together(ctx, () => {
    const m = insertMessage(ctx, t.id, {
      author: asker,
      kind: "text",
      body: `${word}Do the brief again from the start.`,
      blocks: [
        {
          type: "helper_note",
          v: 1,
          id: blockId,
          data: {
            direction: "down",
            kind: "followup",
            from: { kind: "person", id: asker },
            state: "sent",
            restart: true,
            model: modelName(chosen.model),
          },
          state: "sent",
          traceId: ctx.trace.traceId,
        },
      ],
    });
    ctx.emit("helper.note", t.id, { helperThreadId: t.id, direction: "down", kind: "followup", messageId: m.id });
    deliver(
      ctx,
      t,
      m,
      [{ kind: "agent", id: lead.agentId }],
      { kind: "person", id: asker },
      { notify: false, job: true },
    );
    return m;
  });
  // the row in the chat above wears the new pick
  const line = t.parentMessageId !== undefined ? messageBy(ctx.db, t.parentMessageId) : null;
  const hb = line?.blocks.find(
    (b) => b["type"] === "helper" && (b["data"] as Row | undefined)?.["helperThreadId"] === t.id,
  );
  if (line && hb)
    patchBlockInMessage(ctx.db, line.id, String(hb["id"]), (b) => ({
      ...b,
      state: "live",
      data: { ...(b["data"] as Row), model: chosen.model, pick: chosen.pick, status: "running" },
    }));
  return {
    messageId: m.id,
    model: chosen.model,
    account: chosen.account,
    ...(chosen.pick["fellBackFrom"] ? { fellBackFrom: String(chosen.pick["fellBackFrom"]) } : {}),
  };
}

export async function helpersList(ctx: ChatCtx, input: { threadId: string }) {
  ensure(ctx.db);
  const parent = visible(ctx, input.threadId);
  const rows = ctx.db.all(
    "SELECT id FROM chat_thread WHERE parentThreadId = ? AND kind = 'helper' AND deleted_at IS NULL ORDER BY createdAt, rowid",
    parent.id,
  ) as Row[];
  const helpers: Array<Record<string, unknown>> = [];
  for (const r of rows) {
    const h = threadBy(ctx.db, String(r["id"]));
    if (!h) continue;
    const lead = agentsOf(ctx.db, h.id)[0];
    if (!lead) continue;
    // Status comes from the helper block in the parent chat (whoever runs the helper sets it live, done or error), else from the thread being closed.
    const line = h.parentMessageId !== undefined ? messageBy(ctx.db, h.parentMessageId) : null;
    const block = line?.blocks.find((b) => b["type"] === "helper" && (b["data"] as Row | undefined)?.["helperThreadId"] === h.id);
    const state = block?.["state"];
    const status = state === "error" ? "failed" : state === "done" || h.closedAt !== undefined ? "done" : "running";
    let pick = (block?.["data"] as Row | undefined)?.["pick"] as Row | undefined;
    // the account is the asker's: nobody else in the chat reads which one it is
    if (pick && h.starter !== askerOf(ctx)) {
      const { accountRef: _ref, accountLabel: _label, ...rest } = pick;
      pick = rest;
    }
    helpers.push({
      threadId: h.id,
      // the title is the job's own words: it is for whoever may open the job's chat
      title: canSpeak(ctx, h) ? (h.title ?? "Helper") : "Helper",
      status,
      agentId: lead.agentId,
      ...(lead.model !== undefined ? { model: lead.model } : {}),
      ...(pick ? { pick } : {}),
      startedAt: h.createdAt,
    });
  }
  return { helpers };
}

/**
 * chat.handoff. Work handed on from a thread for some people is for those people too, and each of them is let in at the door by name, which knows a thread only once the call that made it is done.
 * So that thread is made by a call of its own, with only the asker in it; then its people are let in, and the job is posted last, so they can all read it.
 */
export async function handoff(
  ctx: ChatCtx,
  input: { threadId: string; toAgentId?: string; note: string; idempotencyKey?: string },
) {
  ensure(ctx.db);
  const source = open(ctx, input.threadId);
  if (source.kind === "helper") raise(ctx, "validation.bad_input", "A helper chat is read-only and hands nothing off.");
  // an agent that names nobody opens a side thread of its own, for a long job or a side topic
  const toAgentId = input.toAgentId ?? (ctx.principal.kind === "agent" ? ctx.principal.id : "");
  if (!toAgentId.startsWith("agt_"))
    raise(ctx, "validation.bad_input", "That is not an agent.", { id: toAgentId });
  const side = ctx.principal.kind === "agent" && input.toAgentId === undefined;
  // the call this one makes for itself: the pipeline names the calling capability and its module, so nobody outside chat can pass for it
  const alone = ctx.callerModule === "chat" && ctx.callerCap === "chat.handoff";
  const once = callKey<{ threadId: string; depth: number }>(ctx, "chat.handoff", input);
  const answer = (made: { threadId: string; depth: number }) => {
    const t = threadBy(ctx.db, made.threadId);
    if (!t) raise(ctx, "validation.not_found", "The chat this work was handed to is gone.");
    return { thread: threadOut(ctx.db, t), depth: made.depth };
  };
  const before = once.made();
  if (before) return answer(before);
  if (input.note.trim() === "" || input.note.trim().length > 100_000) raise(ctx, "validation.bad_input", "Say what the other agent should do.");
  const list = agentsOf(ctx.db, source.id);
  const fromAgentId =
    ctx.principal.kind === "agent" ? ctx.principal.id : (list.find((a) => a.mode === "lead") ?? list[0])?.agentId;
  if (fromAgentId === undefined)
    raise(ctx, "validation.precondition_failed", "No agent in this chat has work to hand over.");
  if (fromAgentId === toAgentId && !side) raise(ctx, "validation.bad_input", "An agent cannot hand work to itself.");
  // the one who handed this work here is waiting for it, and gets these last words by itself: handing it straight back would only set the two of them going round
  if (ctx.principal.kind === "agent" && !side && source.kind === "thread" && source.parentThreadId !== undefined) {
    const first = ctx.db.all("SELECT author, depth FROM chat_message WHERE thread = ? ORDER BY threadSeq LIMIT 1", source.id)[0] as Row | undefined;
    if (first?.["author"] === toAgentId && Number(first["depth"]) > 0 && !messageBy(ctx.db, handedBackId(source.id, "done")))
      raise(
        ctx,
        "validation.precondition_failed",
        "That agent handed you this work and is waiting for it. Your last words here go back to them by themselves: answer here instead of handing it back.",
        { agentId: toAgentId },
      );
  }
  // one agent hands work to another only when the other allows calls from agents in the Space (access.agents_can_call, On unless a person turned it Off)
  if (ctx.principal.kind === "agent" && !side && ctx.call) {
    const gate = (await ctx.call("access.agents_can_call.get", { agentId: toAgentId })) as
      | { on?: boolean }
      | undefined;
    if (gate?.on === false)
      raise(
        ctx,
        "permission.no_grant",
        "That agent does not take calls from other agents. A person can turn them on in its Share sheet.",
        { agentId: toAgentId },
      );
  }

  // A handoff is one more hop after whatever the chat holds now; past the hop limit a person has to speak first.
  const depth = (lastCounted(ctx.db, source.id)?.depth ?? 0) + 1;
  const limit = await hopLimit(ctx);
  // a note at the limit wakes nobody (lib/route.ts), so an agent's is refused rather than left in a thread where nothing runs and nothing comes back
  if (depth > limit || (ctx.principal.kind === "agent" && depth >= limit))
    raise(
      ctx,
      "validation.precondition_failed",
      `The agents have handed this on ${limit} times. A person has to reply before they go on.`,
      { limit, depth },
    );

  // the call it makes for itself carries the clean words too, and is kept under them
  const clean = { ...input, note: (await withoutKeys(ctx, input.note)).trim() };
  const { note } = clean;
  const asker = askerOf(ctx);
  // the thread hangs off the message the work was handed over at, so the agent it goes to reads what it was handed
  const at = lastMessage(ctx.db, source.id);
  const { place, seats, narrowed } = handedTo(ctx, source);
  const others = seats.filter((who) => who !== asker);
  const make = (people: readonly string[]): ThreadRec => {
    const opened = countOpened(ctx, asker, "validation.precondition_failed");
    const title = note.replace(/\s+/g, " ").slice(0, 60);
    // a side thread hangs off a line of its own, so two of them under one request do not hide each other. The line is for reading: it wakes nobody
    let under = at;
    if (side) {
      under = insertMessage(ctx, source.id, { author: ctx.principal.id, kind: "agent", body: `Side thread: ${title}`, depth: at?.depth ?? 0 });
      deliver(ctx, source, under, [], author(ctx), { notify: false, copy: true });
    }
    const t = insertThread(ctx, {
      kind: "thread",
      title,
      starter: asker,
      parentThreadId: source.id,
      ...(under ? { parentMessageId: under.id } : {}),
      ...place,
    });
    linkReads(t.id, source.id);
    if (asker.startsWith("usr_")) addMember(ctx, t.id, asker, "owner");
    for (const who of people) addMember(ctx, t.id, who);
    addAgent(ctx, t.id, { agentId: toAgentId, mode: "lead", addedBy: asker });
    opened(t.id);
    emitStarted(ctx, t);
    return t;
  };
  const post = (t: ThreadRec): { threadId: string; depth: number } => {
    const m = insertMessage(ctx, t.id, { author: ctx.principal.id, kind: authorKind(ctx), body: note, depth });
    ctx.emit("agent.handoff", t.id, {
      fromThreadId: source.id,
      toThreadId: t.id,
      fromAgentId,
      toAgentId,
      depth,
    });
    // an agent is never woken by its own words, except when they are a job: a side thread is a job it gives itself
    deliver(ctx, t, m, [], author(ctx), { notify: false, ...(side ? { job: true } : {}) });
    const made = { threadId: t.id, depth };
    once.keep(made);
    return made;
  };
  // its key is kept with it: asked again after a stop half way, the same thread comes back
  if (alone)
    return answer(
      together(ctx, () => {
        const made = { threadId: make([]).id, depth };
        once.keep(made);
        return made;
      }),
    );
  const base = `${input.idempotencyKey ?? globalThis.crypto.randomUUID()}:thread`;
  const madeUnder = (key: string) => callKey<{ threadId: string }>(ctx, "chat.handoff", { ...clean, idempotencyKey: key }).made()?.threadId;
  // nobody else to let in is one step, unless a try for more people stopped half way: its thread is still there
  if (!ctx.call || (others.length === 0 && madeUnder(base) === undefined)) return answer(together(ctx, () => once.made() ?? post(make(others))));

  // the same request at the same moment waits for the first one, and then gets its answer
  return inTurn(`${ctx.principal.id}|${asker}|${base}`, async () => {
    const done = once.made();
    if (done) return answer(done);
    const active = await stillHere(ctx, others);
    // a thread that was taken away after a refusal is made anew, under the next key. Any other is used again as it is, with what was written in it, and without those who have left since
    let key = base;
    let id = madeUnder(key);
    for (let n = 2; id !== undefined; n++) {
      if (threadBy(ctx.db, id) !== null) {
        for (const who of leftSince(ctx, id, narrowed, [asker, ...active])) await takeOut(ctx, id, who);
        break;
      }
      key = `${base}:${n}`;
      id = madeUnder(key);
    }
    id ??= ((await ctx.call!("chat.handoff", { ...clean, idempotencyKey: key })) as Awaited<ReturnType<typeof handoff>>).thread.threadId as string;
    beingMade.add(id);
    try {
      await seatOrTakeBack(ctx, id, active);
      const t = threadBy(ctx.db, id);
      if (t === null) raise(ctx, "validation.not_found", "That thread was removed while it was being made.");
      return answer(together(ctx, () => once.made() ?? post(t)));
    } finally {
      beingMade.delete(id);
    }
  });
}

export const g24dHandlers = {
  "chat.transcript.append": transcriptAppend,
  "chat.transcript.brief": recordNoted(transcriptBrief),
  "chat.transcript.get": recordNoted(transcriptGet),
  "chat.transcript.read": recordNoted(transcriptRead),
  "chat.transcript.search": recordNoted(transcriptSearch),
  "chat.transcript.summarize": transcriptSummarize,
  "chat.transcript.summary": transcriptSummary,
  "chat.plan.propose": planPropose,
  "chat.plan.reject": planReject,
  "chat.plan.step_done": planStepDone,
  "chat.question.ask": questionAsk,
  "chat.question.withdraw": questionWithdraw,
  "chat.helper.start": helperStart,
  "chat.reviewer.check": reviewerCheck,
  "chat.helpers.list": helpersList,
  "chat.helper.steer": helperSteer,
  "chat.helper.note": helperNote,
  "chat.helper.restart": helperRestart,
  "chat.helper.note_seen": helperNotesSeen,
  "chat.helper.notes": helperNotes,
  "chat.handoff": handoff,
};
