import { tryAll } from "../../lib/erase-agent.ts";
import type { EraseCtx, EraseIn, Footprint } from "../../lib/erase-agent.ts";
// Goals module (lane L6). The handlers, what it reads from the event log, and its clock.
import { handlers } from "./handlers/index.ts";
import { onMessage } from "./handlers/drop.ts";
import { onAiResumed, onBudget, onChatErased, onCleared, onDone, onMention, onTask, onTurn, onWaiting, sweep } from "./handlers/events.ts";
import { setGoalsHost } from "./host.ts";
import { agentErased } from "./projections.ts";
import type { GoalsCtx } from "./projections.ts";

export { handlers };
/** Asked before a card is made (host/src/askable.ts): a call its owner's yes could not carry out is refused at once. */
export { askChecks } from "./handlers/ask-checks.ts";
export const hostSeams = { setGoalsHost };
export { briefText, paceOf } from "./handlers/caps.ts";

type Ev = Parameters<typeof onTask>[1];

/** Every minute: deadlines, source reads, check-ins, wake-ups nobody answered, and what is due to send. State is all in the goal's tables, so a restart picks up where it was. */
export const periodic = {
  "goals.clock": { everyMs: 60_000, immediate: true, run: (ctx: GoalsCtx): Promise<string[]> => sweep(ctx) },
};

export const consumers = {
  /** The plan's tasks move: keep their state, wake the lead when one is done, and stop waiting when a question or a hold is answered. */
  "goals.tasks": {
    on: [
      "task.created",
      "task.updated",
      "task.transitioned",
      "task.completed",
      "task.withdrawn",
      "task.deleted",
      "task.children_settled",
    ],
    run: (ctx: GoalsCtx, event: Ev): Promise<string[]> => onTask(ctx, event),
  },
  /** Budget: each turn in a goal's chats. */
  "goals.turns": {
    on: ["turn.completed", "turn.failed"],
    run: (ctx: GoalsCtx, event: Ev): Promise<string[]> => onTurn(ctx, event),
  },
  /**
   * What may have cleared a held check-in: a turn of the lead ended well, or an AI account arrived. A pasted key, a subscription sign-in (by the browser or from a local file) and a Space key each emit provider.added
   * (not vault.item_created, which the provider paths do not emit), and a person sharing their subscription with the Space makes an account available. The held or waiting wake-up is asked again, once.
   */
  "goals.cleared": {
    on: [
      "turn.completed",
      "vault.item_created",
      "vault.item_updated",
      "provider.added",
      "engine.subscription_share_changed",
    ],
    run: (ctx: GoalsCtx, event: Ev): Promise<string[]> => onCleared(ctx, event),
  },
  /** A budget was changed or its goal ended: check-ins a budget stopped are asked again. */
  "goals.budget": {
    on: ["goal.updated", "goal.ended"],
    run: (ctx: GoalsCtx, event: Ev): Promise<string[]> => onBudget(ctx, event),
  },
  /** A goal ended: its main task is closed with it, whoever ended it. */
  "goals.done": {
    on: ["goal.ended"],
    run: (ctx: GoalsCtx, event: Ev): Promise<string[]> => onDone(ctx, event),
  },
  /** The pause of all AI was lifted: check-ins it stopped are asked again. */
  "goals.ai_resumed": {
    on: ["spend.resumed"],
    run: (ctx: GoalsCtx): Promise<string[]> => onAiResumed(ctx),
  },
  /** A turn in a goal's chat parked on a person: the goal waits on them. */
  "goals.waiting": {
    on: ["turn.waiting"],
    run: (ctx: GoalsCtx, event: Ev): Promise<string[]> => onWaiting(ctx, event),
  },
  /** A goal's chat was deleted for good: the goal goes on in a new one. */
  "goals.chat_erased": {
    on: ["thread.erased"],
    run: (ctx: GoalsCtx, event: Ev): Promise<string[]> => onChatErased(ctx, event),
  },
  /** A person mentioned in a goal's chat may read its folder. */
  "goals.mention": {
    on: ["message.mentioned"],
    run: (ctx: GoalsCtx, event: Ev): Promise<string[]> => onMention(ctx, event),
  },
  /** Files dropped in a goal chat are kept in the goal's folder. */
  "goals.drops": {
    on: ["message.received"],
    run: (ctx: GoalsCtx, event: Ev): Promise<string[]> => onMessage(ctx, event),
  },
};

/** Delete an agent for good (F77): what this module holds of it is cleared when the agents module asks (lib/erase-agent.ts). */
export const hostCalls = {
  "goals.erase_agent": (ctx: EraseCtx, i: EraseIn): Footprint => {
    const named: NonNullable<Footprint["named"]> = tryAll(
      ctx.db,
      `SELECT id, title FROM goals_goal WHERE lead_agent = ? OR helpers LIKE ?`,
      i.agentId,
      `%${i.agentId}%`,
    ).map((r) => ({ kind: "goal" as const, id: String(r["id"]), title: String(r["title"]) }));
    if (i.dry === true) return { named };
    for (const g of named) agentErased(ctx as unknown as GoalsCtx, g.id, i.agentId);
    // the steps it did stay on other people's goals: they read "a deleted agent" (the id resolves through the tombstone)
    return { named };
  },
};
