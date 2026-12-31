// A chat turn parked at the Gate (turn.waiting { task }) goes on once the person answers: approved, with what the call answered (the Gate keeps it on the hold), or turned down. Without this the
// turn would wait for ever, because the approval runs the held call but nothing told the engine. A host that does not hold the thread leaves it to the host that does (resume returns null).
import { chatOfHold, queueHeldNote } from "../held-notes.ts";
import { SET_ASIDE_CODE, SET_ASIDE_WORDS } from "../../../lib/set-aside.ts";
import { boundEngine } from "../projections.ts";
import { noteParked, sqlWaits } from "../projections.ts";
import type { EngineCtx } from "../projections.ts";
import { engineHost, openFor } from "../runtime.ts";
import { ANSWERED, NO_WAKE } from "../../../agent/src/turn-engine/engine.ts";
import { noteScriptAnswer } from "../script-host.ts";
import { REASON } from "../held-notes.ts";
import { inQuotes } from "../../../lib/in-quotes.ts";
import { NOT_AGAIN } from "../../../lib/work-rule.ts";

interface GateEvent {
  name: string;
  payload: { holdId: string; taskId: string; note?: string; askedBy?: unknown };
}

/** Whether a turn is parked on this hold. */
function turnWaits(ctx: EngineCtx, taskId: string): boolean {
  try {
    return ctx.db.all("SELECT 1 AS x FROM engine_waits WHERE task_id = ?", taskId).length > 0;
  } catch {
    return false; // the table is made with the first parked turn
  }
}

/** A turn that parked and was told "set aside" still has to hear the real answer later, so engine.hold_answered does not take it for one that went on with it. */
const setAside = new Set<string>();
export const wasSetAside = (taskId: string): boolean => setAside.has(taskId);

export const gateResumeConsumers = {
  /** The person set an ask aside (lib/set-aside.ts): a turn waiting on it goes on, told it was neither a no nor a yes. An agent whose turn already ended reads it at its next one. */
  "engine.set_aside": {
    on: ["gate.set_aside", "task.snoozed"],
    run: async (
      ctx: EngineCtx,
      event: { name: string; payload: { taskId: string; holdId?: string; capName?: string; agentId?: string; actingFor?: string; aside?: boolean; blockId?: string } },
    ): Promise<{ skipped?: string; queued?: number | null; noted?: boolean }> => {
      const p = event.payload;
      // a question a turn parked on is a card with no held call: its wait is under the question's own id
      const wait = event.name === "gate.set_aside" ? p.taskId : p.aside === true ? p.blockId : undefined;
      if (wait === undefined) return { skipped: "not_set_aside" };
      if (turnWaits(ctx, wait)) {
        let engine;
        try {
          engine = boundEngine(ctx);
        } catch {
          return { skipped: "engine_not_running" };
        }
        await openFor(ctx, wait).catch((e: unknown) =>
          ctx.log.warn("a parked turn's thread could not be opened", { taskId: wait, error: e instanceof Error ? e.message : String(e) }),
        );
        setAside.add(wait);
        return { queued: engine.resume(wait, { approved: false, result: { ok: false, content: { code: SET_ASIDE_CODE, message: SET_ASIDE_WORDS } } }) };
      }
      const host = engineHost();
      if (!host || !p.holdId || !p.agentId || !p.actingFor?.startsWith("usr_")) return { skipped: "nobody_to_tell" };
      const threadId = await chatOfHold((cap, i) => host.call(cap, i), p.holdId);
      if (!threadId?.startsWith("thr_")) return { skipped: "no_chat" };
      queueHeldNote(threadId, p.agentId, `The request you sent for approval (${p.capName}) is waiting. ${SET_ASIDE_WORDS}`, p.actingFor);
      return { noted: true };
    },
  },
  /** A question a turn parked on was answered or taken back: the wait is over. The agent hears the answer as a message, which is the one wake (chat tellAgent), so nothing is queued here. */
  "engine.question_release": {
    on: ["block.answered", "block.withdrawn"],
    run: async (
      ctx: EngineCtx,
      event: { name: string; payload: { threadId?: string; blockId?: string; agentId?: string; note?: string } },
    ): Promise<{ skipped?: string; released?: boolean }> => {
      if (typeof event.payload.blockId !== "string") return { skipped: "no_block" };
      // a person put the card away: nothing is queued, the agent reads it with whatever it is asked next
      const { threadId, agentId, note } = event.payload;
      if (threadId && agentId && note) queueHeldNote(threadId, agentId, note);
      let engine;
      try {
        engine = boundEngine(ctx);
      } catch {
        // this event comes once: the answer is written on the wait, and the clean-up round (lost-turns.ts) ends its turn
        return { released: sqlWaits(ctx.db).resolve(event.payload.blockId, ANSWERED, NO_WAKE) };
      }
      return { released: engine.release(event.payload.blockId) };
    },
  },
  "engine.gate_resume": {
    on: ["gate.approved", "gate.denied", "gate.expired"],
    run: async (ctx: EngineCtx, event: GateEvent): Promise<{ skipped?: string; queued?: number | null }> => {
      // an outside agent asked its person (docs/ask-the-person.md): no turn here waits on it, and its answer is the outside agent's to take (modules/mcp). An agent in a chat may ask its person too, and that turn does wait
      if (event.payload.askedBy !== undefined && !turnWaits(ctx, event.payload.taskId)) return { skipped: "outside_ask" };
      let engine;
      try {
        engine = boundEngine(ctx);
      } catch {
        return { skipped: "engine_not_running" };
      }
      const approved = event.name === "gate.approved";
      // a turn whose own AI key use was held for approval (engine.key_held): approved, the Gate's answer is kept for it and it runs again; turned down or let lapse, it stays as it failed
      if (engine.parkedOn(event.payload.taskId)) {
        if (approved) {
          try {
            const got = (await ctx.call("gate.result.take", { holdId: event.payload.holdId })) as { found?: boolean; result?: unknown };
            if (got.found === true) engineHost()?.session?.approveUse?.(event.payload.taskId, got.result);
          } catch (e) {
            ctx.log.warn("the approved key use could not be read back, so the turn asks again", {
              holdId: event.payload.holdId,
              error: e instanceof Error ? e.message : String(e),
            });
          }
        }
        noteParked(event.payload.taskId); // engine.hold_answered hears the same approval and must not wake the agent a second time
        return { queued: engine.resume(event.payload.taskId, { approved }) };
      }
      // only a turn that parked on this hold (an API engine's) is resumed here; a CLI engine's held call over MCP ended its turn, and engine.hold_answered wakes it with the answer (held-notes.ts)
      if (!turnWaits(ctx, event.payload.taskId)) return { skipped: "no_parked_turn" };
      let result: { ok: boolean; content: unknown } | undefined;
      if (approved) {
        try {
          const got = (await ctx.call("gate.result.take", { holdId: event.payload.holdId })) as {
            found?: boolean;
            result?: unknown;
          };
          if (got.found === true) result = { ok: true, content: { data: got.result } };
        } catch (e) {
          ctx.log.warn("the hold's answer could not be read, so the turn is told only that it was approved", {
            holdId: event.payload.holdId,
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }
      // a turned-down call tells the agent why when the person said: the reason is what they typed on Deny
      const note =
        event.name === "gate.denied" && typeof event.payload.note === "string" ? event.payload.note.trim() : "";
      // a hold passed on to someone else is no answer yet
      if (event.name === "gate.denied" && (event.payload as { outcome?: string }).outcome !== "escalated")
        result = { ok: false, content: { code: "denied", message: `A person did not approve this${note ? `: ${inQuotes(note, REASON)}` : ""}. ${NOT_AGAIN}` } };
      // the held call was a step of a script: the answer goes into the saved script, and the agent is told how to go on
      // a hold moved on to someone else may still get a yes, so the script keeps waiting
      const goOn = (event.payload as { outcome?: string }).outcome === "escalated" ? undefined : noteScriptAnswer(event.payload.taskId, approved, (result?.content as { data?: unknown } | undefined)?.data, note || undefined);
      if (goOn) {
        const content = (result?.content ?? (approved ? {} : { code: "denied", message: "A person did not approve this." })) as object;
        result = { ok: result?.ok ?? approved, content: { ...content, next: goOn } };
      }
      // a server that restarted while the turn was parked has not opened its thread again: the wait row says whose it is
      await openFor(ctx, event.payload.taskId).catch((e: unknown) =>
        ctx.log.warn("a parked turn's thread could not be opened", {
          taskId: event.payload.taskId,
          error: e instanceof Error ? e.message : String(e),
        }),
      );
      return { queued: engine.resume(event.payload.taskId, { approved, ...(result ? { result } : {}) }) };
    },
  },
};
