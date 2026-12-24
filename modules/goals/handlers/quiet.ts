// A goal's quiet hours are for people, never for its agents: the work goes on, and what it asks of a person at night waits for the morning without a sound.
import { afterQuiet, ensure, getGoal, goalOfTask, goalOfThread, canSee } from "../projections.ts";
import type { Goal, GoalsCtx } from "../projections.ts";
import { tryCall } from "./life.ts";
import { asPerson } from "../host.ts";
import { isHostOwnService } from "../../../lib/trust.ts";

/** Someone who did something in the goal this recently is awake and working in it: they are answered at once. */
const AWAKE_MS = 10 * 60_000;

async function awake(ctx: GoalsCtx, g: Goal, person: string, threadId: string | undefined): Promise<boolean> {
  const since = ctx.now() - AWAKE_MS;
  if (ctx.db.all("SELECT 1 FROM goals_activity WHERE goal_id = ? AND by = ? AND at > ? LIMIT 1", g.id, person, since).length > 0) return true;
  // the server itself may open nobody's chat, so it looks as the person the notice is for
  const as = isHostOwnService(ctx.principal) ? asPerson(ctx, person) : ctx;
  for (const id of new Set([threadId, g.threadId])) {
    if (!id) continue;
    const r = await tryCall<{ messages?: Array<{ author?: { id?: string }; createdAt?: number }> }>(as, "chat.messages.list", { threadId: id, limit: 50 });
    if (r?.messages?.some((m) => m.author?.id === person && (m.createdAt ?? 0) > since)) return true;
  }
  return false;
}

/** When the goal's quiet hours end, while they hold a notice back from this person; undefined when they may be told now. */
export async function quietFor(ctx: GoalsCtx, g: Goal, person: string, threadId?: string): Promise<number | undefined> {
  const until = afterQuiet(ctx.now(), g);
  return until > ctx.now() && !(await awake(ctx, g, person, threadId)) ? until : undefined;
}

interface AskTask {
  parentTaskId?: string;
  source?: { kind?: string; id?: string };
  workingNotes?: Record<string, string>;
}
/** The goal a task or a chat belongs to. A question from a goal's chat and an approval asked for in it are told before the goal has them on its list, so the task itself says which chat it came from. */
async function goalBehind(ctx: GoalsCtx, input: { taskId?: string; threadId?: string }): Promise<{ g: Goal | undefined; threadId: string | undefined }> {
  let threadId = input.threadId;
  let id = input.taskId ? goalOfTask(ctx.db, input.taskId)?.goalId : undefined;
  if (input.taskId && !id) {
    const t = (await tryCall<{ task?: AskTask }>(ctx, "tasks.get", { taskId: input.taskId }))?.task;
    threadId = t?.workingNotes?.["gate.asked_in"] ?? (t?.source?.kind === "chat" ? t.source.id : undefined);
    id = t?.workingNotes?.["goal.id"] ?? (t?.parentTaskId ? goalOfTask(ctx.db, t.parentTaskId)?.goalId : undefined);
  }
  id ??= threadId ? goalOfThread(ctx.db, threadId) : undefined;
  return { g: id ? getGoal(ctx.db, id) : undefined, threadId };
}

/** Until when a notice about this task or chat waits, because its goal is in its quiet hours. Whoever may not see the goal is told nothing. */
export async function quietUntil(ctx: GoalsCtx, input: { personId: string; taskId?: string; threadId?: string }): Promise<{ until?: number }> {
  ensure(ctx.db);
  const { g, threadId } = await goalBehind(ctx, input);
  if (!g || !canSee(ctx, g)) return {};
  const until = await quietFor(ctx, g, input.personId, threadId);
  return until === undefined ? {} : { until };
}
