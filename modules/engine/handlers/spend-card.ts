// The card in Needs you when a limit is used up: who is asked, what it says, and what pressing "Raise once" does. The same words go to the person who waits for the answer.
import type { EngineCtx } from "../projections.ts";
import { UNNAMED_AGENT, agentDisplay } from "../agent-names.ts";
import { cachedZone, spaceZone } from "./cost.ts";
import { LIMIT_WORD, periodOf, raiseSize } from "./spend-caps.ts";
import { lineOf } from "./spend-line.ts";
import type { Hit, LimitKind, Scope } from "./spend-caps.ts";

type Row = Record<string, unknown>;
const rows = (ctx: EngineCtx, sql: string, ...args: unknown[]): Row[] => ctx.db.all(sql, ...args) as Row[];

export interface RaiseInput {
  scope: Scope;
  scopeId?: string;
  limit: LimitKind;
  mode: "once" | "permanent";
  amountMicros?: number;
  /** The limit on the agent's own record. Only a card the engine kept says so, never a caller. */
  own?: true;
}

/** One question per limit and period. The limit on an agent's own record is another limit than the one set in Spend. */
const keyOf = (ctx: EngineCtx, o: { scope: Scope; scopeId: string; limit: LimitKind; own?: true | undefined }, at: number): string =>
  `${o.own ? "agent_own" : o.scope}:${o.scopeId}:${o.limit}:${periodOf(o.limit, at, cachedZone(ctx))}`;

/** What one card raises, kept by the engine: a card's own text can be changed by people, so it is never read back to decide an amount. `owner` may raise it too: the limit is the one on their own agent. */
const ensureTable = (ctx: EngineCtx): void => {
  ctx.db.run("CREATE TABLE IF NOT EXISTS engine_limit_raise (task_id TEXT PRIMARY KEY, card_key TEXT NOT NULL, input_json TEXT NOT NULL, owner_id TEXT)");
  ctx.db.run("CREATE TABLE IF NOT EXISTS engine_limit_stop (card_key TEXT NOT NULL, person_id TEXT NOT NULL, PRIMARY KEY (card_key, person_id))");
  ctx.db.run("CREATE TABLE IF NOT EXISTS engine_limit_round (card_key TEXT PRIMARY KEY, n INTEGER NOT NULL)");
  ctx.db.run("CREATE TABLE IF NOT EXISTS engine_limit_asked (task_id TEXT PRIMARY KEY, card_key TEXT NOT NULL, person_id TEXT NOT NULL, gone INTEGER NOT NULL DEFAULT 0)");
};

/** How often this question was closed. It is part of the task's key: without it, asking again would find the closed task and nobody would be asked. */
const roundOf = (ctx: EngineCtx, key: string): number => Number(rows(ctx, "SELECT n FROM engine_limit_round WHERE card_key = ?", key)[0]?.["n"] ?? 0);

/** The question is over, so the next one is a new one. In one step, so two answers stopped at the same moment still ask once. */
const endRound = (ctx: EngineCtx, key: string): void => {
  ctx.db.run("DELETE FROM engine_limit_cards WHERE card_key = ?", key);
  ctx.db.run("DELETE FROM engine_limit_stop WHERE card_key = ?", key);
  nextRound(ctx, key);
};
const nextRound = (ctx: EngineCtx, key: string): void =>
  void ctx.db.run("INSERT INTO engine_limit_round (card_key, n) VALUES (?, 1) ON CONFLICT (card_key) DO UPDATE SET n = n + 1", key);

/** The people who may raise any limit: whoever manages the Space. Empty when it cannot be read. */
export async function decidersOf(ctx: EngineCtx): Promise<string[]> {
  try {
    const got = (await ctx.call("access.deciders", { resource: { type: "space", id: ctx.space } })) as { people?: unknown };
    return Array.isArray(got.people) ? got.people.map(String).filter((p) => p.startsWith("usr_")) : [];
  } catch (e) {
    ctx.log.warn("who may raise a limit could not be read", { error: e instanceof Error ? e.message : "unknown" });
    return [];
  }
}

/** The limit on an agent's own record binds, so its owner may raise it. */
const ownersOwn = (hit: Hit): string | undefined => (hit.own ? hit.askWho : undefined);

/**
 * Who is asked: people who can really raise it. The agent's owner or the person who wrote when they may, else everyone who manages the Space, each with a card of their own: a task given to the
 * admins as a role is shown to every member, who can do nothing with it.
 */
function askedFor(hit: Hit, asker: string, deciders: readonly string[]): readonly string[] {
  const own = ownersOwn(hit);
  if (own !== undefined) return [own];
  for (const p of [hit.askWho, asker]) if (p !== undefined && deciders.includes(p)) return [p];
  return deciders.length === 0 ? [hit.askWho ?? asker] : deciders;
}

const amountOf = (limit: LimitKind, v: number): string => (limit === "day" || limit === "month" ? `$${(v / 1_000_000).toFixed(2)}` : limit === "turns" ? `${v} answers` : String(v));

/** May this person open the agent? When it cannot be read, no: the name of a private agent is not theirs to see. */
async function seesAgent(ctx: EngineCtx, agentId: string, person: string): Promise<boolean> {
  try {
    const got = (await ctx.call("access.check", { principal: { kind: "person", id: person }, action: { level: "view" }, resource: { type: "agent", id: agentId } })) as { decision?: { effect?: unknown } };
    return got.decision?.effect === "allow";
  } catch (e) {
    ctx.log.warn("who may see an agent could not be read", { error: e instanceof Error ? e.message : "unknown" });
    return false;
  }
}

/** The name as `reader` may know it: whoever is asked about a limit need not be the one who wrote. */
async function nameOf(ctx: EngineCtx, hit: Hit, reader: string): Promise<string> {
  if (hit.scope === "space") return "The Space";
  if (hit.scope === "agent" && !(await seesAgent(ctx, hit.scopeId, reader))) return UNNAMED_AGENT;
  if (hit.scope === "agent") return (await agentDisplay((cap, i) => ctx.call(cap, i), hit.scopeId)).name;
  try {
    const got = (await ctx.call("access.principals.get", { principal: { kind: "person", id: hit.scopeId } })) as { principal?: { name?: unknown } };
    return typeof got.principal?.name === "string" && got.principal.name.trim() !== "" ? got.principal.name.trim() : "A person";
  } catch {
    return "A person"; // a name is a courtesy: the card is still made
  }
}

/** How the question of this period stands: how many still have it open, and who pressed Stop. */
function answersTo(ctx: EngineCtx, hit: Hit): { open: number; stopped: string[] } {
  ensureTable(ctx);
  const key = keyOf(ctx, hit, ctx.now());
  return {
    open: rows(ctx, "SELECT r.task_id FROM engine_limit_raise r LEFT JOIN engine_limit_asked a ON a.task_id = r.task_id WHERE r.card_key = ? AND COALESCE(a.gone, 0) = 0", key).length,
    stopped: stoppedBy(ctx, key),
  };
}
const stoppedBy = (ctx: EngineCtx, key: string): string[] => rows(ctx, "SELECT person_id FROM engine_limit_stop WHERE card_key = ?", key).map((r) => String(r["person_id"]));

/** The question this person still has in Needs you. */
const openCardOf = (ctx: EngineCtx, key: string, person: string): string | undefined => {
  const r = rows(ctx, "SELECT a.task_id FROM engine_limit_asked a JOIN engine_limit_raise r ON r.task_id = a.task_id WHERE a.card_key = ? AND a.person_id = ? AND a.gone = 0", key, person)[0];
  return r ? String(r["task_id"]) : undefined;
};

/** The question was deleted or put away without an answer: the next refused answer asks this person again. What it would raise is kept, because it can be put back. */
export function cardGone(ctx: EngineCtx, taskId: string): boolean {
  ensureTable(ctx);
  const r = rows(ctx, "SELECT a.card_key FROM engine_limit_asked a JOIN engine_limit_raise r ON r.task_id = a.task_id WHERE a.task_id = ? AND a.gone = 0", taskId)[0];
  if (!r) return false;
  const key = String(r["card_key"]);
  ctx.db.run("UPDATE engine_limit_asked SET gone = 1 WHERE task_id = ?", taskId);
  ctx.db.run("DELETE FROM engine_limit_cards WHERE card_key = ?", key);
  nextRound(ctx, key);
  return true;
}

/** It was put back: it can be answered again, unless the limit was raised or changed since. Then it is over, and it goes. */
export async function cardBack(ctx: EngineCtx, taskId: string): Promise<boolean> {
  ensureTable(ctx);
  if (rows(ctx, "SELECT 1 AS x FROM engine_limit_asked WHERE task_id = ? AND gone = 1", taskId).length === 0) return false;
  ctx.db.run("UPDATE engine_limit_asked SET gone = 0 WHERE task_id = ?", taskId);
  if (rows(ctx, "SELECT 1 AS x FROM engine_limit_raise WHERE task_id = ?", taskId).length === 0) await takeAway(ctx, taskId, "The limit was raised or changed since.");
  return true;
}

async function takeAway(ctx: EngineCtx, taskId: string, note: string): Promise<void> {
  try {
    await ctx.call("tasks.withdraw", { taskId, note });
  } catch (e) {
    ctx.log.warn("the card of a limit that was raised or changed stayed open", { taskId, error: e instanceof Error ? e.message : "unknown" });
  }
}

/** Somebody pressed "Stop" on a limit's card: that question is gone, and the next refused answer no longer points to it. */
export function stoppedByCard(ctx: EngineCtx, taskId: string, by: { id?: unknown; kind?: unknown }): boolean {
  ensureTable(ctx);
  const r = rows(ctx, "SELECT card_key FROM engine_limit_raise WHERE task_id = ?", taskId)[0];
  if (!r || by.kind !== "person" || typeof by.id !== "string") return false;
  ctx.db.run("INSERT OR IGNORE INTO engine_limit_stop (card_key, person_id) VALUES (?, ?)", String(r["card_key"]), by.id);
  ctx.db.run("DELETE FROM engine_limit_raise WHERE task_id = ?", taskId);
  return true;
}

/** The sentence for the person whose answer did not come. */
export async function limitLine(ctx: EngineCtx, hit: Hit, asker: string): Promise<string> {
  const self = hit.scope === "person" && hit.scopeId === asker;
  const name = self ? "You" : await nameOf(ctx, hit, asker);
  const word = `${self ? "your" : "its"} ${LIMIT_WORD[hit.limit]} limit`;
  const has = self ? "have" : "has";
  const what = hit.used >= hit.cap ? `${name} ${has} used ${word}` : `${name} ${has} too little left of ${word} for the next answer`;
  const to = askedFor(hit, asker, await decidersOf(ctx));
  const next = hit.limit === "month" ? "next month" : "tomorrow";
  const said = answersTo(ctx, hit);
  const after = said.stopped.length > 0 && said.open === 0
    ? `${said.stopped.includes(asker) ? "You" : "Someone"} pressed Stop, so work goes on ${next}`
    : `${to.includes(asker) && !said.stopped.includes(asker) ? "Raise it in Needs you" : "Someone who can raise it was asked"}, or wait until ${next}`;
  return `${what}${hit.scope === "agent" && hit.limit !== "turns" ? ", counting its helpers" : ""}. ${after}.`;
}

/** The Needs you card for a limit hit: one per scope, limit and period for each person asked. Answers with the asker's own card when they have one. */
export async function limitCard(ctx: EngineCtx, hit: Hit, who: { agentId: string; threadId: string; asker: string }, at: number): Promise<string | undefined> {
  ensureTable(ctx);
  const key = keyOf(ctx, hit, at);
  const had = rows(ctx, "SELECT c.task_id, r.owner_id FROM engine_limit_cards c LEFT JOIN engine_limit_raise r ON r.task_id = c.task_id WHERE c.card_key = ?", key)[0];
  // an agent that changed hands: whoever had it can not answer any more, so the question goes to the new owner
  const moved = had !== undefined && had["owner_id"] != null && had["owner_id"] !== ownersOwn(hit);
  const stopped = stoppedBy(ctx, key);
  if (had && !moved && stopped.length > 0) return String(had["task_id"]);
  if (moved) await closeCard(ctx, hit, at, "The agent has a new owner.");
  let first: string | undefined;
  for (const person of askedFor(hit, who.asker, await decidersOf(ctx))) {
    if (!moved && stopped.includes(person)) continue;
    const taskId = openCardOf(ctx, key, person) ?? await cardFor(ctx, hit, who, { key, person, name: await nameOf(ctx, hit, person) });
    if (taskId !== undefined && (first === undefined || person === who.asker)) first = taskId;
  }
  if (first !== undefined) ctx.db.run("INSERT OR IGNORE INTO engine_limit_cards (card_key, task_id, at) VALUES (?, ?, ?)", key, first, at);
  return first;
}

async function cardFor(ctx: EngineCtx, hit: Hit, who: { agentId: string; threadId: string }, card: { key: string; person: string; name: string }): Promise<string | undefined> {
  const self = hit.scope === "person" && card.person === hit.scopeId;
  const title = `${self ? "You" : card.name} hit ${self ? "your" : hit.scope === "person" ? "their" : "its"} ${LIMIT_WORD[hit.limit]} limit`;
  const { askWho: _askWho, own: _own, ...shown } = hit;
  const input: RaiseInput = {
    scope: hit.scope,
    ...(hit.scopeId === "" ? {} : { scopeId: hit.scopeId }),
    limit: hit.limit,
    mode: "once",
    ...(hit.raiseBy !== undefined ? { amountMicros: raiseSize(hit.limit, hit.raiseBy) } : {}),
  };
  try {
    const out = (await ctx.call("tasks.create", {
      // the cap is part of it: after a raise the same limit can be used up again on the same day, and that is a new question
      idempotencyKey: `engine.limit_card:${card.key}:${hit.cap}:${roundOf(ctx, card.key)}:${card.person}`,
      kind: "unblock",
      title,
      summary: "Raise it once, or stop the work.",
      why: `Used ${amountOf(hit.limit, hit.used)} of ${amountOf(hit.limit, hit.cap)}.`,
      assigned: { kind: "person", id: card.person },
      ...(who.threadId === "" ? {} : { source: { kind: "chat", id: who.threadId } }),
      notes: { "engine.limit": card.key }, // tasks knows this question by it: only a person's own press answers it
      blocks: [{ type: "limit_card", v: 1, data: { ...shown, agentId: who.agentId, raiseOnce: { cap: "engine.spend.raise", input } } }],
      // an unblock task takes resolved and cannot (modules/tasks/handlers/state.ts); resolved is read by raisedByCard below, which raises the limit
      actions: [
        { key: "resolved", label: "Raise once" },
        { key: "cannot", label: "Stop", note: "optional" },
      ],
    })) as { task?: { id?: string } };
    const taskId = out.task?.id;
    if (taskId === undefined) return undefined;
    ctx.db.run("INSERT OR REPLACE INTO engine_limit_raise (task_id, card_key, input_json, owner_id) VALUES (?, ?, ?, ?)", taskId, card.key, JSON.stringify(hit.own ? { ...input, own: true } : input), ownersOwn(hit) ?? null);
    ctx.db.run("INSERT OR IGNORE INTO engine_limit_asked (task_id, card_key, person_id) VALUES (?, ?, ?)", taskId, card.key, card.person);
    return taskId;
  } catch (e) {
    ctx.log.warn("limit card was not created", { error: e instanceof Error ? e.message : "unknown" });
    return undefined;
  }
}

/** May this person raise it now: whoever manages the Space, or the owner of the agent when it is the limit on its own record. Read at the press, because an agent can change hands after the question was asked. */
async function mayRaise(ctx: EngineCtx, input: RaiseInput, personId: string): Promise<boolean> {
  if (input.own && input.scopeId !== undefined && (await lineOf(ctx, input.scopeId))[0]?.ownerId === personId) return true;
  return (await decidersOf(ctx)).includes(personId);
}

/** Someone pressed "Raise once": what to raise, or nothing when the task is no limit card, was used before, is from a day or month that is over, or the person may not raise this limit. An agent never may. The card is spent by this read. */
export async function raisedByCard(ctx: EngineCtx, taskId: string, by: { id?: unknown; kind?: unknown }): Promise<RaiseInput | undefined> {
  ensureTable(ctx);
  const r = rows(ctx, "SELECT card_key, input_json FROM engine_limit_raise WHERE task_id = ?", taskId)[0];
  if (!r || by.kind !== "person" || typeof by.id !== "string") return undefined;
  const input = JSON.parse(String(r["input_json"])) as RaiseInput;
  await spaceZone(ctx);
  const may = await mayRaise(ctx, input, by.id);
  const inTime = String(r["card_key"]).endsWith(`:${periodOf(input.limit, ctx.now(), cachedZone(ctx))}`);
  // read again after the wait: the same event delivered twice raises once
  if (rows(ctx, "SELECT 1 AS x FROM engine_limit_raise WHERE task_id = ?", taskId).length === 0) return undefined;
  ctx.db.run("DELETE FROM engine_limit_raise WHERE task_id = ?", taskId);
  if (may && inTime) return input;
  // this press decided nothing, so the question is open again: the next answer that is refused asks whoever may raise it now
  endRound(ctx, String(r["card_key"]));
  return undefined;
}

/** Was this question first asked after that moment? */
export function askedAfter(ctx: EngineCtx, o: { scope: Scope; scopeId: string; limit: LimitKind; own?: true | undefined }, at: number): boolean {
  ensureTable(ctx);
  return rows(ctx, "SELECT 1 AS x FROM engine_limit_cards WHERE card_key = ? AND at > ?", keyOf(ctx, o, ctx.now()), at).length > 0;
}

/** The limit was raised: its cards of this period go, so the next time it is used up asks again. Whoever else was asked has the card taken off their list. */
export async function closeCard(ctx: EngineCtx, o: { scope: Scope; scopeId: string; limit: LimitKind; own?: true | undefined }, at: number, note = "The limit was raised."): Promise<void> {
  ensureTable(ctx);
  const key = keyOf(ctx, o, at);
  const open = rows(ctx, "SELECT task_id FROM engine_limit_cards WHERE card_key = ? UNION SELECT task_id FROM engine_limit_raise WHERE card_key = ?", key, key);
  endRound(ctx, key);
  ctx.db.run("DELETE FROM engine_limit_raise WHERE card_key = ?", key);
  for (const { task_id } of open) await takeAway(ctx, String(task_id), note);
}
