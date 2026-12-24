// The limits themselves: what is set for the Space, a person or an agent, what was raised, what is used, and the first one that is used up. Every check reads them here (spend-gate.ts, budget-ports.ts, spend.ts).
import { dayKey, dayStart, ensure } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { cachedZone, monthIn, monthKeyIn } from "./cost.ts";
import { familySpent } from "./spend-line.ts";
import type { Member } from "./spend-line.ts";

export type Scope = "space" | "person" | "agent";
export type LimitKind = "run" | "day" | "month" | "turns" | "time";
export interface Caps {
  run?: number;
  dayMicros?: number;
  monthMicros?: number;
  turnsPerDay?: number;
  timeMinutesPerRun?: number;
}

type Row = Record<string, unknown>;
const rows = (ctx: EngineCtx, sql: string, ...args: unknown[]): Row[] => ctx.db.all(sql, ...args) as Row[];
const n = (v: unknown): number => Number(v ?? 0);

export const CAP_FIELD: Readonly<Record<LimitKind, keyof Caps>> = {
  run: "run",
  day: "dayMicros",
  month: "monthMicros",
  turns: "turnsPerDay",
  time: "timeMinutesPerRun",
};
export const LIMIT_WORD: Readonly<Record<LimitKind, string>> = {
  run: "per-run",
  day: "daily",
  month: "monthly",
  turns: "daily answers",
  time: "time",
};
export const ORDER: readonly LimitKind[] = ["run", "day", "month", "turns", "time"];

export function readCaps(ctx: EngineCtx, scope: Scope, scopeId: string): Caps {
  const r = rows(ctx, "SELECT caps FROM engine_spend_caps WHERE scope = ? AND scope_id = ?", scope, scopeId)[0];
  return r ? (JSON.parse(String(r["caps"])) as Caps) : {};
}

export function writeCaps(ctx: EngineCtx, scope: Scope, scopeId: string, caps: Caps): void {
  ctx.db.run(
    "INSERT OR REPLACE INTO engine_spend_caps (scope, scope_id, caps, updated_at) VALUES (?, ?, ?, ?)",
    scope,
    scopeId,
    JSON.stringify(caps),
    ctx.now(),
  );
}

/** The period a limit counts over: a day, or a month for the month limit. */
export const periodOf = (limit: LimitKind, at: number, zone = "UTC"): string => (limit === "month" ? monthKeyIn(at, zone) : dayKey(at));

/** An agent can have two limits: one set in Spend, and one its owner put on its record. A raise and a question belong to one of them, so the record's are kept under a name of their own. */
export type RaiseScope = Scope | "agent_own";

export function raisedBy(ctx: EngineCtx, scope: RaiseScope, scopeId: string, limit: LimitKind, at: number, zone = "UTC"): number {
  return n(
    rows(
      ctx,
      "SELECT COALESCE(SUM(amount), 0) AS total FROM engine_raises WHERE scope = ? AND scope_id = ? AND limit_kind = ? AND period = ?",
      scope,
      scopeId,
      limit,
      periodOf(limit, at, zone),
    )[0]?.["total"],
  );
}

/** The Space's lasting monthly cap (set or raised for good), if it has one. */
export const spaceMonthCap = (ctx: EngineCtx): number | undefined => (ensure(ctx.db), readCaps(ctx, "space", "").monthMicros);
/** What was raised for the Space for the month `at` falls in, in the Space's zone: what a person adds from the ask card with Raise once. */
export const spaceMonthRaises = (ctx: EngineCtx, at: number): number => (ensure(ctx.db), raisedBy(ctx, "space", "", "month", at, cachedZone(ctx)));

/** What "Raise once" adds when no amount is named: the limit again. A limit of zero doubles to nothing, so it gives one answer, or one dollar. */
export const raiseSize = (limit: LimitKind, base: number): number => (base > 0 ? base : limit === "run" || limit === "day" || limit === "month" ? 1_000_000 : 1);

/** Which usage rows belong to a scope. */
export function scopeWhere(scope: Scope, scopeId: string): { sql: string; args: unknown[] } {
  if (scope === "person") return { sql: " AND person_id = ?", args: [scopeId] };
  if (scope === "agent") return { sql: " AND agent_id = ?", args: [scopeId] };
  return { sql: "", args: [] };
}

/** What a scope used since then: keys, paid tools and holds that ran out together, and the number of answers. */
export function totals(ctx: EngineCtx, scope: Scope, scopeId: string, since: number): { cost: number; turns: number } {
  const w = scopeWhere(scope, scopeId);
  const sum = (table: string): Row | undefined =>
    rows(ctx, `SELECT COALESCE(SUM(cost_micros), 0) AS cost, COUNT(*) AS turns FROM ${table} WHERE at >= ?${w.sql}`, since, ...w.args)[0];
  const answers = sum("engine_usage");
  return { cost: n(answers?.["cost"]) + n(sum("engine_tool_cost")?.["cost"]), turns: n(answers?.["turns"]) };
}

/** The money that counts against a limit: an agent's is its own and that of every helper under it. */
export const spentIn = (ctx: EngineCtx, scope: Scope, id: string, since: number): number =>
  scope === "agent" ? familySpent(ctx, id, since) : totals(ctx, scope, id, since).cost;

/** What a limit allows now, raises counted, or null when none is set. The limit on an agent's own record counts beside one set in Spend, each with its own raises: the lower one holds, and `own` says it is the record's. */
export function capOf(
  ctx: EngineCtx,
  s: { scope: Scope; id: string; limit: LimitKind; member?: Member | undefined },
  at: number,
  zone: string,
): { cap: number; raiseBy?: number; own?: true } | null {
  const own = s.limit === "day" ? s.member?.dayCostMicros : s.limit === "month" ? s.member?.monthCostMicros : undefined;
  const set = readCaps(ctx, s.scope, s.id)[CAP_FIELD[s.limit]];
  const setCap = set === undefined ? undefined : set + raisedBy(ctx, s.scope, s.id, s.limit, at, zone);
  const ownCap = own === undefined ? undefined : own + raisedBy(ctx, "agent_own", s.id, s.limit, at, zone);
  // when both allow the same, the one set in Spend holds: its owner alone may not raise that one
  if (own !== undefined && ownCap !== undefined && (setCap === undefined || ownCap < setCap)) return { cap: ownCap, raiseBy: own, own: true };
  return setCap === undefined ? null : { cap: setCap };
}

export interface Hit {
  scope: Scope;
  scopeId: string;
  limit: LimitKind;
  used: number;
  cap: number;
  /** A budget with no cap row to double (the Space budget setting): the card raises by this much. */
  raiseBy?: number;
  /** The limit on the agent's own record holds, not the one set in Spend: its owner may raise it, and only that one goes up. */
  own?: true;
  /** Who is asked, when it is not the person the turn ran for: the owner of a maker. */
  askWho?: string;
}

export const alone = (agentId: string): Member[] => [{ id: agentId, name: agentId, ownerId: "" }];

export interface HitOptions {
  /** Asked before an answer: answers let through and not counted yet, so the last one is given once. Without it the answer itself is already counted. */
  before?: (scope: Scope, id: string) => number;
  /** The Space's budget for the month, raises counted (null: none), in place of its cap row. */
  spaceMonth?: number | null;
  /** Limits that are not asked here. */
  skip?: readonly LimitKind[];
}

/** The first limit that is used up: the agent and its makers, then the person, then the Space. */
export function firstHit(
  ctx: EngineCtx,
  turn: { id: string; agentId: string; asker: string; startedAt: number },
  at: number,
  line: readonly Member[],
  o: HitOptions = {},
): Hit | null {
  const scopes: Array<{ scope: Scope; id: string; member?: Member }> = [
    ...line.map((member) => ({ scope: "agent" as const, id: member.id, member })),
    { scope: "person", id: turn.asker },
    { scope: "space", id: "" },
  ];
  const ownRow = rows(ctx, "SELECT cost_micros, at FROM engine_usage WHERE turn_id = ?", turn.id)[0];
  // a month is the Space's own, as the budget door counts it
  const zone = cachedZone(ctx);
  for (const s of scopes)
    for (const limit of ORDER) {
      if (o.skip?.includes(limit)) continue;
      const money = limit === "day" || limit === "month";
      // a maker is only held to money: its turns and run time are its own
      if (!money && s.member && s.id !== turn.agentId) continue;
      const budget = s.scope === "space" && limit === "month" ? o.spaceMonth : undefined;
      const got = budget === undefined ? capOf(ctx, { ...s, limit }, at, zone) : budget === null ? null : { cap: budget, raiseBy: budget };
      if (got === null) continue;
      let used: number;
      let over: boolean;
      if (limit === "run") used = n(ownRow?.["cost_micros"]);
      else if (money) used = spentIn(ctx, s.scope, s.id, limit === "day" ? dayStart(at) : monthIn(at, zone).from);
      else if (limit === "turns") used = totals(ctx, s.scope, s.id, dayStart(at)).turns;
      else used = Math.floor((at - turn.startedAt) / 60_000);
      if (limit === "turns" && o.before) {
        // an answer that goes on is not a second one
        used += o.before(s.scope, s.id) - (n(ownRow?.["at"]) >= dayStart(at) ? 1 : 0);
        over = used >= got.cap;
      } else over = limit === "turns" ? used > got.cap : used >= got.cap;
      if (over)
        return { scope: s.scope, scopeId: s.id, limit, used, ...got, ...(s.member?.ownerId.startsWith("usr_") ? { askWho: s.member.ownerId } : {}) };
    }
  return null;
}
