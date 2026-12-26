// What the goals module reads from the event log: its tasks moving, turns in its chats (budget), turns parked on a person (waiting), mentions (folder access). Each is safe to read twice.
import {
  ENDED,
  LIVE,
  addTask,
  addThread,
  allGoals,
  dispatch,
  ensure,
  blockOf,
  putBlock,
  blocksWhere,
  getGoal,
  goalOfTask,
  goalOfThread,
  openWake,
  note,
  queueWake,
  rootOf,
  saveGoal,
  setStatus,
  threadsOf,
} from "../projections.ts";
import type { Goal, GoalsCtx, Who } from "../projections.ts";
import { weighBudget } from "./budget.ts";
import { together } from "../../../lib/together.ts";
import { raiseFromCard } from "./caps.ts";
import { accountArrival, kindReader } from "../../../lib/account-arrival.ts";
import { whoToken } from "../../../lib/words/time.ts";
import { AI_PAUSED, GOAL_BUDGET, GOAL_BUDGET_BUSY, failureClause, failureWhy } from "../../../lib/words/failure.ts";
import {
  BACKOFF_MS,
  BUSY_MS,
  noteOnce,
  MAX_TRIES,
  addWait,
  clearBlock,
  dropWait,
  hold,
  holdsAtOnce,
  resumeBlock,
  setTaskState,
  syncGrants,
  tick,
  tickFromTask,
  tryCall,
  unstick,
} from "./life.ts";

type Obj = Record<string, unknown>;
interface Ev {
  name: string;
  id?: string;
  payload: Obj;
}
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const REQUESTS = new Set(["approve", "answer", "unblock", "review"]);
const anyLive = (ctx: GoalsCtx): boolean => {
  ensure(ctx.db);
  return (
    ctx.db.all(
      "SELECT 1 AS x FROM goals_goal WHERE status IN ('planning', 'active', 'waiting', 'stuck', 'paused') LIMIT 1",
    ).length > 0
  );
};
interface TaskRow {
  id: string;
  kind: string;
  title: string;
  state: string;
  parentTaskId?: string;
  threadId?: string;
  key?: string;
  assigned?: Who;
  reviewer?: Who;
  approver?: Who;
  workingNotes?: Record<string, string>;
}

function finishGoal(ctx: GoalsCtx, g: Goal): void {
  dispatch(ctx, g);
  saveGoal(ctx, g);
}

/** A task of a goal, or a new one under its plan: keep its state, its thread, and what waits on whom. */
export async function onTask(ctx: GoalsCtx, ev: Ev): Promise<string[]> {
  const taskId = str(ev.payload["taskId"]);
  if (!taskId) return [];
  let known = goalOfTask(ctx.db, taskId);
  let task: TaskRow | undefined;
  const read = async (): Promise<TaskRow | undefined> =>
    (task ??= (await tryCall<{ task?: TaskRow }>(ctx, "tasks.get", { taskId }))?.task);
  // the root's children settled: all done, or one is blocked or asks
  if (ev.name === "task.children_settled") {
    const goalId = rootOf(ctx.db, taskId);
    const g = goalId ? getGoal(ctx.db, goalId) : undefined;
    if (!g || !LIVE.has(g.status)) return [];
    const reason = str(ev.payload["reason"]);
    queueWake(
      ctx,
      g,
      reason === "finished" ? "task_done" : reason === "blocked" ? "task_blocked" : "task_asked",
      reason === "finished" ? "Every task in the plan is done." : undefined,
      `settled:${taskId}:${reason}:${str(ev.payload["childId"])}`,
    );
    finishGoal(ctx, g);
    return [g.id];
  }
  if (!known) {
    if ((ev.name !== "task.created" && ev.name !== "task.updated") || !anyLive(ctx)) return [];
    const t = await read();
    if (!t?.parentTaskId) return [];
    const viaRoot = rootOf(ctx.db, t.parentTaskId);
    const viaPlan = goalOfTask(ctx.db, t.parentTaskId);
    const goalId = viaRoot ?? (viaPlan?.role === "plan" ? viaPlan.goalId : undefined);
    if (!goalId) return [];
    const g = getGoal(ctx.db, goalId);
    if (!g || ENDED.has(g.status)) return [];
    if (REQUESTS.has(t.kind)) {
      addTask(ctx.db, g.id, t.id, "ask");
      addWait(ctx, g, { id: t.id, kind: t.kind, title: t.title, ...(t.assigned ? { assigned: t.assigned } : {}) });
    } else if (viaRoot && t.kind === "work") {
      addTask(ctx.db, g.id, t.id, "plan");
      setTaskState(ctx, t.id, t.state, t.title, t.key);
      note(ctx, g.id, "plan", `Planned ${t.key ? `${t.key} ` : ""}${t.title}.`, t.id);
      if (g.status === "planning") setStatus(ctx, g, "active");
    } else return [];
    known = goalOfTask(ctx.db, t.id);
    finishGoal(ctx, g);
  }
  if (!known) return [];
  const g = getGoal(ctx.db, known.goalId);
  if (!g) return [];
  if (ev.name === "task.created" || ev.name === "task.updated") {
    const t = await read();
    if (t?.threadId && known.role === "plan" && addThread(ctx.db, g.id, t.threadId, "task")) await syncGrants(ctx, g);
    if (t && known.role === "plan") setTaskState(ctx, t.id, t.state, t.title, t.key);
    finishGoal(ctx, g);
    return [g.id];
  }
  const to =
    ev.name === "task.transitioned" ? str(ev.payload["to"]) : ev.name === "task.completed" ? "done" : "canceled";
  const closed = to === "done" || to === "canceled";
  if (known.role === "plan") {
    setTaskState(ctx, taskId, to);
    if (to === "done" && ev.name !== "task.transitioned") {
      const t = await read();
      note(ctx, g.id, "task", `${t?.key ? `${t.key} ` : ""}${t?.title ?? taskId} is done.`, taskId);
      await keepOutputs(ctx, g, taskId);
      await tickFromTask(ctx, g, taskId);
      if (LIVE.has(g.status)) queueWake(ctx, g, "task_done", `Done: ${t?.title ?? taskId}`, `task:${taskId}:done`);
    }
  } else if (!closed && known.role === "notice" && taskId !== g.budgetTaskId) {
    // the card the owner said No to is open again: it is the goal's budget card once more, so its Done does what it says
    if (g.pendingRaise?.no && g.pendingRaise.cardTaskId === taskId && !ENDED.has(g.status)) g.budgetTaskId = taskId;
    // an older card raises nothing any more: it closes again with the reason, instead of taking a Done that does nothing
    else if ((await read())?.workingNotes?.["goal.raise_to"] !== undefined)
      await tryCall(ctx, "tasks.withdraw", {
        taskId,
        note: "The goal has moved on since this was asked, so Done would change nothing. Change the budget on the goal's page.",
      });
  } else if (closed && (known.role === "ask" || known.role === "notice")) {
    // the goal's own budget card. Done: the budget rises to the amount on the card. Canceled by the owner: a No
    if (known.role === "notice" && taskId === g.budgetTaskId) {
      // only the owner's own press raises it (the tasks module refuses anyone else; this is the second lock): an agent, even acting for the owner, a service or another member raises nothing
      const by = (ev.payload["movedBy"] ?? {}) as { id?: unknown; kind?: unknown; actingFor?: unknown; approvedBy?: unknown };
      // the owner's own press, or a press the owner approved when the Gate held it (b10's hold on tasks.transition: an agent acting for the owner asked, the owner said yes)
      const owners = (by.kind === "person" && by.actingFor === undefined && by.id === g.owner) || by.approvedBy === g.owner;
      if (owners && to === "done") {
        await raiseFromCard(ctx, g, taskId);
      } else if (owners && g.pendingRaise?.cardTaskId === taskId) {
        // the owner said No: they are not asked again until the budget changes
        delete g.budgetTaskId;
        g.pendingRaise.no = true;
      } else {
        // the card was closed by someone else and did nothing: the next refusal makes a new one, unless the owner said No before
        delete g.budgetTaskId;
        if (!g.pendingRaise?.no) delete g.pendingRaise;
      }
    }
    const answered = dropWait(ctx, g, taskId, to === "done" ? "Answered" : "Withdrawn");
    if (known.role === "notice" && taskId === g.stuckTaskId && to === "done" && g.status === "stuck")
      await unstick(ctx, g, `${whoToken(g.owner)} answered the question.`);
    else if (known.role === "notice" && taskId === g.stuckTaskId && to === "canceled" && g.status === "stuck") {
      // the owner cannot do it: the goal stays stuck and its agent looks for another way. The same question does not come back; a new one from the agent does (caps.ts markStuck)
      const by = (ev.payload["movedBy"] ?? {}) as { id?: unknown; kind?: unknown; actingFor?: unknown };
      if (by.kind === "person" && by.actingFor === undefined && by.id === g.owner && LIVE.has(g.status)) {
        setTaskState(ctx, taskId, "canceled");
        const asked = (g.statusReason ?? "").replace(/[.\s]+$/, "");
        const made = queueWake(ctx, g, "answered", `The owner cannot do what you asked${asked ? ` (${asked})` : ""}. Find another way, or say what else would help.`, `ans:${taskId}`);
        if (made) note(ctx, g.id, "status", `${whoToken(g.owner)} cannot do this. ${whoToken(g.leadAgentId)} looks for another way.`);
      }
    }
    // the owner pressing Done on the "check-ins paused" item says they did the thing: ask the held wake-up again now
    const block = blockOf(ctx.db, g.id);
    if (known.role === "notice" && to === "done" && block?.taskId === taskId) {
      // answered: if the check-in still cannot run, the owner is asked again instead of nobody hearing of it
      const unasked = { ...block };
      delete unasked.taskId;
      delete unasked.toldAt;
      // saved together: with the first alone, the news read again after a stop no longer knows the card, and the press is lost
      together(ctx, () => {
        putBlock(ctx.db, unasked);
        resumeBlock(ctx, g);
      });
    }
    else if ((answered || known.role === "notice") && LIVE.has(g.status) && to === "done")
      queueWake(ctx, g, "answered", undefined, `ans:${taskId}`);
  }
  finishGoal(ctx, g);
  return [g.id];
}

/** Every turn in a goal's chats that ran counts against its budget: a turn that failed did no work and costs nothing. */
export async function onTurn(ctx: GoalsCtx, ev: Ev): Promise<string[]> {
  const threadId = str(ev.payload["threadId"]);
  const goalId = threadId ? goalOfThread(ctx.db, threadId) : undefined;
  const g = goalId ? getGoal(ctx.db, goalId) : undefined;
  if (!g) return [];
  // one count per turn, however often the event is read: the money is saved with the mark that says it was counted. What follows from it is marked done at the end, so a stop in between goes on where it was
  const step = `turn:${str(ev.payload["turnId"])}`;
  const isNew = together(ctx, () => {
    if (
      ctx.db.run("INSERT OR IGNORE INTO goals_step (goal_id, step_id, title, state, by, at) VALUES (?, ?, NULL, 'started', 'turn', ?)", g.id, step, ctx.now())
        .changes === 0
    )
      return false;
    if (ev.name === "turn.completed") {
      g.spentMicros += Math.max(0, Number(ev.payload["costMicros"] ?? 0));
      g.turns += 1;
      saveGoal(ctx, g);
    }
    return true;
  });
  if (!isNew && (ctx.db.all("SELECT 1 AS x FROM goals_step WHERE goal_id = ? AND step_id = ? AND state = 'started'", g.id, step) as unknown[]).length === 0) return [];
  if (ev.name === "turn.completed") await weighBudget(ctx, g);
  // the lead's turn ended and the wake-up it was on got no check-in: a passing trouble is tried again, a cause only the person can fix waits and says so, never silent
  if (str(ev.payload["agentId"]) === g.leadAgentId && (LIVE.has(g.status) || ENDED.has(g.status))) {
    const at = ev.payload["resetsAt"];
    await unanswered(
      ctx,
      g,
      ev.name === "turn.failed" ? str(ev.payload["code"]) : undefined,
      typeof at === "number" && Number.isFinite(at) ? at : undefined,
    );
  }
  if (str(ev.payload["agentId"]) === g.leadAgentId && g.status === "paused") await cutOff(ctx, g, ev.name === "turn.completed");
  together(ctx, () => {
    finishGoal(ctx, g);
    ctx.db.run("UPDATE goals_step SET state = 'done' WHERE goal_id = ? AND step_id = ?", g.id, step);
  });
  return [g.id];
}

/** Something that may have cleared what holds a goal's check-ins back (a turn of its lead ended well, a sign-in was saved): the held wake-up is asked again, once. */
export async function onCleared(ctx: GoalsCtx, ev: Ev): Promise<string[]> {
  // only an event that says an AI account arrived clears anything: a share turned off, a login edit or a token refresh does not (lib/account-arrival.ts reads an updated item's kind once)
  const arrival = ev.name === "turn.completed" ? null : await accountArrival(ev, kindReader(ctx.call));
  if (ev.name !== "turn.completed" && arrival === null) return [];
  ensure(ctx.db);
  const held = blocksWhere(ctx.db, "wake_id IN (SELECT id FROM goals_wake WHERE state = 'waiting')");
  const woken: string[] = [];
  for (const b of held) {
    const g = getGoal(ctx.db, b.goalId);
    if (!g || !LIVE.has(g.status)) continue;
    if (ev.name === "turn.completed") {
      if (str(ev.payload["agentId"]) !== g.leadAgentId) continue;
      // the lead answered and gave no check-in: that is what holds this one, so another good answer clears nothing. Its own answer would ask it again without end, and each ask costs money
      if (b.code === "") continue;
      // an answer in another chat says nothing about this goal's budget
      if (b.code === GOAL_BUDGET && goalOfThread(ctx.db, str(ev.payload["threadId"])) !== g.id) continue;
    } else if (b.code === GOAL_BUDGET || b.code === AI_PAUSED || b.code === "engine.vault_locked" || b.cause === "limit" || b.cause === "transient") continue; // a saved sign-in does not unlock a Vault or lift a limit
    if (resumeBlock(ctx, g)) {
      note(ctx, g.id, "wake", `${whoToken(g.leadAgentId)} is asked to check in again: the cause may be gone.`);
      saveGoal(ctx, g);
      dispatch(ctx, g);
      woken.push(g.id);
    }
  }
  // an AI account was saved while a check-in waited out its backoff after a passing trouble (the server stopped, no account yet): ask now, once. The wake keeps its attempt count, so a check-in that fails
  // again goes back to the longer wait and is never asked in a tight loop; only another saved account pulls it forward again.
  if (arrival) {
    const now = ctx.now();
    for (const r of ctx.db.all(
      "SELECT goal_id FROM goals_wake WHERE state = 'pending' AND due_at > ? AND attempt < ? AND (',' || reason || ',') LIKE '%,retry,%'",
      now,
      MAX_TRIES,
    ) as { goal_id: string }[]) {
      const g = getGoal(ctx.db, r.goal_id);
      if (!g || !LIVE.has(g.status) || woken.includes(g.id)) continue;
      ctx.db.run(
        "UPDATE goals_wake SET due_at = ? WHERE goal_id = ? AND state = 'pending' AND (',' || reason || ',') LIKE '%,retry,%'",
        now,
        g.id,
      );
      note(
        ctx,
        g.id,
        "wake",
        `${whoToken(g.leadAgentId)} is asked to check in again: ${arrival === "account" ? "an AI account was connected" : "an AI sign-in or key was saved, so it tried again"}.`,
      );
      dispatch(ctx, g);
      woken.push(g.id);
    }
  }
  return woken;
}

/** A goal ended, but who ended it may not close its main task (an agent holds it, or it waits for a check): the server closes it, so an ended goal leaves nothing open behind. */
export async function onDone(ctx: GoalsCtx, ev: Ev): Promise<string[]> {
  const g = getGoal(ctx.db, str(ev.payload["goalId"]));
  if (!g?.rootTaskId || (g.status !== "done" && g.status !== "missed" && g.status !== "stopped")) return [];
  const taskId = g.rootTaskId;
  const root = (await tryCall<{ task?: TaskRow }>(ctx, "tasks.get", { taskId }))?.task;
  if (!root || root.state === "done" || root.state === "canceled") return [];
  // a finished goal waits for nobody's check any more, and a task that still has one ahead of it can not be done
  const ahead = g.status !== "done" ? [] : root.state === "in_review" ? (["approver"] as const) : root.state === "awaiting_approval" ? [] : (["reviewer", "approver"] as const);
  for (const slot of ahead) if (root[slot]) await tryCall(ctx, "tasks.assign", { taskId, slot, to: null });
  await tryCall(ctx, "tasks.transition", { taskId, to: g.status === "done" ? "done" : "canceled", note: (g.summary || "The goal ended.").slice(0, 300) });
  return [g.id];
}

/** A goal's budget was changed, or the goal ended: every check-in in the same project that a budget stopped is asked again, once. */
export async function onBudget(ctx: GoalsCtx, ev: Ev): Promise<string[]> {
  const fields = ev.payload["fields"];
  if (ev.name === "goal.updated" && !(Array.isArray(fields) && fields.includes("budget"))) return [];
  ensure(ctx.db);
  const from = getGoal(ctx.db, str(ev.payload["goalId"]));
  if (!from) return [];
  const woken: string[] = [];
  for (const b of blocksWhere(ctx.db, "code = ? AND wake_id IN (SELECT id FROM goals_wake WHERE state = 'waiting')", GOAL_BUDGET)) {
    const g = getGoal(ctx.db, b.goalId);
    if (!g || !LIVE.has(g.status) || g.projectId !== from.projectId || !resumeBlock(ctx, g)) continue;
    note(ctx, g.id, "wake", `${whoToken(g.leadAgentId)} is asked to check in again: the budget was changed.`);
    finishGoal(ctx, g);
    woken.push(g.id);
  }
  return woken;
}

/** The pause of all AI was lifted: every check-in it stopped, in any project, is asked again, once. */
export async function onAiResumed(ctx: GoalsCtx): Promise<string[]> {
  ensure(ctx.db);
  const woken: string[] = [];
  for (const b of blocksWhere(ctx.db, "code = ? AND wake_id IN (SELECT id FROM goals_wake WHERE state = 'waiting')", AI_PAUSED)) {
    const g = getGoal(ctx.db, b.goalId);
    if (!g || !LIVE.has(g.status) || !resumeBlock(ctx, g)) continue;
    note(ctx, g.id, "wake", `${whoToken(g.leadAgentId)} is asked to check in again: AI was resumed in this Space.`);
    finishGoal(ctx, g);
    woken.push(g.id);
  }
  return woken;
}

/** A turn in a goal's chat parked on a person (a held send, a question): the goal waits on them, and says on whom. */
export async function onWaiting(ctx: GoalsCtx, ev: Ev): Promise<string[]> {
  const threadId = str(ev.payload["threadId"]),
    taskId = str(ev.payload["taskId"]);
  const goalId = threadId && taskId ? goalOfThread(ctx.db, threadId) : undefined;
  const g = goalId ? getGoal(ctx.db, goalId) : undefined;
  if (!g || !LIVE.has(g.status)) return [];
  const t = (await tryCall<{ task?: TaskRow }>(ctx, "tasks.get", { taskId }))?.task;
  if (!t || t.state === "done" || t.state === "canceled") return [];
  addTask(ctx.db, g.id, t.id, "ask");
  addWait(ctx, g, { id: t.id, kind: t.kind, title: t.title, ...(t.assigned ? { assigned: t.assigned } : {}) });
  finishGoal(ctx, g);
  return [g.id];
}

/** A goal's chat was deleted for good: the goal lets go of it, and gets a new one when it goes on (ensureThread). */
export async function onChatErased(ctx: GoalsCtx, ev: Ev): Promise<string[]> {
  const threadId = str(ev.payload["threadId"]);
  const goalId = threadId ? goalOfThread(ctx.db, threadId) : undefined;
  const g = goalId ? getGoal(ctx.db, goalId) : undefined;
  if (!g) return [];
  together(ctx, () => {
    if (g.threadId === threadId) {
      delete g.threadId;
      note(ctx, g.id, "chat_erased", "The chat of this goal was deleted for good.", threadId);
      saveGoal(ctx, g);
    }
    ctx.db.run("DELETE FROM goals_thread WHERE thread_id = ?", threadId);
  });
  return [g.id];
}

/** A person mentioned in a goal's chat may read its folder. */
export async function onMention(ctx: GoalsCtx, ev: Ev): Promise<string[]> {
  const threadId = str(ev.payload["threadId"]),
    personId = str(ev.payload["personId"]);
  const goalId = threadId ? goalOfThread(ctx.db, threadId) : undefined;
  const g = goalId ? getGoal(ctx.db, goalId) : undefined;
  if (!g?.folderId || !personId.startsWith("usr_") || personId === g.owner || g.helpers.some((h) => h.id === personId))
    return [];
  await tryCall(ctx, "access.share", {
    resource: { type: "folder", id: g.folderId },
    subject: { kind: "person", id: personId },
    level: "view",
    source: `goal:${g.id}:mention`,
    idempotencyKey: `goal-mention:${g.id}:${personId}:${globalThis.crypto.randomUUID()}`,
  });
  note(
    ctx,
    g.id,
    "access",
    `${whoToken(personId)} can now open the goal's folder. They were mentioned in the goal chat.`,
    personId,
  );
  saveGoal(ctx, g);
  return [g.id];
}

/** The clock: every live or paused goal, and ended goals with a last wake-up to send. */
export async function sweep(ctx: GoalsCtx): Promise<string[]> {
  ensure(ctx.db);
  const ids = allGoals(
    ctx.db,
    "status IN ('planning', 'active', 'waiting', 'stuck', 'paused') OR id IN (SELECT goal_id FROM goals_wake WHERE state = 'pending')",
  ).map((g) => g.id);
  for (const id of ids) {
    try {
      await tick(ctx, id);
    } catch (e) {
      note(
        ctx,
        id,
        "error",
        "The check-in did not run: something went wrong that Vyre could not read. It tries again at the next one.",
        undefined,
        { error: e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200) },
      );
    }
  }
  return ids;
}
export const goalThreads = threadsOf;

/** A finished task's outputs land in the goal's folder, a copy each, once. The task keeps its own. */
export async function keepOutputs(ctx: GoalsCtx, g: Goal, taskId: string): Promise<number> {
  if (!g.folderId) return 0;
  const t = (await tryCall<{ task?: { fileIds?: string[]; title?: string } }>(ctx, "tasks.get", { taskId }))?.task;
  let n = 0;
  for (const fileId of (t?.fileIds ?? []).slice(0, 20)) {
    if (
      await tryCall(ctx, "files.copy", { fileId, toFolderId: g.folderId, idempotencyKey: `goal-out:${g.id}:${fileId}` })
    )
      n++;
  }
  if (n > 0)
    note(
      ctx,
      g.id,
      "files",
      `Kept ${n} file${n === 1 ? "" : "s"} from "${t?.title ?? taskId}" in the goal's folder.`,
      taskId,
    );
  return n;
}

/** The goal was paused while the lead was on a wake-up (its own turn used up the budget, or a person paused it). The wake-up is over and is kept, with its reasons, for when the goal goes on: left open it would hold back the one the resume sends. A turn that ran also shows that what held the check-ins before is gone. */
async function cutOff(ctx: GoalsCtx, g: Goal, ran: boolean): Promise<void> {
  const w = openWake(ctx.db, g.id);
  if (!w || w.state !== "claimed") return;
  if (ran) await clearBlock(ctx, g);
  together(ctx, () => {
    ctx.db.run("UPDATE goals_wake SET state = 'dropped' WHERE id = ?", w.id);
    queueWake(ctx, g, w.reason, w.detail, `cutoff:${w.id}:${w.attempt}`);
  });
}

/** A wake-up the lead took and ended its turn on without a check-in. */
async function unanswered(
  ctx: GoalsCtx,
  g: Goal,
  code: string | undefined,
  resetsAt: number | undefined,
): Promise<void> {
  const w = openWake(ctx.db, g.id);
  if (!w || w.state !== "claimed") return;
  // running work holds the budget for a moment: asked again within a minute, however often. It is no trouble, so it is never held for a person, and the goal's page says it once
  if (code === GOAL_BUDGET_BUSY) {
    ctx.db.run("UPDATE goals_wake SET state = 'pending', due_at = ? WHERE id = ?", ctx.now() + BUSY_MS, w.id);
    noteOnce(ctx, g.id, "wake", `${whoToken(g.leadAgentId)} waits for its turn: ${failureClause(code)}.`);
    return;
  }
  const why = failureWhy(code);
  // a goal that has ended holds nothing back and asks nothing of its owner: its last wake-up (the retrospective) that cannot run is said in the activity and let go
  if (ENDED.has(g.status) && (holdsAtOnce(why) || blockOf(ctx.db, g.id) || w.attempt >= MAX_TRIES)) {
    ctx.db.run("UPDATE goals_wake SET state = 'dropped' WHERE id = ?", w.id);
    note(
      ctx,
      g.id,
      "wake",
      `${whoToken(g.leadAgentId)} could not write the retrospective: ${failureClause(code)}.`,
      w.id,
      { code: code ?? null, wakeId: w.id, attempt: w.attempt },
    );
    return;
  }
  // a cause only the person can fix, a usage limit, or a trouble that came back after its retries waits (the owner is told once); a passing trouble is tried again with a longer wait each time
  if (holdsAtOnce(why) || blockOf(ctx.db, g.id) || w.attempt >= MAX_TRIES) {
    await hold(ctx, g, w, code ?? "", resetsAt);
    return;
  }
  const wait = BACKOFF_MS[Math.min(w.attempt, BACKOFF_MS.length) - 1] ?? BACKOFF_MS[BACKOFF_MS.length - 1]!;
  ctx.db.run(
    "UPDATE goals_wake SET state = 'pending', reason = CASE WHEN (',' || reason || ',') LIKE '%,retry,%' THEN reason ELSE reason || ',retry' END, due_at = ? WHERE id = ?",
    ctx.now() + wait,
    w.id,
  );
  const mins = Math.max(1, Math.round(wait / 60_000));
  // a failed turn says why in plain words; the code stays in the row's data for an admin and is never part of a sentence
  note(
    ctx,
    g.id,
    "wake",
    `${whoToken(g.leadAgentId)} could not check in: ${failureClause(code)}. Trying again in ${mins} minute${mins === 1 ? "" : "s"}.`,
    w.id,
    { code: code ?? null, wakeId: w.id, attempt: w.attempt },
  );
}
