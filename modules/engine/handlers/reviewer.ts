// The reviewer seat of a chat (CHAT-DESIGN ruling 2): a chat can name a reviewer, an agent or a person, who checks the lead agent's work before it counts. After each completed lead turn the engine
// asks an agent reviewer in the chat itself, in one quiet line ("Asking Reviewer to check this"), by @mention so the reviewer runs and the others do not; for a person it makes a Review task.
// A turn that an agent caused (a reviewer's own verdict, a hand-off) is never reviewed again, so two agents cannot keep each other busy.
import type { TurnEngine } from "../../../agent/src/turn-engine/engine.ts";
import type { EngineEvent } from "../../../agent/src/turn-engine/types.ts";
import { actorOf, raise } from "../projections.ts";
import type { Db, EngineCtx } from "../projections.ts";
import type { PostAs } from "./bridge.ts";
import { asksSendBack, SENT_BACK_REASON, SENT_BACK_SAID, YOURS_NOW_SAID } from "../../../lib/reviewer.ts";

/** `auto`: a fresh read-only reviewer starts by itself when a plan or a send waits for a yes (chat.reviewer.check). */
export type Reviewer = { kind: "agent" | "person" | "auto"; id: string };

const TABLE = `CREATE TABLE IF NOT EXISTS engine_reviewer (thread_id TEXT PRIMARY KEY, kind TEXT NOT NULL, reviewer_id TEXT NOT NULL, by_principal TEXT NOT NULL, at INTEGER NOT NULL)`;
// what the automatic reviewer was already started for: a card that stays waiting starts no second one
const CHECKED = `CREATE TABLE IF NOT EXISTS engine_reviewed (thread_id TEXT NOT NULL, what TEXT NOT NULL, PRIMARY KEY (thread_id, what))`;
// a check that is running: the helper doing it and what it is looking at. And how many times in a row a chat's work was sent back
const JOBS = `CREATE TABLE IF NOT EXISTS engine_review_job (helper_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, on_id TEXT NOT NULL, asker TEXT NOT NULL, items TEXT NOT NULL)`;
const ROUNDS = `CREATE TABLE IF NOT EXISTS engine_review_tries (thread_id TEXT PRIMARY KEY, n INTEGER NOT NULL, at INTEGER NOT NULL)`;
const MOST_ROUNDS = 2;
type Waiting = { what: string; planId?: string };
const ready = new WeakSet<object>();
function ensureTable(db: Db): void {
  if (!ready.has(db)) {
    db.run(TABLE);
    db.run(CHECKED);
    db.run(JOBS);
    db.run(ROUNDS);
    ready.add(db);
  }
}

export function reviewerOf(db: Db, threadId: string): Reviewer | null {
  ensureTable(db);
  const r = (
    db.all("SELECT kind, reviewer_id FROM engine_reviewer WHERE thread_id = ?", threadId) as Array<{
      kind: string;
      reviewer_id: string;
    }>
  )[0];
  return r ? { kind: r.kind as Reviewer["kind"], id: r.reviewer_id } : null;
}

function switchedBy(db: Db, threadId: string): string {
  return (db.all("SELECT by_principal FROM engine_reviewer WHERE thread_id = ?", threadId) as Array<{ by_principal: string }>)[0]?.by_principal ?? "";
}

export async function reviewerGet(ctx: EngineCtx, input: { threadId: string }): Promise<{ reviewer: Reviewer | null }> {
  await ctx.call("threads.get", { threadId: input.threadId }); // not found, or not yours, is the pipeline's answer
  return { reviewer: reviewerOf(ctx.db, input.threadId) };
}

export async function reviewerSet(
  ctx: EngineCtx,
  input: { threadId: string; reviewer: Reviewer | null },
): Promise<{ reviewer: Reviewer | null }> {
  ensureTable(ctx.db);
  const got = (await ctx.call("threads.get", { threadId: input.threadId })) as {
    thread: { agents: Array<{ agentId: string; mode: string }>; parentThreadId?: string };
  };
  const r = input.reviewer;
  // the automatic one spends its person's money: only that person stops it or takes it over, in the chat and in its reply threads
  const parent = got.thread.parentThreadId;
  const held = r && parent && !reviewerOf(ctx.db, input.threadId) ? parent : input.threadId;
  const holder = reviewerOf(ctx.db, held)?.kind === "auto" ? switchedBy(ctx.db, held) : "";
  if (holder !== "" && holder !== actorOf(ctx)) {
    const names = (await ctx.call("access.principals.list", { limit: 500 }).catch(() => ({ principals: [] }))) as { principals?: Array<{ id: string; name: string }> };
    const name = names.principals?.find((p) => p.id === holder)?.name ?? "Another person";
    raise(ctx, "permission.no_grant", `${name} switched the reviewer on here. Only they can stop it or change it.`, { reason: "reviewer_held" });
  }
  if (r) {
    if (r.kind === "auto" && r.id !== "reviewer") raise(ctx, "validation.bad_input", "That is not the built-in reviewer.", { id: r.id });
    if (r.kind === "agent" && !r.id.startsWith("agt_"))
      raise(ctx, "validation.bad_input", "That is not an agent.", { id: r.id });
    if (r.kind === "person" && !r.id.startsWith("usr_"))
      raise(ctx, "validation.bad_input", "That is not a person.", { id: r.id });
    if (got.thread.agents.some((a) => a.agentId === r.id && a.mode === "lead"))
      raise(ctx, "validation.bad_input", "The agent that leads the chat cannot review its own work.");
    // An agent reviewer listens in the chat: it runs only when asked.
    if (r.kind === "agent" && !got.thread.agents.some((a) => a.agentId === r.id))
      await ctx.call("threads.add_agent", { threadId: input.threadId, agentId: r.id });
    ctx.db.run(
      "INSERT OR REPLACE INTO engine_reviewer (thread_id, kind, reviewer_id, by_principal, at) VALUES (?, ?, ?, ?, ?)",
      input.threadId,
      r.kind,
      r.id,
      actorOf(ctx),
      ctx.now(),
    );
  } else ctx.db.run("DELETE FROM engine_reviewer WHERE thread_id = ?", input.threadId);
  ctx.emit("thread.reviewer_changed", input.threadId, { threadId: input.threadId, reviewer: r, by: actorOf(ctx) });
  return { reviewer: r };
}

export interface ReviewHost {
  call(cap: string, input: unknown, as?: string): Promise<unknown>;
  postAs?: PostAs;
  log?: (msg: string, attrs?: Record<string, unknown>) => void;
}

/** After a turn completes: ask the chat's reviewer to check the lead's work. Resolves to what it did, for the log and the tests. */
export async function reviewAfter(
  h: ReviewHost,
  db: Db,
  engine: TurnEngine,
  e: Extract<EngineEvent, { type: "turn.completed" } | { type: "turn.waiting"; reason: "approval" }>,
  newId: () => string,
): Promise<"asked" | "task" | "checking" | "skipped"> {
  ensureTable(db);
  // the reviewer's own helper is not reviewed: its answer is read by reviewAnswered
  if (db.all("SELECT 1 FROM engine_review_job WHERE helper_id = ?", e.threadId).length > 0) return "skipped";
  // each answer in a channel runs in a reply thread: the automatic reviewer switched on in the channel reaches it
  let on = e.threadId;
  let reviewer = reviewerOf(db, on);
  if (!reviewer) {
    const doer = engine.turns(e.threadId).find((t) => t.id === e.turnId)?.asker;
    if (!doer) return "skipped";
    const got = (await h.call("threads.get", { threadId: e.threadId }, doer).catch(() => null)) as { thread?: { parentThreadId?: string } } | null;
    on = got?.thread?.parentThreadId ?? "";
    reviewer = on ? reviewerOf(db, on) : null;
    if (reviewer?.kind !== "auto") return "skipped";
  }
  // a turn that only stopped to wait is not finished work: the other reviewers wait for the end
  if (reviewer.kind !== "auto" && e.type !== "turn.completed") return "skipped";
  if (reviewer.kind === "agent" && reviewer.id === e.agentId) return "skipped";
  // the automatic one follows the person who switched it on, whichever agent answers them (a shared chat has no lead)
  const lead = engine.agents(e.threadId).find((a) => a.mode === "lead");
  if (reviewer.kind !== "auto" && (!lead || lead.id !== e.agentId)) return "skipped";
  const turn = engine.turns(e.threadId).find((t) => t.id === e.turnId);
  if (!turn || turn.routine) return "skipped";
  // only work a person asked for is reviewed: a turn caused by an agent (a verdict, a hand-off) is not
  const caused = engine.queue(e.threadId).find((q) => q.qseq === turn.qseq)?.messageId ?? null;
  const cause = caused ? engine.messages(e.threadId).find((m) => m.id === caused) : undefined;
  if (cause && cause.author.kind === "agent") return "skipped";
  const asker = turn.asker;
  // it spends the money of whoever asked for the work, so only the switcher's own requests start it
  if (reviewer.kind === "auto") return asker === switchedBy(db, on) ? checkWaiting(h, db, e, on, asker, turn.startedAt) : "skipped";
  const names = (await h.call("access.principals.list", { limit: 500 }, asker).catch(() => ({ principals: [] }))) as {
    principals?: Array<{ id: string; name: string }>;
  };
  const nameOf = (id: string): string =>
    names.principals?.find((p) => p.id === id)?.name ?? (id.startsWith("agt_") ? "the reviewer" : "a teammate");
  if (reviewer.kind === "agent") {
    if (!h.postAs) return "skipped";
    await h.postAs(e.agentId, {
      actingFor: asker,
      threadId: e.threadId,
      body: `Asking ${nameOf(reviewer.id)} to check this.`,
      blocks: [],
      mentions: [{ kind: "agent", id: reviewer.id }],
      clientId: newId(),
    });
    return "asked";
  }
  await h.call(
    "tasks.create",
    {
      kind: "review",
      title: `Review ${nameOf(e.agentId)}'s work`,
      summary: `${nameOf(e.agentId)} finished a turn in a chat. Read it and approve it or ask for changes.`,
      assigned: { kind: "person", id: reviewer.id },
      source: { kind: "chat", id: e.threadId },
      idempotencyKey: `review:${e.turnId}`,
    },
    asker,
  );
  return "task";
}

/** Start the chat's automatic reviewer when something new waits for a yes: a held send (the turn parked on it) or a plan put up in the chat. */
async function checkWaiting(h: ReviewHost, db: Db, e: Parameters<typeof reviewAfter>[3], on: string, asker: string, since: number): Promise<"checking" | "skipped"> {
  let waiting: Waiting[];
  if (e.type === "turn.waiting") waiting = [{ what: e.taskId }];
  else {
    const page = (await h.call("chat.messages.list", { threadId: e.threadId, limit: 30 }, asker)) as {
      messages: Array<{ author: { id: string }; createdAt: number; blocks?: Array<{ id: string; type: string; state?: string; data?: { planId?: string } }> }>;
    };
    // only cards this turn put up: an older card may come from another person's request, and this person pays
    const own = page.messages.filter((m) => m.author.id === e.agentId && m.createdAt >= since);
    waiting = own.flatMap((m) => (m.blocks ?? []).filter((b) => b.type === "plan" && b.state === "waiting").map((b) => ({ what: b.id, planId: b.data?.planId ?? "" })));
  }
  ensureTable(db);
  const fresh = waiting.filter((w) => db.all("SELECT 1 FROM engine_reviewed WHERE thread_id = ? AND what = ?", e.threadId, w.what).length === 0);
  if (fresh.length === 0) return "skipped";
  // marked before the start, so two events about one card start one reviewer; a start that fails says so in the chat
  for (const w of fresh) db.run("INSERT OR IGNORE INTO engine_reviewed (thread_id, what) VALUES (?, ?)", e.threadId, w.what);
  const got = (await h.call("chat.reviewer.check", { threadId: e.threadId }, asker)) as { helperThreadId?: string } | null;
  if (got?.helperThreadId)
    db.run("INSERT OR REPLACE INTO engine_review_job (helper_id, thread_id, on_id, asker, items) VALUES (?, ?, ?, ?, ?)", got.helperThreadId, e.threadId, on, asker, JSON.stringify(fresh));
  return "checking";
}

/** The automatic reviewer has answered (its answer is saved). Only its clear "Send it back." acts, only while the person who switched it on still has it on, and only twice for each thing the person asks: only their next typed message starts the count again. It only ever turns a card down, never approves one. */
export async function reviewAnswered(h: ReviewHost, db: Db, e: { threadId: string; messageId: string }, now: () => number): Promise<"sent_back" | "skipped"> {
  ensureTable(db);
  const job = (db.all("SELECT thread_id, on_id, asker, items FROM engine_review_job WHERE helper_id = ?", e.threadId) as Array<{ thread_id: string; on_id: string; asker: string; items: string }>)[0];
  if (!job) return "skipped";
  db.run("DELETE FROM engine_review_job WHERE helper_id = ?", e.threadId);
  const got = (await h.call("chat.message.get", { threadId: e.threadId, messageId: e.messageId }, job.asker)) as { message?: { body?: string } } | null;
  const answer = got?.message?.body ?? "";
  if (!answer.trim() || reviewerOf(db, job.on_id)?.kind !== "auto" || switchedBy(db, job.on_id) !== job.asker) return "skipped";
  if (!asksSendBack(answer)) return "skipped";
  const say = (body: string): Promise<unknown> => h.call("chat.rule_line", { threadId: job.thread_id, body }).catch(() => null);
  const last = (db.all("SELECT n, at FROM engine_review_tries WHERE thread_id = ?", job.thread_id) as Array<{ n: number; at: number }>)[0];
  const n = last && db.all("SELECT 1 FROM engine_typed_message WHERE thread_id = ? AND at > ? AND card = 0 LIMIT 1", job.thread_id, last.at).length === 0 ? last.n : 0;
  if (n >= MOST_ROUNDS) {
    await say(YOURS_NOW_SAID);
    return "skipped";
  }
  // before any card is turned down, since that starts the redo: where the chat cannot be marked to ask, nothing is sent back
  const marked = await h.call("gate.taint.mark", { threads: [job.thread_id], source: `review.sent_back:${job.asker}` }).then(
    () => true,
    (err) => (h.log?.("a chat could not be marked for a redo, so nothing was sent back", { threadId: job.thread_id, error: err instanceof Error ? err.message : String(err) }), false),
  );
  if (!marked) return "skipped";
  let sent = 0;
  for (const w of JSON.parse(job.items) as Waiting[]) {
    // a card the person answered first, or may not be turned down by this person, stays as it is
    const did = await (w.planId !== undefined
      ? h.call("chat.plan.reject", { threadId: job.thread_id, planId: w.planId, byReviewer: true }, job.asker)
      : h.call("tasks.act", { taskId: w.what, action: "reject", note: SENT_BACK_REASON }, job.asker)
    ).then(
      () => true,
      () => false,
    );
    if (did) sent++;
  }
  if (sent === 0) return "skipped";
  db.run("INSERT OR REPLACE INTO engine_review_tries (thread_id, n, at) VALUES (?, ?, ?)", job.thread_id, n + 1, now());
  await say(SENT_BACK_SAID);
  return "sent_back";
}
