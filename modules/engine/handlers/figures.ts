// The numbers beside a chat: how fast each agent writes, how full its context is, which accounts the work runs on and how busy the computers are. Every one was measured; what was not is left out.
// The view of the work beside the chat calls figuresOf. It asks itself whether the caller is in the chat, and gives another person's account nothing but "busy".
//   now          speed of the last timed step of each running turn, context and limits as engine.usage.get has them, computers as the Machines module shows them to this caller
//   at a moment  speed and context from the turn records of that moment. Limits and computers were not kept with the chat, so a past moment has none: today's number never stands for an earlier one
import { windowFor } from "../../../agent/src/transcript/windows.ts";
import type { Db, EngineCtx } from "../projections.ts";
import { ensureExtra } from "./extra/schema.ts";
import { ensureInfo } from "./extra/reply-info.ts";
import { RUNNING_NOW } from "./extra/turns.ts";
import { num, optStr, rows, str } from "./extra/util.ts";
import { inTheChat } from "./in-the-chat.ts";
import { nodeOfTurn } from "../node-turns.ts";
import { usageGet } from "./usage.ts";
import type { TurnInfo } from "../../../agent/src/turn-engine/types.ts";

type Write = NonNullable<TurnInfo["writes"]>[number];
export interface Limit {
  pct: number;
  resetsAt?: number;
}
export interface Figures {
  /** speed is tokens a second; an agent that is not writing has none. */
  agents: Array<{ agentId: string; speed?: number; context?: { used: number; window: number; approximate?: boolean } }>;
  accounts: Array<{ name: string; provider: string; agentIds: string[]; session?: Limit; week?: Limit; costMicros?: number }>;
  /** Agents at work now on an account that is not the caller's: that it is busy is all there is to say. */
  othersBusy: string[];
  computers: Array<{ machineId: string; name: string; cpuPct: number; memUsedBytes: number; memBytes: number }>;
}

// the last timed step of each turn still running: the turn record gets the whole list when the turn ends
const HELD = 500;
const latest = new WeakMap<Db, Map<string, Write>>();
export function noteSpeed(db: Db, turnId: string, write: Write): void {
  const m = latest.get(db) ?? new Map<string, Write>();
  latest.set(db, m);
  m.delete(turnId);
  m.set(turnId, write);
  if (m.size > HELD) m.delete(m.keys().next().value as string);
}

const perSecond = (w: Write): number => Math.round((w.tokens / w.ms) * 1000);

function infoOf(ctx: EngineCtx, turnId: string): TurnInfo | undefined {
  const r = rows(ctx, "SELECT info FROM engine_turn_info WHERE turn_id = ?", turnId)[0];
  try {
    return typeof r?.["info"] === "string" ? (JSON.parse(r["info"]) as TurnInfo) : undefined;
  } catch {
    return undefined; // a record that is not JSON is no record
  }
}

/** A past moment, from what the turn records say: who was writing, and what each agent's context held after its last finished turn. */
function then(ctx: EngineCtx, threadId: string, at: number): Figures {
  const out: Figures = { agents: [], accounts: [], othersBusy: [], computers: [] };
  const turns = rows(ctx, "SELECT turn_id, agent_id, model, started_at, ended_at FROM engine_turns WHERE thread_id = ? AND started_at <= ? ORDER BY started_at DESC, qseq DESC", threadId, at);
  const byAgent = new Map<string, Figures["agents"][number]>();
  for (const t of turns) {
    const agentId = str(t["agent_id"]);
    const a = byAgent.get(agentId) ?? { agentId };
    byAgent.set(agentId, a);
    const ended = t["ended_at"] === null || t["ended_at"] === undefined ? undefined : num(t["ended_at"]);
    if (ended !== undefined && ended > at) {
      const w = infoOf(ctx, str(t["turn_id"]))?.writes?.filter((x) => x.at <= at).at(-1);
      if (w) a.speed = perSecond(w);
    } else if (ended !== undefined && a.context === undefined) {
      const i = infoOf(ctx, str(t["turn_id"]));
      const model = optStr(t["model"]);
      const window = i?.contextWindow ?? (model && model !== "unknown" ? windowFor(model, i?.account?.provider ?? null) : undefined);
      if (i?.contextTokens !== undefined && window !== undefined) a.context = { used: Math.min(window, i.contextTokens), window };
    }
  }
  out.agents = [...byAgent.values()];
  return out;
}

async function now(ctx: EngineCtx, threadId: string): Promise<Figures> {
  const me = ctx.actingFor ?? ctx.principal.id;
  const turns = rows(ctx, "SELECT DISTINCT agent_id FROM engine_turns WHERE thread_id = ?", threadId);
  const running = rows(ctx, `SELECT t.turn_id, t.agent_id, t.asker FROM engine_turns t WHERE t.thread_id = ? AND ${RUNNING_NOW}`, threadId, ctx.now());
  const out: Figures = { agents: [], accounts: [], othersBusy: [], computers: [] };
  const accounts = new Map<string, Figures["accounts"][number]>();
  for (const t of turns) {
    const agentId = str(t["agent_id"]);
    const live = running.find((r) => str(r["agent_id"]) === agentId);
    const w = live ? latest.get(ctx.db)?.get(str(live["turn_id"])) : undefined;
    // an account this caller may not see is refused there; the agent then has no context or account to show, and its speed stands
    const u = await usageGet(ctx, { threadId, agentId }).catch(() => null);
    out.agents.push({ agentId, ...(w ? { speed: perSecond(w) } : {}), ...(u?.context ? { context: u.context } : {}) });
    if (live && str(live["asker"]) !== me) {
      out.othersBusy.push(agentId);
      continue;
    }
    if (!u?.account) continue;
    const known = accounts.get(u.account.ref);
    if (known) {
      known.agentIds.push(agentId);
      continue;
    }
    // what a key spent is told to the person who asked for the work, as a reply's Details do
    const spent = num(rows(ctx, "SELECT COALESCE(SUM(cost_micros), 0) AS c FROM engine_turns WHERE thread_id = ? AND account_ref = ? AND asker = ?", threadId, u.account.ref, me)[0]?.["c"]);
    accounts.set(u.account.ref, {
      name: u.account.name,
      provider: u.account.provider,
      agentIds: [agentId],
      ...(u.session ? { session: u.session } : {}),
      ...(u.week ? { week: u.week } : {}),
      ...(!u.session && !u.week && spent > 0 ? { costMicros: spent } : {}),
    });
  }
  out.accounts = [...accounts.values()];
  out.computers = await computers(ctx, running.map((r) => nodeOfTurn(ctx.db, str(r["turn_id"])) ?? "space"));
  return out;
}

/** The computers the chat's running work is on, as far as the Machines module shows them to this caller. */
async function computers(ctx: EngineCtx, on: string[]): Promise<Figures["computers"]> {
  if (on.length === 0) return [];
  const list = (await ctx.call("machines.list", {}).catch(() => ({ machines: [] }))) as {
    machines: Array<{ machineId: string; name: string; online: boolean; memBytes?: number; load?: { cpuPct: number; memUsedBytes: number } }>;
  };
  return list.machines.flatMap((m) =>
    on.includes(m.machineId) && m.online && m.load && m.memBytes !== undefined
      ? [{ machineId: m.machineId, name: m.name, cpuPct: m.load.cpuPct, memUsedBytes: m.load.memUsedBytes, memBytes: m.memBytes }]
      : [],
  );
}

export const figuresOf = inTheChat("view", async (ctx: EngineCtx, input: { threadId: string; at?: number }): Promise<Figures> => {
  ensureExtra(ctx.db);
  ensureInfo(ctx.db);
  return input.at === undefined ? now(ctx, input.threadId) : then(ctx, input.threadId, input.at);
});
