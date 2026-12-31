// The life of a goal, shared by the capabilities, the consumers and the clock: its chat, root task, folder and grants; reading the source; check-ins; stuck; budget; the end.
// Everything that touches another module goes through ctx.call and is best effort where the goal can carry on without it: the activity says what could not be done, and the clock tries again.
import { countMoney, tendBudget, weighBudget } from "./budget.ts";
import { closeRetired } from "./cards.ts";
import { quietFor } from "./quiet.ts";
import { asOwner } from "../host.ts";
import { cutHidden } from "../../../lib/visible-text.ts";
import {
  spentOf,
  DAY,
  ENDED,
  HOUR,
  LIVE,
  MINUTE,
  POLL_MS,
  addReading,
  addTask,
  addThread,
  afterQuiet,
  allGoals,
  better,
  blockOf,
  checkinsRan,
  clean,
  dispatch,
  dropBlock,
  emit,
  ensure,
  getGoal,
  goalOfTask,
  heldWake,
  label,
  note,
  money,
  nextCheckin,
  progressOf,
  putBlock,
  queueWake,
  UNANSWERED_MS,
  reached,
  saveGoal,
  setStatus,
  signalOf,
  threadsOf,
  when,
  said,
  wakeById,
  andList,
  isOwner,
  raise,
} from "../projections.ts";
import type { Block, Ended, Goal, GoalsCtx, Wake, Who } from "../projections.ts";
import { agreeNumber, readSource, sendsOut, sourceWords } from "../sources.ts";
import { atToken, whoToken } from "../../../lib/words/time.ts";
import { AI_PAUSED, GOAL_BUDGET, failureWhy, lower } from "../../../lib/words/failure.ts";
import type { Why } from "../../../lib/words/failure.ts";
import { together } from "../../../lib/together.ts";
import { saveCriteria, tokenOf } from "./criteria-store.ts";

type Obj = Record<string, unknown>;
const why = (e: unknown): string => {
  const o = e as { message?: unknown; body?: { error?: { message?: unknown } } };
  const m = o?.body?.error?.message ?? o?.message;
  return typeof m === "string" && m !== "" ? m.slice(0, 200) : "it did not answer";
};
export async function tryCall<T = Obj>(ctx: GoalsCtx, cap: string, input: unknown): Promise<T | undefined> {
  if (!ctx.call) return undefined;
  try {
    return (await ctx.call(cap, input)) as T;
  } catch {
    return undefined;
  }
}
async function must<T = Obj>(ctx: GoalsCtx, cap: string, input: unknown, opts?: { madeFrom?: readonly string[] }): Promise<T> {
  if (!ctx.call) throw new Error(`${cap} cannot be reached from here`);
  return (await ctx.call(cap, input, opts)) as T;
}

// ---- the plan's tasks, kept here so a list of goals needs no call per goal ----

export function setTaskState(ctx: GoalsCtx, taskId: string, state: string, title?: string, key?: string): void {
  ensure(ctx.db);
  ctx.db.run(
    "UPDATE goals_task SET state = ?, title = COALESCE(?, title), key = COALESCE(?, key) WHERE task_id = ?",
    state,
    title ?? null,
    key ?? null,
    taskId,
  );
}
export function taskCounts(ctx: Pick<GoalsCtx, "db">, goalId: string): { done: number; total: number } {
  ensure(ctx.db);
  const rows = ctx.db.all("SELECT state FROM goals_task WHERE goal_id = ? AND role = 'plan'", goalId) as Array<{
    state: string | null;
  }>;
  const live = rows.filter((r) => r.state !== "canceled");
  return { done: live.filter((r) => r.state === "done").length, total: live.length };
}
/** A piece that is still to do: criteria are written before the work, so they are the planner's only until it starts. */
export const NOT_STARTED: ReadonlySet<string> = new Set(["todo", "backlog"]);

export function planTasks(
  ctx: Pick<GoalsCtx, "db">,
  goalId: string,
): Array<{ taskId: string; state: string; title: string; key?: string }> {
  ensure(ctx.db);
  return (
    ctx.db.all(
      "SELECT task_id, state, title, key FROM goals_task WHERE goal_id = ? AND role = 'plan' ORDER BY rowid",
      goalId,
    ) as Obj[]
  ).map(
    (r) =>
      clean({
        taskId: String(r["task_id"]),
        state: String(r["state"] ?? "todo"),
        title: String(r["title"] ?? ""),
        key: typeof r["key"] === "string" ? r["key"] : undefined,
      }) as { taskId: string; state: string; title: string; key?: string },
  );
}
export function waits(
  ctx: Pick<GoalsCtx, "db">,
  goalId: string,
): Array<{ taskId: string; kind: string; title: string; assigned?: Who; since: number }> {
  ensure(ctx.db);
  return (ctx.db.all("SELECT * FROM goals_wait WHERE goal_id = ? ORDER BY since", goalId) as Obj[]).map(
    (r) =>
      clean({
        taskId: String(r["task_id"]),
        kind: String(r["kind"]),
        title: String(r["title"]),
        assigned: typeof r["assigned"] === "string" ? (JSON.parse(String(r["assigned"])) as Who) : undefined,
        since: Number(r["since"]),
      }) as { taskId: string; kind: string; title: string; assigned?: Who; since: number },
  );
}

// ---- lines in the goal chat ----

export async function post(ctx: GoalsCtx, g: Goal, body: string, key: string, data?: Obj): Promise<string | undefined> {
  if (!g.threadId) return undefined;
  const blocks = data
    ? [
        {
          type: "goal",
          v: 1,
          data: clean({
            goalId: g.id,
            threadId: g.threadId,
            title: g.title,
            line: g.finish.line,
            status: g.status,
            deadline: g.deadline,
            ...data,
          }),
        },
      ]
    : undefined;
  const r = await tryCall<{ message?: { messageId?: string } }>(
    ctx,
    "chat.post",
    clean({ threadId: g.threadId, body, blocks, idempotencyKey: `goal-post:${g.id}:${key}` }),
  );
  return r?.message?.messageId;
}
const unitOf = (g: Goal): string => (g.finish.unit ? ` ${g.finish.unit}` : "");
export function numberLine(g: Goal): string {
  const f = g.finish;
  if (f.kind === "number")
    return g.value === undefined
      ? `no number yet${g.readError ? ` (${g.readError})` : ""}`
      : `${g.value}${f.target ? ` of ${f.target}` : ""}${unitOf(g)}${f.target === 0 ? " left" : ""}`;
  if (f.kind === "checklist") {
    const items = f.items ?? [];
    return `${items.filter((i) => i.done).length} of ${items.length} done`;
  }
  return "done when the owner says so";
}

// ---- making what a goal needs: its chat, its root task, its folder ----

/** What happened to each helper when the goal chat was set up: the real result of each call, never a guess. */
export interface Seat {
  kind: "person" | "agent";
  id: string;
  inChat: boolean;
  error?: string;
}
/** Asks for the goal's chat. A key is spent once a try with it failed, or when the lead or the title changed since: then a key of this minute is used, or the goal would be refused for good. */
async function newChat(ctx: GoalsCtx, g: Goal, key: string): Promise<string | undefined> {
  if (!ctx.call) return undefined;
  const input = { kind: "chat", agentIds: [g.leadAgentId], scopeType: "goal", scopeId: g.id, title: g.title };
  const start = async (idempotencyKey: string) => (await must<{ thread?: { threadId?: string } }>(ctx, "chat.start", { ...input, idempotencyKey })).thread?.threadId;
  try {
    return await start(key).catch((e: unknown) => {
      if (!nameSpent(e)) throw e;
      return start(`${key}:again:${Math.floor(ctx.now() / MINUTE)}`);
    });
  } catch (e) {
    noteOnce(ctx, g.id, "error", `Vyre could not make the goal's chat, so its agent can not start yet. ${why(e)}`);
    return undefined;
  }
}
export async function ensureThread(by: GoalsCtx, g: Goal, seated?: Seat[]): Promise<string | undefined> {
  // a chat the server made in its own name would let nobody in, the owner neither
  const ctx = asOwner(by, g);
  if (!g.threadId) {
    // a new key after each chat that was deleted: the old key would answer with the chat that is gone
    const erased = ctx.db.all("SELECT 1 FROM goals_activity WHERE goal_id = ? AND kind = 'chat_erased'", g.id).length;
    const threadId = await newChat(ctx, g, `goal-thread:${g.id}${erased > 0 ? `:${erased}` : ""}`);
    if (!threadId) {
      if (seated)
        for (const h of g.helpers)
          seated.push({
            kind: h.kind as Seat["kind"],
            id: h.id,
            inChat: false,
            error: "The goal chat could not be made yet.",
          });
      return undefined;
    }
    g.threadId = threadId;
    addThread(ctx.db, g.id, g.threadId, "goal");
  }
  const got = await seat(ctx, g);
  if (seated) seated.push(...got);
  return g.threadId;
}
/** The owner and the helpers are in the goal chat: people as members, agents listening (they speak when mentioned). Each result is returned; a failure is written to the goal's activity. */
export async function seat(by: GoalsCtx, g: Goal): Promise<Seat[]> {
  const ctx = asOwner(by, g);
  const results: Seat[] = [];
  if (!g.threadId || !ctx.call) return results;
  const people = new Set([g.owner, ...g.helpers.filter((h) => h.kind === "person").map((h) => h.id)]);
  for (const p of people) {
    try {
      await ctx.call("threads.members.add", { threadId: g.threadId, personId: p });
      if (p !== g.owner) results.push({ kind: "person", id: p, inChat: true });
    } catch (e) {
      const error = why(e);
      note(ctx, g.id, "error", `Could not add ${whoToken(p)} to the goal chat.`, undefined, { error });
      if (p !== g.owner) results.push({ kind: "person", id: p, inChat: false, error });
    }
  }
  for (const h of g.helpers) {
    if (h.kind !== "agent" || h.id === g.leadAgentId) continue;
    try {
      await ctx.call("threads.add_agent", { threadId: g.threadId, agentId: h.id, mode: "listen" });
      results.push({ kind: "agent", id: h.id, inChat: true });
    } catch (e) {
      const error = why(e);
      note(ctx, g.id, "error", `Could not add ${whoToken(h.id)} to the goal chat.`, undefined, { error });
      results.push({ kind: "agent", id: h.id, inChat: false, error });
    }
  }
  return results;
}

/** Every task a goal makes is filed in the goal's project, so only people who may see the project find it. The server is in no project, so it reads the project as the goal's owner. No project to file it in means no task, and the goal's activity says so. */
export async function goalTask(
  ctx: GoalsCtx,
  g: Goal,
  input: Record<string, unknown>,
): Promise<{ task?: { id?: string } } | undefined> {
  let recordId: string | undefined;
  if (g.projectId) {
    recordId = (
      await tryCall<{ project?: { recordId?: string } }>(asOwner(ctx, g), "projects.get", { projectId: g.projectId })
    )?.project?.recordId;
    if (!recordId) {
      noteOnce(ctx, g.id, "error", `Vyre could not find the project to put this in, so it was not made: ${String(input["title"])}`);
      return undefined;
    }
  }
  const full = recordId ? { ...input, recordId } : input;
  if (!ctx.call) return undefined;
  try {
    return (await ctx.call("tasks.create", full)) as { task?: { id?: string } };
  } catch (e) {
    if (reasonOf(e) !== "may_have_taken_effect") return undefined;
    // Vyre stopped while this very task was being made, and its key is spent: find it, else make it now. Without this it would never be asked
    const mine = await tryCall<{ tasks?: Array<{ id: string; title?: string; state?: string; workingNotes?: Record<string, string> }> }>(asOwner(ctx, g), "tasks.list", {
      scope: "mine",
      kinds: [input["kind"]],
    });
    const made = mine?.tasks?.find((t) => t.title === input["title"] && t.workingNotes?.["goal.id"] === g.id && t.state !== "done" && t.state !== "canceled");
    return made ? { task: made } : tryCall(ctx, "tasks.create", { ...full, idempotencyKey: `${String(input["idempotencyKey"])}:again` });
  }
}
const reasonOf = (e: unknown): unknown => (e as { body?: { error?: { details?: { reason?: unknown } } } } | null)?.body?.error?.details?.reason;

export async function ensureRoot(ctx: GoalsCtx, g: Goal): Promise<string | undefined> {
  if (g.rootTaskId) return g.rootTaskId;
  const r = await goalTask(ctx, g, {
    kind: "work",
    title: g.title,
    summary: g.finish.line,
    assigned: { kind: "agent", id: g.leadAgentId },
    due: g.deadline,
    notes: {
      "goal.id": g.id,
      "goal.root": "1",
      "goal.title": g.title,
      "plan.parent": "1",
      "baton.owner": g.owner,
      brief: g.finish.line,
    },
    idempotencyKey: `goal-root:${g.id}`,
  });
  if (!r?.task?.id) {
    noteOnce(ctx, g.id, "error", "Vyre could not make the plan's task list yet. It tries again at the next check-in.");
    return undefined;
  }
  g.rootTaskId = r.task.id;
  addTask(ctx.db, g.id, r.task.id, "root");
  return g.rootTaskId;
}
/** The main task was closed when the goal ended. A goal that runs on needs it open, or nothing can be planned under it. When it cannot be opened now, the clock tries again. */
export async function openRoot(ctx: GoalsCtx, g: Goal): Promise<void> {
  if (!g.rootTaskId || !LIVE.has(g.status)) return;
  const taskId = g.rootTaskId;
  const state = (await tryCall<{ task?: { state?: string } }>(ctx, "tasks.get", { taskId }))?.task?.state;
  if (state === undefined) return;
  if ((state === "done" || state === "canceled") && !(await tryCall(ctx, "tasks.transition", { taskId, to: "todo", note: "The goal goes on." }))) return;
  setTaskState(ctx, taskId, "todo");
}
/** Closed by the goal itself, or never looked at. One a person closed is theirs, until the lead plans again. */
const rootMayBeShut = (ctx: GoalsCtx, taskId: string): boolean =>
  (ctx.db.all("SELECT state FROM goals_task WHERE task_id = ?", taskId)[0] as { state: string | null } | undefined)?.state !== "todo";

const MOST_SAME_TITLES = 1_000;
const SUBS = ["Plan", "Drafts", "Research", "Reports"] as const;
async function childFolder(ctx: GoalsCtx, parentId: string, name: string, key: string): Promise<string | undefined> {
  const listed = await tryCall<{ folders?: Array<{ folderId: string; name: string }> }>(ctx, "files.list", {
    folder: parentId,
    limit: 500,
  });
  const found = listed?.folders?.find((f) => f.name.toLowerCase() === name.toLowerCase());
  if (found) return found.folderId;
  const made = await tryCall<{ folder?: { folderId?: string } }>(ctx, "files.folder.create", {
    parentId,
    name,
    idempotencyKey: key,
  });
  return made?.folder?.folderId;
}
/** A trouble that is met again at every look is written down once a day, whatever else happened in between. */
export function noteOnce(ctx: GoalsCtx, goalId: string, kind: string, text: string): void {
  const said = ctx.db.all(
    "SELECT 1 AS x FROM goals_activity WHERE goal_id = ? AND text = ? AND at > ? LIMIT 1",
    goalId,
    text,
    ctx.now() - DAY,
  );
  if (said.length === 0) note(ctx, goalId, kind, text);
}
/** The name is there already, or nobody can say whether an earlier try with this key made it: the next number is free of both. */
const nameSpent = (e: unknown): boolean => {
  const o = e as { code?: unknown; details?: { reason?: unknown }; error?: { code?: unknown; details?: { reason?: unknown } } } | null;
  const { code, details } = o?.error ?? o ?? {};
  return code === "validation.duplicate" || details?.reason === "may_have_taken_effect" || details?.reason === "idempotency_conflict";
};
/** The title as Files takes it: no line breaks, nothing a person can not see, no slashes. */
const folderName = (title: string): string => {
  const name = cutHidden(title).replace(/\s+/g, " ").replace(/[/\\]/g, "-").trim().slice(0, 120).trim();
  return ["", ".", ".."].includes(name) ? "Goal" : name;
};
/** A new folder with the title as its name, and a number behind it when that name is there. Never one that was there: it is shared with everyone on the goal, so it would open what somebody else keeps in it. */
async function ownFolder(ctx: GoalsCtx, parentId: string, g: Goal, after?: string): Promise<string | undefined> {
  const title = folderName(g.title);
  const there = (await tryCall<{ folders?: Array<{ name: string }> }>(ctx, "files.list", { folder: parentId, limit: 500 }))?.folders ?? [];
  for (let n = 1; n <= MOST_SAME_TITLES; n++) {
    const name = n === 1 ? title : `${title} ${n}`;
    // Files tells capitals apart, a person does not. The same name exactly is left to Files: it may be this goal's own, made just before the server stopped
    if (there.some((f) => f.name !== name && f.name.toLowerCase() === name.toLowerCase())) continue;
    try {
      const idempotencyKey = `goal-folder:${g.id}${after ? `:after:${after}` : ""}${n === 1 ? "" : `:${n}`}`;
      return (await must<{ folder?: { folderId?: string } }>(ctx, "files.folder.create", { parentId, name, idempotencyKey }, { madeFrom: [g.id] })).folder?.folderId;
    } catch (e) {
      if (!nameSpent(e)) return undefined;
    }
  }
  return undefined;
}
/** The goal's folder: <Project>/Goals/<title>, or Goals/<title> under the owner's own files when it has no project. Subfolders are made only when first used. `after`: the folder it had before, when it gets another (shared-folder.ts). */
export async function ensureFolder(ctx: GoalsCtx, g: Goal, sub?: (typeof SUBS)[number], after?: string): Promise<string | undefined> {
  const as = asOwner(ctx, g);
  if (!g.folderId) {
    // a project that cannot be opened is never answered with somebody's own files: the server tries again as the owner
    const parent = g.projectId
      ? (await tryCall<{ project?: { folderId?: string } }>(as, "projects.get", { projectId: g.projectId }))?.project
          ?.folderId
      : (
          await tryCall<{ roots?: Array<{ key: string; folderId?: string }> }>(as, "files.tree", {})
        )?.roots?.find((r) => r.key === "personal")?.folderId;
    if (!parent) {
      noteOnce(
        ctx,
        g.id,
        "error",
        "Vyre could not make the goal's folder in Files yet. It tries again at the next check-in.",
      );
      return undefined;
    }
    const goals = await childFolder(as, parent, "Goals", `goal-folder-root:${parent}`);
    if (!goals) return undefined;
    const id = await ownFolder(as, goals, g, after);
    if (!id) return undefined;
    g.folderId = id;
    if (g.projectId) ctx.db.run("INSERT OR IGNORE INTO goals_root (folder_id, project_id) VALUES (?, ?)", goals, g.projectId);
    note(ctx, g.id, "folder", "Made the goal's folder in Files.", id);
    await shareFolder(ctx, g);
  }
  if (!sub) return g.folderId;
  return childFolder(as, g.folderId, sub, `goal-folder:${g.id}:${g.folderId}:${sub}`);
}
/** Access follows the goal: the owner manages, the lead and helpers edit. One source tag per goal, so a helper who leaves loses exactly what the goal gave. */
export async function shareFolder(by: GoalsCtx, g: Goal): Promise<void> {
  if (!g.folderId) return;
  const ctx = asOwner(by, g);
  const resource = { type: "folder", id: g.folderId };
  const source = `goal:${g.id}`;
  const subjects: Array<{ kind: string; id: string; level: string }> = [
    { kind: "person", id: g.owner, level: "manage" },
    { kind: "agent", id: g.leadAgentId, level: "edit" },
  ];
  for (const h of g.helpers)
    if (!subjects.some((s) => s.id === h.id)) subjects.push({ kind: h.kind, id: h.id, level: "edit" });
  // who keeps the same access is left alone: taking it away and giving it back would ask about somebody who is in already
  const had = (await tryCall<{ grants?: Array<{ id: string; subject: { kind: string; id: string }; level: string }> }>(ctx, "access.grants.list", { resource, source, limit: 500 }))?.grants;
  const kept = new Set<string>();
  if (had === undefined) await tryCall(ctx, "access.unshare", { resource, source });
  for (const old of had ?? []) {
    const same = subjects.some((s) => s.kind === old.subject.kind && s.id === old.subject.id && s.level === old.level);
    if (same && !kept.has(old.subject.id)) kept.add(old.subject.id);
    else await tryCall(ctx, "access.unshare", { grantId: old.id });
  }
  for (const s of subjects.filter((x) => !kept.has(x.id)))
    await tryCall(ctx, "access.share", {
      resource,
      subject: { kind: s.kind, id: s.id },
      level: s.level,
      source,
      idempotencyKey: `goal-share:${g.id}:${g.folderId}:${s.id}:${s.level}:${g.version}`,
    });
}

// ---- the Gate: standing permissions are grants of the goal, live only in its chats while it runs ----

export async function syncGrants(ctx: GoalsCtx, g: Goal, opts: { press?: boolean } = {}): Promise<void> {
  const live = LIVE.has(g.status);
  const granted = g.permissions.filter((p) => p.granted === true).map((p) => ({ act: p.act, target: p.target }));
  const input = clean({
    goalId: g.id,
    person: g.owner,
    threads: live ? threadsOf(ctx.db, g.id) : [],
    until: g.deadline + DAY,
    ...(opts.press ? { set: granted } : {}),
  });
  await tryCall(ctx, "gate.grants.goal", input);
}

// ---- reading the number ----

/** Read the source now and record what it said. Returns whether the number moved. A goal that reaches its finish line is done here, whatever woke it. */
export async function readNow(ctx: GoalsCtx, g: Goal, why: string): Promise<boolean> {
  const now = ctx.now();
  const r = await readSource(ctx, g);
  g.pollAt = now + POLL_MS;
  if (g.finish.kind !== "number") return false;
  addReading(ctx.db, g.id, now, r);
  const prev = g.value;
  if (!r.ok) {
    const fresh = g.readError !== r.error;
    g.readError = r.error ?? "the source did not answer";
    g.readFails += 1;
    if (fresh) {
      emit(ctx, g, "goal.progress", { ok: false, error: r.error });
      note(
        ctx,
        g.id,
        "reading",
        `Could not read ${sourceWords(g.finish.source)}. It tries again at the next check-in.`,
        undefined,
        { error: r.error },
      );
    }
    return false;
  }
  delete g.readError;
  g.readFails = 0;
  if (r.value !== undefined) g.value = r.value;
  g.valueAt = now;
  if (g.startValue === undefined && r.value !== undefined) g.startValue = r.value;
  const moved = prev !== r.value;
  if (moved) {
    emit(ctx, g, "goal.progress", clean({ ok: true, value: r.value, prev, target: g.finish.target }));
    note(
      ctx,
      g.id,
      "reading",
      `${sourceWords(g.finish.source)}: ${r.value}${prev !== undefined && r.value !== undefined ? `, ${r.value - prev >= 0 ? "up" : "down"} ${Math.abs(r.value - prev)} since ${why === "checkin" ? "the last check-in" : "the last read"}` : ""}`,
    );
  }
  if (LIVE.has(g.status) && reached(g)) {
    await endGoal(ctx, g, "done");
    return moved;
  }
  // the number moving again ends a stuck spell at once
  if (
    moved &&
    g.status === "stuck" &&
    g.lastSignal !== undefined &&
    r.value !== undefined &&
    better(g, r.value, g.lastSignal)
  )
    await unstick(ctx, g, "The number moved.");
  if (moved && LIVE.has(g.status) && prev !== undefined)
    queueWake(
      ctx,
      g,
      "source_changed",
      `${sourceWords(g.finish.source)} went from ${prev} to ${r.value}.`,
      `src:${g.id}:${Math.floor(now / (3 * HOUR))}`,
    );
  return moved;
}

/** A finished task can finish a checklist item it is linked to. */
export async function tickFromTask(ctx: GoalsCtx, g: Goal, taskId: string): Promise<boolean> {
  if (g.finish.kind !== "checklist") return false;
  let changed = false;
  for (const i of g.finish.items ?? [])
    if (i.taskId === taskId && i.done !== true) {
      i.done = true;
      changed = true;
      note(ctx, g.id, "checklist", `Condition met: ${i.text}. Its task finished.`);
    }
  if (changed) {
    emit(ctx, g, "goal.progress", {
      ok: true,
      value: (g.finish.items ?? []).filter((i) => i.done).length,
      target: (g.finish.items ?? []).length,
    });
    if (LIVE.has(g.status) && reached(g)) await endGoal(ctx, g, "done");
  }
  return changed;
}

// ---- check-ins and stuck ----

export async function checkin(ctx: GoalsCtx, g: Goal): Promise<void> {
  const now = ctx.now();
  await readNow(ctx, g, "checkin");
  if (!LIVE.has(g.status)) return;
  g.checkins += 1;
  g.lastCheckinAt = now;
  g.nextCheckinAt = nextCheckin(g, now);
  const counts = taskCounts(ctx, g.id);
  const signal = signalOf(g, counts.done);
  // while the lead cannot check in (its turn fails for a reason the owner has been told) a flat number says nothing about the work: it is not counted toward stuck
  const held = heldWake(ctx.db, g.id) !== undefined;
  const flat = signal === undefined || (g.lastSignal !== undefined && !better(g, signal, g.lastSignal));
  if (g.lastSignal === undefined && signal !== undefined) g.flatCheckins = 0;
  else if (!held) g.flatCheckins = flat ? g.flatCheckins + 1 : 0;
  if (signal !== undefined) g.lastSignal = signal;
  note(
    ctx,
    g.id,
    "checkin",
    `Check-in: ${numberLine(g)}${g.flatCheckins > 0 ? `. No progress for ${g.flatCheckins} check-in${g.flatCheckins === 1 ? "" : "s"}` : ""}.`,
  );
  if (g.flatCheckins >= g.stuckAfter && g.status !== "stuck" && !held)
    await stuck(ctx, g, stuckReason(ctx, g), ["Change the plan", "Extend the deadline"]);
  queueWake(ctx, g, "checkin", undefined, `checkin:${g.id}:${g.checkins}`);
  // a held wake-up that is waiting for a person is asked once at each check-in, never every minute; one that knows when its limit lifts waits for that
  const b = blockOf(ctx.db, g.id);
  if (b && b.until === undefined) resumeBlock(ctx, g);
}
export function stuckReason(ctx: GoalsCtx, g: Goal): string {
  const parts: string[] = [];
  if (g.readError) parts.push(`${sourceWords(g.finish.source)} could not be read: ${g.readError}.`);
  else
    parts.push(
      `No progress in ${g.flatCheckins} check-ins; ${numberLine(g)}${g.valueAt ? ` since ${when(g.valueAt, g.zone)}` : ""}.`,
    );
  const w = waits(ctx, g.id);
  if (w.length > 0) parts.push(`Waiting on: ${andList(w.slice(0, 3).map((x) => x.title))}.`);
  return parts.join(" ");
}
/** Stuck: the status says why, and the owner hears once (one Unblock task in Needs you, held until their quiet hours end). */
export async function stuck(ctx: GoalsCtx, g: Goal, reason: string, options: string[]): Promise<void> {
  setStatus(ctx, g, "stuck", reason);
  if (!g.stuckTaskId) await askStuck(ctx, g, reason, options);
  await post(ctx, g, `Stuck: ${reason}`, `stuck:${g.checkins}:${g.version}`, {
    kind: "stuck",
    summary: reason,
    needs: options,
    value: g.value,
    target: g.finish.target,
  });
}
/** The owner's card for a stuck goal. */
async function askStuck(ctx: GoalsCtx, g: Goal, reason: string, options: string[]): Promise<void> {
  const r = await goalTask(ctx, g, {
    kind: "unblock",
    title: `Stuck: ${g.title}`,
    summary: `${reason}${options.length ? `\nOptions: ${options.map((o, i) => `${i + 1}. ${o}`).join(" ")}` : ""}`,
    assigned: { kind: "person", id: g.owner },
    source: { kind: "goal", id: g.id }, // what the task is about: the sidebar shows a waiting goal once, by this id
    notes: { "goal.id": g.id, "goal.title": g.title },
    idempotencyKey: `goal-stuck:${g.id}:${g.checkins}:${g.version}`,
  });
  if (!r?.task?.id) return;
  g.stuckTaskId = r.task.id;
  addTask(ctx.db, g.id, r.task.id, "notice");
  const until = await quietFor(ctx, g, g.owner);
  if (until !== undefined) await tryCall(ctx, "tasks.snooze", { taskId: r.task.id, until });
}
export async function unstick(ctx: GoalsCtx, g: Goal, why: string): Promise<void> {
  // a check-in that still can not run keeps the goal waiting, with that as the reason
  const block = heldWake(ctx.db, g.id) ? blockOf(ctx.db, g.id) : undefined;
  if (waits(ctx, g.id).length > 0) setStatus(ctx, g, "waiting");
  else if (block) setStatus(ctx, g, "waiting", heldReason(g, block));
  else {
    setStatus(ctx, g, "active");
    why = `${why} Active again.`;
  }
  g.flatCheckins = 0;
  if (g.stuckTaskId) {
    await tryCall(ctx, "tasks.withdraw", { taskId: g.stuckTaskId, note: why });
    delete g.stuckTaskId;
  }
  note(ctx, g.id, "status", why);
}

// ---- waiting on someone ----

export function addWait(
  ctx: GoalsCtx,
  g: Goal,
  t: { id: string; kind: string; title: string; assigned?: Who },
): boolean {
  ensure(ctx.db);
  const made =
    ctx.db.run(
      "INSERT OR IGNORE INTO goals_wait (goal_id, task_id, kind, title, assigned, since) VALUES (?, ?, ?, ?, ?, ?)",
      g.id,
      t.id,
      t.kind,
      t.title.slice(0, 200),
      t.assigned ? JSON.stringify(t.assigned) : null,
      ctx.now(),
    ).changes > 0;
  if (made) {
    note(
      ctx,
      g.id,
      "waiting",
      `${whoToken(g.leadAgentId)} asked ${whoToken(g.owner)}: ${t.title}${/[?.!]$/.test(t.title) ? "" : t.kind === "unblock" ? "." : "?"}`,
      t.id,
    );
    if (g.status === "active" || g.status === "planning") setStatus(ctx, g, "waiting", t.title);
  }
  return made;
}
export function dropWait(ctx: GoalsCtx, g: Goal, taskId: string, how: string): boolean {
  ensure(ctx.db);
  const row = ctx.db.all("SELECT title FROM goals_wait WHERE goal_id = ? AND task_id = ?", g.id, taskId)[0] as
    | Obj
    | undefined;
  if (!row) return false;
  ctx.db.run("DELETE FROM goals_wait WHERE goal_id = ? AND task_id = ?", g.id, taskId);
  note(
    ctx,
    g.id,
    "answered",
    `${how === "Answered" ? `${whoToken(g.owner)} answered` : how}: ${String(row["title"])}`,
    taskId,
  );
  if (g.status === "waiting" && waits(ctx, g.id).length === 0 && !heldWake(ctx.db, g.id)) setStatus(ctx, g, "active");
  return true;
}

// ---- budget ----

export function budgetLine(g: Goal): string {
  const parts: string[] = [];
  parts.push(g.budget.spendMicros ? `${money(spentOf(g))} of ${money(g.budget.spendMicros)}` : money(spentOf(g)));
  parts.push(g.budget.turns ? `${g.turns} of ${g.budget.turns} turns` : `${g.turns} ${g.turns === 1 ? "turn" : "turns"}`);
  return parts.join(" and ");
}

// ---- the end ----

export function summaryOf(ctx: GoalsCtx, g: Goal, outcome: Ended, extra?: string): string {
  const f = g.finish;
  const p = progressOf(g, taskCounts(ctx, g.id));
  const lines: string[] = [];
  if (f.kind === "number")
    lines.push(
      g.value === undefined
        ? "The number was never read."
        : `${outcome === "done" ? "Reached" : "Got to"} ${g.value}${f.target ? ` of ${f.target}` : ""}${unitOf(g)}${p.percent !== undefined ? ` (${p.percent}%)` : ""}${outcome === "missed" ? ` by the deadline, ${when(g.deadline, g.zone)}` : ""}.`,
    );
  else if (f.kind === "checklist") lines.push(`${p.itemsDone ?? 0} of ${p.items ?? 0} conditions met.`);
  // stopping cancels the open work, so nothing of it is still open
  const open = outcome === "stopped" ? [] : planTasks(ctx, g.id).filter((t) => t.state !== "done" && t.state !== "canceled");
  lines.push(
    `${p.tasksDone} of ${p.tasks} tasks done.${open.length ? ` Still open: ${andList(open.slice(0, 4).map((t) => t.title))}.` : ""}`,
  );
  const w = waits(ctx, g.id);
  if (w.length)
    lines.push(
      `Still waiting on: ${w
        .slice(0, 3)
        .map((x) => x.title)
        .join("; ")}.`,
    );
  lines.push(`Used ${budgetLine(g)}.`);
  // a goal that ended while its check-ins were held back says so: the person was told when it began, and the end does not hide it
  const held = blockOf(ctx.db, g.id);
  if (held && heldWake(ctx.db, g.id))
    lines.push(
      `From ${when(held.since, g.zone)} the lead agent could not check in: ${lower(failureWhy(held.code).what)}${held.missed > 0 ? ` ${held.missed} check-in${held.missed === 1 ? "" : "s"} did not run.` : ""}`,
    );
  if (extra) lines.push(extra);
  return lines.join(" ");
}
/** Goals being ended right now. Two readers of the same goal (the clock and a read of the number) each hold their own copy, so both can pass the status check below while the first is still at an await. */
const ending = new Set<string>();
export async function endGoal(ctx: GoalsCtx, g: Goal, outcome: Ended, extra?: string): Promise<void> {
  if (!LIVE.has(g.status) && g.status !== "paused" && g.status !== "draft") return;
  // the second ending would drop the first one's retrospective wake-up (below) and queue none of its own, so the lead never wrote the retrospective
  if (ending.has(g.id)) return;
  const saved = getGoal(ctx.db, g.id);
  if (saved && ENDED.has(saved.status)) return;
  ending.add(g.id);
  try {
    await endGoalOnce(ctx, g, outcome, extra);
  } finally {
    ending.delete(g.id);
  }
}
async function endGoalOnce(ctx: GoalsCtx, g: Goal, outcome: Ended, extra?: string): Promise<void> {
  const now = ctx.now();
  g.summary = summaryOf(ctx, g, outcome, extra);
  g.ended = outcome;
  g.endedAt = now;
  delete g.nextCheckinAt;
  setStatus(ctx, g, outcome);
  emit(ctx, g, "goal.ended", { outcome, summary: g.summary });
  note(ctx, g.id, "ended", `${label(outcome)}. ${g.summary}`);
  await syncGrants(ctx, g);
  // what was asked of people is withdrawn; open work stops when the goal is stopped, and stays for a person to finish or cancel otherwise
  for (const w of waits(ctx, g.id))
    await tryCall(ctx, "tasks.withdraw", {
      taskId: w.taskId,
      note: `The goal ${outcome === "done" ? "is done" : outcome === "missed" ? "missed its deadline" : "was stopped"}.`,
    });
  ctx.db.run("DELETE FROM goals_wait WHERE goal_id = ?", g.id);
  for (const id of [g.stuckTaskId, g.budgetTaskId])
    if (id) await tryCall(ctx, "tasks.withdraw", { taskId: id, note: "The goal ended." });
  delete g.stuckTaskId;
  delete g.budgetTaskId;
  await closeRetired(ctx, g, "The goal ended.");
  if (outcome === "stopped")
    for (const t of planTasks(ctx, g.id))
      if (t.state !== "done" && t.state !== "canceled")
        await tryCall(ctx, "tasks.withdraw", { taskId: t.taskId, note: "The goal was stopped." });
  if (g.rootTaskId) {
    await tryCall(ctx, "tasks.transition", {
      taskId: g.rootTaskId,
      to: outcome === "done" ? "done" : "canceled",
      note: g.summary.slice(0, 300),
    });
    setTaskState(ctx, g.rootTaskId, outcome === "done" ? "done" : "canceled");
  }
  const extendTo =
    outcome === "missed"
      ? afterQuiet(nextCheckin({ ...g, rhythm: { every: "day", at: "17:00" } }, now + 2 * DAY), g)
      : undefined;
  await post(
    ctx,
    g,
    `${label(outcome)}: ${g.summary}${extendTo ? ` Extend to ${when(extendTo, g.zone)}?` : ""}`,
    `ended:${outcome}:${g.version}`,
    clean({ kind: "ended", outcome, summary: g.summary, value: g.value, target: g.finish.target, unit: g.finish.unit }),
  );
  // one last turn for the lead: the retrospective. What was still out or queued no longer applies.
  ctx.db.run(
    "UPDATE goals_wake SET state = 'dropped' WHERE goal_id = ? AND state IN ('pending', 'sent', 'claimed', 'waiting')",
    g.id,
  );
  const hadBlock = blockOf(ctx.db, g.id);
  if (hadBlock?.taskId) await tryCall(ctx, "tasks.withdraw", { taskId: hadBlock.taskId, note: "The goal ended." });
  dropBlock(ctx.db, g.id);
  queueWake(
    ctx,
    g,
    "ended",
    `The goal ${outcome === "done" ? "is done" : outcome === "missed" ? "missed its deadline" : "was stopped"}. Write the retrospective with goals_complete.`,
    `ended:${g.id}:${outcome}:${now}`,
  );
}

// ---- starting ----

/** Start a goal: its chat, its root task, its folder, the first reading, the plan it came with, its grants (only on the owner's press), and the first wake-up. */
export async function startGoal(ctx: GoalsCtx, g: Goal, opts: { press: boolean; plan?: PlanChild[] }): Promise<void> {
  const now = ctx.now();
  // the owner starting it agrees to what it counts; an agent starting it because they asked lends its own access, not theirs (host.ts)
  // a connected app or an outside tool is agreed to only by choosing it (caps.ts), never by pressing Start on somebody else's draft
  if (!sendsOut(g.finish.source)) g.sourceBy = isOwner(ctx, g) ? g.owner : ctx.principal.id;
  await agreeNumber(ctx, g);
  await ensureThread(ctx, g);
  setStatus(ctx, g, "planning");
  emit(ctx, g, "goal.started", { by: ctx.principal.id });
  note(ctx, g.id, "started", said(ctx, `started the goal. Due ${atToken(g.deadline)}.`));
  if (!opts.press) for (const p of g.permissions) p.granted = false;
  await ensureRoot(ctx, g);
  await ensureFolder(ctx, g);
  await readNow(ctx, g, "start");
  // stuck counts from where the goal started
  const s0 = signalOf(g, 0);
  if (s0 !== undefined) g.lastSignal = s0;
  g.nextCheckinAt = nextCheckin(g, now);
  if (opts.plan && opts.plan.length > 0 && g.status === "planning") await addPlan(ctx, g, opts.plan);
  await syncGrants(ctx, g, { press: opts.press });
  if (LIVE.has(g.status))
    queueWake(
      ctx,
      g,
      "start",
      g.permissions.some((p) => !p.granted)
        ? "Some standing permissions wait for the owner's own press; until then those acts are held for approval."
        : undefined,
      `start:${g.id}`,
    );
}

export interface PlanChild {
  key: string;
  title: string;
  why: string;
  impact?: string;
  brief?: string;
  doneMeans?: string[];
  assigned: Who;
  reviewer?: Who;
  approver?: Who;
  dependsOn?: string[];
  due?: number;
}
export async function addPlan(
  ctx: GoalsCtx,
  g: Goal,
  children: PlanChild[],
): Promise<Array<{ key: string; taskId: string; created: boolean }>> {
  const root = await ensureRoot(ctx, g);
  if (!root) raise(ctx, "validation.precondition_failed", "The plan could not be made. Check with whoever looks after the project that you can add tasks in it, then try again.", { reason: "plan_not_made" });
  await openRoot(ctx, g);
  const out = await must<{ children?: Array<{ key: string; taskId: string; shortKey?: string; created: boolean }> }>(
    ctx,
    "tasks.plan",
    {
      parentTaskId: root,
      idempotencyKey: `goal-plan:${g.id}:${children
        .map((c) => c.key)
        .join(",")
        .slice(0, 200)}`,
      children: children.map((c) =>
        clean({
          key: c.key,
          title: c.title,
          brief: [
            c.brief?.trim(),
            `Why: ${c.why}`,
            c.impact ? `Expected: ${c.impact}` : undefined,
            `Part of the goal "${g.title}": ${g.finish.line}`,
          ]
            .filter(Boolean)
            .join("\n\n"),
          doneMeans: c.doneMeans,
          assigned: c.assigned,
          reviewer: c.reviewer,
          approver: c.approver,
          dependsOn: c.dependsOn,
          due: c.due,
          notes: clean({
            "goal.id": g.id,
            "goal.title": g.title,
            "goal.why": c.why,
            "goal.impact": c.impact,
            "baton.owner": g.owner,
          }),
        }),
      ),
    },
  );
  const made = out.children ?? [];
  for (const c of made) {
    const src = children.find((x) => x.key === c.key);
    if (goalOfTask(ctx.db, c.taskId)?.goalId && goalOfTask(ctx.db, c.taskId)?.goalId !== g.id) continue;
    // a piece the plan already holds keeps its state, and once its work has started its criteria are the owner's: planning again writes neither
    const before = planTasks(ctx, g.id).find((t) => t.taskId === c.taskId);
    const started = before !== undefined && !NOT_STARTED.has(before.state);
    addTask(ctx.db, g.id, c.taskId, "plan");
    if (!started && src?.doneMeans?.length)
      saveCriteria(
        ctx,
        g.id,
        c.taskId,
        src.doneMeans.map((text) => ({ text })),
        tokenOf(ctx),
        true,
      );
    setTaskState(ctx, c.taskId, before?.state ?? "todo", src?.title, c.shortKey);
    if (c.created)
      note(
        ctx,
        g.id,
        "plan",
        said(
          ctx,
          `planned ${c.shortKey ? `${c.shortKey} ` : ""}${src?.title ?? ""}. Why: ${src?.why ?? ""}${src?.impact ? `. Expected: ${src.impact}` : ""}`,
        ),
        c.taskId,
      );
  }
  if (g.status === "planning" && made.length > 0) setStatus(ctx, g, "active");
  return made.map((c) => ({ key: c.key, taskId: c.taskId, created: c.created }));
}

// ---- the clock ----

/** One pass over a goal: the deadline, the source, the check-in, wake-ups that went unanswered, and sending what is due. Safe to repeat. */
const ticking = new Map<string, Promise<void>>();
/** One pass at a time per goal: a second pass (the clock and a consumer can both ask) waits for the first and then reads the goal as the first left it, so a stuck notice or a wake-up is made once. */
export function tick(ctx: GoalsCtx, id: string): Promise<void> {
  const before = ticking.get(id) ?? Promise.resolve();
  const run = before.catch(() => undefined).then(() => tickOnce(ctx, id));
  ticking.set(id, run);
  return run.finally(() => {
    if (ticking.get(id) === run) ticking.delete(id);
  });
}
async function tickOnce(ctx: GoalsCtx, id: string): Promise<void> {
  const g = getGoal(ctx.db, id);
  if (!g) return;
  const now = ctx.now();
  // money spent outside the goal's own chats sends the goal no word: it is counted here, before anything on the goal changes
  await countMoney(ctx, g);
  await closeRetired(ctx, g, "The goal has moved on since this was asked.");
  if ((LIVE.has(g.status) || g.status === "paused") && now >= g.deadline) {
    await readNow(ctx, g, "deadline");
    if (LIVE.has(g.status) || g.status === "paused") await endGoal(ctx, g, reached(g) ? "done" : "missed");
  }
  if (LIVE.has(g.status)) {
    if (!g.threadId) await ensureThread(ctx, g);
    if (!g.rootTaskId) await ensureRoot(ctx, g);
    else if (rootMayBeShut(ctx, g.rootTaskId)) await openRoot(ctx, g);
    if (!g.folderId) await ensureFolder(ctx, g);
    if (g.nextCheckinAt !== undefined && now >= g.nextCheckinAt) await checkin(ctx, g);
    else if (g.pollAt === undefined || now >= g.pollAt) await readNow(ctx, g, "poll");
    if (g.nextCheckinAt === undefined && LIVE.has(g.status)) g.nextCheckinAt = nextCheckin(g, now);
    await retryUnanswered(ctx, g);
    await tendBlock(ctx, g);
    // the goal has another owner since it got stuck: they have no card yet
    if (g.status === "stuck" && !g.stuckTaskId) await askStuck(ctx, g, g.statusReason ?? "The goal needs you to go on.", []);
  }
  if (LIVE.has(g.status)) await weighBudget(ctx, g);
  if (g.status === "paused") await tendBudget(ctx, g);
  dispatch(ctx, g);
  saveGoal(ctx, g);
}

/** A wake-up the lead took and never answered with a check-in is offered once more; after that the goal is stuck, never silent. */
async function retryUnanswered(ctx: GoalsCtx, g: Goal): Promise<void> {
  const now = ctx.now();
  for (const r of ctx.db.all(
    "SELECT id, attempt, sent_at FROM goals_wake WHERE goal_id = ? AND state IN ('sent', 'claimed') AND sent_at < ?",
    g.id,
    now - UNANSWERED_MS,
  ) as Obj[]) {
    const id = String(r["id"]);
    // a later wake-up of this goal (the next day's check-in, made while this one was cut off) covers it: two would be two reports
    if (coveredByLater(ctx, g, id)) continue;
    // a held goal's wake-up that got no answer goes back to waiting. A limit that lifted is no longer why; any other cause (a locked Vault) stays the reason. The goal is not called stuck
    const b = blockOf(ctx.db, g.id);
    const w = b && wakeById(ctx.db, id);
    if (b && w) {
      await hold(ctx, g, w, b.cause === "limit" ? "" : b.code, undefined);
      continue;
    }
    if (Number(r["attempt"]) < 2) {
      ctx.db.run(
        "UPDATE goals_wake SET state = 'pending', reason = reason || ',retry', due_at = ? WHERE id = ?",
        now,
        id,
      );
      note(ctx, g.id, "wake", `${whoToken(g.leadAgentId)} was asked to check in and did not. Asking once more.`, id);
    } else {
      ctx.db.run("UPDATE goals_wake SET state = 'dropped' WHERE id = ?", id);
      if (g.status !== "stuck")
        await stuck(ctx, g, "The lead agent stopped answering its wake-ups.", [
          "Ask the lead agent in the goal chat what is wrong",
          "Give the goal another lead agent",
        ]);
    }
  }
}

/** Folds an unanswered wake-up into a later open one of the same goal, and says whether there was one. */
function coveredByLater(ctx: GoalsCtx, g: Goal, id: string): boolean {
  const old = wakeById(ctx.db, id);
  const later = ctx.db.all(
    "SELECT id FROM goals_wake WHERE goal_id = ? AND id <> ? AND state IN ('pending', 'sent', 'claimed', 'waiting') AND created_at > (SELECT created_at FROM goals_wake WHERE id = ?) ORDER BY created_at DESC LIMIT 1",
    g.id,
    id,
    id,
  )[0] as { id: string } | undefined;
  const w = later && wakeById(ctx.db, later.id);
  if (!old || !w) return false;
  ctx.db.run("UPDATE goals_wake SET reason = ? WHERE id = ?", [...new Set([...old.reason.split(","), ...w.reason.split(",")])].join(","), w.id);
  ctx.db.run("UPDATE goals_wake SET state = 'dropped' WHERE id = ?", id);
  return true;
}

// ---- a check-in that cannot run: wait, say so once, go on when the cause clears ----

/** Waits before a passing trouble is tried again: after the first failure, the second, the third. The fourth failure is held. */
export const BACKOFF_MS: readonly number[] = [MINUTE, 5 * MINUTE, 20 * MINUTE];
/** The wait before a check-in asks again for its turn at a budget that running steps hold. */
export const BUSY_MS = 30_000;
export const MAX_TRIES = BACKOFF_MS.length + 1;
/** A usage limit that never said when it lifts is looked at again after this; a limit that keeps coming back stops being waited for by the clock after this many resumes (the next check-in asks once). */
const LIMIT_GUESS_MS = HOUR;
const LIMIT_PAD_MS = MINUTE;
export const LIMIT_RESUMES = 3;

/** Does the cause need a person, whatever a retry does? (A cause with a thing to do says so in its `fix`.) */
export const holdsAtOnce = (why: Why): boolean => why.cause === "person" || why.cause === "limit" || why.fix !== "";

const minutes = (ms: number): string => {
  const m = Math.max(1, Math.round(ms / MINUTE));
  return `${m} minute${m === 1 ? "" : "s"}`;
};

/** Why a held goal is not worked, as its status says it. */
const heldReason = (g: Goal, b: Block): string => {
  const plain = heldWords(failureWhy(b.code), b, plainAt(g));
  return `Not being worked: ${lower(plain.what)} ${plain.fix}`;
};

/** The one thing to do, and for a limit when it lifts, as a sentence. `at` writes a time: a token in the goal's own lines (each reader sees their zone), plain words where nobody expands tokens. */
function heldWords(why: Why, b: Pick<Block, "until">, at: (t: number) => string): { what: string; fix: string } {
  if (why.cause === "limit") {
    const lifts =
      b.until !== undefined
        ? `It resets ${at(b.until - LIMIT_PAD_MS)}. The check-in runs then.`
        : "The next check-in tries again.";
    return {
      what: why.what,
      fix: `${lifts} To go on sooner, let the agent use another AI account.`,
    };
  }
  if (why.fix !== "")
    return {
      what: why.what,
      fix: why.cause === "person" ? `${why.fix} The check-in runs when that is done.` : why.fix,
    };
  return {
    what: why.what,
    fix: `${b.until !== undefined ? `It is tried again ${at(b.until)}.` : "It kept failing, so check-ins wait. The next check-in tries again."} Ask the agent in the goal chat what is wrong, or give the goal another lead agent.`,
  };
}
const plainAt =
  (g: Goal) =>
  (t: number): string =>
    `${when(t, g.zone)} (${g.zone})`;

async function leadName(ctx: GoalsCtx, g: Goal): Promise<string> {
  const n = (
    await tryCall<{ principal?: { name?: unknown } }>(ctx, "access.principals.get", {
      principal: { kind: "agent", id: g.leadAgentId },
    })
  )?.principal?.name;
  return typeof n === "string" && n !== "" && n !== g.leadAgentId ? n : "The lead agent";
}

/** A few words for a row: a passing trouble that kept coming back reads "Server kept failing". */
const shortOf = (code: string, why: Why): string =>
  code === ""
    ? "No check-in came"
    : why.cause === "transient" || (why.cause === "other" && why.fix === "")
      ? "Server kept failing"
      : why.short;

/** What a held goal shows on its row and its page: the cause in plain words, the one thing to do, and when it goes on by itself. */
export function blockedOut(g: Goal, block: Block, held: boolean, now: number): Record<string, unknown> | undefined {
  if (!held) return undefined;
  // a time that has passed is never shown: the clock asks again on its next look
  const shown = (block.until ?? 0) - (block.cause === "limit" ? LIMIT_PAD_MS : 0);
  const { until, ...untimed } = block;
  const b: Block = shown > now && until !== undefined ? block : untimed;
  const why = failureWhy(b.code);
  const w = heldWords(why, b, plainAt(g));
  return clean({
    cause: why.cause,
    what: w.what,
    fix: w.fix,
    short: shortOf(b.code, why),
    since: b.since,
    until: b.until,
    missed: b.missed,
    code: b.code,
  });
}

/** The lead's check-in turn failed in a way a minute's retry does not fix. The wake-up waits (it is not asked again every minute), the owner is told once with the one action that fixes it, and the goal says it is not being worked. */
export async function hold(ctx: GoalsCtx, g: Goal, w: Wake, code: string, resetsAt: number | undefined): Promise<void> {
  const now = ctx.now();
  const why = failureWhy(code);
  const old = blockOf(ctx.db, g.id);
  const resumes = old?.resumes ?? 0;
  // the limit lifted and the check-in still did not come: what the owner was told is no longer true, so it is taken back
  const lifted = old?.cause === "limit" && why.cause !== "limit";
  // another reason now: the card names the old one and asks for something that no longer helps
  const other = !lifted && old?.taskId !== undefined && shortOf(old.code, failureWhy(old.code)) !== shortOf(code, why);
  // the first miss after that is tried again in an hour and is quiet; the next one is told, and asked at each check-in
  const again = lifted && !holdsAtOnce(why);
  const until =
    why.cause === "limit" && resumes < LIMIT_RESUMES
      ? (resetsAt !== undefined && resetsAt > now ? resetsAt : now + LIMIT_GUESS_MS) + LIMIT_PAD_MS
      : again
        ? now + HOUR
        : old?.wakeId === w.id && old.code === code && old.until !== undefined && old.until > now
          ? old.until // read again after a stop: what was decided for this wake-up stands
          : undefined;
  const b: Block = clean({
    goalId: g.id,
    wakeId: w.id,
    code,
    cause: why.cause,
    since: old?.since ?? now,
    fromStatus: old?.fromStatus ?? (g.status === "waiting" || g.status === "stuck" ? undefined : g.status),
    until,
    resumes,
    missed: old?.missed ?? (w.reason.split(",").includes("checkin") ? 1 : 0),
    // a card that no longer says what is true keeps its place here without a time told: tellOwner takes it back, also when Vyre stops before it does
    taskId: old?.taskId,
    toldAt: lifted || other ? undefined : old?.toldAt,
  }) as Block;
  putBlock(ctx.db, b);
  // The owner is told before the wake-up reads as held: whoever sees the row "waiting" (the goal's page, a test, the clock) finds the Needs-you item already there, never a held goal nobody was told about.
  const plain = heldWords(why, b, plainAt(g));
  await tellOwner(ctx, g, b, plain);
  const lead = whoToken(g.leadAgentId);
  const words = heldWords(why, b, atToken);
  together(ctx, () => {
    ctx.db.run(
      "UPDATE goals_wake SET state = 'waiting', due_at = ?, reason = CASE WHEN (',' || reason || ',') LIKE '%,retry,%' THEN reason ELSE reason || ',retry' END WHERE id = ?",
      until ?? Number.MAX_SAFE_INTEGER,
      w.id,
    );
    // the row keeps the code for an admin; the sentence never has it
    note(ctx, g.id, "wake", `${lead} could not check in: ${lower(words.what)} ${words.fix}`, w.id, {
      code,
      wakeId: w.id,
      attempt: w.attempt,
      ...(until !== undefined ? { until } : {}),
    });
    // a stuck goal stays stuck: its question to the owner is still open, and its page is where they answer it
    if (LIVE.has(g.status) && g.status !== "stuck" && !(g.status === "waiting" && waits(ctx, g.id).length > 0))
      setStatus(ctx, g, "waiting", heldReason(g, b));
    saveGoal(ctx, g);
  });
}

/** The owner hears once per hold, in the place Needs you already holds (an unblock item, which also reaches them as a notification when they have those on). */
async function tellOwner(ctx: GoalsCtx, g: Goal, held: Block, words: { what: string; fix: string }): Promise<void> {
  if (held.toldAt !== undefined && held.taskId !== undefined) return;
  const { taskId: old, toldAt: _told, ...b } = held;
  if (old !== undefined) {
    // the card names another reason, or asks somebody who no longer owns the goal
    await tryCall(ctx, "tasks.withdraw", { taskId: old, note: "This is not what the goal waits for any more." });
    putBlock(ctx.db, b);
  }
  if (b.until !== undefined && b.cause !== "limit") return; // the first miss after a limit: tried again by itself, nothing for the owner to do yet
  if (b.code === AI_PAUSED) return; // an admin did this on purpose and only an admin lifts it: the goal says so on its own page, and nobody is asked
  // the budget card asks this person already: one question, not two
  if (b.code === GOAL_BUDGET && allGoals(ctx.db, "project_id = ? AND owner = ?", g.projectId, g.owner).some((x) => !ENDED.has(x.status) && typeof x.budget.spendMicros === "number"))
    return;
  const name = await leadName(ctx, g);
  // one hold can need a second card (another reason, another owner, or Done pressed and still stuck): the number of cards made so far tells them apart, and a repeat after a stop still finds the same one
  const made = ctx.db.all("SELECT task_id FROM goals_task WHERE goal_id = ? AND role IN ('notice', 'retired')", g.id).length;
  const r = await goalTask(ctx, g, {
    kind: "unblock",
    title: `${shortOf(b.code, failureWhy(b.code))}: check-ins paused on ${g.title}`,
    summary: `${name} could not check in on ${g.title}: ${lower(words.what)} ${words.fix}`,
    assigned: { kind: "person", id: g.owner },
    notes: { "goal.id": g.id, "goal.title": g.title },
    idempotencyKey: `goal-block:${g.id}:${b.since}:${b.resumes}:${made}`,
  });
  const taskId = r?.task?.id;
  if (taskId)
    together(ctx, () => {
      addTask(ctx.db, g.id, taskId, "notice");
      putBlock(ctx.db, { ...b, taskId, toldAt: ctx.now() });
    });
}

/** The goal has another owner: what was asked of the old one is taken back, and the clock's next look asks the new one. Called with the save of the goal. */
export function askNewOwner(ctx: GoalsCtx, g: Goal): void {
  const b = blockOf(ctx.db, g.id);
  if (b?.taskId === undefined) return;
  delete b.toldAt;
  putBlock(ctx.db, b);
}

/** The held wake-up asked again: now, with what went by said in its brief. The block stays until a check-in actually arrives (the cause may still be there). */
export function resumeBlock(ctx: GoalsCtx, g: Goal): boolean {
  const w = heldWake(ctx.db, g.id);
  const b = blockOf(ctx.db, g.id);
  if (!w || !b) return false;
  // the held wake-up is itself the check-in that runs now; every other one since the block began did not run, and is not replayed
  const missed = Math.max(0, b.missed - (w.reason.split(",").includes("checkin") ? 1 : 0));
  const why = failureWhy(b.code);
  const said =
    missed > 0
      ? `${missed} earlier check-in${missed === 1 ? " was" : "s were"} missed because ${lower(why.what).replace(/\.$/, "")}. They are not replayed: this one covers them.`
      : undefined;
  ctx.db.run(
    "UPDATE goals_wake SET state = 'pending', due_at = ?, detail = ? WHERE id = ?",
    ctx.now(),
    [w.detail, said].filter((x): x is string => !!x).join("\n") || null,
    w.id,
  );
  ctx.db.run(
    "UPDATE goals_block SET until = NULL, resumes = resumes + ? WHERE goal_id = ?",
    b.cause === "limit" ? 1 : 0,
    g.id,
  );
  // what the goal said while it waited (a reset time, an hour) is over
  if (g.status === "waiting" && waits(ctx, g.id).length === 0)
    setStatus(ctx, g, "waiting", "The lead agent is asked to check in again.");
  return true;
}

/** A check-in arrived: whatever held the goal is over. The held wake-up is answered, the Needs-you item is withdrawn, and the goal is on again. */
export async function clearBlock(ctx: GoalsCtx, g: Goal): Promise<boolean> {
  const b = blockOf(ctx.db, g.id);
  if (!b) return false;
  dropBlock(ctx.db, g.id);
  if (b.taskId) await tryCall(ctx, "tasks.withdraw", { taskId: b.taskId, note: "The check-in ran." });
  if (g.status === "waiting" && waits(ctx, g.id).length === 0) setStatus(ctx, g, b.fromStatus ?? "active");
  note(ctx, g.id, "wake", `${whoToken(g.leadAgentId)} could check in again.`);
  return true;
}

/** Everything the clock owes a held goal: the limit lifted (ask again), the owner not told yet (tell them). */
export async function tendBlock(ctx: GoalsCtx, g: Goal): Promise<void> {
  const b = blockOf(ctx.db, g.id);
  if (!b || !heldWake(ctx.db, g.id)) return;
  const now = ctx.now();
  if (b.until !== undefined && now >= b.until) resumeBlock(ctx, g);
  else if (b.toldAt === undefined || b.taskId === undefined)
    await tellOwner(ctx, g, b, heldWords(failureWhy(b.code), b, plainAt(g)));
}

/** How many check-ins ran, for the goal's number. */
export const ranOf = (ctx: GoalsCtx, g: Goal): number => checkinsRan(ctx.db, g.id);
