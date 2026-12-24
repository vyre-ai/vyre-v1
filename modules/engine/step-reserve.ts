// The money side of a step's reservation (K9, DESIGN-kernel L59): the loop (agent/src/engine/reserve.ts) asks for a `Reserve`; this makes one from the budget door (host/src/daemon/step-budget.ts). The door
// takes the project from the chat once and holds a ceiling (costCeilingMicros: the most the step may write at the output price plus its prompt, and at the dearest listed price when the model has none). The
// step settles with what it really cost (costOf, or the ceiling itself when it cannot be priced, so never 0) and `record` writes that step's own cost row with the project the door stamped on it, never a project
// looked up again. A step that wrote nothing is released. Only a plan skips the door: it costs nothing, and its tokens are still recorded.
import type { Reserve, StepUsage } from "../../agent/src/engine/reserve.ts";
import { costCeilingMicros, costOf, isPlan, priceKey, resolveLocalBase, unlistedMicros } from "./turn-cost.ts";
import type { HostResolver } from "./turn-cost.ts";

/** The budget door as b0 builds it. `settle` calls `record(actual, project)` before the hold is let go, and returns how many micros the step cost beyond its ceiling. */
export interface Door<Hit = unknown> {
  reserve(r: { thread: string | null; asker: string | null; agentId?: string | null; ceilingMicros: number; lifeMs: number }): Promise<
    | { ok: true; project: string | null; settle(actualMicros: number, record: (actualMicros: number, project: string | null) => unknown): Promise<number>; release(): void }
    | { ok: false; hit: Hit }
  >;
}
export interface StepAccount {
  kind?: string;
  keyless?: boolean;
  /** The endpoint address an OpenAI-compatible account names; a keyless account is free only when it is on this computer or its LAN. */
  base?: string;
  driver?: string;
  provider?: string;
}
/** What the cost row of one step needs, with the chat, person and agent the step was for. `project` is undefined for a plan, which never met the door. */
export interface StepRecord {
  stepId: string;
  turnId: string;
  threadId: string;
  asker: string;
  agentId: string;
  micros: number;
  project: string | null | undefined;
  usage: StepUsage;
}

/** A step's own timeout: a hold the step does not settle by then is charged at its ceiling. At most 30 minutes. */
export const STEP_LIFE_MS = 30 * 60_000;

export function stepReserve<Hit>(
  door: Door<Hit>,
  who: {
    account: StepAccount | undefined;
    /** The plain sentence for a refusal (the door's budgetLine). */
    line(hit: Hit): string;
    /** The reason a refusal gives besides its words, when it has one of its own (a goal's budget). */
    code?(hit: Hit): string | undefined;
    /** Writes the step's own cost row (engine.turn.record_usage with the step id and project). */
    record?(r: StepRecord): unknown;
    lifeMs?: number;
    /** The clock, so a dated price row applies on its day. */
    now?: () => number;
    /** The host's lookup of a host name (this opener's own), to tell a keyless local server given by name from a remote one. */
    resolve?: HostResolver;
  },
): Reserve {
  const account = who.account ?? {};
  return async (s) => {
    const row = { stepId: s.stepId, turnId: s.turnId, threadId: s.threadId, asker: s.asker, agentId: s.agentId };
    // a plan has nothing to hold, but its tokens are still a row; a key on a model without a listed price is reserved at the dearest price in the table
    // a keyless server given by name is looked up once: only a name that answers with private addresses alone is local and free
    const local = account.keyless === true && (await resolveLocalBase(account.base, { now: who.now?.(), resolve: who.resolve }));
    // (an account whose kind or driver is missing is a key, never a plan)
    if (isPlan(account) || local)
      return { ok: true, settle: async (u) => void (await who.record?.({ ...row, micros: 0, project: undefined, usage: u })), release: () => {} };
    const ceilingMicros = costCeilingMicros(s.model, s.maxOutputTokens, account, s.promptTokens, who.now?.());
    // the door reads the chat's project as the person the step runs for (the server alone cannot read a chat); the agent's limits, and its makers', hold the money too
    const got = await door.reserve({ thread: s.threadId, asker: s.asker, agentId: s.agentId, ceilingMicros, lifeMs: Math.min(who.lifeMs ?? STEP_LIFE_MS, STEP_LIFE_MS) });
    if (!got.ok) {
      const code = who.code?.(got.hit);
      return { ok: false, message: who.line(got.hit), ...(code === undefined ? {} : { code }) };
    }
    return {
      ok: true,
      settle: async (u) => {
        const priced = costOf({
          model: s.model,
          ...(account.driver ? { driver: account.driver } : {}),
          ...(account.provider ? { provider: account.provider } : {}),
          ...(account.kind ? { accountKind: account.kind } : {}),
          tokensIn: u.inputTokens,
          ...(who.now ? { at: who.now() } : {}),
          tokensOut: u.outputTokens,
          cacheReadTokens: u.cacheReadTokens,
          cacheWriteTokens: u.cacheWriteTokens,
        }).micros;
        // a step of a model with no listed price is settled on the usage the provider reported, at the dearest price of its provider: never 0, and never the ceiling that was only a reservation
        const actual = priced ?? unlistedMicros(priceKey(account.driver, account.provider) || undefined, u.inputTokens, u.outputTokens);
        await got.settle(actual, (micros, project) => who.record?.({ ...row, micros, project, usage: u }));
      },
      release: () => got.release(),
    };
  };
}

/** A one-shot job (memory upkeep, a hook check) has no turn to hold a step row, so its real cost is written as a cost row on the Space for the person it ran for, named one_shot (the budget door's own call). */
export function recordOneShot(call: (cap: string, input: unknown, as?: string) => Promise<unknown>): (r: StepRecord) => Promise<void> {
  return async (r) => {
    await call("engine.spend.charge", { projectId: r.project ?? null, micros: r.micros, reason: "one_shot", ...(r.asker ? { personId: r.asker } : {}), ...(r.agentId.startsWith("agt_") ? { agentId: r.agentId } : {}) });
  };
}

/** The `record` of a step: its own cost row through engine.turn.record_usage, as the server (the step's id and project are the door's stamp, and only the server may send them). The turn-end total is then not added again. */
export function recordStep(
  call: (cap: string, input: unknown, as?: string) => Promise<unknown>,
  turn: { model?: string; itemId?: string },
): (r: StepRecord) => Promise<void> {
  return async (r) => {
    await call(
      "engine.turn.record_usage",
      {
        turnId: r.turnId,
        stepId: r.stepId,
        tokensIn: r.usage.inputTokens,
        tokensOut: r.usage.outputTokens,
        costMicros: r.micros,
        ...(turn.model ? { model: turn.model } : {}),
        ...(turn.itemId ? { itemId: turn.itemId } : {}),
        ...(r.project !== undefined ? { projectId: r.project } : {}),
      },
    );
  };
}

/** The `record` of a connection that serves chats, one-shot jobs and an automation's AI steps in turn: each step is written by what it was for. The last two have no turn to hold a step row. */
export function recordByWork(call: Parameters<typeof recordStep>[0], turn: Parameters<typeof recordStep>[1]): (r: StepRecord) => Promise<void> {
  const oneShot = recordOneShot(call);
  const inTurn = recordStep(call, turn);
  return (r) => (/^(oneshot_|thr_step)/.test(r.threadId) ? oneShot(r) : inTurn(r));
}
