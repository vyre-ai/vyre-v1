import { eraseTables, eraseWhere, tryAll, tryRun } from "../../lib/erase-agent.ts";
import type { EraseCtx, EraseIn, Footprint } from "../../lib/erase-agent.ts";
// Gate module (lane L6). The host loads these handlers once the manifest status is live (ARCH 12.4).
// recover() runs at boot; sweep() is the catch-up for timeouts the scheduler missed; the consumer rejects what a removed person had asked to send.
import { handlers } from "./handlers/index.ts";
import { rejectAllOf, recover } from "./handlers/hold.ts";
import { sweep } from "./handlers/approve.ts";
import { dropPlaceholderHolds } from "./handlers/placeholders.ts";
import { dropHoldOfTask, expireStaleHolds } from "./handlers/stale.ts";
import { restartClocksOfTask, tellSetAside } from "./handlers/away.ts";
import { GOAL_EVENTS, dropGoalStarts } from "./handlers/goal-changed.ts";
import { cardFor } from "./handlers/card-for.ts";
import { STOPPED_MS, tellStopped } from "./handlers/check.ts";
import { dropLeftOf, dropOldLeft } from "./handlers/left.ts";
import { syncPolicy } from "./projections.ts";
import type { GateCtx } from "./projections.ts";

export { handlers, recover, rejectAllOf, sweep };
export { standsFor } from "./stands.ts";
import { syncApprover } from "./handlers/approve.ts";
export { ACTS, effectiveRule, summaryLine } from "./projections.ts";

/** Once, on update: holds raised for a placeholder call (example.com, "test", __probe_none__) are dropped and their tasks leave Needs you. */
export const periodic = {
  /** A held act nobody answered in 7 days, or whose chat or task closed, expires as "Not sent"; at start it also clears what earlier releases left. */
  "gate.stale_holds": {
    everyMs: 3_600_000,
    immediate: true,
    run: async (ctx: GateCtx) => {
      dropOldLeft(ctx.db, ctx.now());
      ctx.db.run("DELETE FROM gate_stopped WHERE at <= ?", ctx.now() - STOPPED_MS);
      await expireStaleHolds(ctx);
    },
  },
  "gate.placeholder_cleanup": {
    everyMs: 86_400_000,
    immediate: true,
    run: async (ctx: GateCtx) => {
      await dropPlaceholderHolds(ctx);
    },
  },
};

/** Async consumers by name: the events each one reads and what it does with one. */
export const consumers = {
  /** What the silent check stopped in a turn is said when the turn ends, so the line is the last thing in the chat and a yes can only be about it. */
  "gate.stopped_line": {
    on: ["turn.completed", "turn.failed", "turn.cancelled"],
    async run(ctx: GateCtx, event: { payload: { threadId?: unknown } }): Promise<number> {
      return typeof event.payload.threadId === "string" ? tellStopped(ctx, event.payload.threadId) : 0;
    },
  },
  /** The Space's gate.* settings, copied here from settings.changed: a module reads only its own tables. */
  "gate.settings_sync": {
    on: ["settings.changed"],
    async run(ctx: GateCtx, event: { payload: Record<string, unknown> }): Promise<string[]> {
      return syncPolicy(ctx.db, event.payload) ? [String(event.payload["key"])] : [];
    },
  },
  /**
   * The Gate is the one source of truth for who decides a hold. When its task is assigned, delegated or escalated to someone else, the hold's approver follows, and the move is on the log: who moved it, from whom,
   * to whom (gate.approver_moved). gate.release then asks the releaser to be the current approver. A person-only act is never moved (the task layer refuses it).
   */
  "gate.approver_sync": {
    on: ["task.assigned", "task.delegated", "task.escalated"],
    async run(ctx: GateCtx, event: { name: string; payload: Record<string, unknown> }): Promise<string[]> {
      return syncApprover(ctx, event);
    },
  },
  /** An agent was deleted: what it had held at the Gate is dropped, so nobody can approve an act of an agent that is gone (hole 10). */
  "gate.agent_deleted": {
    on: ["agent.deleted"],
    async run(ctx: GateCtx, event: { payload: { agentId: string } }): Promise<string[]> {
      return rejectAllOf(ctx, event.payload.agentId, "The agent that asked was deleted.");
    },
  },
  /** A card was taken back (a Stop, a chat or run that ended): its held call goes with it now, not at the next hourly look, so no list shows a question nobody can answer. */
  "gate.task_withdrawn": {
    on: ["task.withdrawn"],
    async run(ctx: GateCtx, event: { payload: { taskId: string; note?: string } }): Promise<string[]> {
      return dropHoldOfTask(ctx, event.payload.taskId, event.payload.note);
    },
  },
  /** A put-away card was brought back (until is null): its held call gets its full time again. */
  "gate.put_back": {
    on: ["task.snoozed"],
    async run(ctx: GateCtx, event: { payload: { taskId: string; until?: number | null; aside?: boolean } }): Promise<string[]> {
      // set aside: whoever asked is told so by the engine, which knows nothing of cards
      if (event.payload.aside === true) return tellSetAside(ctx, event.payload.taskId);
      return event.payload.until === null ? restartClocksOfTask(ctx, event.payload.taskId) : [];
    },
  },
  /** A goal changed, started or ended: an open question to start it is taken back. */
  "gate.goal_changed": {
    on: GOAL_EVENTS,
    async run(
      ctx: GateCtx,
      event: { name: string; at: number; payload: Record<string, unknown> },
    ): Promise<string[]> {
      return dropGoalStarts(ctx, event);
    },
  },
  "gate.member_removed": {
    on: ["member.removed"],
    async run(ctx: GateCtx, event: { payload: { personId: string; reason?: string } }): Promise<string[]> {
      dropLeftOf(ctx.db, event.payload.personId);
      ctx.db.run("DELETE FROM gate_stopped WHERE person = ?", event.payload.personId);
      return rejectAllOf(ctx, event.payload.personId, event.payload.reason ?? "The person who asked was removed.");
    },
  },
};

/** Delete an agent for good (F77): what this module holds of it is cleared when the agents module asks (lib/erase-agent.ts). */
export const hostCalls = {
  /** At start, before anything can be approved again: what was running when the server stopped goes back to being a question, with a warning on its card. Only the host asks it (HOST_ONLY_CALL). */
  "gate.recover": async (ctx: GateCtx): Promise<string[]> => recover(ctx),
  /** The names on a card that is passed on, chosen again for its new reader. Only the calls that hand a task on may ask (MODULE_PATH_CALL). */
  "gate.card_for": cardFor,
  "gate.erase_agent": eraseTables([
    ["gate_rules", "agent_id"],
    ["gate_grants", "agent_id"],
    ["gate_grants", "subject_id"],
    ["gate_holds", "principal_id"],
    ["gate_left", "agent_id"],
    ["gate_stopped", "agent_id"],
  ]),
};
