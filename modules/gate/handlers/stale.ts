// A held act nobody answered does not wait for ever (owner, 4 Nov 2026: "Two stale approvals from earlier runs"). It expires as "Not sent": after 7 days, or when the chat it was asked in or its task has closed. The hold
// is dropped (the call is never sent), its task closes, and the agent that asked is told through the same denial every other turned-down act gives (gate.denied, which wakes a parked turn). Nothing else is touched.
// The job runs at start and every hour, so approvals left from earlier releases are cleared the first time it runs.
import type { GateCtx, Hold } from "../projections.ts";
import { holdsWhere } from "../projections.ts";
import { dropHold } from "./approve.ts";
import { waitsWhileAway } from "./away.ts";

export const STALE_MS = 7 * 24 * 3_600_000;
export const NOTE_STALE = "Not sent, it waited 7 days";
export const NOTE_CHAT = "Not sent, the chat it was asked in was closed";
export const NOTE_TASK = "Not sent, its task was closed";

async function closedWhy(ctx: GateCtx, h: Hold): Promise<string | null> {
  if (h.threadId && ctx.call) {
    try {
      // the chat's own answer about itself: a private chat the system may not read still says whether it exists and is closed
      const s = (await ctx.call("threads.open_state", { threadId: h.threadId })) as {
        exists?: boolean;
        closed?: boolean;
      };
      if (s.exists === false || s.closed === true) return NOTE_CHAT;
    } catch {
      // any failure to ask leaves the hold as it was: only a chat that says it is gone or closed ends its asks
    }
  }
  if (h.taskId && ctx.call) {
    try {
      const t = ((await ctx.call("tasks.get", { taskId: h.taskId })) as { task?: { state?: string } }).task;
      if (t?.state === "done" || t?.state === "canceled") return NOTE_TASK;
    } catch {
      /* the task cannot be read: the hold stays */
    }
  }
  // the 7 days are counted from when its clock last started, and not at all while it is put away
  const since = Math.max(h.createdAt, h.expiresAt - h.rule.afterHours * 3_600_000);
  if (ctx.now() - since >= STALE_MS && !(await waitsWhileAway(ctx, h))) return NOTE_STALE;
  return null;
}

export async function expireStaleHolds(ctx: GateCtx): Promise<{ dropped: number }> {
  let dropped = 0;
  for (const h of holdsWhere(ctx.db, "state = 'held'")) {
    if (h.sendingAt !== undefined) continue; // being sent right now
    const why = await closedWhy(ctx, h);
    if (why === null) continue;
    await dropHold(ctx, h, why);
    dropped += 1;
  }
  return { dropped };
}

/** The card of one held call was withdrawn: the call is dropped. One already answered, or being sent, is left alone. */
export async function dropHoldOfTask(ctx: GateCtx, taskId: string, note?: string): Promise<string[]> {
  const gone: string[] = [];
  for (const h of holdsWhere(ctx.db, "state = 'held'")) {
    if (h.taskId !== taskId || h.sendingAt !== undefined) continue;
    await dropHold(ctx, h, note ?? NOTE_TASK);
    gone.push(h.id);
  }
  return gone;
}
