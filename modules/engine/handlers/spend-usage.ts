// Usage by day, person, agent, model or account (engine.usage.query): people see their own, whoever manages AI spend sees everyone's.
import { actorOf, ensure } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { ensureInfo } from "./extra/reply-info.ts";

type Row = Record<string, unknown>;
const rows = (ctx: EngineCtx, sql: string, ...args: unknown[]): Row[] => ctx.db.all(sql, ...args) as Row[];
const n = (v: unknown): number => Number(v ?? 0);

// ---- usage.query

type UsageBy = "day" | "person" | "agent" | "model" | "account";
/** tokensIn is every input token the turns sent, cached ones included; cachedIn is the part of it the provider served from its cache (a turn of many requests re-sends the chat each time, so it is most of it). */
interface UsageTotals {
  turns: number;
  tokensIn: number;
  tokensOut: number;
  costMicros: number;
  cachedIn?: number;
}

export async function usageQuery(
  ctx: EngineCtx,
  input: { by: UsageBy; from?: number; to?: number; personId?: string; agentId?: string; itemId?: string },
): Promise<{
  rows: Array<{ key: string; title: string; face?: string; totals: UsageTotals }>;
  totals: UsageTotals;
}> {
  ensure(ctx.db);
  // People see their own; managers of AI spend see everyone.
  const sees =
    ctx.authorize({ perm: "ai.spend", level: "manage" }, { type: "space", id: ctx.space }).effect === "allow";
  const me = actorOf(ctx);
  const clauses: string[] = ["at >= ?", "at <= ?"];
  const args: unknown[] = [input.from ?? 0, input.to ?? Number.MAX_SAFE_INTEGER];
  const person = sees ? input.personId : me;
  if (person !== undefined) {
    clauses.push("person_id = ?");
    args.push(person);
  }
  if (sees && input.agentId !== undefined) {
    clauses.push("agent_id = ?");
    args.push(input.agentId);
  }
  // only the turns that ran on this Vault item; people still see their own turns only (the person clause above)
  if (input.itemId !== undefined) {
    clauses.push("turn_id IN (SELECT turn_id FROM engine_usage_item WHERE item_id = ?)");
    args.push(input.itemId);
  }
  // by account: the account that paid at the end of each turn, from the turn's own record ("none" for a turn with no account on record)
  const key =
    input.by === "day"
      ? "strftime('%Y-%m-%d', at / 1000, 'unixepoch')"
      : input.by === "person"
        ? "person_id"
        : input.by === "agent"
          ? "agent_id"
          : input.by === "account"
            ? "COALESCE((SELECT account_ref FROM engine_turns WHERE engine_turns.turn_id = engine_usage.turn_id), 'none')"
            : "model";
  ensureInfo(ctx.db);
  const out = rows(
    ctx,
    `SELECT ${key} AS k, COUNT(*) AS turns, COALESCE(SUM(tokens_in), 0) AS tin, COALESCE(SUM(tokens_out), 0) AS tout, COALESCE(SUM(cost_micros), 0) AS cost,
       COALESCE(SUM((SELECT CAST(json_extract(i.info, '$.cacheReadTokens') AS INTEGER) FROM engine_turn_info i WHERE i.turn_id = engine_usage.turn_id)), 0) AS cached
     FROM engine_usage WHERE ${clauses.join(" AND ")} GROUP BY k ORDER BY k ${input.by === "day" ? "DESC" : "ASC"}`,
    ...args,
  );
  const sum: UsageTotals = { turns: 0, tokensIn: 0, tokensOut: 0, costMicros: 0, cachedIn: 0 };
  const list = out.map((r) => {
    const t: UsageTotals = {
      turns: n(r["turns"]),
      tokensIn: n(r["tin"]),
      tokensOut: n(r["tout"]),
      costMicros: n(r["cost"]),
      cachedIn: n(r["cached"]),
    };
    sum.turns += t.turns;
    sum.tokensIn += t.tokensIn;
    sum.tokensOut += t.tokensOut;
    sum.costMicros += t.costMicros;
    sum.cachedIn = (sum.cachedIn ?? 0) + (t.cachedIn ?? 0);
    return { key: String(r["k"]), title: String(r["k"]), totals: t };
  });
  // An agent or a person is named, not shown by id; a name that cannot be read leaves the id.
  if (input.by === "account") {
    try {
      const accounts =
        (
          (await ctx.call("engine.accounts.list", {})) as {
            accounts?: Array<{ ref: string; name?: string; title?: string; aliases?: string[] }>;
          }
        ).accounts ?? [];
      for (const row of list) {
        const a = accounts.find((x) => x.ref === row.key) ?? accounts.find((x) => (x.aliases ?? []).includes(row.key));
        if (a) row.title = a.name ?? a.title ?? row.key;
      }
    } catch (e) {
      ctx.log.warn("an account name could not be read, its ref is shown", { error: e instanceof Error ? e.message : "unknown" }); // the ref stands
    }
  }
  const hidden = new Set<string>();
  if (input.by === "agent" || input.by === "person") {
    await Promise.all(
      list.map(async (row: { key: string; title: string; face?: string }) => {
        try {
          if (input.by === "agent") {
            // agents.get answers only for an agent the asker may see: a person's own private agent is not named here, not even through the principal directory
            let a: { name?: string; face?: string } | undefined;
            try {
              a = (
                (await ctx.call("agents.get", { agentId: row.key })) as {
                  agent?: { name?: string; face?: string };
                } | null
              )?.agent;
            } catch {
              a = undefined;
            }
            if (a?.name) {
              row.title = a.name;
              if (a.face) row.face = a.face;
            } else if (row.key.startsWith("agt_")) hidden.add(row.key); // only an agent the asker may not see is folded: "step" (an automation's AI step) is not an agent
          } else {
            const p = (await ctx.call("access.principals.get", { principal: { kind: "person", id: row.key } })) as {
              principal?: { name?: string };
            } | null;
            if (p?.principal?.name) row.title = p.principal.name;
          }
        } catch (e) {
          ctx.log.warn("a name in the usage list could not be read, its id is shown", { error: e instanceof Error ? e.message : "unknown" }); // the id stands
        }
      }),
    );
  }
  if (hidden.size > 0) {
    const folded: UsageTotals = { turns: 0, tokensIn: 0, tokensOut: 0, costMicros: 0 };
    for (const row of list)
      if (hidden.has(row.key)) {
        const t = row.totals;
        folded.turns += t.turns;
        folded.tokensIn += t.tokensIn;
        folded.tokensOut += t.tokensOut;
        folded.costMicros += t.costMicros;
      }
    const shown = list.filter((row) => !hidden.has(row.key));
    return { rows: [...shown, { key: "personal", title: "People's own agents", totals: folded }], totals: sum };
  }
  return { rows: list, totals: sum };
}

