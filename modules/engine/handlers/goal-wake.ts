// Waking the lead agent of a goal (modules/goals). The goals module decides when (check-in, a task done, the number moved, an answer, the end) and emits goal.woken; this turns it into a turn of
// the lead agent in the goal's chat, for the goal's owner: their account, their access, and the placement their chats get (placeTurn picks the computer). The goal brief rides in the turn's context
// (context.ts, section "goal").
//   once     goals.wake_claim answers yes to exactly one reader of a wake-up and attempt, so a wake read twice, or by two hosts, runs one turn.
//   busy     a lead already working in the goal chat gets the wake-up in line: it runs as a turn of its own when the lead is free. Answered before that, or the goal paused, ended or got another lead, it leaves the line; a goal that goes on asks again.
//   whose    goalWakeOf names the wake-up an agent had last begun, so the end of a turn and a report count only for the wake-up they belong to.
//   resumed  goal.resumed wakes the agents holding the goal's open tasks again, through the baton, now that goals.go says yes.
import type { TurnEngine } from "../../../agent/src/turn-engine/engine.ts";
import type { EngineCtx } from "../projections.ts";
import { onTaskEvent, openThread } from "./task-baton.ts";
import type { BatonHost } from "./task-baton.ts";
import { keptWord } from "../word.ts";
import { aboutWake, leaveLine, neverBegan } from "./goal-line.ts";

type Obj = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** The states of a goal in which its lead is woken for the work. */
const GOES: ReadonlySet<string> = new Set(["planning", "active", "waiting", "stuck"]);
export interface GoalEvent {
  name: string;
  id?: string;
  payload: Obj;
}

export async function onGoalEvent(
  ctx: Pick<EngineCtx, "db">,
  host: BatonHost,
  engine: TurnEngine | null,
  event: GoalEvent,
): Promise<string[]> {
  if (!engine) return [];
  const p = event.payload;
  const goalId = str(p["goalId"]);
  if (event.name === "goal.resumed") {
    const woken: string[] = [];
    let failed: unknown;
    for (const taskId of Array.isArray(p["taskIds"])
      ? (p["taskIds"] as unknown[]).map(str).filter((x) => x !== "")
      : []) {
      try {
        woken.push(...(await onTaskEvent(ctx, host, engine, { name: "task.ready", payload: { taskId } })));
      } catch (e) {
        failed ??= e; // the goal's other tasks still go on; the event is delivered again for this one
      }
    }
    if (failed !== undefined) throw failed;
    return woken;
  }
  if (event.name === "goal.reported" || event.name === "goal.status_changed" || event.name === "goal.updated") {
    const wakeId = str(p["wakeId"]);
    const threadId = str(p["threadId"]);
    if (event.name === "goal.reported") {
      if (wakeId !== "") leaveLine(ctx.db, threadId, wakeId);
      return [];
    }
    const newLead = Array.isArray(p["fields"]) && p["fields"].includes("lead");
    if (event.name === "goal.updated" ? !newLead : GOES.has(str(p["to"]))) return [];
    leaveLine(ctx.db, threadId);
    // the goal counts them as taken: told that they never began, it asks again when it goes on, also when it went on before this was read. A stop in between is healed by reading the event again
    for (const w of neverBegan(ctx.db, threadId)) await host.call("goals.wake_claim", { goalId, ...w, back: true });
    return [];
  }
  if (event.name !== "goal.woken") return [];
  const claim = (await host
    .call("goals.wake_claim", { goalId, wakeId: str(p["wakeId"]), attempt: Number(p["attempt"] ?? 1) })
    .catch((e: unknown) => {
      host.log?.("a goal wake-up could not be claimed", { goalId, error: e instanceof Error ? e.message : String(e) });
      return null;
    })) as { claimed?: boolean; threadId?: string; leadAgentId?: string; owner?: string } | null;
  if (claim?.claimed !== true || !claim.threadId || !claim.leadAgentId || !claim.owner) return [];
  const { threadId, leadAgentId: agentId, owner } = claim as { threadId: string; leadAgentId: string; owner: string };
  // the goal's owner must still be able to give its lead agent work (an agent handed to someone else, or a share taken back, stops it): not found or no is not a wake (review 12 Nov, should-fix)
  const usable = (await host.call("agents.outside.usable", { agentId }, owner).catch(() => null)) as {
    usable?: boolean;
  } | null;
  if (usable?.usable !== true) {
    host.log?.("a goal's lead agent is no longer the owner's to give work, so it was not woken", { goalId, agentId });
    return [];
  }
  if (!(await openThread(ctx.db as never, host, engine, threadId, agentId, owner, owner))) return [];
  // an earlier try of the same wake-up that never got its turn is replaced by this one
  leaveLine(ctx.db, threadId, str(p["wakeId"]));
  // a goal asks its agent again by its own clock, so this wake does not wait for a full AI plan as well. Each try is a new thing: the goal spaces its tries and ends them by telling the owner, and the brake on repeats must not hold them a second time
  engine.wake(threadId, agentId, { about: aboutWake(str(p["wakeId"]), Number(p["attempt"] ?? 1)), ownClock: true, from: owner, word: keptWord(ctx.db, goalId) });
  return [agentId];
}

export type { Obj as GoalPayload };
