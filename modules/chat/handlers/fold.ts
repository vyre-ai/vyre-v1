// Reply chains in 2.0 (slice T6; DESIGN-threads-data B.3). 2.0 has one level of thread, so what 1.0 called a thread under a message is folded into its parent when it is short and quiet, and becomes a thread of its own otherwise.
//   threads.fold             move a short chain's messages into the parent, keeping their ids; the old thread stays as a tombstone that points to the parent
//   threads.promote          list a chain as a thread of its own and leave one quiet line in the parent
//   threads.settle_replies   walk every chain, a dry run first: how many fold, how many are promoted, how many wait for another pass
// The rule itself is lib/thread-fold.ts. Every one of these is for the Space itself (a migration and a rule), never for a person or an agent. Nothing is deleted: a fold can be undone from movedFrom.
import { owedCards } from "./owed.ts";
import { chainVerdict } from "../../../lib/thread-fold.ts";
import type { ChainFacts, ChainReason } from "../../../lib/thread-fold.ts";
import { isHostService } from "../../../lib/trust.ts";
import {
  agentsOf,
  encOf,
  ensure,
  ensureLast,
  addMember,
  membersOf,
  messageBy,
  nextSeq,
  raise,
  threadBy,
} from "../projections.ts";
import type { ChatCtx, ThreadRec } from "../projections.ts";
import { ensureReadTable } from "./g24a.ts";
import { referenceLine } from "./continue.ts";
import { reachFromRoot } from "./link.ts";
import { ensureMentionTable } from "./pace.ts";

type Row = Record<string, unknown>;
const TITLE_MAX = 80;
const DEFAULT_BATCH = 200;
const MAX_BATCH = 1000;

const people = (ids: string[]): string[] => ids.filter((x) => x.startsWith("usr_"));

function systemOnly(ctx: ChatCtx): void {
  if (!isHostService(ctx.principal))
    raise(ctx, "permission.no_grant", "Only the Space itself folds or lists reply threads.");
}

/** A reply chain and the thread it hangs under, or a plain refusal. A tombstone and a chain already listed on its own are not chains any more. */
function chainOf(ctx: ChatCtx, threadId: string): { r: ThreadRec; p: ThreadRec } {
  const r = threadBy(ctx.db, threadId);
  const p = r?.parentThreadId === undefined ? null : threadBy(ctx.db, r.parentThreadId);
  if (!r || !p || r.kind !== "thread" || r.parentMessageId === undefined)
    raise(ctx, "validation.not_found", "That is not a reply thread.");
  return { r, p };
}

const settled = (r: ThreadRec): boolean => r.foldedInto !== undefined || r.listed;

/** What the rule needs to know about a chain. What the engine cannot say stays unknown, and the rule waits for a later pass. */
export async function factsOf(ctx: ChatCtx, r: ThreadRec, p: ThreadRec): Promise<ChainFacts> {
  const count = (sql: string, ...args: unknown[]): number => Number((ctx.db.all(sql, ...args) as Row[])[0]?.["n"] ?? 0);
  let openWaits: number | undefined;
  let openTurns: number | undefined;
  if (ctx.call) {
    try {
      const out = (await ctx.call("engine.turns.list", { threadId: r.id, state: ["queued", "running", "waiting"], limit: 50 })) as
        | { turns?: Array<{ state?: string }> }
        | null;
      const turns = out?.turns ?? [];
      openWaits = turns.filter((x) => x.state === "waiting").length;
      openTurns = turns.length - openWaits;
    } catch {
      openWaits = undefined; // the engine cannot be asked: unknown, and the rule waits
      openTurns = undefined;
    }
  }
  return {
    messages: count('SELECT COUNT(*) AS n FROM chat_message WHERE "thread" = ? AND deleted_at IS NULL', r.id),
    openBlocks: owedCards(ctx.db.all("SELECT data FROM chat_block WHERE thread = ? AND state = 'waiting'", r.id)).length,
    openWaits,
    openTurns,
    // a task or a goal ties its own thread by scope; the other modules' links are listed as a gap in the ledger
    linked: r.scopeType !== undefined,
    people: people(membersOf(ctx.db, r.id)),
    parentPeople: people(membersOf(ctx.db, p.id)),
    agents: agentsOf(ctx.db, r.id).map((a) => a.agentId),
    parentAgents: agentsOf(ctx.db, p.id).map((a) => a.agentId),
  };
}

export interface SettleOut {
  action: "fold" | "promote" | "later" | "settled";
  reasons?: ChainReason[];
  messages?: number;
  dryRun: boolean;
}

/** Move the chain's messages to the end of the parent, in time order, each keeping its id and gaining the next sequence number; then mark the old thread as folded. */
function moveInto(ctx: ChatCtx, r: ThreadRec, p: ThreadRec): number {
  ensureLast(ctx.db);
  ensureReadTable(ctx);
  ensureMentionTable(ctx);
  const rows = ctx.db.all(
    'SELECT id, replyTo FROM chat_message WHERE "thread" = ? AND deleted_at IS NULL ORDER BY threadSeq',
    r.id,
  ) as Row[];
  const lastBefore = (ctx.db.all('SELECT MAX(threadSeq) AS n FROM chat_message WHERE "thread" = ?', p.id) as Row[])[0]?.["n"];
  const replyLast = (ctx.db.all('SELECT MAX(threadSeq) AS n FROM chat_message WHERE "thread" = ?', r.id) as Row[])[0]?.["n"];
  const now = ctx.now();
  let seq = 0;
  for (const m of rows) {
    seq = nextSeq(ctx.db, p.id);
    // a reply quotes what it answered: the message the chain hangs under, unless it already quotes another message of the chain
    const quote = m["replyTo"] === null || m["replyTo"] === undefined ? r.parentMessageId! : String(m["replyTo"]);
    ctx.db.run(
      'UPDATE chat_message SET "thread" = ?, threadSeq = ?, replyTo = ?, movedFrom = ?, version = version + 1, updated_at = ? WHERE id = ?',
      p.id,
      seq,
      quote,
      r.id,
      now,
      String(m["id"]),
    );
    // what points at the message by thread goes with it, so a block, a plan and a mention still find their message
    ctx.db.run("UPDATE chat_plan SET thread = ? WHERE block IN (SELECT id FROM chat_block WHERE message = ?)", p.id, String(m["id"]));
    ctx.db.run("UPDATE chat_block SET thread = ? WHERE message = ?", p.id, String(m["id"]));
    ctx.db.run("UPDATE chat_mention SET thread = ? WHERE message = ?", p.id, String(m["id"]));
  }
  // someone who had read the chain to its end and the parent to its end has read it all: their place in the parent moves on. Anyone else sees the moved messages as new, once.
  if (rows.length > 0) {
    const readers = ctx.db.all("SELECT principal, seq FROM chat_thread_read WHERE thread = ?", r.id) as Row[];
    for (const reader of readers) {
      const who = String(reader["principal"]);
      const inParent = (ctx.db.all("SELECT seq FROM chat_thread_read WHERE thread = ? AND principal = ?", p.id, who) as Row[])[0];
      if (Number(reader["seq"]) >= Number(replyLast ?? 0) && Number(inParent?.["seq"] ?? 0) >= Number(lastBefore ?? 0)) {
        if (inParent) ctx.db.run("UPDATE chat_thread_read SET seq = ? WHERE thread = ? AND principal = ?", seq, p.id, who);
        else ctx.db.run("INSERT INTO chat_thread_read (thread, principal, seq) VALUES (?, ?, ?)", p.id, who, seq);
      }
    }
  }
  ctx.db.run(
    "UPDATE chat_thread SET foldedInto = ?, closedAt = ?, closedBy = ?, closedHow = 'work_done', version = version + 1, updated_at = ? WHERE id = ?",
    p.id,
    now,
    ctx.principal.id,
    now,
    r.id,
  );
  ctx.emit("thread.updated", r.id, { threadId: r.id, fields: ["foldedInto"] });
  ctx.emit("thread.closed", r.id, { threadId: r.id, by: ctx.principal.id, how: "work_done", foldedInto: p.id });
  return rows.length;
}

/** The title of a promoted chain: the first line of its first reply, else of the message it hangs under. A chat that may be sealed gives no words to read: it is just "Replies". */
function titleOf(ctx: ChatCtx, r: ThreadRec): string {
  if (encOf(ctx.db, r) !== 0) return "Replies";
  const first = (
    ctx.db.all('SELECT body FROM chat_message WHERE "thread" = ? AND deleted_at IS NULL AND kind != \'system\' ORDER BY threadSeq LIMIT 1', r.id) as Row[]
  )[0];
  const quoted = r.parentMessageId === undefined ? null : messageBy(ctx.db, r.parentMessageId);
  for (const body of [first ? String(first["body"] ?? "") : "", quoted?.body ?? ""]) {
    const line = body
      .split("\n")
      .map((x) => x.trim())
      .find((x) => x !== "");
    if (line) return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 1)}…` : line;
  }
  return "Replies";
}

function listOnItsOwn(ctx: ChatCtx, r: ThreadRec, p: ThreadRec): void {
  const title = titleOf(ctx, r);
  const inProject = p.projectId !== undefined;
  // never wider than the thread it hangs under: the parent's own reach, or the one its root had in 1.0 (a private chat, an Ask pane or an invite-only channel answered to its members)
  const narrowed = inProject && (p.reach === "people" || reachFromRoot(ctx, r) === "people");
  ctx.db.run(
    "UPDATE chat_thread SET listed = 1, title = ?, projectId = ?, reach = ?, version = version + 1, updated_at = ? WHERE id = ?",
    title,
    p.projectId ?? null,
    // in 1.0 everyone who can read its parent can read a chain, so it is open to the project, never narrowed by who happened to reply; but never wider than its parent: a parent narrowed to some people
    // (between two starts of an upgrade, or since) narrows its chain to the same people
    narrowed ? "people" : inProject ? "project" : null,
    ctx.now(),
    r.id,
  );
  if (narrowed) {
    // the chain has exactly the parent's people: everyone who can read the parent, not only who happened to reply, and no one who could not
    const parentPeople = membersOf(ctx.db, p.id).filter((m) => m.startsWith("usr_"));
    for (const who of parentPeople) addMember(ctx, r.id, who);
    const stay = new Set(parentPeople);
    for (const who of membersOf(ctx.db, r.id).filter((m) => m.startsWith("usr_") && !stay.has(m)))
      ctx.db.run("UPDATE chat_thread_member SET deleted_at = ?, version = version + 1, updated_at = ? WHERE thread = ? AND principal = ? AND deleted_at IS NULL", ctx.now(), ctx.now(), r.id, who);
  }
  ctx.emit("thread.updated", r.id, { threadId: r.id, fields: ["listed", "title", "projectId", "reach"] });
  referenceLine(ctx, p, `Replies continue in ${title}.`);
}

async function settleOne(ctx: ChatCtx, r: ThreadRec, p: ThreadRec, dryRun: boolean, force?: "fold" | "promote"): Promise<SettleOut> {
  if (settled(r)) return { action: "settled", dryRun };
  const facts = await factsOf(ctx, r, p);
  const verdict = chainVerdict(facts);
  if (force === "promote" && verdict.action !== "promote") {
    if (!dryRun) listOnItsOwn(ctx, r, p);
    return { action: "promote", messages: facts.messages, dryRun };
  }
  if (force === "fold" && verdict.action !== "fold")
    raise(ctx, "validation.precondition_failed", "This reply thread is too long or still open to fold. Promote it.", {
      reasons: verdict.action === "promote" ? verdict.reasons : ["engine_unknown"],
    });
  if (verdict.action === "later") return { action: "later", messages: facts.messages, dryRun };
  if (verdict.action === "promote") {
    if (!dryRun) listOnItsOwn(ctx, r, p);
    return { action: "promote", reasons: verdict.reasons, messages: facts.messages, dryRun };
  }
  if (!dryRun) moveInto(ctx, r, p);
  return { action: "fold", messages: facts.messages, dryRun };
}

export async function fold(ctx: ChatCtx, input: { threadId: string; dryRun?: boolean }): Promise<SettleOut> {
  ensure(ctx.db);
  systemOnly(ctx);
  const { r, p } = chainOf(ctx, input.threadId);
  return settleOne(ctx, r, p, input.dryRun === true, "fold");
}

export async function promote(ctx: ChatCtx, input: { threadId: string; dryRun?: boolean }): Promise<SettleOut> {
  ensure(ctx.db);
  systemOnly(ctx);
  const { r, p } = chainOf(ctx, input.threadId);
  return settleOne(ctx, r, p, input.dryRun === true, "promote");
}

export interface SettleAll {
  chains: number;
  folded: number;
  promoted: number;
  later: number;
  reasons: Partial<Record<ChainReason, number>>;
  messagesMoved: number;
  dryRun: boolean;
  next?: string;
}

/** Every reply chain, a batch at a time. dryRun counts what would happen and writes nothing: run it first and read the numbers. */
export async function settleReplies(ctx: ChatCtx, input: { dryRun?: boolean; limit?: number; cursor?: string }): Promise<SettleAll> {
  ensure(ctx.db);
  systemOnly(ctx);
  const limit = input.limit ?? DEFAULT_BATCH;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH)
    raise(ctx, "validation.bad_input", `The batch is between 1 and ${MAX_BATCH}.`);
  const dryRun = input.dryRun === true;
  const rows = ctx.db.all(
    `SELECT id FROM chat_thread WHERE kind = 'thread' AND parentMessageId IS NOT NULL AND scopeType IS NULL AND deleted_at IS NULL
       AND foldedInto IS NULL AND listed = 0 AND id > ? ORDER BY id LIMIT ?`,
    input.cursor ?? "",
    limit,
  ) as Row[];
  const out: SettleAll = { chains: 0, folded: 0, promoted: 0, later: 0, reasons: {}, messagesMoved: 0, dryRun };
  for (const row of rows) {
    const r = threadBy(ctx.db, String(row["id"]))!;
    const p = r.parentThreadId === undefined ? null : threadBy(ctx.db, r.parentThreadId);
    if (!p) continue;
    out.chains++;
    const s = await settleOne(ctx, r, p, dryRun);
    if (s.action === "fold") {
      out.folded++;
      out.messagesMoved += s.messages ?? 0;
    } else if (s.action === "promote") {
      out.promoted++;
      for (const why of s.reasons ?? []) out.reasons[why] = (out.reasons[why] ?? 0) + 1;
    } else if (s.action === "later") out.later++;
  }
  if (rows.length === limit) out.next = String(rows[rows.length - 1]!["id"]);
  return out;
}
