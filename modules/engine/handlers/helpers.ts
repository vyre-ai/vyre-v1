// The helpers of a chat as one live list (owner, 4 Nov 2026): for each, its state (working, done, needs you, failed, stopped), the step it is on now in plain words, one line of what it found, how long it has
// taken and what it has cost; and Stop all. Steering one is chat.helper.steer. Everything is read from what the engine already keeps: the helper threads, their turns and the live step of the turn being written.
import { oneLine } from "../../../lib/plain-words.ts";
import { ensure } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { readsJob } from "./in-the-chat.ts";
import { liveTurns } from "./bridge.ts";
import { stopRunning } from "./control.ts";
import { dropSteps } from "../keep-on.ts";
import { stopBackground } from "../background.ts";

type Row = Record<string, unknown>;
const num = (v: unknown): number => Number(v ?? 0);
export type HelperState = "working" | "done" | "needs_you" | "failed" | "stopped";
export interface HelperStatus {
  /** Which model, provider and account it runs on, and why; the model it actually used when that was another. */
  provider?: string;
  accountLabel?: string;
  model?: string;
  why?: string;
  fellBackFrom?: string;
  /** The held request a helper waits on, when it needs a person: the task that Allow, Always allow and Deny answer. */
  holdTaskId?: string;
  threadId: string;
  title: string;
  agentId: string;
  state: HelperState;
  step?: string;
  found?: string;
  startedAt: number;
  endedAt?: number;
  elapsedMs: number;
  tokensIn: number;
  tokensOut: number;
  costMicros: number;
}

/** What the turns cost the caller: each person reads their own spending, never another's. */
export const ownCost = (ctx: EngineCtx, turns: readonly Row[]): number => {
  const me = ctx.actingFor ?? ctx.principal.id;
  return turns.reduce((n, t) => (t["asker"] === me ? n + num(t["cost_micros"]) : n), 0);
};

export type WaitingMsg = {
  author?: { kind?: string };
  createdAt?: number;
  blocks?: Array<{ data?: { restart?: boolean } }>;
};
/** What the helper will do next, when its last line is a person's (or a restart) written after its last turn ended: "Starting again" or "Reading your message"; nothing when it has no line waiting. */
export function waitingLine(tail: WaitingMsg | undefined, lastEndedAt: number): string | undefined {
  if (!tail || tail.author?.kind !== "person" || (tail.createdAt ?? 0) < lastEndedAt) return undefined;
  return tail.blocks?.some((b) => b.data?.restart === true) ? "Starting again" : "Reading your message";
}

type HoldMsg = { blocks?: Array<{ type?: string; data?: { state?: string; taskId?: string } }> };
/** The held request a helper's chat ends on: the newest turn status that is waiting with a task. */
export function holdOf(messages: readonly HoldMsg[]): string | undefined {
  return [...messages]
    .reverse()
    .flatMap((m) => [...(m.blocks ?? [])].reverse())
    .find((b) => b.type === "turn_status" && b.data?.state === "waiting" && typeof b.data.taskId === "string")?.data
    ?.taskId;
}

const isHeld = (db: EngineCtx["db"], threadId: string): boolean =>
  db.all(
    "SELECT 1 FROM engine_thread_queue WHERE thread_id = ? AND state = 'queued' AND held_until IS NOT NULL LIMIT 1",
    threadId,
  ).length > 0;

export async function helpersStatus(ctx: EngineCtx, input: { threadId: string }, lookUnder = true): Promise<{ helpers: HelperStatus[] }> {
  ensure(ctx.db);
  const listed = (await ctx.call("chat.helpers.list", { threadId: input.threadId })) as {
    helpers: Array<{
      threadId: string;
      title: string;
      status: string;
      agentId: string;
      startedAt: number;
      pick?: Record<string, unknown>;
    }>;
  };
  const out: HelperStatus[] = [];
  for (const h of listed.helpers) {
    const turns = ctx.db.all(
      "SELECT model, state, started_at, ended_at, tokens_in, tokens_out, cost_micros, asker FROM engine_turns WHERE thread_id = ? ORDER BY started_at, rowid",
      h.threadId,
    ) as Row[];
    const last = turns.at(-1);
    const live = (
      await liveTurns(ctx, { threadId: h.threadId }).catch(() => ({ turns: [] as Array<{ step?: string }> }))
    ).turns;
    // the helper's own turns say how it stands: the start line's block is not rewritten when it ends (the report is a second message)
    const lastState = last ? String(last["state"]) : "";
    let state: HelperState =
      lastState === "waiting"
        ? "needs_you"
        : lastState === "completed"
          ? "done"
          : lastState === "failed"
            ? "failed"
            : lastState === "cancelled"
              ? "stopped"
              : h.status === "failed"
                ? "failed"
                : "working";
    // a person's line or a restart waits for the helper's next turn: it is working on that, not stopped or done
    let starting: string | undefined;
    // it met a full AI plan and goes on by itself: still at work, not failed
    if (state === "failed" && isHeld(ctx.db, h.threadId)) {
      state = "working";
      starting = "Waiting for the AI plan to be free";
    }
    if ((state === "stopped" || state === "done" || state === "failed") && last) {
      try {
        const ms = ((await ctx.call("chat.messages.list", { threadId: h.threadId })) as { messages: WaitingMsg[] })
          .messages;
        const waits = waitingLine(ms[ms.length - 1], num(last["ended_at"] ?? 0));
        if (waits) {
          state = "working";
          starting = waits;
        }
      } catch {
        /* the state stays as the turns say */
      }
    }
    // its own helpers (one level): while one works, or waits for a person, so does this one, and what they spend shows on its row
    const under = lookUnder ? (await helpersStatus(ctx, { threadId: h.threadId }, false).catch(() => ({ helpers: [] as HelperStatus[] }))).helpers : [];
    const asking = under.find((u) => u.state === "needs_you");
    if (asking) {
      state = "needs_you";
    } else if (state !== "needs_you" && under.some((u) => u.state === "working")) {
      state = "working";
      starting = "Waiting for its own helpers";
    }
    const now = ctx.now();
    const startedAt = h.startedAt;
    const endedAt =
      state === "working" || state === "needs_you"
        ? undefined
        : last && last["ended_at"] !== null && last["ended_at"] !== undefined
          ? num(last["ended_at"])
          : undefined;
    let found = "";
    if (state === "done") {
      try {
        const ms = (
          (await ctx.call("chat.messages.list", { threadId: h.threadId })) as {
            messages: Array<{ author?: { kind?: string }; body?: string }>;
          }
        ).messages;
        found = oneLine(
          [...ms].reverse().find((m) => m.author?.kind === "agent" && (m.body ?? "").trim() !== "")?.body ?? "",
        );
      } catch {
        /* no words to quote */
      }
    }
    let holdTaskId: string | undefined;
    let needsWhat: string | undefined;
    if (state === "needs_you") {
      try {
        const ms = ((await ctx.call("chat.messages.list", { threadId: h.threadId })) as { messages: HoldMsg[] })
          .messages;
        holdTaskId = holdOf(ms);
        // what it waits for, in the held request's own words: "Needs your OK to open pine-works.example"
        if (holdTaskId) {
          try {
            const t =
              ((await ctx.call("tasks.get", { taskId: holdTaskId })) as { task?: { title?: string } }).task?.title ??
              "";
            const what = t.replace(/^.*?\bwants to\s+/i, "").trim();
            if (what !== "" && what !== t) needsWhat = `Needs your OK to ${oneLine(what)}`;
            else if (t !== "") needsWhat = `Needs your OK: ${oneLine(t)}`;
          } catch {
            /* the line stays "Needs you" */
          }
        }
      } catch {
        /* the card then shows in the helper's own chat */
      }
    }
    if (asking) {
      holdTaskId = asking.holdTaskId;
      needsWhat = asking.step;
    }
    const step =
      state === "working" ? live.find((l) => l.step)?.step || starting : state === "needs_you" ? needsWhat : undefined;
    const pick = h.pick ?? {};
    const used = last ? String(last["model"] ?? "") : "";
    const picked = typeof pick["model"] === "string" ? (pick["model"] as string) : undefined;
    const model = used !== "" && used !== "unknown" ? used : picked;
    const fellBackFrom =
      picked && used !== "" && used !== "unknown" && used !== picked
        ? picked
        : typeof pick["fellBackFrom"] === "string"
          ? (pick["fellBackFrom"] as string)
          : undefined;
    // whoever may not open the job's chat sees that it was given, to whom and how it goes, and none of its words
    const reads = await readsJob(ctx, h.threadId);
    out.push({
      ...(typeof pick["provider"] === "string" ? { provider: pick["provider"] as string } : {}),
      ...(typeof pick["accountLabel"] === "string" ? { accountLabel: pick["accountLabel"] as string } : {}),
      ...(model ? { model } : {}),
      ...(reads && typeof pick["why"] === "string" ? { why: pick["why"] as string } : {}),
      ...(fellBackFrom ? { fellBackFrom } : {}),
      threadId: h.threadId,
      title: h.title,
      agentId: h.agentId,
      state,
      ...(reads && holdTaskId ? { holdTaskId } : {}),
      ...(reads && step ? { step } : {}),
      ...(reads && found ? { found } : {}),
      startedAt,
      ...(endedAt !== undefined ? { endedAt } : {}),
      elapsedMs: Math.max(0, (endedAt ?? now) - startedAt),
      tokensIn: under.reduce((n, u) => n + u.tokensIn, turns.reduce((n, t) => n + num(t["tokens_in"]), 0)),
      tokensOut: under.reduce((n, u) => n + u.tokensOut, turns.reduce((n, t) => n + num(t["tokens_out"]), 0)),
      costMicros: under.reduce((n, u) => n + u.costMicros, ownCost(ctx, turns)),
    });
  }
  return { helpers: out };
}

/** Stop every helper still working under a chat. Pressed by a person it means stop, so the agent is not started again for its open steps either; an agent that stops its own helpers goes on. */
export async function helpersStopAll(ctx: EngineCtx, input: { threadId: string }): Promise<{ stopped: number }> {
  if (ctx.principal.kind !== "agent") dropSteps(ctx.db, input.threadId, {});
  const { helpers } = await helpersStatus(ctx, input);
  let stopped = 0;
  // stopping one helper stops its own helpers too (control.ts)
  for (const h of helpers)
    if (h.state === "working" || (h.state === "needs_you" && (await helpersStatus(ctx, { threadId: h.threadId })).helpers.length > 0)) stopped += (await stopRunning(ctx, { threadId: h.threadId })).stopped;
  // the helpers and jobs the engine itself left running in the background of this chat
  stopped += await stopBackground(input.threadId);
  return { stopped };
}

/**
 * Change the model of one helper (owner, 4 Nov 2026): stop what it is doing, then start it again on the account and model the person picked. The restart is chat.helper.restart, which checks the account and the
 * model like a new helper's and gives the brief again; what it spent so far stays on its row, and the new turn is billed to the person as any other.
 */
export async function helpersChangeModel(
  ctx: EngineCtx,
  input: { threadId: string; helperId: string; account?: string; model?: string },
): Promise<{ restarted: boolean; model: string; account: string; fellBackFrom?: string; spentMicros: number }> {
  ensure(ctx.db);
  const before = (await helpersStatus(ctx, { threadId: input.threadId })).helpers.find(
    (h) => h.threadId === input.helperId,
  );
  if (!before) throw new Error("That helper does not belong to this chat.");
  // the old turn ends first, so the new one is the only one running; a stopped turn reports nothing to the chat above
  await stopRunning(ctx, { threadId: input.helperId }).catch(() => ({ stopped: 0 }));
  const out = (await ctx.call("chat.helper.restart", {
    threadId: input.threadId,
    helperId: input.helperId,
    ...(input.account !== undefined ? { account: input.account } : {}),
    ...(input.model !== undefined ? { model: input.model } : {}),
  })) as { model: string; account: string; fellBackFrom?: string };
  return {
    restarted: true,
    model: out.model,
    account: out.account,
    ...(out.fellBackFrom ? { fellBackFrom: out.fellBackFrom } : {}),
    spentMicros: before?.costMicros ?? 0,
  };
}
