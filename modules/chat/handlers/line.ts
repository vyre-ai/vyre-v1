// threads.list_with_state (2.0 threads and data, slice T4): the threads of a project, or of a person's chat with an agent (agent-threads.ts), one line of state each.
// The words come from lib/thread-line.ts (a pure function). This file only gathers what that function reads: the thread's own rows here, and the engine's turns by a read of its own, one thread at a time.
// A thread the asker may not read is left out of the list and out of the count. A read that cannot be had leaves the line a little plainer ("Otto is working"); it never fails the list.
import { markHidingOff } from "./hiding.ts";
import { archivedIds } from "./archive-state.ts";
import { owedCards } from "./owed.ts";
import { threadLine } from "../../../lib/thread-line.ts";
import type { LineAsk, LineEntries, LineTurn } from "../../../lib/thread-line.ts";
import { askerOf, ensure, messageBy, raise, threadBy, threadOut } from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";
import { callCode } from "./call-code.ts";
import { nameOf } from "./notify.ts";
import { canSpeak } from "./may-read.ts";
import { agentThreads } from "./agent-threads.ts";
import { saidOf } from "./thread-said.ts";
import { followMode } from "./follow.ts";
import { unreadOf } from "./g24a.ts";

type Row = Record<string, unknown>;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
// the engine is asked once per thread, so a page is small
const TURNS_PER_THREAD = 10;

export interface ListStateInput {
  projectId?: string;
  /** The threads that carried on from this chat: what stands beside an agent's main chat. */
  parentThreadId?: string;
  /** The threads of the asker's own chat with this agent. Not together with a project or a parent. */
  agentId?: string;
  state?: "open" | "done" | "all";
  withLine?: boolean;
  /** The engine only, with parentThreadId: each row may carry one line of the thread's own words (thread-said.ts). */
  withSaid?: boolean;
  /** Also the threads the asker archived, each marked: a list with its own "Archived" line. */
  withArchived?: boolean;
  /** Minutes east of UTC where the asker is, so "yesterday" and "7 PM" are theirs. */
  tzOffsetMin?: number;
  limit?: number;
  cursor?: string;
}

interface EngineTurn {
  turnId?: string;
  agentId?: string;
  asker?: string;
  engine?: string;
  state?: string;
  startedAt?: number;
  endedAt?: number;
  error?: { code?: string };
  waitsUntil?: number;
  stoppedBy?: { id?: string } | string;
}

/** The word for who made the model, from the engine's own name for how it ran. */
export function makerOf(engine: string | undefined): string | undefined {
  switch (engine) {
    case "claude_code":
    case "anthropic":
      return "Claude";
    case "codex":
    case "openai":
      return "OpenAI";
    case "grok":
    case "xai":
      return "Grok";
    case "google":
      return "Gemini";
    default:
      return undefined;
  }
}

function makeNamer(ctx: ChatCtx): (id: string) => Promise<string> {
  const seen = new Map<string, Promise<string>>();
  return (id) => {
    const had = seen.get(id);
    if (had) return had;
    const p = nameOf(ctx, id);
    seen.set(id, p);
    return p;
  };
}

/** The chat's own part of a thread's log: closed, who is asked, the last message that is not a system line. */
async function chatEntries(ctx: ChatCtx, t: ThreadRec, name: (id: string) => Promise<string>): Promise<LineEntries> {
  const e: LineEntries = { asks: [], turns: [], journal: [], waits: [], queued: [] };
  if (t.closedAt !== undefined) e.closed = { at: t.closedAt, ...(t.closedHow !== undefined ? { how: t.closedHow } : {}) };
  const blocks = ctx.db.all(
    "SELECT type, message, createdAt, data FROM chat_block WHERE thread = ? AND state = 'waiting' ORDER BY createdAt",
    t.id,
  ) as Row[];
  for (const b of owedCards(blocks)) {
    const m = messageBy(ctx.db, String(b["message"]));
    const of = [m?.askedBy, m?.paidBy, t.starter].find((x) => x !== undefined && x.startsWith("usr_"));
    const ask: LineAsk = { what: String(b["type"]) === "question" ? "answer" : "ok", at: Number(b["createdAt"] ?? 0) };
    if (of !== undefined) {
      ask.of = of;
      ask.ofName = await name(of);
    }
    e.asks.push(ask);
  }
  const last = (
    ctx.db.all(
      `SELECT author, createdAt FROM chat_message WHERE "thread" = ? AND kind != 'system' AND deleted_at IS NULL ORDER BY threadSeq DESC LIMIT 1`,
      t.id,
    ) as Row[]
  )[0];
  if (last) e.lastMessage = { name: await name(String(last["author"])), at: Number(last["createdAt"]) };
  return e;
}

/** The engine's part, best effort: its turns become start and end events, a turn parked on a held call is a person asked, a queued turn is next. */
async function engineEntries(ctx: ChatCtx, t: ThreadRec, e: LineEntries, name: (id: string) => Promise<string>): Promise<void> {
  if (!ctx.call) return;
  let turns: EngineTurn[] = [];
  try {
    const out = (await ctx.call("engine.turns.list", { threadId: t.id, limit: TURNS_PER_THREAD })) as { turns?: EngineTurn[] } | null;
    turns = out?.turns ?? [];
  } catch {
    return;
  }
  for (const x of turns) {
    if (x.turnId === undefined || x.agentId === undefined || x.startedAt === undefined) continue;
    const agent = await name(x.agentId);
    if (x.state === "queued") {
      e.queued.push({ agent });
      continue;
    }
    if (x.state === "waiting" && x.asker?.startsWith("usr_")) {
      e.asks.push({ of: x.asker, ofName: await name(x.asker), what: "ok", at: x.startedAt });
      continue;
    }
    const maker = makerOf(x.engine);
    e.turns.push({ id: x.turnId, agent, state: "started", at: x.startedAt });
    if (x.state === "completed" || x.state === "failed" || x.state === "cancelled") {
      const by = typeof x.stoppedBy === "string" ? x.stoppedBy : x.stoppedBy?.id;
      const end: LineTurn = { id: x.turnId, agent, state: x.state, at: x.endedAt ?? x.startedAt };
      if (x.error?.code !== undefined) end.code = x.error.code;
      if (x.waitsUntil !== undefined) end.waitsUntil = x.waitsUntil;
      if (maker !== undefined) end.provider = maker;
      if (by !== undefined) end.stoppedBy = by;
      e.turns.push(end);
    }
  }
}

/** What each running turn is on, in the step words the engine already shows for it. Never the words being written. A read that cannot be had leaves "is working". */
async function stepEntries(ctx: ChatCtx, t: ThreadRec, e: LineEntries, now: number): Promise<void> {
  const ended = new Set(e.turns.filter((x) => x.state !== "started").map((x) => x.id));
  if (!ctx.call || !e.turns.some((x) => x.state === "started" && !ended.has(x.id))) return;
  try {
    const out = (await ctx.call("engine.live_turns", { threadId: t.id })) as { turns?: Array<{ turnId?: string; step?: string }> } | null;
    for (const x of out?.turns ?? []) {
      const step = x.step?.trim() ?? "";
      // "Working" says no more than the plain line does
      if (x.turnId === undefined || step === "" || step === "Working") continue;
      e.journal.push({ turn: x.turnId, summary: step.charAt(0).toLowerCase() + step.slice(1), at: now });
    }
  } catch {
    return;
  }
}

/** The project's folder, asked as the caller. None when they may not see the project or it can not be read: the list then has the project's own threads only. */
async function folderOfProject(ctx: ChatCtx, projectId: string): Promise<string | null> {
  if (!ctx.call) return null;
  try {
    const out = (await ctx.call("projects.get", { projectId })) as { project?: { folderId?: string } } | null;
    return out?.project?.folderId || null;
  } catch (e) {
    ctx.log.warn("a project's folder could not be read, so its list has only its own threads", { projectId, code: callCode(e) });
    return null;
  }
}

/** The server's engine asking for itself, as the person: not a client, an agent's tool call or another module. */
const byEngine = (ctx: ChatCtx): boolean => ctx.origin === "engine" && (ctx.depth ?? 0) === 0 && ctx.principal.kind === "person" && ctx.actingFor === undefined;

export async function listWithState(ctx: ChatCtx, input: ListStateInput) {
  ensure(ctx.db);
  const limit = input.limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT)
    raise(ctx, "validation.bad_input", `The limit is between 1 and ${MAX_LIMIT}.`);
  const state = input.state ?? "open";
  const asker = askerOf(ctx);
  // a folded reply chain is a tombstone and a helper's thread is a line under its lead: neither is a thread of the project
  // beside a chat, the threads of jobs and replies count too, though no list of chats shows them
  // an agent's threads say for themselves which unlisted ones count (agent-threads.ts)
  const listed = input.agentId !== undefined ? "1" : input.parentThreadId === undefined ? "t.listed = 1" : "(t.listed = 1 OR t.kind = 'thread')";
  const where = ["t.deleted_at IS NULL", "t.foldedInto IS NULL", listed];
  const args: unknown[] = [];
  if (input.agentId !== undefined && (input.projectId !== undefined || input.parentThreadId !== undefined))
    raise(ctx, "validation.bad_input", "Ask for an agent's threads on their own.");
  const own = input.agentId === undefined ? null : await agentThreads(ctx, input.agentId);
  if (own) {
    where.push(...own.where);
    args.push(...own.args);
  }
  if (input.projectId !== undefined) {
    // a private chat filed under a project (projects.file_chat: by hand, or a moved chat somebody went on with) carries only its folder. Who may read it is asked below, row by row, as for every thread
    where.push("(t.projectId = ? OR (t.projectId IS NULL AND t.kind = 'chat' AND (t.scopeType IS NULL OR t.scopeType = 'imported_session') AND t.folderId = ?))");
    args.push(input.projectId, await folderOfProject(ctx, input.projectId));
  }
  if (input.parentThreadId !== undefined) {
    where.push("t.parentThreadId = ?");
    args.push(input.parentThreadId);
  }
  if (state === "open") where.push("t.closedAt IS NULL");
  if (state === "done") where.push("t.closedAt IS NOT NULL");
  const rows = ctx.db.all(
    `SELECT t.id AS id FROM chat_thread t WHERE ${where.join(" AND ")}
      ORDER BY COALESCE((SELECT MAX(m."createdAt") FROM chat_message m WHERE m."thread" = t.id AND m.deleted_at IS NULL), t.createdAt) DESC, t.id DESC LIMIT 5000`,
    ...args,
  ) as Row[];
  // what the asker put away is off their lists, of a project as of an agent, unless the list asks to show it under "Archived"
  const putAway = archivedIds(ctx, asker);
  const seen: ThreadRec[] = [];
  for (const r of rows) {
    const t = threadBy(ctx.db, String(r["id"]))!;
    if (canSpeak(ctx, t) && (input.withArchived === true || !putAway.has(t.id))) seen.push(t);
  }
  let from = 0;
  if (input.cursor !== undefined) {
    const at = seen.findIndex((t) => t.id === input.cursor);
    if (at < 0) raise(ctx, "validation.bad_input", "That cursor is not from this list.");
    from = at + 1;
  }
  const page = seen.slice(from, from + limit);
  const name = makeNamer(ctx);
  const now = ctx.now();
  const threads: Record<string, unknown>[] = [];
  // only the engine, making the note for the person's own main chat, is given a thread's words
  const main = input.withSaid === true && byEngine(ctx) ? threadBy(ctx.db, own?.main ?? input.parentThreadId ?? "") : null;
  for (const t of page) {
    const row = threadOut(ctx.db, t);
    if (putAway.has(t.id)) row["archived"] = true;
    // what is new for the asker: a folded list keeps such a thread in view. Quiet where they muted it, as threads.list counts it
    row["unread"] = followMode(ctx, t.id, asker) === "mute" ? 0 : unreadOf(ctx, t.id, asker);
    if (t.scopeType === "task" && t.scopeId !== undefined) row["pieceId"] = t.scopeId;
    if (input.withLine !== false) {
      const entries = await chatEntries(ctx, t, name);
      if (t.closedAt === undefined) {
        await engineEntries(ctx, t, entries, name);
        await stepEntries(ctx, t, entries, now);
      }
      const l = threadLine(entries, now, { id: asker, ...(input.tzOffsetMin !== undefined ? { tzOffsetMin: input.tzOffsetMin } : {}) });
      row["line"] = l.line;
      row["lineKind"] = l.kind;
      row["lineAt"] = l.at;
      row["working"] = l.kind === "running";
    }
    const said = main ? await saidOf(ctx, main, t, asker) : undefined;
    if (said !== undefined) row["said"] = said;
    threads.push(row);
  }
  await markHidingOff(ctx, threads);
  return {
    threads,
    total: seen.length,
    ...(own?.main ? { main: own.main } : {}),
    ...(from + limit < seen.length ? { next: page[page.length - 1]!.id } : {}),
  };
}
