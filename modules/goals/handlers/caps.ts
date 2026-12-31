// The goals capabilities. Who may do what is decided here (a goal is not a kernel resource yet): see projections.ts canSee, mustControl, isOwnerPress, isLead.
import { allowsList } from "../../../lib/goal-allows.ts";
import {
  spentOf,
  canSee,
  stewards,
  ENDED,
  LIVE,
  NEEDS_LEAD,
  activity,
  addTask,
  andList,
  said,
  rememberAsked,
  allGoals,
  addReading,
  clean,
  dispatch,
  emit,
  ensure,
  getGoal,
  goalOfTask,
  blockOf,
  goalOut,
  heldWake,
  isAdmin,
  isHelper,
  isLead,
  isOwner,
  isOwnerPress,
  isSystem,
  lineOut,
  note,
  money,
  mustControl,
  mustHaveLead,
  newGoalId,
  nextCheckin,
  openWake,
  progressOf,
  offsetAt,
  putBack,
  queueWake,
  raise,
  reached,
  readings,
  reasonWords,
  saveGoal,
  setStatus,
  visible,
  wakeById,
  when,
} from "../projections.ts";
import { isTrustedService } from "../../../lib/trust.ts";
import { together } from "../../../lib/together.ts";
import { ownerAsked, ownerReleased } from "../../../lib/owner-asked.ts";
import { goalTerms, sameTerms } from "../../../lib/goal-terms.ts";
import { cannotUse } from "../../../lib/may-use.ts";
import type { Finish, Goal, GoalsCtx, Permission, Retro, Wake, Who } from "../projections.ts";
import {
  askNewOwner,
  goalTask,
  addPlan,
  addWait,
  budgetLine,
  endGoal,
  ensureFolder,
  ensureThread,
  numberLine,
  planTasks,
  post,
  readNow,
  seat,
  shareFolder,
  startGoal,
  blockedOut,
  clearBlock,
  ranOf,
  resumeBlock,
  stuck,
  syncGrants,
  taskCounts,
  tryCall,
  waits,
  openRoot,
} from "./life.ts";
import { openBudgets, pausedOnBudget } from "./budget.ts";
import { daysOf, finishOf, stopsOf } from "./card-facts.ts";
import { closeRetired, oweBudgetCard, retire } from "./cards.ts";
import type { PlanChild, Seat } from "./life.ts";
import { agreeNumber, namedByVyre, readsSame, sendsOut, sourceWords } from "../sources.ts";
import { criteriaOf, tokenOf } from "./criteria-store.ts";
import { atToken, whoToken } from "../../../lib/words/time.ts";
import { expandWords, whoIn } from "../../../lib/words/activity.ts";
import { validZone } from "../../../lib/zones.ts";
import { lineAt, verdictOf } from "./verdict.ts";

type In = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const me = (ctx: GoalsCtx): string => ctx.actingFor ?? ctx.principal.id;
/** The goal as a person reads it: what held its check-ins back (if anything), and the check-ins that ran (not the times the clock asked for one). */
const extrasOf = (ctx: GoalsCtx, g: Goal) => {
  const b = blockOf(ctx.db, g.id);
  return {
    ran: ranOf(ctx, g),
    ...(b ? { blocked: blockedOut(g, b, heldWake(ctx.db, g.id) !== undefined, ctx.now()) } : {}),
  };
};
// an admin may pause and carry on, but only the owner starts a draft (confirm below), so a draft offers its button to nobody else
const mayControl = (ctx: GoalsCtx, g: Goal): boolean => isSystem(ctx) || isOwner(ctx, g) || (g.status !== "draft" && isAdmin(ctx));
const out = (ctx: GoalsCtx, g: Goal) => ({ goal: { ...goalOut(g, taskCounts(ctx, g.id), extrasOf(ctx, g)), mayControl: mayControl(ctx, g), mayCount: isOwner(ctx, g) } });
/** The activity as an agent or an older app reads it: the tokens filled in, times in the goal's zone, names from the directory. `tpl` keeps the sentence with its tokens so an app can fill them in for its own reader. */
async function worded(ctx: GoalsCtx, g: Goal, rows: ReturnType<typeof activity>) {
  const names = new Map<string, string>();
  for (const id of new Set(rows.flatMap((r) => whoIn(r.text)))) {
    const kind = id.startsWith("agt_") ? "agent" : "person";
    const n = (
      await tryCall<{ principal?: { name?: unknown } }>(ctx, "access.principals.get", { principal: { kind, id } })
    )?.principal?.name;
    names.set(id, typeof n === "string" && n !== "" && n !== id ? n : kind === "agent" ? "An agent" : "Someone");
  }
  return rows.map((r) => {
    const text = expandWords(r.text, {
      me: me(ctx),
      nameOf: (id) => names.get(id) ?? "Someone",
      offsetMin: offsetAt(r.at, g.zone) / 60_000,
      zone: g.zone,
    });
    return text === r.text ? r : { ...r, text, tpl: r.text };
  });
}
const NOISE = new Set(["wake", "reading", "status", "files", "folder", "overlap"]);
/** On a straight line from the first reading to the target by the deadline: is the number on or behind it. Nothing for a goal that has no number or no line to draw. */
function paceState(g: Goal, now: number): "on_pace" | "behind" | undefined {
  const f = g.finish;
  if (
    f.kind !== "number" ||
    f.target === undefined ||
    g.value === undefined ||
    g.startValue === undefined ||
    now >= g.deadline
  )
    return undefined;
  const span = g.deadline - g.createdAt;
  if (span <= 0) return undefined;
  const expected = g.startValue + (f.target - g.startValue) * Math.min(1, (now - g.createdAt) / span);
  return (f.direction === "down" ? g.value <= expected : g.value >= expected) ? "on_pace" : "behind";
}
/** The one word a card shows for a goal's state, from what is true now (never "Draft" for a goal that runs). */
function stateWord(g: Goal, verdict: string | undefined, asked: boolean): string {
  if (g.status === "active") return verdict ?? "Running";
  if (g.status === "waiting") return asked ? "Needs you" : "Waiting";
  if (g.status === "planning") return "Planning";
  return (
    { draft: "Draft", stuck: "Stuck", paused: "Paused", done: "Done", missed: "Missed", stopped: "Stopped" }[
      g.status
    ] ?? g.status
  );
}
/** What a card on Home draws beyond the line: who works on it, the number's readings, what is happening now, the open ask, the money. All read from the goal's own tables. */
async function cardOf(ctx: GoalsCtx, g: Goal) {
  const seat = new Map<string, Who>();
  for (const w of [{ kind: "agent", id: g.leadAgentId } as Who, ...g.helpers, { kind: "person", id: g.owner } as Who])
    seat.set(`${w.kind}:${w.id}`, w);
  const trend = readings(ctx.db, g.id, 24).flatMap((r) =>
    r.ok && r.value !== undefined ? [{ at: r.at, value: r.value, ...(r.entered ? { entered: r.entered } : {}) }] : [],
  );
  const rows = activity(ctx.db, g.id, 15, undefined, false)
    .filter((r) => !NOISE.has(r.kind))
    .slice(0, 1);
  const now = rows.length ? (await worded(ctx, g, rows))[0]!.text : undefined;
  const ask = waits(ctx, g.id)[0];
  const pace = paceState(g, ctx.now());
  /* a number with a line to draw gets a word from its own readings; anything else keeps the status */
  const aim = pace === undefined ? undefined
    : { target: g.finish.target!, down: g.finish.direction === "down", startAt: g.createdAt, start: g.startValue!, deadline: g.deadline };
  const verdict = aim && verdictOf(aim, trend, ctx.now());
  const expected = aim && trend.length > 1 ? [lineAt(aim, trend[0]!.at), lineAt(aim, trend[trend.length - 1]!.at)] : undefined;
  return clean({
    team: [...seat.values()],
    from: g.createdAt,
    finish: finishOf(g),
    stops: stopsOf(g, taskCounts(ctx, g.id)),
    days: daysOf(ctx, g, ctx.now(), NOISE),
    trend,
    pace,
    expected,
    state: stateWord(g, verdict, ask !== undefined),
    now,
    question: ask
      ? clean({ taskId: ask.taskId, text: ask.title, assigned: ask.assigned, since: ask.since })
      : undefined,
    spentMicros: spentOf(g),
    budgetMicros: g.budget.spendMicros,
  });
}

const QUIET = { from: "22:00", to: "08:00" };
const FIELD_WORDS: Record<string, string> = {
  title: "title",
  outcome: "outcome",
  finish: "finish line",
  deadline: "deadline",
  rhythm: "check-in rhythm",
  zone: "time zone",
  helpers: "helpers",
  recordIds: "linked records",
  stuckAfter: "stuck limit",
  quiet: "quiet hours",
  projectId: "project",
  budget: "budget",
  permissions: "permissions",
};

function checkFinish(ctx: GoalsCtx, f: Finish): void {
  if (f.kind === "number") {
    if (f.target === undefined)
      raise(ctx, "validation.precondition_failed", "A number finish line needs a target.", { reason: "no_target" });
    if (!f.source)
      raise(ctx, "validation.precondition_failed", "A number finish line needs a source to read it from.", {
        reason: "no_source",
      });
  }
  if (f.kind === "checklist" && (f.items ?? []).length === 0)
    raise(ctx, "validation.precondition_failed", "A checklist finish line needs at least one condition.", {
      reason: "no_items",
    });
  const ids = new Set<string>();
  for (const i of f.items ?? []) {
    if (ids.has(i.id))
      raise(ctx, "validation.precondition_failed", `Two conditions use the id ${i.id}.`, { reason: "duplicate_item" });
    ids.add(i.id);
  }
}
/** A question to a connected app or an outside tool goes out with the Space's or the lead's key and carries whatever text the source holds, so only the owner's own press chooses one: never an agent, an admin or the MCP door. */
function mustChooseOutside(ctx: GoalsCtx): never {
  raise(
    ctx,
    "validation.precondition_failed",
    "Only the owner of a goal can choose a connected app or an outside tool as what it counts, in Vyre itself. Use another source, or a number the owner sets.",
    { reason: "owner_press_only", field: "finish.source" },
  );
}
function checkPermissions(ctx: GoalsCtx, ps: Permission[]): Permission[] {
  for (const p of ps)
    if ((p.act as string) === "pay")
      raise(ctx, "validation.precondition_failed", "Sending money always asks.", { reason: "money" });
  return ps.map((p) => {
    const label = p.label.trim();
    if (!label || label.length > 200)
      raise(ctx, "validation.bad_input", "Say in one line, at most 200 letters, what a permission is for.", { field: "permissions" });
    return { act: p.act, target: p.target, label, granted: false };
  });
}
/** A goal's check-ins and deadline read in one zone. A goal is a shared thing, so it starts in the Space's time zone; a Space with none yet gives the owner's own. */
async function zoneOf(ctx: GoalsCtx): Promise<string> {
  const space = await tryCall<{ space?: { timezone?: unknown } }>(ctx, "spaces.get", {});
  if (typeof space?.space?.timezone === "string" && validZone(space.space.timezone)) return space.space.timezone;
  const r = await tryCall<{ row?: { value?: unknown } }>(ctx, "settings.get", { key: "profile.timezone" });
  return typeof r?.row?.value === "string" && r.row.value !== "" ? r.row.value : "UTC";
}
function overlaps(ctx: GoalsCtx, g: Goal): Array<{ goalId: string; title: string; recordId: string }> {
  const found: Array<{ goalId: string; title: string; recordId: string }> = [];
  for (const recordId of g.recordIds) {
    for (const r of ctx.db.all(
      "SELECT goal_id FROM goals_link WHERE record_id = ? AND goal_id <> ?",
      recordId,
      g.id,
    ) as Array<{ goal_id: string }>) {
      const other = getGoal(ctx.db, r.goal_id);
      if (other && (LIVE.has(other.status) || other.status === "paused"))
        found.push({ goalId: other.id, title: other.title, recordId });
    }
  }
  return found;
}
function link(ctx: GoalsCtx, g: Goal): void {
  ctx.db.run("DELETE FROM goals_link WHERE goal_id = ?", g.id);
  for (const r of g.recordIds)
    ctx.db.run("INSERT OR IGNORE INTO goals_link (goal_id, record_id) VALUES (?, ?)", g.id, r);
}

function draftPlanOf(ctx: GoalsCtx, g: Goal): PlanChild[] {
  const row = ctx.db.all("SELECT result FROM goals_step WHERE goal_id = ? AND step_id = 'draft:plan'", g.id)[0] as
    | { result?: string }
    | undefined;
  try {
    return JSON.parse(row?.result ?? "[]") as PlanChild[];
  } catch {
    return [];
  }
}
function saveDraftPlan(ctx: GoalsCtx, g: Goal, plan: PlanChild[]): void {
  ctx.db.run(
    "INSERT OR REPLACE INTO goals_step (goal_id, step_id, title, state, result, by, at) VALUES (?, 'draft:plan', 'The drafted plan', 'started', ?, ?, ?)",
    g.id,
    JSON.stringify(plan),
    ctx.principal.id,
    ctx.now(),
  );
}

/** A goal keeps only helpers, records and a project its saver may use (F47 audit): what a later save leaves as it was is not asked again. A trusted service saves for a person elsewhere, and is not asked. */
function mustUseNamed(ctx: GoalsCtx, input: In, was?: Goal): void {
  if (isSystem(ctx)) return;
  const refuse = (kind: "agent" | "record" | "project", id: string, field: string): void => {
    const words = cannotUse(ctx, kind, id);
    if (words) raise(ctx, "validation.precondition_failed", words, { reason: "not_yours", field });
  };
  for (const h of (input.helpers ?? []) as Who[])
    if (h.kind === "agent" && !was?.helpers.some((x) => x.kind === "agent" && x.id === h.id))
      refuse("agent", h.id, "helpers");
  for (const r of (input.recordIds ?? []) as string[])
    if (!was?.recordIds.includes(r)) refuse("record", r, "recordIds");
  if (input.projectId !== undefined && input.projectId !== was?.projectId) {
    refuse("project", input.projectId, "projectId");
    // a project's goal is told to its agents as the project's own, so seeing the project is not enough to give it one
    // asked of the person, so an agent drafting for them can; an agent has no right of its own to change a project
    if (ctx.mayAll?.([me(ctx)], { perm: null, level: "manage" }, { type: "project", id: input.projectId }) !== true)
      raise(ctx, "validation.precondition_failed", "Only somebody who can change this project can give it a goal.", { reason: "not_yours", field: "projectId" });
  }
}

/** The words of a goal an agent works by. */
const WORK_WORDS: ReadonlySet<string> = new Set(["title", "outcome", "finish", "plan"]);
/** Whose word the work of this goal is, for the turns it starts (modules/engine/word.ts). It fails loud: words that changed must not stay marked as the person's. */
async function saveWord(ctx: GoalsCtx, g: Goal, made: boolean): Promise<void> {
  await ctx.call?.("host.hook.call.engine.set_word", { input: { id: g.id, ...(g.threadId ? { threadId: g.threadId } : {}), made } });
}

export async function create(ctx: GoalsCtx, input: In) {
  ensure(ctx.db);
  const owner: string = input.owner ?? (me(ctx).startsWith("usr_") ? me(ctx) : "");
  if (!owner.startsWith("usr_"))
    raise(ctx, "validation.precondition_failed", "A goal belongs to a person: say who owns it.", {
      reason: "no_owner",
    });
  // an agent drafts for the person it works for, never for someone else
  if (owner !== me(ctx) && !isSystem(ctx) && !isAdmin(ctx))
    raise(ctx, "validation.precondition_failed", "You can only make a goal for yourself.", { reason: "not_owner" });
  checkFinish(ctx, input.finish as Finish);
  const chosen = (input.finish as Finish).source;
  const press = isOwnerPress(ctx, { owner } as Goal);
  if (chosen && !press) {
    if (sendsOut(chosen)) mustChooseOutside(ctx);
    input.finish = { ...input.finish, source: namedByVyre(chosen) };
  }
  mustUseNamed(ctx, input);
  if (input.deadline <= ctx.now())
    raise(ctx, "validation.precondition_failed", "The deadline has passed. Call again with a deadline that is still ahead.", { reason: "deadline_past" });
  const agent = await tryCall<{ agent?: { runtime?: string } }>(ctx, "agents.get", { agentId: input.leadAgentId });
  if (ctx.call && !agent?.agent)
    raise(ctx, "validation.not_found", "That agent does not exist.", { agentId: input.leadAgentId });
  if (agent?.agent?.runtime === "outside")
    raise(
      ctx,
      "validation.precondition_failed",
      "The lead of a goal works inside Vyre; an outside agent can be a helper.",
      { reason: "outside_lead" },
    );
  const now = ctx.now();
  // a person starting their own goal may say it began in the past (a goal brought in from before Vyre); an agent's draft never does
  let began = now;
  if (input.startedAt !== undefined) {
    if (ctx.principal.kind !== "person" || (input.owner !== undefined && input.owner !== ctx.principal.id))
      raise(ctx, "validation.precondition_failed", "Only a person starting their own goal gives it a past start.", {
        reason: "start_person_only",
      });
    if (!(input.startedAt < now))
      raise(ctx, "validation.precondition_failed", "A past start needs a time in the past.", { reason: "not_past" });
    began = input.startedAt;
  }
  const g: Goal = clean({
    id: newGoalId(),
    title: String(input.title).trim(),
    outcome: input.outcome,
    finish: input.finish as Finish,
    deadline: input.deadline,
    owner,
    leadAgentId: input.leadAgentId,
    helpers: (input.helpers ?? []) as Who[],
    projectId: input.projectId,
    recordIds: input.recordIds ?? [],
    budget: input.budget ?? {},
    rhythm: input.rhythm ?? { every: "day", at: "09:00" },
    zone: input.zone ?? (await zoneOf(ctx)),
    quiet: input.quiet === undefined ? QUIET : input.quiet,
    permissions: checkPermissions(ctx, input.permissions ?? []),
    status: "draft",
    sourceThreadId: input.sourceThreadId ?? ctx.thread,
    readFails: 0,
    checkins: 0,
    flatCheckins: 0,
    stuckAfter: input.stuckAfter ?? 3,
    spentMicros: 0,
    turns: 0,
    budgetWarned: false,
    sourceBy: press ? owner : undefined,
    createdBy: ctx.principal.id,
    createdAt: began,
    updatedAt: now,
    version: 0,
  }) as Goal;
  if (g.finish.kind === "checklist") g.finish.items = (g.finish.items ?? []).map((i) => ({ ...i, done: false }));
  saveGoal(ctx, g);
  link(ctx, g);
  const seated: Seat[] = [];
  await ensureThread(ctx, g, seated);
  await saveWord(ctx, g, true);
  emit(ctx, g, "goal.created", { title: g.title, owner: g.owner, leadAgentId: g.leadAgentId, status: g.status });
  note(
    ctx,
    g.id,
    "created",
    ctx.principal.kind === "agent" && ctx.principal.id !== owner
      ? `${whoToken(ctx.principal.id)} ${isOwner(ctx, g) && input.start !== false ? "made" : "drafted"} this goal for ${whoToken(owner)}.`
      : `${whoToken(owner)} made this goal.`,
  );
  const found = overlaps(ctx, g);
  for (const o of found)
    note(
      ctx,
      g.id,
      "overlap",
      `Uses the same record as "${o.title}". Work on it goes through tasks, one at a time.`,
      o.goalId,
    );
  // the owner (in the app, or an outside agent under their setup grant) starts it at once; an agent's draft waits for the owner's press on its card
  const plan = (input.plan ?? []) as PlanChild[];
  if (isOwnerPress(ctx, g)) g.permissions = g.permissions.map((p) => ({ ...p, granted: true }));
  if (isOwner(ctx, g) && input.start !== false) await startGoal(ctx, g, { press: isOwnerPress(ctx, g), plan });
  else {
    g.permissions = g.permissions.map((p) => ({ ...p, granted: false }));
    ctx.db.run(
      "INSERT OR REPLACE INTO goals_step (goal_id, step_id, title, state, result, by, at) VALUES (?, 'draft:plan', 'The drafted plan', 'started', ?, ?, ?)",
      g.id,
      JSON.stringify(plan),
      ctx.principal.id,
      now,
    );
    const where = g.sourceThreadId ?? g.threadId;
    if (where)
      await tryCall(ctx, "chat.post", {
        threadId: where,
        body: `Goal drafted: ${g.title}. ${g.finish.line}.`,
        idempotencyKey: `goal-draft:${g.id}`,
        blocks: [
          {
            type: "goal",
            v: 1,
            data: clean({
              goalId: g.id,
              threadId: g.threadId ?? where,
              kind: "draft",
              title: g.title,
              line: g.finish.line,
              status: g.status,
              deadline: g.deadline,
              target: g.finish.target,
              unit: g.finish.unit,
              plan: plan.map((c) => `${c.title} (${c.why})`),
              permissions: allowsList(g.permissions),
            }),
          },
        ],
      });
  }
  dispatch(ctx, g);
  saveGoal(ctx, g);
  return {
    ...out(ctx, g),
    overlaps: found,
    seated,
    plan: { drafted: !LIVE.has(g.status) ? plan.length : 0, attached: LIVE.has(g.status) ? plan.length : 0 },
  };
}

/** A held start that somebody said yes to: only the owner's yes counts, and only for the goal as the question showed it. */
async function mustBeOwnersYes(ctx: GoalsCtx, g: Goal, shown: unknown): Promise<void> {
  if (ctx.approvedBy !== g.owner) {
    const name = (
      await tryCall<{ principal?: { name?: unknown } }>(ctx, "access.principals.get", {
        principal: { kind: "person", id: g.owner },
      })
    )?.principal?.name;
    const who = typeof name === "string" && name !== "" && name !== g.owner ? name : "the person who owns it";
    raise(ctx, "validation.precondition_failed", `${g.status === "draft" ? "The goal is still a draft. Only" : "The goal is still paused. Only"} ${who} can start it.`, {
      reason: "owner_only",
    });
  }
  const now = await goalTerms({ ...out(ctx, g), draftPlan: draftPlanOf(ctx, g) });
  // `may` is the Gate's own line on the card, not a term of the goal
  const { may: _may, ...terms } = (shown ?? {}) as Record<string, unknown>;
  if (!now || !sameTerms(terms, now))
    raise(ctx, "validation.precondition_failed", "The goal changed after it was shown, so it did not start. Ask again.", {
      reason: "goal_changed",
    });
}

export async function confirm(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  const afterYes = ctx.callerCap === "gate.release";
  const asked = afterYes || isOwner(ctx, g) ? undefined : await ownerAsked(ctx, g.owner);
  if (!afterYes && !isOwner(ctx, g) && !asked)
    raise(
      ctx,
      "validation.precondition_failed",
      "Only the owner starts a goal. An agent may start it only in a turn the owner began with their own message. This needs the owner's own message. Carry on without it and mention it once at your next check-in; the Start button is on the goal card for them. Do not ask each time.",
      { reason: "owner_only" },
    );
  if (g.status !== "draft")
    raise(ctx, "validation.precondition_failed", `This goal is ${g.status} already.`, { reason: "not_draft" });
  mustHaveLead(ctx, g);
  if (afterYes) await mustBeOwnersYes(ctx, g, input.shown);
  rememberAsked(ctx, asked);
  await saveWord(ctx, g, true);
  const press = !afterYes && isOwnerPress(ctx, g);
  const pick = input.permissions as string[] | undefined;
  g.permissions = g.permissions.map((p) => ({
    ...p,
    granted: press && (pick === undefined || pick.includes(p.label)),
  }));
  const row = ctx.db.all("SELECT result FROM goals_step WHERE goal_id = ? AND step_id = 'draft:plan'", g.id)[0] as
    | { result?: string }
    | undefined;
  let plan: PlanChild[] = [];
  try {
    plan = JSON.parse(row?.result ?? "[]") as PlanChild[];
  } catch {
    plan = [];
  }
  ctx.db.run(
    "UPDATE goals_step SET state = 'done', done_at = ? WHERE goal_id = ? AND step_id = 'draft:plan'",
    ctx.now(),
    g.id,
  );
  await startGoal(ctx, g, { press, plan });
  dispatch(ctx, g);
  saveGoal(ctx, g);
  return out(ctx, g);
}

/** Of these chats, the ones the caller may open. Each is asked about once. */
async function openable(ctx: GoalsCtx, threadIds: Array<string | undefined>): Promise<Set<string>> {
  const ids = [...new Set(threadIds.filter((x) => x !== undefined))];
  const got = await Promise.all(ids.map((threadId) => tryCall(ctx, "threads.get", { threadId })));
  return new Set(ids.filter((_, i) => got[i] !== undefined));
}

export async function get(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  // the plan as it stands: the goal keeps its tasks' states from their events; each is read again here for its holder and whether it is blocked
  const tasks: Array<Record<string, unknown>> = [];
  const chats: Array<[string | undefined, string | undefined]> = [];
  for (const t of planTasks(ctx, g.id).slice(0, 60)) {
    const got = (
      await tryCall<{
        task?: { id: string; key?: string; title: string; state: string; assigned?: Who; blocked?: boolean; threadId?: string; workerThread?: string; updatedAt?: number };
      }>(ctx, "tasks.get", { taskId: t.taskId })
    )?.task;
    chats.push([got?.workerThread, got?.threadId]);
    const crit = criteriaOf(ctx, g.id, t.taskId);
    tasks.push(
      clean({
        taskId: t.taskId,
        key: got?.key ?? t.key,
        title: got?.title ?? t.title,
        state: got?.state ?? t.state,
        assigned: got?.assigned,
        blocked: got?.blocked === true,
        // stopping a goal withdraws its open work: that work was cut off, unlike a step somebody withdrew before
        ...(g.status === "stopped" && got?.state === "canceled" && (got.updatedAt ?? 0) >= (g.endedAt ?? Infinity) ? { left: true } : {}),
        ...(crit.items.length ? { criteria: crit.items, setBy: crit.setBy } : {}),
      }),
    );
  }
  const open = await openable(ctx, [g.threadId, ...chats.flat()]);
  tasks.forEach((t, i) => {
    const threadId = chats[i]!.find((c) => c !== undefined && open.has(c));
    if (threadId) t.threadId = threadId;
  });
  // the goal's own chat may be deleted, or closed to this reader: it is not named to someone it would not open for
  const goal: Record<string, unknown> = out(ctx, g).goal;
  if (g.threadId && !open.has(g.threadId)) delete goal["threadId"];
  return {
    goal,
    tasks,
    ...(g.status === "draft" ? { draftPlan: draftPlanOf(ctx, g) } : {}),
    waiting: waits(ctx, g.id),
    activity: await worded(ctx, g, activity(ctx.db, g.id, 30, undefined, isAdmin(ctx))),
    readings: readings(ctx.db, g.id),
  };
}

/** The ids of the archived projects the asker is in. */
async function archived(ctx: GoalsCtx): Promise<Set<string>> {
  const ids = new Set<string>();
  let cursor: string | undefined;
  do {
    const r = await tryCall<{ projects?: Array<{ projectId: string }>; next?: string }>(ctx, "projects.list", { archived: true, limit: 100, ...(cursor ? { cursor } : {}) });
    for (const p of r?.projects ?? []) ids.add(p.projectId);
    cursor = r?.next;
  } while (cursor);
  return ids;
}

export async function list(ctx: GoalsCtx, input: In) {
  ensure(ctx.db);
  const who = me(ctx);
  let goals: Goal[];
  switch (input.scope) {
    case "mine":
      goals = allGoals(ctx.db, "owner = ? OR created_by = ?", who, ctx.principal.id);
      break;
    case "helping":
      goals = allGoals(ctx.db).filter(
        (g) => g.leadAgentId === ctx.principal.id || g.helpers.some((h) => h.id === who || h.id === ctx.principal.id),
      );
      break;
    case "project":
      goals = input.projectId ? allGoals(ctx.db, "project_id = ?", input.projectId) : [];
      break;
    case "record":
      goals = input.recordId
        ? allGoals(ctx.db, "id IN (SELECT goal_id FROM goals_link WHERE record_id = ?)", input.recordId)
        : [];
      break;
    case "task": {
      const t = input.taskId ? goalOfTask(ctx.db, input.taskId) : undefined;
      goals = t ? allGoals(ctx.db, "id = ?", t.goalId) : [];
      break;
    }
    default:
      goals = allGoals(ctx.db);
  }
  // an archived project leaves the lists, and its goals with it; asked by the project, a record or a task, they are still read
  const gone = input.scope === "project" || input.scope === "record" || input.scope === "task" ? new Set<string>() : await archived(ctx);
  const seen = goals
    .filter((g) => !gone.has(g.projectId ?? ""))
    .filter((g) => {
      try {
        visible(ctx, g.id);
        return true;
      } catch {
        return false;
      }
    })
    .filter((g) => input.open !== true || !ENDED.has(g.status));
  return {
    goals: await Promise.all(
      seen.map(async (g) => ({ ...lineOut(g, taskCounts(ctx, g.id), extrasOf(ctx, g)), ...(await cardOf(ctx, g)) })),
    ),
  };
}

/** Every goal of a project, counted without regard to who may open it; a number only. A manager of the project or the system may ask, anyone else is told there is no such project. */
export async function count(ctx: GoalsCtx, input: In) {
  ensure(ctx.db);
  const manager =
    ctx.authorize?.({ perm: null, level: "manage" }, { type: "project", id: input.projectId }).effect === "allow";
  if (!isSystem(ctx) && !manager) raise(ctx, "validation.not_found", "That project does not exist.");
  return { count: allGoals(ctx.db, "project_id = ?", input.projectId).length };
}

/** A person's sign-in is back. A check-in of theirs that waited for a yes to a paid key can run on that sign-in, so it is asked now and not at its hour. A check-in that waits for anything else keeps its time. */
export async function keyBack(ctx: GoalsCtx, input: In) {
  ensure(ctx.db);
  if (!isSystem(ctx)) raise(ctx, "permission.no_grant", "That is for the server, not for a person.", { reason: "system_call" });
  let started = 0;
  for (const g of allGoals(ctx.db, "owner = ?", input.personId)) {
    if (ENDED.has(g.status) || g.status === "paused" || blockOf(ctx.db, g.id)?.code !== "paid_fallback") continue;
    if (!resumeBlock(ctx, g)) continue;
    saveGoal(ctx, g);
    dispatch(ctx, g);
    started++;
  }
  return { started };
}

/** The budgets of a project's open goals, numbers only, whoever may open them: what the budget door counts a project's spend against. Only the server may ask; a person or an agent is told it is not theirs. */
export async function projectBudgets(ctx: GoalsCtx, input: In) {
  ensure(ctx.db);
  if (!isSystem(ctx)) raise(ctx, "permission.no_grant", "That is for the server, not for a person.", { reason: "system_call" });
  const goals = openBudgets(ctx.db, input.projectId).map((g) => ({ goalId: g.id, budgetMicros: g.budget.spendMicros as number, startedAt: g.createdAt }));
  return { goals };
}

/** The owner pressed Done on the budget card: the goal's budget rises to the amount on it (never down), and a goal the budget paused goes on. */
export async function raiseFromCard(ctx: GoalsCtx, g: Goal, cardTaskId: string): Promise<void> {
  const pending = g.pendingRaise;
  const before = g.budget.spendMicros ?? 0;
  delete g.budgetTaskId;
  delete g.pendingRaise;
  // only the raise this card offered, and only while the goal's budget is still what it was when the card was made: otherwise nothing is raised, and the next refusal makes a fresh card
  if (!pending || pending.cardTaskId !== cardTaskId || pending.fromMicros !== before) return;
  const to = pending.toMicros;
  if (!(Number.isFinite(to) && to > before)) return;
  g.budget = { ...g.budget, spendMicros: to };
  g.budgetWarned = false;
  note(ctx, g.id, "budget", `${whoToken(g.owner)} raised the budget from ${money(before)} to ${money(to)}.`);
  emit(ctx, g, "goal.updated", { fields: ["budget"], by: g.owner });
  if (g.status === "paused" && g.statusReason?.startsWith("The budget is used") && !overBudget(g)) await resumeGoal(ctx, g, "budget_raised");
  saveGoal(ctx, g);
}

/** The goal and the amount a budget card would raise it to, from the goal's record: what the approval of an agent's press says. Only the server may ask; a task that is not the goal's current card has nothing. */
export async function pendingRaise(ctx: GoalsCtx, input: In) {
  ensure(ctx.db);
  if (!isSystem(ctx)) raise(ctx, "permission.no_grant", "That is for the server, not for a person.", { reason: "system_call" });
  const known = goalOfTask(ctx.db, String(input.taskId));
  const g = known ? getGoal(ctx.db, known.goalId) : undefined;
  const p = g?.pendingRaise;
  if (!g || !p || p.cardTaskId !== input.taskId || g.budgetTaskId !== input.taskId) return {};
  return { goal: g.title, toMicros: p.toMicros };
}

export async function activityList(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  return { activity: await worded(ctx, g, activity(ctx.db, g.id, input.limit ?? 50, input.before, isAdmin(ctx))) };
}

/** What an agent the owner asked may change in a goal: its words, deadline and rhythm. Who owns it, what it may do on its own, whom it seats and what it may spend are the owner's own press on the goal's page. */
const ASKED_MAY = new Set([
  "goalId",
  "title",
  "outcome",
  "finish",
  "deadline",
  "rhythm",
  "quiet",
  "zone",
  "stuckAfter",
  "recordIds",
  "plan",
  "idempotencyKey",
  // the version the agent last read, filled in by the tool layer: a precondition that can only refuse a stale write, never a power over the goal
  "expectedUpdatedAt",
]);
const ASKED_WORDS: Record<string, string> = {
  owner: "owner",
  permissions: "standing permissions",
  helpers: "helpers",
  leadAgentId: "lead agent",
  budget: "budget",
  projectId: "project (it opens the goal to the project's members and files its folder there)",
};
const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** A finish line changes in its words only: the line, and each condition's text. The number, its source, its direction and the conditions themselves stay. */
function finishWordsOnly(old: Finish, next: Finish): boolean {
  const strip = (f: Finish) => ({ ...f, line: undefined, items: (f.items ?? []).map((i) => i.id) });
  return sameJson(strip(old), strip(next)) && (old.items ?? []).length === (next.items ?? []).length;
}
async function ownerName(ctx: GoalsCtx, g: Goal): Promise<string> {
  const n = (
    await tryCall<{ principal?: { name?: unknown } }>(ctx, "access.principals.get", {
      principal: { kind: "person", id: g.owner },
    })
  )?.principal?.name;
  return typeof n === "string" && n !== "" ? n : "The owner";
}
export async function checkAskedFields(ctx: GoalsCtx, g: Goal, input: In): Promise<void> {
  const refuse = async (what: string): Promise<never> =>
    raise(
      ctx,
      "validation.precondition_failed",
      `${await ownerName(ctx, g)} changes the ${what} on the goal's page. An agent can change a goal's words, deadline and check-in rhythm.`,
      { reason: "owner_press_only", field: what },
    );
  for (const k of Object.keys(input)) {
    if (input[k] === undefined || ASKED_MAY.has(k)) continue;
    if (k === "budget") {
      const was = g.budget,
        now = input.budget as { spendMicros?: number; turns?: number };
      const raised = (a: number | undefined, b: number | undefined): boolean =>
        a === undefined ? false : b === undefined || b > a;
      if (raised(was.spendMicros, now.spendMicros) || raised(was.turns, now.turns)) await refuse("budget");
      continue;
    }
    await refuse(ASKED_WORDS[k] ?? k);
  }
  if (input.finish && !finishWordsOnly(g.finish, input.finish as Finish))
    await refuse("finish line (its number, source or conditions)");
  // slower check-ins are free; faster ones are the owner's spend, so an agent may speed them up only on a goal with a budget cap, and never past once an hour
  if (input.rhythm) {
    const minutes = (r: { every: string; hours?: number }): number =>
      r.every === "hours" ? (r.hours ?? 24) * 60 : r.every === "week" ? 7 * 1440 : 1440;
    if (minutes(input.rhythm) < minutes(g.rhythm)) {
      const capped = g.budget.spendMicros !== undefined || g.budget.turns !== undefined;
      if (!capped || minutes(input.rhythm) < 60) {
        raise(
          ctx,
          "validation.precondition_failed",
          `${await ownerName(ctx, g)} makes check-ins more frequent on the goal's page${capped ? ", and never more often than once an hour" : ", unless the goal has a budget"}. An agent can make them less frequent.`,
          { reason: "owner_press_only", field: "check-in rhythm" },
        );
      }
    }
  }
}

export async function update(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  const asked = await mustControl(ctx, g);
  // a yes on the card reaches as far as the owner's own message does, and no further
  if (asked || ownerReleased(ctx, g.owner)) await checkAskedFields(ctx, g, input);
  mustUseNamed(ctx, input, g);
  // a caller that read the goal at updatedAt N is refused when it has changed since (F50); nothing is checked without it
  if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== g.updatedAt)
    raise(
      ctx,
      "validation.version_conflict",
      "This changed after it was read, so this change was not saved. Read it again and redo the change.",
    );
  const fields: string[] = [];
  const wasHelpers = g.helpers;
  const set = <K extends keyof Goal>(k: K, v: Goal[K] | undefined, name = String(k)): void => {
    if (v !== undefined) {
      g[k] = v;
      fields.push(name);
    }
  };
  if (input.finish) {
    checkFinish(ctx, input.finish as Finish);
    // the source is read with the owner's access, so choosing it is the owner's alone: an admin who could change it would read through the owner's eyes
    const next = input.finish.source as Finish["source"];
    const press = isOwnerPress(ctx, g);
    const same = readsSame(g.finish.source, next);
    if (sendsOut(next) && !same && !press) mustChooseOutside(ctx);
    if (isOwner(ctx, g)) {
      // saving a finish line agrees to what it counts, but not to a connected app or an outside tool somebody else chose: the owner has not seen what is sent to it
      if (!sendsOut(next) || !same) g.sourceBy = g.owner;
      if (next && !press && !sameJson(g.finish.source, next)) input.finish = { ...input.finish, source: namedByVyre(next) };
    } else if (!isSystem(ctx) && !sameJson(g.finish.source, next))
      raise(
        ctx,
        "validation.precondition_failed",
        "Only the owner of a goal changes where its number comes from.",
        { reason: "owner_only", field: "finish.source" },
      );
    if (input.finish.kind === "checklist")
      input.finish.items = input.finish.items.map((i: { id: string; done?: boolean }) => ({
        ...i,
        done: (g.finish.items ?? []).find((o) => o.id === i.id)?.done ?? false,
      }));
  }
  set("title", input.title?.trim());
  set("outcome", input.outcome);
  set("finish", input.finish);
  if (input.finish && isOwner(ctx, g)) await agreeNumber(ctx, g);
  set("deadline", input.deadline);
  set("rhythm", input.rhythm);
  set("zone", input.zone);
  set("helpers", input.helpers);
  set("recordIds", input.recordIds);
  set("stuckAfter", input.stuckAfter);
  const wasLead = g.leadAgentId,
    wasOwner = g.owner;
  if (input.leadAgentId !== undefined && input.leadAgentId !== g.leadAgentId) {
    if (ENDED.has(g.status))
      raise(ctx, "validation.precondition_failed", `A ${g.status} goal keeps its lead.`, { reason: "ended" });
    const agent = await tryCall<{ agent?: { runtime?: string } }>(ctx, "agents.get", { agentId: input.leadAgentId });
    if (ctx.call && !agent?.agent)
      raise(ctx, "validation.not_found", "That agent does not exist.", { agentId: input.leadAgentId });
    if (agent?.agent?.runtime === "outside")
      raise(
        ctx,
        "validation.precondition_failed",
        "The lead of a goal works inside Vyre; an outside agent can be a helper.",
        { reason: "outside_lead" },
      );
    // an outside tool is looked up among the lead's own servers, so another lead is another source
    if (g.finish.source?.kind === "mcp" && !isOwner(ctx, g) && !isSystem(ctx)) delete g.sourceBy;
    g.leadAgentId = input.leadAgentId;
    fields.push("lead");
  }
  if (input.owner !== undefined && input.owner !== g.owner) {
    if (ENDED.has(g.status))
      raise(ctx, "validation.precondition_failed", `A ${g.status} goal keeps its owner.`, { reason: "ended" });
    if (!String(input.owner).startsWith("usr_"))
      raise(ctx, "validation.precondition_failed", "A goal belongs to a person: say who owns it.", {
        reason: "no_owner",
      });
    g.owner = input.owner;
    // nor does what was agreed about its number, also when the goal comes back: whoever had it meanwhile could have changed what is read
    delete g.sourceBy;
    fields.push("owner");
    // what the old owner allowed does not carry over: the new owner presses Start or grants again
    g.permissions = g.permissions.map((p) => ({ ...p, granted: false }));
  }
  if (input.plan !== undefined) {
    if (g.status !== "draft")
      raise(
        ctx,
        "validation.precondition_failed",
        "Only a draft has a plan to rewrite; a running goal's steps are its tasks.",
        { reason: "not_draft" },
      );
    fields.push("plan");
  }
  if (input.quiet !== undefined) {
    g.quiet = input.quiet;
    fields.push("quiet");
  }
  if (input.projectId !== undefined) {
    if (input.projectId === null) delete g.projectId;
    else g.projectId = input.projectId;
    fields.push("projectId");
  }
  const budgetBefore = g.budget;
  if (input.budget) {
    g.budget = input.budget;
    fields.push("budget");
    g.budgetWarned = false;
  }
  // a card made for another budget or another owner can raise nothing any more, and a No to it says nothing about the new one
  const askAgain = g.budget.spendMicros !== budgetBefore.spendMicros || g.budget.turns !== budgetBefore.turns || g.owner !== wasOwner;
  const staleCard = askAgain ? g.budgetTaskId : undefined;
  if (askAgain) {
    delete g.budgetTaskId;
    delete g.pendingRaise;
  }
  // the card that says the goal is stuck asks its owner: the new one gets their own with the clock's next look
  const stuckCard = g.owner !== wasOwner ? g.stuckTaskId : undefined;
  if (stuckCard) delete g.stuckTaskId;
  let pressGrants = false;
  if (input.permissions) {
    const press = isOwnerPress(ctx, g);
    g.permissions = checkPermissions(ctx, input.permissions).map((p) => ({ ...p, granted: press }));
    fields.push("permissions");
    pressGrants = press;
  }
  if (fields.length === 0) return out(ctx, g);
  if (input.deadline !== undefined && input.deadline <= ctx.now())
    raise(ctx, "validation.precondition_failed", "The deadline has passed. Call again with a deadline that is still ahead.", { reason: "deadline_past" });
  if (ctx.call && ctx.principal.id !== wasOwner && !isSystem(ctx)) {
    const joins = g.helpers.some((n) => !wasHelpers.some((o) => o.kind === n.kind && o.id === n.id));
    if ((g.owner !== wasOwner || joins) && !(await maySeatOthers(ctx, g, wasOwner)))
      raise(ctx, "validation.precondition_failed", "You are not in this goal's chat, so only its owner can change who owns it or add helpers.", { reason: "owner_only" });
  }
  if (g.leadAgentId !== wasLead) {
    // somebody else than the owner may not reach the goal's chat or main task: then nothing changes, never the name alone. With its chat deleted, an admin's own agent would sit in the owner's next one
    if (ctx.call && ctx.principal.id !== wasOwner && !((g.threadId || asked || isSystem(ctx)) && (await mayMoveLead(ctx, g))))
      raise(ctx, "validation.precondition_failed", "Only the owner of this goal can give it another lead.", { reason: "owner_only" });
    if (g.status === "paused" && g.statusReason === NEEDS_LEAD) setStatus(ctx, g, "paused", "It has a new lead. Resume it to go on.");
  }
  if ((input.rhythm || input.zone || input.quiet !== undefined) && LIVE.has(g.status))
    g.nextCheckinAt = nextCheckin(g, ctx.now());
  if (input.recordIds) link(ctx, g);
  if (input.title && g.folderId)
    await tryCall(ctx, "files.folder.rename", {
      folderId: g.folderId,
      name: g.title.replace(/[/\\]/g, "-").slice(0, 120),
    });
  if (input.title && g.rootTaskId) await tryCall(ctx, "tasks.update", { taskId: g.rootTaskId, title: g.title });
  let seated: Seat[] | undefined;
  if (g.leadAgentId !== wasLead) {
    if (g.threadId && !g.helpers.some((h) => h.kind === "agent" && h.id === wasLead))
      await tryCall(ctx, "threads.remove_agent", { threadId: g.threadId, agentId: wasLead });
    if (g.threadId) await tryCall(ctx, "threads.add_agent", { threadId: g.threadId, agentId: g.leadAgentId, mode: "lead" });
    if (!(await giveRoot(ctx, g))) note(ctx, g.id, "error", `The main task stays with ${whoToken(wasLead)}: it could not be given to the new lead.`);
  }
  if (input.helpers || g.owner !== wasOwner || g.leadAgentId !== wasLead) {
    seated = await seat(ctx, g);
    await shareFolder(ctx, g);
  }
  if (g.owner !== wasOwner) await syncGrants(ctx, g, { press: false });
  if (fields.some((f) => WORK_WORDS.has(f))) await saveWord(ctx, g, false);
  // like the goal's other words: kept only when nothing refused this edit and whose word it is was written down
  if (input.plan !== undefined) saveDraftPlan(ctx, g, input.plan as PlanChild[]);
  emit(ctx, g, "goal.updated", { fields, by: ctx.principal.id });
  note(ctx, g.id, "edit", said(ctx, `changed the ${andList(fields.map((f) => `${FIELD_WORDS[f] ?? f}`))}.`));
  if (input.finish && LIVE.has(g.status)) {
    delete g.startValue;
    await readNow(ctx, g, "edit");
  }
  if (input.permissions) await syncGrants(ctx, g, { press: pressGrants });
  // a raised budget lets a goal the budget paused go on
  if (input.budget && g.status === "paused" && g.statusReason?.startsWith("The budget is used") && !overBudget(g)) {
    await resumeGoal(ctx, g, "budget_raised");
    note(
      ctx,
      g.id,
      "budget",
      said(
        ctx,
        `raised the budget from ${money(budgetBefore.spendMicros ?? 0)} to ${money(g.budget.spendMicros ?? 0)}.`,
      ),
    );
  }
  together(ctx, () => {
    if (g.owner !== wasOwner) askNewOwner(ctx, g);
    retire(ctx, staleCard);
    retire(ctx, stuckCard);
    if (askAgain && pausedOnBudget(g)) oweBudgetCard(ctx, g);
    saveGoal(ctx, g);
  });
  await closeRetired(ctx, g, "The goal's budget or owner changed.");
  return { ...out(ctx, g), ...(seated ? { seated } : {}) };
}
const overBudget = (g: Goal): boolean =>
  (g.budget.spendMicros !== undefined && spentOf(g) >= g.budget.spendMicros) ||
  (g.budget.turns !== undefined && g.turns >= g.budget.turns);

export async function pause(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  await mustControl(ctx, g);
  if (!LIVE.has(g.status))
    raise(ctx, "validation.precondition_failed", `A ${g.status} goal cannot be paused.`, { reason: "not_live" });
  setStatus(ctx, g, "paused", input.reason ?? "Paused.", true);
  g.pausedBy = ctx.actingFor ?? ctx.principal.id;
  await syncGrants(ctx, g);
  saveGoal(ctx, g);
  return out(ctx, g);
}
async function resumeGoal(ctx: GoalsCtx, g: Goal, reason: string): Promise<void> {
  setStatus(ctx, g, waits(ctx, g.id).length > 0 ? "waiting" : planTasks(ctx, g.id).length > 0 ? "active" : "planning");
  if (g.budgetTaskId) {
    await tryCall(ctx, "tasks.withdraw", { taskId: g.budgetTaskId, note: "The goal goes on." });
    delete g.budgetTaskId;
    delete g.pendingRaise;
  }
  // a question from before the pause is over: kept, it would stand in the way of the next one
  if (g.stuckTaskId) {
    await tryCall(ctx, "tasks.withdraw", { taskId: g.stuckTaskId, note: "The goal goes on." });
    delete g.stuckTaskId;
  }
  g.nextCheckinAt = nextCheckin(g, ctx.now());
  await syncGrants(ctx, g);
  const open = planTasks(ctx, g.id)
    .filter((t) => t.state !== "done" && t.state !== "canceled")
    .map((t) => t.taskId);
  emit(ctx, g, "goal.resumed", { taskIds: open, by: ctx.principal.id });
  queueWake(ctx, g, reason, undefined, `${reason}:${g.id}:${ctx.now()}`);
  // a check-in held back until a person did something is asked again now that a person let the goal go on; one that knows when its limit lifts waits for that
  const b = blockOf(ctx.db, g.id);
  if (b && b.until === undefined) resumeBlock(ctx, g);
  dispatch(ctx, g);
}
/** The main task goes to the goal's lead, asked as this caller. False when it could not. */
const giveRoot = async (ctx: GoalsCtx, g: Goal): Promise<boolean> =>
  !g.rootTaskId || !!(await tryCall(ctx, "tasks.assign", { taskId: g.rootTaskId, slot: "assigned", to: { kind: "agent", id: g.leadAgentId } }));
const opensChat = async (ctx: GoalsCtx, g: Goal): Promise<boolean> => !!(await tryCall(ctx, "threads.get", { threadId: g.threadId }));
/** Another lead comes in when this caller may open the goal's chat and give its main task away. */
const mayMoveLead = async (ctx: GoalsCtx, g: Goal): Promise<boolean> => (!g.threadId || (await opensChat(ctx, g))) && giveRoot(ctx, g);
/** Who is named owner or helper sits in the goal's chat, or in its next one when it was deleted. So somebody else than the owner names them only when they may open that chat, or when the owner is gone. */
async function maySeatOthers(ctx: GoalsCtx, g: Goal, owner: string): Promise<boolean> {
  if (g.threadId && (await opensChat(ctx, g))) return true;
  const r = await tryCall<{ principal?: { status?: string } }>(ctx, "access.principals.get", { principal: { kind: "person", id: owner } });
  return r?.principal?.status !== undefined && r.principal.status !== "active";
}
export async function resume(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  // the owner's yes on the card is their own word, for the goal as the card showed it
  const forOwner = ctx.approvedBy === g.owner || (ctx.actingFor ?? ctx.principal.id) === g.owner;
  if (ctx.callerCap === "gate.release" && forOwner) await mustBeOwnersYes(ctx, g, input.shown);
  else await mustControl(ctx, g);
  if (g.status !== "paused")
    raise(ctx, "validation.precondition_failed", "Only a paused goal resumes.", { reason: "not_paused" });
  if (overBudget(g))
    raise(ctx, "validation.precondition_failed", "The budget is used. Raise it first.", {
      reason: "over_budget",
    });
  mustHaveLead(ctx, g);
  // its chat was deleted: the lead is woken in a new one. Pressed by somebody else, the clock makes it as the owner, so nobody gets a seat by pressing
  if (!g.threadId && isOwner(ctx, g)) await ensureThread(ctx, g);
  // to press Resume, or to say yes to it, is to say: go on with this
  if (isOwnerPress(ctx, g) || ctx.approvedBy === g.owner) await saveWord(ctx, g, false);
  await resumeGoal(ctx, g, "resumed");
  saveGoal(ctx, g);
  return out(ctx, g);
}
/** Closes a goal that missed its date. It ended then, with its summary and the lead's last turn, so only what a missed goal leaves open is closed: a second ending would ask for a second retrospective. */
async function closeMissed(ctx: GoalsCtx, g: Goal, reason?: string): Promise<void> {
  g.ended = "stopped";
  setStatus(ctx, g, "stopped", reason);
  for (const t of planTasks(ctx, g.id))
    if (t.state !== "done" && t.state !== "canceled")
      await tryCall(ctx, "tasks.withdraw", { taskId: t.taskId, note: "The goal was stopped." });
}
export async function stop(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  await mustControl(ctx, g);
  if (g.status === "missed") {
    await closeMissed(ctx, g, input.reason);
    saveGoal(ctx, g);
    return out(ctx, g);
  }
  if (ENDED.has(g.status))
    raise(ctx, "validation.precondition_failed", `This goal is ${g.status} already.`, { reason: "ended" });
  // asked from a card that still showed it as missed: somebody gave it a new date since, and stopping can not be undone
  if (input.onlyMissed === true)
    raise(ctx, "validation.precondition_failed", "This goal has a new date and is running again. It was not closed.", { reason: "not_missed" });
  await endGoal(ctx, g, "stopped", input.reason ? `Stopped: ${input.reason}` : undefined);
  dispatch(ctx, g);
  saveGoal(ctx, g);
  return out(ctx, g);
}
export async function finish(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  if (!isOwner(ctx, g) && !isSystem(ctx) && !stewards(ctx, g))
    raise(ctx, "validation.precondition_failed", "Only the owner says a goal is done.", { reason: "owner_only" });
  if (ENDED.has(g.status))
    raise(ctx, "validation.precondition_failed", `This goal is ${g.status} already.`, { reason: "ended" });
  await endGoal(ctx, g, "done", input.note);
  dispatch(ctx, g);
  saveGoal(ctx, g);
  return out(ctx, g);
}
export async function extend(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  await mustControl(ctx, g);
  if (input.deadline <= ctx.now())
    raise(ctx, "validation.precondition_failed", "Pick a time that has not passed.", { reason: "deadline_past" });
  if (g.status === "done" || g.status === "stopped" || g.status === "draft")
    raise(ctx, "validation.precondition_failed", `A ${g.status} goal cannot be extended.`, {
      reason: "not_extendable",
    });
  if (g.status === "missed") mustHaveLead(ctx, g);
  g.deadline = input.deadline;
  emit(ctx, g, "goal.extended", { deadline: g.deadline, by: ctx.principal.id });
  note(ctx, g.id, "extended", said(ctx, `moved the deadline to ${atToken(g.deadline)}.`));
  if (g.status === "missed") {
    delete g.ended;
    delete g.endedAt;
    g.flatCheckins = 0;
    await resumeGoal(ctx, g, "extended");
    await openRoot(ctx, g);
  }
  if (g.rootTaskId) await tryCall(ctx, "tasks.update", { taskId: g.rootTaskId, due: g.deadline });
  saveGoal(ctx, g);
  return out(ctx, g);
}

export async function progress(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  if (input.refresh === true && LIVE.has(g.status) && (g.valueAt === undefined || ctx.now() - g.valueAt >= 60_000)) {
    await readNow(ctx, g, "asked");
    dispatch(ctx, g);
    saveGoal(ctx, g);
  }
  return { progress: progressOf(g, taskCounts(ctx, g.id)), readings: readings(ctx.db, g.id) };
}

export async function numberSet(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  if (input.at !== undefined) return enterReading(ctx, g, input);
  if (!isOwnerPress(ctx, g))
    raise(ctx, "validation.precondition_failed", "Only the owner sets this number, in Vyre.", {
      reason: "owner_press_only",
    });
  if (g.finish.kind !== "number" || g.finish.source?.kind !== "manual")
    raise(ctx, "validation.precondition_failed", "This goal reads its number from a source.", { reason: "not_manual" });
  const before = g.value;
  g.value = input.value;
  if (g.value !== before) {
    const of = `${g.value} of ${g.finish.target}${g.finish.unit ? ` ${g.finish.unit}` : ""}`;
    note(ctx, g.id, "number", said(ctx, before === undefined ? `set the number to ${of}.` : `changed the number from ${before} to ${of}.`));
  }
  await readNow(ctx, g, "owner");
  if (LIVE.has(g.status) && reached(g)) await endGoal(ctx, g, "done");
  dispatch(ctx, g);
  saveGoal(ctx, g);
  return out(ctx, g);
}
export async function checklistTick(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  if (!isOwnerPress(ctx, g))
    raise(ctx, "validation.precondition_failed", "Only the owner ticks a condition, in Vyre.", {
      reason: "owner_press_only",
    });
  const item = (g.finish.items ?? []).find((i) => i.id === input.itemId);
  if (g.finish.kind !== "checklist" || !item) raise(ctx, "validation.not_found", "That condition does not exist.");
  item.done = input.done === true;
  note(ctx, g.id, "checklist", `${item.done ? "Condition met" : "Condition reopened"}: ${item.text}`);
  emit(ctx, g, "goal.progress", {
    ok: true,
    value: (g.finish.items ?? []).filter((i) => i.done).length,
    target: (g.finish.items ?? []).length,
  });
  if (LIVE.has(g.status) && reached(g)) await endGoal(ctx, g, "done");
  dispatch(ctx, g);
  saveGoal(ctx, g);
  return out(ctx, g);
}

/** The lead (or the owner) adds steps to the plan. Every step says why. */
export async function plan(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  // the agent that drafted a goal may add to its plan before the owner presses Start
  const drafter = g.status === "draft" && g.createdBy === ctx.principal.id;
  if (!isLead(ctx, g) && !isOwner(ctx, g) && !isSystem(ctx) && !drafter)
    raise(ctx, "validation.precondition_failed", "The lead agent or the owner plans this goal.", {
      reason: "not_lead",
    });
  if (g.status === "draft") {
    // a draft has no tasks yet: the steps join the drafted plan and become tasks when the owner presses Start
    const incoming = input.children as PlanChild[];
    const keys = new Set(incoming.map((c) => c.key));
    const drafted = [...draftPlanOf(ctx, g).filter((c) => !keys.has(c.key)), ...incoming];
    saveDraftPlan(ctx, g, drafted);
    note(
      ctx,
      g.id,
      "plan",
      said(
        ctx,
        `added ${incoming.length} step${incoming.length === 1 ? "" : "s"} to the draft plan. They become tasks when ${whoToken(g.owner)} starts the goal.`,
      ),
    );
    saveGoal(ctx, g);
    return { tasks: [], drafted: drafted.length };
  }
  if (!LIVE.has(g.status))
    raise(ctx, "validation.precondition_failed", `A ${g.status} goal takes no new tasks.`, { reason: "not_live" });
  const tasks = await addPlan(ctx, g, input.children as PlanChild[]);
  saveGoal(ctx, g);
  return { tasks };
}

/** A past reading a person types in, to bring a number's history with it. A person who owns or manages the goal; the time is in the past, within the last two years (history may predate the goal); the reading is marked entered, with who. The current number is not touched. */
async function enterReading(ctx: GoalsCtx, g: Goal, input: In) {
  if (g.finish.kind !== "number")
    raise(ctx, "validation.precondition_failed", "Only a goal with a number has readings.", { reason: "not_number" });
  if (ctx.principal.kind !== "person" || (!isOwner(ctx, g) && !isAdmin(ctx)))
    raise(ctx, "validation.precondition_failed", "Only a person who owns or manages this goal enters a past number.", {
      reason: "not_owner_person",
    });
  const at = input.at as number;
  if (!(at < ctx.now()))
    raise(ctx, "validation.precondition_failed", "A past number needs a time in the past.", { reason: "not_past" });
  if (!(at > ctx.now() - 2 * 365 * 86_400_000))
    raise(ctx, "validation.precondition_failed", "A past number needs a time within the last two years.", {
      reason: "too_old",
    });
  addReading(ctx.db, g.id, at, { ok: true, value: input.value });
  ctx.db.run(
    `INSERT OR REPLACE INTO goals_reading_entered (goal_id, at, "by") VALUES (?, ?, ?)`,
    g.id,
    at,
    tokenOf(ctx),
  );
  note(ctx, g.id, "reading", said(ctx, `entered a past number: ${input.value} on ${when(at, g.zone)}.`));
  return out(ctx, g);
}

/** Is this wake-up still to be begun by the lead that reports now? One the report names is answered, and one that only asks for a check-in is answered by any. Unknown (no turn of its own in the goal chat) counts as begun. */
async function notYetBegun(ctx: GoalsCtx, g: Goal, w: Wake, named: string | undefined): Promise<boolean> {
  if (named === w.id || !isLead(ctx, g) || ctx.thread !== g.threadId) return false;
  const begun = (await tryCall<{ goalWake?: unknown }>(ctx, "engine.turn.asked_by", {}))?.goalWake;
  if (typeof begun !== "string" || begun.startsWith(`${w.id}:`)) return false;
  return named !== undefined || w.reason.split(",").some((r) => r !== "checkin" && r !== "retry");
}

/** The check-in: the number in it is the goal's own reading, never the agent's. */
export async function report(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  if (!isLead(ctx, g) && !isOwner(ctx, g))
    raise(ctx, "validation.precondition_failed", "The lead agent posts the check-ins of this goal.", {
      reason: "not_lead",
    });
  const current = openWake(ctx.db, g.id);
  const later = current && (await notYetBegun(ctx, g, current, input.wakeId)) ? current : undefined;
  const wake = input.wakeId ? wakeById(ctx.db, input.wakeId) : later ? undefined : current;
  const key = wake ? `report:${wake.id}` : `report:${g.checkins}:${ctx.now()}`;
  const prev = (
    ctx.db.all(
      "SELECT value FROM goals_reading WHERE goal_id = ? AND ok = 1 AND value IS NOT NULL AND at <= ? ORDER BY at DESC LIMIT 1",
      g.id,
      g.lastCheckinAt ? g.lastCheckinAt - 1 : 0,
    )[0] as { value?: number } | undefined
  )?.value;
  const messageId = await post(
    ctx,
    g,
    `${numberLine(g)}. ${input.summary}`,
    key,
    clean({
      kind: "update",
      summary: input.summary,
      done: input.done,
      next: input.next,
      value: g.finish.kind === "number" ? g.value : undefined,
      prev,
      target: g.finish.target,
      unit: g.finish.unit,
      needs: waits(ctx, g.id).map((w) => w.title),
    }),
  );
  // a check-in answers the wake-up its turn was started for and one that is held back, never one the lead has not begun: that one waits in line for a turn of its own
  ctx.db.run(
    "UPDATE goals_wake SET state = 'reported', reported_at = ? WHERE goal_id = ? AND state IN ('sent', 'claimed', 'waiting') AND id <> ?",
    ctx.now(),
    g.id,
    later?.id ?? "",
  );
  // a check-in that arrived ends whatever held the goal back
  await clearBlock(ctx, g);
  emit(ctx, g, "goal.reported", { wakeId: wake?.id, by: ctx.principal.id }, key);
  note(ctx, g.id, "report", input.summary, messageId);
  dispatch(ctx, g);
  saveGoal(ctx, g);
  return clean({ posted: messageId !== undefined, messageId, value: g.value });
}

/** One Waiting-on item per decision: the same decision asked again answers what the first ask got. */
export async function ask(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  if (!isLead(ctx, g) && !isHelper(ctx, g))
    raise(ctx, "validation.precondition_failed", "The agents of this goal ask its questions.", { reason: "not_lead" });
  const step = `ask:${String(input.decision)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")}`;
  const row = ctx.db.all("SELECT result FROM goals_step WHERE goal_id = ? AND step_id = ?", g.id, step)[0] as
    | { result?: string }
    | undefined;
  if (row?.result) {
    const t = await tryCall<{ task?: { state?: string; workingNotes?: Record<string, string> } }>(ctx, "tasks.get", {
      taskId: row.result,
    });
    return clean({
      taskId: row.result,
      asked: false,
      // only an answered question has one: what stands there before is nobody's answer
      answer: t?.task?.state === "done" ? t.task.workingNotes?.["answer"] : undefined,
    });
  }
  const to = input.to ?? g.owner;
  const r = await goalTask(ctx, g, {
    kind: "answer",
    title: `${g.title}: ${String(input.question).slice(0, 100)}`,
    summary: input.question,
    assigned: { kind: "person", id: to },
    ...(input.options?.length
      ? {
          blocks: [
            {
              type: "question",
              data: {
                prompt: input.question,
                mode: "single",
                options: input.options.map((o: string) => ({ label: o, value: o })),
                allowOther: true,
              },
            },
          ],
        }
      : {}),
    notes: { "goal.id": g.id, "goal.title": g.title, "goal.decision": step },
    idempotencyKey: `goal-ask:${g.id}:${step}`,
  });
  if (!r?.task?.id)
    raise(ctx, "validation.precondition_failed", "The question could not be asked; say it in the goal chat instead.", {
      reason: "ask_failed",
    });
  ctx.db.run(
    "INSERT OR IGNORE INTO goals_step (goal_id, step_id, title, state, result, by, at) VALUES (?, ?, ?, 'done', ?, ?, ?)",
    g.id,
    step,
    input.question,
    r.task.id,
    ctx.principal.id,
    ctx.now(),
  );
  addTask(ctx.db, g.id, r.task.id, "ask");
  addWait(ctx, g, { id: r.task.id, kind: "answer", title: input.question, assigned: { kind: "person", id: to } });
  saveGoal(ctx, g);
  return { taskId: r.task.id, asked: true };
}

export async function markStuck(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  if (!isLead(ctx, g) && !isOwner(ctx, g))
    raise(ctx, "validation.precondition_failed", "The lead agent says when this goal is stuck.", {
      reason: "not_lead",
    });
  if (!LIVE.has(g.status))
    raise(ctx, "validation.precondition_failed", `A ${g.status} goal cannot be stuck.`, { reason: "not_live" });
  if (g.status === "stuck" && g.stuckTaskId) {
    // the owner said they cannot do the last one: something else that would help is a new question
    const said = ctx.db.all("SELECT state FROM goals_task WHERE task_id = ?", g.stuckTaskId)[0] as { state: string | null } | undefined;
    if (said?.state !== "canceled" || input.reason === g.statusReason) return out(ctx, g);
    delete g.stuckTaskId;
  }
  await stuck(ctx, g, input.reason, input.options);
  saveGoal(ctx, g);
  return out(ctx, g);
}

/** The retrospective. An owner-says-done goal whose work is finished asks the owner instead of ending itself. */
export async function complete(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  if (!isLead(ctx, g) && !isOwner(ctx, g))
    raise(ctx, "validation.precondition_failed", "The lead agent writes the retrospective.", { reason: "not_lead" });
  const retro = input.retro as Retro;
  if (!ENDED.has(g.status)) {
    // a refusal is not noted as reading the goal (invoke.ts, noteChangedGoal), so it never tells its number
    if (g.finish.kind !== "owner")
      raise(
        ctx,
        "validation.precondition_failed",
        "The goal is not over. It ends when the source says so or at the deadline.",
        { reason: "not_ended" },
      );
    const r = await ask(ctx, {
      goalId: g.id,
      decision: "owner-done",
      question: `Is "${g.title}" done? ${retro.summary}`,
      options: ["Yes, it is done", "Not yet"],
    });
    return { saved: false, askedOwner: true, taskId: r.taskId };
  }
  g.retro = retro;
  note(ctx, g.id, "retro", said(ctx, `wrote the retrospective: ${retro.summary}`));
  const text = [
    `# Retrospective: ${g.title}`,
    "",
    `${g.ended === "done" ? "Done" : g.ended === "missed" ? "Missed" : "Stopped"}. ${g.summary ?? ""}`,
    "",
    retro.summary,
    "",
    "## What worked",
    ...retro.worked.map((w) => `- ${w}`),
    "",
    "## What did not",
    ...retro.didNot.map((w) => `- ${w}`),
    ...(retro.playbook ? ["", "## Playbook", retro.playbook] : []),
  ].join("\n");
  const reports = await ensureFolder(ctx, g, "Reports");
  if (reports)
    await tryCall(ctx, "files.create", {
      folderId: reports,
      name: "Retrospective.md",
      content: { text },
      mime: "text/markdown",
      idempotencyKey: `goal-retro:${g.id}`,
    });
  const memo = `Goal "${g.title}" (${g.ended}): ${retro.summary} Worked: ${retro.worked.join("; ")}. Did not: ${retro.didNot.join("; ")}.`;
  await tryCall(
    ctx,
    "memory.remember",
    clean({ text: memo, layer: "space", kind: "retrospective", threadId: g.threadId }),
  );
  if (g.projectId)
    await tryCall(ctx, "memory.remember", {
      text: memo,
      layer: "project",
      projectId: g.projectId,
      kind: "retrospective",
    });
  const wake = openWake(ctx.db, g.id);
  if (wake) ctx.db.run("UPDATE goals_wake SET state = 'reported', reported_at = ? WHERE id = ?", ctx.now(), wake.id);
  await post(
    ctx,
    g,
    `Retrospective: ${retro.summary}${retro.playbook ? " A playbook is in Reports; say so and it becomes a skill." : ""}`,
    "retro",
  );
  emit(ctx, g, "goal.reported", { wakeId: wake?.id, by: ctx.principal.id }, `retro:${g.id}`);
  saveGoal(ctx, g);
  return { saved: true, askedOwner: false };
}

export async function searchPast(ctx: GoalsCtx, input: In) {
  const q = String(input.query ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 2);
  const past = allGoals(ctx.db, "status IN ('done', 'missed', 'stopped')").filter((g) => {
    try {
      visible(ctx, g.id);
      return true;
    } catch {
      return false;
    }
  });
  const score = (g: Goal): number =>
    q.reduce(
      (n, w) => n + (`${g.title} ${g.finish.line} ${g.retro?.summary ?? ""}`.toLowerCase().includes(w) ? 1 : 0),
      0,
    );
  const ranked = past
    .map((g) => ({ g, s: score(g) }))
    .filter((x) => q.length === 0 || x.s > 0)
    .sort((a, b) => b.s - a.s || (b.g.endedAt ?? 0) - (a.g.endedAt ?? 0))
    .slice(0, input.limit ?? 5);
  return {
    goals: ranked.map(({ g }) =>
      clean({
        goalId: g.id,
        // the chat it was in: who may read that chat may know what the goal was
        threadId: g.threadId,
        title: g.title,
        line: g.finish.line,
        ended: g.ended,
        value: g.value,
        target: g.finish.target,
        endedAt: g.endedAt,
        retro: g.retro,
      }),
    ),
  };
}

export async function sources(ctx: GoalsCtx, input: In) {
  const types =
    (await tryCall<{ types?: Array<{ key: string; title?: string }> }>(ctx, "schema.describe", {}))?.types ?? [];
  const records: Array<{ type: string; title: string; count?: number }> = [];
  for (const t of types.slice(0, 25)) {
    const c = await tryCall<{ count?: number }>(ctx, "records.counts", { type: t.key });
    records.push({ type: t.key, title: t.title ?? t.key, ...(c?.count !== undefined ? { count: c.count } : {}) });
  }
  const cons =
    (
      await tryCall<{ connections?: Array<Record<string, unknown>> }>(ctx, "connections.list", {
        whose: "all",
        limit: 100,
      })
    )?.connections ?? [];
  const connections = cons
    .map((c) => ({
      connectionId: String(c["connectionId"] ?? c["id"] ?? ""),
      connector: String(c["connector"] ?? c["key"] ?? ""),
      name: String(c["name"] ?? c["label"] ?? c["connector"] ?? ""),
    }))
    .filter((c) => c.connectionId !== "");
  const mcp: Array<{ server: string; tools: string[] }> = [];
  if (input.leadAgentId) {
    const tools =
      (
        await tryCall<{ tools?: Array<{ server?: string; name?: string; readOnly?: boolean }> }>(
          ctx,
          "engine.mcp.tools",
          { agentId: input.leadAgentId },
        )
      )?.tools ?? [];
    for (const t of tools) {
      if (!t.server || !t.name) continue;
      const row =
        mcp.find((m) => m.server === t.server) ?? (mcp.push({ server: t.server, tools: [] }), mcp[mcp.length - 1]!);
      row.tools.push(t.name);
    }
  }
  return { records, connections, mcp };
}

/** Claim a step before an act; a step done before answers its result, so a retried wake never repeats it. */
export async function step(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  if (!isLead(ctx, g) && !isHelper(ctx, g) && !isOwner(ctx, g))
    raise(ctx, "validation.precondition_failed", "Only the goal's agents and owner take its steps.", {
      reason: "not_on_goal",
    });
  const stepId = String(input.stepId);
  if (stepId.startsWith("ask:") || stepId.startsWith("draft:"))
    raise(ctx, "validation.precondition_failed", "That step id is kept for the goal itself.", { reason: "reserved" });
  const idempotencyKey = `goal:${g.id}:step:${stepId}`;
  const row = ctx.db.all("SELECT state, result FROM goals_step WHERE goal_id = ? AND step_id = ?", g.id, stepId)[0] as
    | { state?: string; result?: string }
    | undefined;
  if (row?.state === "done")
    return clean({ state: "already_done" as const, result: row.result ?? undefined, idempotencyKey });
  if (input.finish === true) {
    ctx.db.run(
      "INSERT INTO goals_step (goal_id, step_id, title, state, result, by, at, done_at) VALUES (?, ?, ?, 'done', ?, ?, ?, ?) ON CONFLICT (goal_id, step_id) DO UPDATE SET state = 'done', result = excluded.result, done_at = excluded.done_at",
      g.id,
      stepId,
      input.title ?? null,
      input.result ?? null,
      ctx.principal.id,
      ctx.now(),
      ctx.now(),
    );
    emit(ctx, g, "goal.step_done", { stepId, by: ctx.principal.id }, `step:${g.id}:${stepId}`);
    note(
      ctx,
      g.id,
      "step",
      said(ctx, `finished "${input.title ?? stepId}".${input.result ? ` ${String(input.result)}` : ""}`),
      stepId,
    );
    saveGoal(ctx, g);
    return clean({ state: "done" as const, result: input.result, idempotencyKey });
  }
  if (!row) {
    ctx.db.run(
      "INSERT INTO goals_step (goal_id, step_id, title, state, by, at) VALUES (?, ?, ?, 'started', ?, ?)",
      g.id,
      stepId,
      input.title ?? null,
      ctx.principal.id,
      ctx.now(),
    );
    note(ctx, g.id, "step", said(ctx, `started "${input.title ?? stepId}".`), stepId);
    saveGoal(ctx, g);
  }
  return { state: "started" as const, idempotencyKey };
}

export async function folder(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  if (!isLead(ctx, g) && !isHelper(ctx, g) && !isOwner(ctx, g) && !isSystem(ctx))
    raise(ctx, "validation.precondition_failed", "Only the people and agents of this goal use its folder.", {
      reason: "not_on_goal",
    });
  const id = await ensureFolder(ctx, g, input.sub);
  saveGoal(ctx, g);
  if (!id)
    raise(ctx, "validation.precondition_failed", "The goal's folder could not be made; try again in a minute.", {
      reason: "no_folder",
    });
  return { folderId: id, path: `Goals/${g.title}${input.sub ? `/${input.sub}` : ""}` };
}

// ---- what the lead reads at each wake-up ----

export async function brief(ctx: GoalsCtx, input: In) {
  const g = visible(ctx, input.goalId);
  return { text: briefText(ctx, g) };
}
export function briefText(ctx: GoalsCtx, g: Goal): string {
  const now = ctx.now();
  const f = g.finish;
  const p = progressOf(g, taskCounts(ctx, g.id));
  const out: string[] = [];
  out.push(`${g.title} (goalId ${g.id}). Status: ${g.status}${g.statusReason ? ` (${g.statusReason})` : ""}.`);
  out.push(`Finish line: ${f.line}.${g.outcome ? ` Outcome wanted: ${g.outcome}.` : ""}`);
  const left = g.deadline - now;
  out.push(
    `Deadline: ${when(g.deadline, g.zone)} (${left > 0 ? `${Math.floor(left / 3_600_000)} hours left` : "passed"}).`,
  );
  out.push(
    `The time now: ${when(now, g.zone)} (${g.zone}). Write every time in check-ins, summaries and the retrospective in this zone, the one this goal and its people read in, never in UTC.`,
  );
  if (f.kind === "number") {
    const pace = paceOf(g, now);
    out.push(
      `The number, read by Vyre from ${sourceWords(f.source)}: ${g.value ?? "not read yet"}${f.target !== undefined ? ` of ${f.target}` : ""}${f.unit ? ` ${f.unit}` : ""}${p.percent !== undefined ? ` (${p.percent}%)` : ""}${g.valueAt ? `, read ${when(g.valueAt, g.zone)}` : ""}.${pace ? ` ${pace}` : ""}`,
    );
    if (g.readError)
      out.push(`The source could not be read: ${g.readError}. Say so in your check-in; do not guess the number.`);
  } else if (f.kind === "checklist")
    out.push(
      `Conditions:\n${(f.items ?? []).map((i) => `- [${i.done ? "x" : " "}] ${i.text}${i.taskId ? ` (done when task ${i.taskId} is done)` : ""}`).join("\n")}`,
    );
  else out.push("The owner says when it is done. When the work is finished, call goals_complete and it asks them.");
  const wake = openWake(ctx.db, g.id) ?? heldWake(ctx.db, g.id);
  if (wake)
    out.push(
      `You were woken because: ${reasonWords(wake.reason)}${wake.detail ? `\n${wake.detail}` : ""}\nwakeId ${wake.id}. End this turn with goals_checkin_post {goalId, wakeId, summary, done, next}${wake.reason.includes("ended") ? ", after goals_complete with the retrospective" : ""}.`,
    );
  const tasks = planTasks(ctx, g.id);
  out.push(
    tasks.length
      ? `The plan (tasks under the goal, ${p.tasksDone} of ${p.tasks} done):\n${tasks
          .slice(0, 25)
          .map((t) => `- ${t.key ? `${t.key} ` : ""}${t.title} [${t.state}] (taskId ${t.taskId})`)
          .join("\n")}`
      : "There is no plan yet. Research first (see your skill), then make it with goals_plan_update.",
  );
  const w = waits(ctx, g.id);
  if (w.length)
    out.push(
      `Waiting on people:\n${w.map((x) => `- ${x.title} (taskId ${x.taskId}, since ${when(x.since, g.zone)})`).join("\n")}\nDo not ask again for what is waiting.`,
    );
  if (g.helpers.length) out.push(`Helpers: ${g.helpers.map((h) => `${h.kind} ${h.id}`).join(", ")}.`);
  const granted = g.permissions.filter((x) => x.granted),
    pending = g.permissions.filter((x) => !x.granted);
  out.push(
    granted.length
      ? `Standing permissions (these acts go without asking, in this goal's chats only): ${granted.map((x) => x.label).join("; ")}.`
      : "No standing permissions: every outward act is held for the owner's approval.",
  );
  if (pending.length) out.push(`Not granted yet (held for approval): ${pending.map((x) => x.label).join("; ")}.`);
  out.push(
    `Budget: ${budgetLine(g)}. Quiet hours ${g.quiet ? `${g.quiet.from} to ${g.quiet.to}` : "none"}: no messages to people then.`,
  );
  const others = ctx.db.all(
    "SELECT DISTINCT l2.goal_id AS id FROM goals_link l1 JOIN goals_link l2 ON l1.record_id = l2.record_id AND l2.goal_id <> l1.goal_id WHERE l1.goal_id = ?",
    g.id,
  ) as Array<{ id: string }>;
  const live = others.map((o) => getGoal(ctx.db, o.id)).filter((o): o is Goal => !!o && LIVE.has(o.status));
  if (live.length)
    out.push(
      `Records this goal shares with other goals: ${live.map((o) => `"${o.title}"`).join(", ")}. Change those records through tasks, never directly.`,
    );
  const steps = ctx.db.all(
    "SELECT step_id, state FROM goals_step WHERE goal_id = ? AND step_id NOT LIKE 'draft:%' AND step_id NOT LIKE 'turn:%' AND step_id NOT LIKE 'ask:%' ORDER BY at DESC LIMIT 15",
    g.id,
  ) as Array<{ step_id: string; state: string }>;
  if (steps.length)
    out.push(
      `Steps already taken (never repeat a done one): ${steps.map((s) => `${s.step_id} (${s.state})`).join(", ")}.`,
    );
  if (g.folderId)
    out.push(
      `The goal's folder in Files: folderId ${g.folderId}. Save drafts, research, exports and reports there (goals_folder gives a subfolder).`,
    );
  return out.join("\n\n");
}
/** On pace or not: where a straight line from the start to the target says the number should be now. */
export function paceOf(g: Goal, now: number): string | undefined {
  const f = g.finish;
  if (
    f.kind !== "number" ||
    f.target === undefined ||
    g.value === undefined ||
    g.startValue === undefined ||
    now >= g.deadline
  )
    return undefined;
  const span = g.deadline - g.createdAt;
  if (span <= 0) return undefined;
  const expected = g.startValue + (f.target - g.startValue) * Math.min(1, (now - g.createdAt) / span);
  const ahead = f.direction === "down" ? g.value <= expected : g.value >= expected;
  return `On a straight line it would be about ${Math.round(expected)} now: ${ahead ? "on pace" : "behind pace"}.`;
}

// ---- system ----

export async function wakeClaim(ctx: GoalsCtx, input: In) {
  if (!isSystem(ctx))
    raise(ctx, "validation.precondition_failed", "Only the server claims a wake-up.", { reason: "system_only" });
  const g = getGoal(ctx.db, input.goalId);
  const w = wakeById(ctx.db, input.wakeId);
  if (!g || !w || w.goalId !== g.id) return { claimed: false };
  if (input.back === true) {
    // taken out of the line before its turn began (the goal was paused): asked again when the goal goes on, at once if it already does
    if (w.state === "claimed" && w.attempt === input.attempt) {
      putBack(ctx, g, w);
      dispatch(ctx, g);
    }
    return { claimed: false };
  }
  const okStatus = LIVE.has(g.status) || (ENDED.has(g.status) && w.reason.split(",").includes("ended"));
  if (!okStatus) {
    ctx.db.run("UPDATE goals_wake SET state = 'dropped' WHERE id = ?", w.id);
    return { claimed: false };
  }
  const won =
    ctx.db.run(
      "UPDATE goals_wake SET state = 'claimed', claimed_at = ? WHERE id = ? AND state = 'sent' AND attempt = ?",
      ctx.now(),
      w.id,
      input.attempt,
    ).changes > 0;
  return won
    ? clean({ claimed: true, threadId: g.threadId, leadAgentId: g.leadAgentId, owner: g.owner })
    : { claimed: false };
}
export async function go(ctx: GoalsCtx, input: In) {
  const g = getGoal(ctx.db, input.goalId);
  // the server's own services ask for every goal; anybody else hears of a hidden one what they hear of one that is not there
  return g && (isTrustedService(ctx.principal) || canSee(ctx, g))
    ? { go: LIVE.has(g.status), status: g.status }
    : { go: true };
}
