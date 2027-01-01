// Goals projections: the goal row and its side tables (migrations/0001_goals.sql), time in the owner's zone, the wake-up queue, activity, and the rules every handler shares.
// Every statement names only goals_* tables (ctx.db refuses anything else, ARCH B2).
import { together } from "../../lib/together.ts";
import { readFileSync } from "node:fs";
import { fail } from "../../host/src/routes/errors.ts";
import { makeId } from "../../packages/contracts/src/ids.ts";
import { cronAt, instantOfWall, nextCron, zoneNamed } from "../../lib/clock.ts";
import { isHostService, isOwnPress, isTrustedService } from "../../lib/trust.ts";
import { whoToken } from "../../lib/words/time.ts";
import { offsetMinAt, partsIn } from "../../lib/zones.ts";
import { ownerAsked, ownerReleased, type AskedBy } from "../../lib/owner-asked.ts";
import { everyoneIn } from "../../lib/closed-words.ts";

export type Status = "draft" | "planning" | "active" | "waiting" | "stuck" | "paused" | "done" | "missed" | "stopped";
export type Ended = "done" | "missed" | "stopped";
export interface Who {
  kind: "person" | "agent" | "group" | "role";
  id: string;
}
export interface Source {
  kind: "records" | "connection" | "mcp" | "automation" | "watch" | "manual" | "number";
  number?: string;
  label?: string;
  type?: string;
  filter?: unknown;
  connector?: string;
  connectionId?: string;
  action?: string;
  input?: unknown;
  server?: string;
  tool?: string;
  automationId?: string;
  watchId?: string;
  path?: string;
}
export interface Item {
  id: string;
  text: string;
  taskId?: string;
  done?: boolean;
}
export interface Finish {
  kind: "number" | "checklist" | "owner";
  line: string;
  target?: number;
  direction?: "up" | "down";
  unit?: string;
  source?: Source;
  items?: Item[];
}
export interface Budget {
  spendMicros?: number;
  turns?: number;
}
export interface Rhythm {
  every: "day" | "hours" | "week";
  at?: string;
  hours?: number;
  day?: number;
}
export interface Quiet {
  from: string;
  to: string;
}
export interface Permission {
  act: string;
  target: string;
  label: string;
  granted?: boolean;
}
export interface Retro {
  summary: string;
  worked: string[];
  didNot: string[];
  playbook?: string;
}

export interface Goal {
  id: string;
  title: string;
  outcome?: string;
  finish: Finish;
  deadline: number;
  owner: string;
  leadAgentId: string;
  helpers: Who[];
  projectId?: string;
  recordIds: string[];
  budget: Budget;
  rhythm: Rhythm;
  zone: string;
  quiet: Quiet | null;
  permissions: Permission[];
  status: Status;
  statusReason?: string;
  pausedBy?: string;
  pausedAt?: number;
  threadId?: string;
  rootTaskId?: string;
  sourceThreadId?: string;
  folderId?: string;
  startValue?: number;
  value?: number;
  valueAt?: number;
  readError?: string;
  readFails: number;
  checkins: number;
  lastCheckinAt?: number;
  nextCheckinAt?: number;
  lastSignal?: number;
  flatCheckins: number;
  stuckAfter: number;
  /** what the goal's own turns cost */
  spentMicros: number;
  /** what the budget door counts for this goal (handlers/budget.ts, countMoney); read both with spentOf */
  projectMicros?: number;
  turns: number;
  budgetWarned: boolean;
  stuckTaskId?: string;
  budgetTaskId?: string;
  /** The raise the budget door's card offers: the card's task, the budget the goal had when it was made, and the budget a press raises it to. The press reads this, never the task's notes. */
  pendingRaise?: { cardTaskId: string; fromMicros: number; toMicros: number; /** the owner said No to it: nothing asks again while the budget is fromMicros */ no?: true };
  /** Who agreed to what the goal counts: the owner, or the agent that started it for them (then read with what both may). Without it nothing is read. */
  sourceBy?: string;
  /** For a shared number: the version of its meaning the owner agreed to. */
  sourceVersion?: number;
  pollAt?: number;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  endedAt?: number;
  ended?: Ended;
  summary?: string;
  retro?: Retro;
  version: number;
}

export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
  /** all the writes of fn, or none (absent on a database without transactions) */
  batch?<T>(fn: () => T): T;
}
export interface GoalsCtx {
  space: string;
  principal: { kind: string; id: string };
  actingFor?: string;
  origin?: string;
  depth?: number;
  /** "gate.release" when this call was held and a person said yes; that person is approvedBy (host/src/invoke.ts) */
  callerCap?: string;
  approvedBy?: string;
  trace: { traceId: string };
  thread?: string;
  /** Every active person. Throws while the list is being read again. */
  everyone?(): readonly string[];
  now(): number;
  db: Db;
  emit(name: string, subject: string, payload: unknown, opts?: { idempotencyKey?: string }): { id: string } | unknown;
  /** each of these people may do this, on their own grants */
  mayAll?(people: string[], action: { perm: string | null; level: "view" | "use" | "manage" }, resource: { type: string; id: string }): boolean;
  call?(cap: string, input: unknown, opts?: { idempotencyKey?: string; madeFrom?: readonly string[] }): Promise<unknown>;
  authorize?(
    action: { perm: string | null; level: string },
    resource: { type: string; id: string | null },
  ): { effect: string };
  log?: { warn(message: string, about?: Record<string, unknown>): void };
}

export const LIVE: ReadonlySet<Status> = new Set<Status>(["planning", "active", "waiting", "stuck"]);
export const ENDED: ReadonlySet<Status> = new Set<Status>(["done", "missed", "stopped"]);
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** How often a live goal's source is read between check-ins. */
export const POLL_MS = 15 * MINUTE;
/** A wake-up the lead agent took and never answered with a report is offered again after this long, at most twice. */
export const RETRY_MS = 45 * MINUTE;
export const MAX_ATTEMPTS = 2;

type Code = Parameters<typeof fail>[0];
export function raise(
  ctx: { trace: { traceId: string } },
  code: Code,
  message?: string,
  details?: Record<string, unknown>,
): never {
  throw fail(code, ctx.trace.traceId, { ...(message ? { message } : {}), ...(details ? { details } : {}) });
}
export function clean<T extends Record<string, unknown>>(o: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as T;
}
export const newGoalId = (): string => makeId("gol", globalThis.crypto.getRandomValues(new Uint8Array(14)));
const rand = (): string =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, "0")).join("");

// ---- schema ----

const SCHEMA = [
  "0001_goals.sql",
  "0002_activity_data.sql",
  "0003_block.sql",
  "0004_criteria_board.sql",
  "0005_reading_entered.sql",
  "0006_pending_raise.sql",
  "0007_source_by.sql",
  "0008_source_version.sql",
  "0009_paused_by.sql",
  "0012_shared_folder.sql",
  "0014_project_micros.sql",
  "0015_goals_root.sql",
]
  .map((f) => readFileSync(new URL(`./migrations/${f}`, import.meta.url), "utf8"))
  .join("\n")
  .split(/;\s*\n/)
  .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
  .filter((s) => s.length > 0);
const ready = new WeakSet<object>();
export function ensure(db: Db): void {
  if (ready.has(db)) return;
  try {
    db.all("SELECT id FROM goals_goal WHERE id = ?", "probe");
    db.all("SELECT goal_id FROM goals_activity WHERE goal_id = ?", "probe");
    db.all("SELECT goal_id FROM goals_activity_data WHERE goal_id = ?", "probe");
    db.all("SELECT goal_id FROM goals_block WHERE goal_id = ?", "probe");
    db.all("SELECT goal_id FROM goals_criterion WHERE goal_id = ?", "probe");
    db.all("SELECT goal_id FROM goals_board WHERE goal_id = ?", "probe");
    db.all("SELECT goal_id FROM goals_reading_entered WHERE goal_id = ?", "probe");
    db.all("SELECT goal_id FROM goals_folder_move WHERE goal_id = ?", "probe");
    db.all("SELECT folder_id FROM goals_root WHERE folder_id = ?", "probe");
  } catch {
    for (const s of SCHEMA) db.run(s);
  }
  ready.add(db);
}

// ---- row <-> goal ----

type Raw = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
function json<T>(v: unknown, fallback: T): T {
  if (typeof v !== "string" || v === "") return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}

/** The money a goal has used: what its budget is held to, so the page, the pause and the budget door say one number. */
export const spentOf = (g: Goal): number => Math.max(g.projectMicros ?? 0, g.spentMicros);

function rowToGoal(r: Raw): Goal {
  const g: Goal = {
    id: String(r["id"]),
    title: String(r["title"]),
    finish: json<Finish>(r["finish"], { kind: "owner", line: "" }),
    deadline: Number(r["deadline"]),
    owner: String(r["owner"]),
    leadAgentId: String(r["lead_agent"]),
    helpers: json<Who[]>(r["helpers"], []),
    recordIds: json<string[]>(r["record_ids"], []),
    budget: json<Budget>(r["budget"], {}),
    rhythm: json<Rhythm>(r["rhythm"], { every: "day", at: "09:00" }),
    zone: str(r["zone"]) ?? "UTC",
    quiet: json<Quiet | null>(r["quiet"], null),
    permissions: json<Permission[]>(r["permissions"], []),
    status: String(r["status"]) as Status,
    readFails: num(r["read_fails"]) ?? 0,
    checkins: num(r["checkins"]) ?? 0,
    flatCheckins: num(r["flat_checkins"]) ?? 0,
    stuckAfter: num(r["stuck_after"]) ?? 3,
    spentMicros: num(r["spent_micros"]) ?? 0,
    turns: num(r["turns"]) ?? 0,
    budgetWarned: r["budget_warned"] === 1,
    createdBy: String(r["created_by"]),
    createdAt: Number(r["created_at"]),
    updatedAt: Number(r["updated_at"]),
    version: num(r["version"]) ?? 0,
  };
  const set = <K extends keyof Goal>(k: K, v: Goal[K] | undefined): void => {
    if (v !== undefined) g[k] = v;
  };
  set("outcome", str(r["outcome"]));
  set("projectId", str(r["project_id"]));
  set("statusReason", str(r["status_reason"]));
  set("pausedBy", str(r["paused_by"]));
  set("pausedAt", num(r["paused_at"]));
  set("threadId", str(r["thread_id"]));
  set("rootTaskId", str(r["root_task_id"]));
  set("folderId", str(r["folder_id"]));
  set("sourceThreadId", str(r["source_thread_id"]));
  set("startValue", num(r["start_value"]));
  set("value", num(r["value"]));
  set("valueAt", num(r["value_at"]));
  set("readError", str(r["read_error"]));
  set("lastCheckinAt", num(r["last_checkin_at"]));
  set("nextCheckinAt", num(r["next_checkin_at"]));
  set("lastSignal", num(r["last_signal"]));
  set("stuckTaskId", str(r["stuck_task_id"]));
  set("budgetTaskId", str(r["budget_task_id"]));
  set("pendingRaise", pendingOf(r["pending_raise"]));
  set("projectMicros", num(r["project_micros"]));
  set("sourceBy", str(r["source_by"]));
  set("sourceVersion", num(r["source_version"]));
  set("pollAt", num(r["poll_at"]));
  set("endedAt", num(r["ended_at"]));
  set("ended", str(r["ended"]) as Ended | undefined);
  set("summary", str(r["summary"]));
  set("retro", json<Retro | undefined>(r["retro"], undefined));
  return g;
}

export function getGoal(db: Db, id: string): Goal | undefined {
  ensure(db);
  const r = db.all("SELECT * FROM goals_goal WHERE id = ?", id)[0] as Raw | undefined;
  return r ? rowToGoal(r) : undefined;
}
/** The stored raise: only a card, a budget it was made against and a budget it raises to, all of the right kind, else none. */
function pendingOf(v: unknown): Goal["pendingRaise"] {
  if (typeof v !== "string") return undefined;
  try {
    const p = JSON.parse(v) as { cardTaskId?: unknown; fromMicros?: unknown; toMicros?: unknown; no?: unknown };
    return typeof p.cardTaskId === "string" && Number.isFinite(p.fromMicros) && Number.isFinite(p.toMicros)
      ? { cardTaskId: p.cardTaskId, fromMicros: p.fromMicros as number, toMicros: p.toMicros as number, ...(p.no === true ? { no: true as const } : {}) }
      : undefined;
  } catch {
    return undefined;
  }
}

export function allGoals(db: Db, where = "1 = 1", ...args: unknown[]): Goal[] {
  ensure(db);
  return (db.all(`SELECT * FROM goals_goal WHERE ${where} ORDER BY updated_at DESC, id`, ...args) as Raw[]).map(
    rowToGoal,
  );
}

const COLS = [
  "id",
  "title",
  "outcome",
  "finish",
  "deadline",
  "owner",
  "lead_agent",
  "helpers",
  "project_id",
  "record_ids",
  "budget",
  "rhythm",
  "zone",
  "quiet",
  "permissions",
  "status",
  "status_reason",
  "thread_id",
  "root_task_id",
  "folder_id",
  "source_thread_id",
  "start_value",
  "value",
  "value_at",
  "read_error",
  "read_fails",
  "checkins",
  "last_checkin_at",
  "next_checkin_at",
  "last_signal",
  "flat_checkins",
  "stuck_after",
  "spent_micros",
  "turns",
  "budget_warned",
  "stuck_task_id",
  "budget_task_id",
  "pending_raise",
  "project_micros",
  "source_by",
  "source_version",
  "poll_at",
  "created_by",
  "created_at",
  "updated_at",
  "ended_at",
  "ended",
  "summary",
  "retro",
  "version",
  "paused_by",
  "paused_at",
] as const;
function values(g: Goal): unknown[] {
  return [
    g.id,
    g.title,
    g.outcome ?? null,
    JSON.stringify(g.finish),
    g.deadline,
    g.owner,
    g.leadAgentId,
    JSON.stringify(g.helpers),
    g.projectId ?? null,
    JSON.stringify(g.recordIds),
    JSON.stringify(g.budget),
    JSON.stringify(g.rhythm),
    g.zone,
    g.quiet ? JSON.stringify(g.quiet) : null,
    JSON.stringify(g.permissions),
    g.status,
    g.statusReason ?? null,
    g.threadId ?? null,
    g.rootTaskId ?? null,
    g.folderId ?? null,
    g.sourceThreadId ?? null,
    g.startValue ?? null,
    g.value ?? null,
    g.valueAt ?? null,
    g.readError ?? null,
    g.readFails,
    g.checkins,
    g.lastCheckinAt ?? null,
    g.nextCheckinAt ?? null,
    g.lastSignal ?? null,
    g.flatCheckins,
    g.stuckAfter,
    g.spentMicros,
    g.turns,
    g.budgetWarned ? 1 : 0,
    g.stuckTaskId ?? null,
    g.budgetTaskId ?? null,
    g.pendingRaise ? JSON.stringify(g.pendingRaise) : null,
    g.projectMicros ?? null,
    g.sourceBy ?? null,
    g.sourceVersion ?? null,
    g.pollAt ?? null,
    g.createdBy,
    g.createdAt,
    g.updatedAt,
    g.endedAt ?? null,
    g.ended ?? null,
    g.summary ?? null,
    g.retro ? JSON.stringify(g.retro) : null,
    g.version,
    g.pausedBy ?? null,
    g.pausedAt ?? null,
  ];
}
/** Columns the server's own accounting moves (a turn counted against the budget). A save that changes only these is not a change to the goal: it leaves `updatedAt` alone. */
const BOOKKEEPING = new Set(["spent_micros", "project_micros", "turns", "updated_at", "version"]);
/** Does the stored row differ from this goal in anything but accounting? True when there is no stored row. */
function changedBeyondAccounting(db: Db, g: Goal): boolean {
  const row = db.all("SELECT * FROM goals_goal WHERE id = ?", g.id)[0] as Record<string, unknown> | undefined;
  if (!row) return true;
  const next = values(g);
  return COLS.some((c, i) => !BOOKKEEPING.has(c) && !sameCell(row[c], next[i]));
}
const sameCell = (a: unknown, b: unknown): boolean => (a ?? null) === (b ?? null);
export function saveGoal(ctx: Pick<GoalsCtx, "db" | "now">, g: Goal): void {
  ensure(ctx.db);
  // An agent's write carries the `updatedAt` it last read (the tool layer, F50). A turn ending in the goal's chat counts itself against the budget and saves the goal: that is accounting, not a change a
  // writer could have overwritten, so it must not make the write that is about to land look stale. Any other change moves `updatedAt` as before; `version` always counts the save.
  if (changedBeyondAccounting(ctx.db, g)) g.updatedAt = ctx.now();
  g.version += 1;
  ctx.db.run(
    `INSERT OR REPLACE INTO goals_goal (${COLS.join(", ")}) VALUES (${COLS.map(() => "?").join(", ")})`,
    ...values(g),
  );
}

// ---- who may do what ----

const me = (ctx: Pick<GoalsCtx, "principal" | "actingFor">): string => ctx.actingFor ?? ctx.principal.id;
// the server: the host, or a module's own service in a nested call (a hook, the clock). A tenant service (an Automation, a form, a site) is never the system, nested or not (lib/trust.ts).
export const isSystem = (ctx: Pick<GoalsCtx, "principal" | "depth">): boolean =>
  isHostService(ctx.principal as never) || ((ctx.depth ?? 0) > 0 && isTrustedService(ctx.principal as never));
/** The owner, in person or through the outside agent their setup grant lets act as them. An agent acting for the owner (the lead) is not the owner. */
export const isOwner = (ctx: Pick<GoalsCtx, "principal">, g: Goal): boolean =>
  ctx.principal.kind === "person" && ctx.principal.id === g.owner;
/** The owner's own press in the app, or one saved while offline: what may grant a permission or set the number (never an agent, the MCP door, or a call the server makes in the owner's name). */
export const isOwnerPress = (ctx: Pick<GoalsCtx, "principal" | "origin" | "actingFor">, g: Goal): boolean =>
  isOwner(ctx, g) && isOwnPress(ctx);
export const isLead = (ctx: Pick<GoalsCtx, "principal">, g: Goal): boolean =>
  ctx.principal.kind === "agent" && ctx.principal.id === g.leadAgentId;
export const isHelper = (ctx: Pick<GoalsCtx, "principal" | "actingFor">, g: Goal): boolean =>
  g.helpers.some((h) => h.id === ctx.principal.id || h.id === me(ctx));
export const isAdmin = (ctx: GoalsCtx): boolean =>
  ctx.authorize?.({ perm: "policy.manage", level: "manage" }, { type: "space", id: ctx.space }).effect === "allow";

/** A goal's own agent at work in one of the goal's chats: its timed check-ins, whoever it was started for. */
const ownJob = (ctx: GoalsCtx, g: Goal): boolean => ctx.principal.kind === "agent" && ctx.thread !== undefined && goalOfThread(ctx.db, ctx.thread) === g.id;
const inProject = (ctx: GoalsCtx, person: string, level: "view" | "manage", id: string): boolean => ctx.mayAll?.([person], { perm: null, level }, { type: "project", id }) === true;
/** A goal of a project is not there for whoever may not open the project, its owner too. */
function shutOut(ctx: GoalsCtx, g: Goal): boolean {
  const person = me(ctx);
  if (!g.projectId || !ctx.mayAll || !person.startsWith("usr_") || isSystem(ctx) || ownJob(ctx, g)) return false;
  return !inProject(ctx, person, "view", g.projectId);
}
/** The owner can no longer change the project, and the person asking can: they steer the goal in the owner's place. */
export const stewards = (ctx: GoalsCtx, g: Goal): boolean =>
  ctx.principal.kind === "person" && !!g.projectId && !!ctx.mayAll && !inProject(ctx, g.owner, "manage", g.projectId) && inProject(ctx, ctx.principal.id, "manage", g.projectId);

/** Who sees a goal: its owner (and agents acting for them), the lead, helpers, people who can see its project and the server. A goal with no project is private to those: a Space admin sees it only when its owner can no longer act, to stop it or hand it on. */
export function canSee(ctx: GoalsCtx, g: Goal): boolean {
  if (shutOut(ctx, g)) return false;
  if (isSystem(ctx) || ctx.principal.id === g.owner || me(ctx) === g.owner) return true;
  // The goal's lead or a helper agent is the agent's own job, but it speaks for whoever is asking it: a person who may not see the goal does not see it through the agent (every call is the intersection of the
  // agent's access and the asker's). An agent acting for the owner or a helper person, or for nobody, sees it.
  const askerMay =
    ctx.principal.kind !== "agent" ||
    ctx.actingFor === undefined ||
    ctx.actingFor === g.owner ||
    g.helpers.some((h) => h.id === ctx.actingFor);
  if ((isLead(ctx, g) || isHelper(ctx, g)) && askerMay) return true;
  if (
    g.projectId &&
    ctx.authorize?.({ perm: null, level: "view" }, { type: "project", id: g.projectId }).effect === "allow"
  )
    return true;
  // an admin who could see the project has just been answered; one it is closed to does not read its goals either
  return !g.projectId && isAdmin(ctx) && ownerGone(ctx, g);
}
/** Suspended or removed: left alone, the goal would go on with nobody able to stop it. Not known (the list is being read again) counts as still here. */
function ownerGone(ctx: GoalsCtx, g: Goal): boolean {
  const all = everyoneIn(ctx);
  return all !== null && !all.includes(g.owner);
}
export function visible(ctx: GoalsCtx, id: string): Goal {
  const g = getGoal(ctx.db, id);
  if (!g || !canSee(ctx, g)) raise(ctx, "validation.not_found", "That goal does not exist.", { goalId: id });
  return g;
}
/** The turns an agent made a change in for its owner because the owner asked: the activity line says so (note) and links the asking message. */
const askedTurn = new WeakMap<object, AskedBy>();
/** Remember, for the rest of this call, the turn the owner started: every activity line it writes says "asked by" and links their message. */
export const rememberAsked = (ctx: object, asked: AskedBy | undefined): void => {
  if (asked) askedTurn.set(ctx, asked);
  else askedTurn.delete(ctx);
};
/**
 * The owner's controls: Pause, Resume, Stop, Edit, Extend. The owner, a Space admin, the server, or an agent acting for the owner in a turn the owner started with their own message
 * (lib/owner-asked.ts, read by the server), or after the owner's yes on the card that asked for exactly this. Answers the asking message when that is why it was allowed, so the change can be logged with it. Saying a goal is done stays the owner's press.
 */
export async function mustControl(ctx: GoalsCtx, g: Goal): Promise<AskedBy | undefined> {
  askedTurn.delete(ctx);
  if (isOwner(ctx, g) || isSystem(ctx) || isAdmin(ctx) || stewards(ctx, g) || ownerReleased(ctx, g.owner)) return undefined;
  const asked = await ownerAsked(ctx, g.owner);
  if (asked) {
    askedTurn.set(ctx, asked);
    return asked;
  }
  refuseNotOwner(ctx);
}
/** What an agent hears that the owner did not ask. */
export function refuseNotOwner(ctx: GoalsCtx): never {
  raise(
    ctx,
    "validation.precondition_failed",
    "Only the owner of this goal can do that. An agent can do it only in a turn the owner started with their own message. This change needs the owner's own message. Carry on with the goal without it, and mention it once at your next check-in; do not ask the owner each time.",
    { reason: "owner_only" },
  );
}

// ---- time in the owner's zone ----

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export interface Local {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  wd: number;
}
/** The wall clock in a zone at an instant. A zone Intl does not know reads as UTC. */
export function local(at: number, zone: string): Local {
  const p = partsIn(at, zoneNamed(zone));
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute, wd: p.dow };
}
/** Milliseconds the zone is ahead of UTC at an instant. */
export const offsetAt = (at: number, zone: string): number => offsetMinAt(at, zoneNamed(zone)) * MINUTE;
/** The instant a wall-clock time falls on, in a zone. */
export function instant(y: number, mo: number, d: number, h: number, mi: number, zone: string): number {
  return instantOfWall(Date.UTC(y, mo - 1, d, h, mi), zoneNamed(zone));
}
const hm = (s: string | undefined, fallback: [number, number]): [number, number] => {
  const m = /^(\d{2}):(\d{2})$/.exec(s ?? "");
  return m ? [Number(m[1]) % 24, Number(m[2]) % 60] : fallback;
};
/** The first time after `at` that the wall clock in `zone` reads hh:mm (on the weekday `day`, 0 is Sunday, when one is given). */
export function nextAt(at: number, zone: string, time: string, day?: number): number {
  const [h, mi] = hm(time, [9, 0]);
  return nextCron(cronAt(h, mi, day), zoneNamed(zone), at) ?? at + DAY;
}
export function inQuiet(at: number, g: Pick<Goal, "quiet" | "zone">): boolean {
  if (!g.quiet) return false;
  const l = local(at, g.zone);
  const m = l.h * 60 + l.mi;
  const [fh, fm] = hm(g.quiet.from, [22, 0]),
    [th, tm] = hm(g.quiet.to, [8, 0]);
  const from = fh * 60 + fm,
    to = th * 60 + tm;
  if (from === to) return false;
  return from < to ? m >= from && m < to : m >= from || m < to;
}
/** `at`, or the end of the quiet hours it falls in. */
export function afterQuiet(at: number, g: Pick<Goal, "quiet" | "zone">): number {
  return g.quiet && inQuiet(at, g) ? nextAt(at, g.zone, g.quiet.to) : at;
}
export function nextCheckin(g: Pick<Goal, "rhythm" | "zone">, after: number): number {
  const r = g.rhythm;
  return (
    r.every === "hours"
      ? after + (r.hours ?? 24) * HOUR
      : nextAt(after, g.zone, r.at ?? "09:00", r.every === "week" ? (r.day ?? 1) : undefined)
  );
}
/** "Fri 7 Nov, 17:00" in the goal's zone. */
export function when(at: number, zone: string): string {
  const l = local(at, zone);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][l.mo - 1];
  return `${DAYS[l.wd]} ${l.d} ${mon}, ${String(l.h).padStart(2, "0")}:${String(l.mi).padStart(2, "0")}`;
}
export const money = (micros: number): string => `$${(micros / 1_000_000).toFixed(2)}`;

// ---- activity ----

/** "<name> <rest>" for a person or agent that did it, or the sentence alone when the server did (a sentence must not start with a bare id). */
export function said(ctx: Pick<GoalsCtx, "principal">, rest: string): string {
  return ctx.principal.kind === "service"
    ? rest.charAt(0).toUpperCase() + rest.slice(1)
    : `${whoToken(ctx.principal.id)} ${rest}`;
}
/** "a", "a and b", "a, b and c". */
export const andList = (xs: readonly string[]): string =>
  xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

export function note(
  ctx: Pick<GoalsCtx, "db" | "now" | "principal" | "actingFor">,
  goalId: string,
  kind: string,
  text: string,
  ref?: string,
  data?: Record<string, unknown>,
): void {
  ensure(ctx.db);
  const asked = askedTurn.get(ctx);
  if (asked) {
    text = `${text.replace(/\.$/, "")}, asked by ${whoToken(asked.person)}.`;
    ref ??= asked.messageIds[0];
  }
  const last =
    (
      ctx.db.all("SELECT MAX(seq) AS s FROM goals_activity WHERE goal_id = ?", goalId)[0] as
        | { s: number | null }
        | undefined
    )?.s ?? 0;
  // a line is bounded: an agent's own words (a pause or stop reason, a step result) stop at 600; the lead's check-in, retrospective and the end summary, which the contract bounds, at 2000. A cut shows its mark.
  const cap = kind === "report" || kind === "retro" || kind === "ended" ? 2000 : 600;
  if (text.length > cap) text = `${text.slice(0, cap - 1)}…`;
  ctx.db.run(
    "INSERT INTO goals_activity (goal_id, seq, at, kind, text, by, ref) VALUES (?, ?, ?, ?, ?, ?, ?)",
    goalId,
    last + 1,
    ctx.now(),
    kind,
    text,
    ctx.actingFor && ctx.principal.kind === "agent" ? `${ctx.principal.id}>${ctx.actingFor}` : ctx.principal.id,
    ref ?? null,
  );
  // what only an admin reads (an error code, a wake id) stays out of the sentence
  if (data)
    ctx.db.run(
      "INSERT OR REPLACE INTO goals_activity_data (goal_id, seq, data) VALUES (?, ?, ?)",
      goalId,
      last + 1,
      JSON.stringify(data),
    );
}
export function activity(
  db: Db,
  goalId: string,
  limit = 50,
  before?: number,
  withData = false,
): Array<{
  at: number;
  kind: string;
  text: string;
  by?: string | undefined;
  ref?: string | undefined;
  data?: Record<string, unknown> | undefined;
}> {
  ensure(db);
  let rows = (
    before === undefined
      ? db.all(
          "SELECT a.*, d.data AS data FROM goals_activity a LEFT JOIN goals_activity_data d ON d.goal_id = a.goal_id AND d.seq = a.seq WHERE a.goal_id = ? ORDER BY a.seq DESC LIMIT ?",
          goalId,
          limit,
        )
      : db.all(
          "SELECT a.*, d.data AS data FROM goals_activity a LEFT JOIN goals_activity_data d ON d.goal_id = a.goal_id AND d.seq = a.seq WHERE a.goal_id = ? AND a.at < ? ORDER BY a.seq DESC LIMIT ?",
          goalId,
          before,
          limit,
        )
  ) as Raw[];
  // a page never ends inside one moment: rows written in the same millisecond as its oldest row come with it, so paging by time loses none
  const oldest = rows.length === limit ? num(rows[rows.length - 1]?.["at"]) : undefined;
  if (oldest !== undefined) {
    const seen = new Set(rows.map((r) => Number(r["seq"])));
    for (const r of db.all(
      "SELECT a.*, d.data AS data FROM goals_activity a LEFT JOIN goals_activity_data d ON d.goal_id = a.goal_id AND d.seq = a.seq WHERE a.goal_id = ? AND a.at = ? ORDER BY a.seq DESC",
      goalId,
      oldest,
    ) as Raw[])
      if (!seen.has(Number(r["seq"]))) rows = [...rows, r];
  }
  return rows.map((r) =>
    clean({
      at: Number(r["at"]),
      kind: String(r["kind"]),
      text: String(r["text"]),
      by: str(r["by"]),
      ref: str(r["ref"]),
      data: withData ? json<Record<string, unknown> | undefined>(r["data"], undefined) : undefined,
    }),
  );
}

// ---- events ----

export function emit(ctx: GoalsCtx, g: Goal, name: string, payload: Record<string, unknown>, key?: string): void {
  if (!g.threadId) return;
  ctx.emit(
    name,
    g.threadId,
    clean({ goalId: g.id, threadId: g.threadId, ...payload }),
    key ? { idempotencyKey: key } : undefined,
  );
}
export function setStatus(ctx: GoalsCtx, g: Goal, to: Status, reason?: string, quiet?: boolean): boolean {
  const from = g.status;
  const changed = from !== to || (reason !== undefined && reason !== g.statusReason);
  g.status = to;
  if (from !== to) {
    delete g.pausedBy;
    if (to === "paused") g.pausedAt = ctx.now();
    else delete g.pausedAt;
  }
  if (reason !== undefined) g.statusReason = reason;
  else if (from !== to) delete g.statusReason;
  if (from !== to) {
    const why = reason?.replace(/\.$/, "");
    emit(ctx, g, "goal.status_changed", clean({ from, to, reason, quiet }));
    note(ctx, g.id, "status", `Moved from ${label(from)} to ${label(to)}${why && why !== label(to) ? `: ${why}` : ""}.`);
  }
  return changed;
}
export const label = (s: Status): string =>
  ({
    draft: "Draft",
    planning: "Planning",
    active: "Active",
    waiting: "Waiting on someone",
    stuck: "Stuck",
    paused: "Paused",
    done: "Done",
    missed: "Missed",
    stopped: "Stopped",
  })[s];

// ---- a lead that was deleted for good ----

export const NEEDS_LEAD = "Its lead agent was deleted for good. Give it another lead to go on.";
/** Was the goal's lead deleted for good? Its id stays on the goal (it reads as a deleted agent), and the line written then names it. */
export const leadGone = (db: Db, g: Goal): boolean =>
  db.all("SELECT 1 FROM goals_activity WHERE goal_id = ? AND kind = 'agent_deleted' AND ref = ? LIMIT 1", g.id, g.leadAgentId).length > 0;
export function mustHaveLead(ctx: GoalsCtx, g: Goal): void {
  if (leadGone(ctx.db, g)) raise(ctx, "validation.precondition_failed", NEEDS_LEAD, { reason: "lead_deleted" });
}
/** An agent was deleted for good: a goal it led stops until somebody gives it another lead; one it helped on goes on without it. Safe to run again. */
export function agentErased(ctx: GoalsCtx, goalId: string, agentId: string): void {
  const g = getGoal(ctx.db, goalId);
  if (!g) return;
  const helpers = g.helpers.filter((h) => h.id !== agentId);
  const helped = helpers.length < g.helpers.length;
  const led = g.leadAgentId === agentId && !leadGone(ctx.db, g);
  if (!helped && !led) return;
  g.helpers = helpers;
  if (led) {
    note(ctx, g.id, "agent_deleted", "The lead agent of this goal was deleted for good.", agentId);
    ctx.db.run("UPDATE goals_wake SET state = 'dropped' WHERE goal_id = ? AND state IN ('pending', 'sent', 'claimed', 'waiting')", g.id);
    if (LIVE.has(g.status) || g.status === "paused") setStatus(ctx, g, "paused", NEEDS_LEAD);
  } else note(ctx, g.id, "agent_deleted", "An agent that helped on this goal was deleted for good.", agentId);
  saveGoal(ctx, g);
}

// ---- threads and tasks a goal owns ----

export function addThread(db: Db, goalId: string, threadId: string, kind: "goal" | "task"): boolean {
  ensure(db);
  return (
    db.run("INSERT OR IGNORE INTO goals_thread (thread_id, goal_id, kind) VALUES (?, ?, ?)", threadId, goalId, kind)
      .changes > 0
  );
}
export const goalOfThread = (db: Db, threadId: string): string | undefined => {
  ensure(db);
  return str(
    (db.all("SELECT goal_id FROM goals_thread WHERE thread_id = ?", threadId)[0] as Raw | undefined)?.["goal_id"],
  );
};
export const threadsOf = (db: Db, goalId: string): string[] => {
  ensure(db);
  return (db.all("SELECT thread_id FROM goals_thread WHERE goal_id = ? ORDER BY kind, thread_id", goalId) as Raw[]).map(
    (r) => String(r["thread_id"]),
  );
};
export function addTask(db: Db, goalId: string, taskId: string, role: "root" | "plan" | "notice" | "ask"): void {
  ensure(db);
  db.run("INSERT OR IGNORE INTO goals_task (task_id, goal_id, role) VALUES (?, ?, ?)", taskId, goalId, role);
}
export const goalOfTask = (db: Db, taskId: string): { goalId: string; role: string } | undefined => {
  ensure(db);
  const r = db.all("SELECT goal_id, role FROM goals_task WHERE task_id = ?", taskId)[0] as Raw | undefined;
  return r ? { goalId: String(r["goal_id"]), role: String(r["role"]) } : undefined;
};
export const tasksOf = (db: Db, goalId: string): string[] => {
  ensure(db);
  return (db.all("SELECT task_id FROM goals_task WHERE goal_id = ? AND role = 'plan'", goalId) as Raw[]).map((r) =>
    String(r["task_id"]),
  );
};
export const rootOf = (db: Db, rootTaskId: string): string | undefined => {
  ensure(db);
  return str(
    (db.all("SELECT goal_id FROM goals_task WHERE task_id = ? AND role = 'root'", rootTaskId)[0] as Raw | undefined)?.[
      "goal_id"
    ],
  );
};

// ---- the wake-up queue ----

export interface Wake {
  id: string;
  goalId: string;
  reason: string;
  detail?: string;
  dueAt: number;
  state: "pending" | "sent" | "claimed" | "waiting" | "reported" | "dropped";
  attempt: number;
  sentAt?: number;
  claimedAt?: number;
}
const wakeOf = (r: Raw): Wake =>
  clean({
    id: String(r["id"]),
    goalId: String(r["goal_id"]),
    reason: String(r["reason"]),
    detail: str(r["detail"]),
    dueAt: Number(r["due_at"]),
    state: String(r["state"]) as Wake["state"],
    attempt: Number(r["attempt"] ?? 0),
    sentAt: num(r["sent_at"]),
    claimedAt: num(r["claimed_at"]),
  }) as Wake;
export const wakeById = (db: Db, id: string): Wake | undefined => {
  ensure(db);
  const r = db.all("SELECT * FROM goals_wake WHERE id = ?", id)[0] as Raw | undefined;
  return r ? wakeOf(r) : undefined;
};
export const openWake = (db: Db, goalId: string): Wake | undefined => {
  ensure(db);
  const r = db.all(
    "SELECT * FROM goals_wake WHERE goal_id = ? AND state IN ('sent', 'claimed') ORDER BY created_at DESC LIMIT 1",
    goalId,
  )[0] as Raw | undefined;
  return r ? wakeOf(r) : undefined;
};
/** The wake-up held back by a block (its turn failed for a reason that is not a minute's retry): not open, not due, until the block clears. */
export const heldWake = (db: Db, goalId: string): Wake | undefined => {
  ensure(db);
  const r = db.all(
    "SELECT * FROM goals_wake WHERE goal_id = ? AND state = 'waiting' ORDER BY created_at DESC LIMIT 1",
    goalId,
  )[0] as Raw | undefined;
  return r ? wakeOf(r) : undefined;
};

// ---- what holds a goal's check-ins back ----

export type BlockCause = "person" | "limit" | "transient" | "other";
export interface Block {
  goalId: string;
  wakeId: string;
  code: string;
  cause: BlockCause;
  since: number;
  /** the goal's status before it waited, so it goes back to it */ fromStatus?: Status;
  until?: number;
  resumes: number;
  missed: number;
  taskId?: string;
  toldAt?: number;
}
const blockOfRow = (r: Raw): Block =>
  clean({
    goalId: String(r["goal_id"]),
    wakeId: String(r["wake_id"]),
    code: String(r["code"]),
    cause: String(r["cause"]) as BlockCause,
    since: Number(r["since"]),
    fromStatus: str(r["from_status"]) as Status | undefined,
    until: num(r["until"]),
    resumes: Number(r["resumes"] ?? 0),
    missed: Number(r["missed"] ?? 0),
    taskId: str(r["task_id"]),
    toldAt: num(r["told_at"]),
  }) as Block;
export const blockOf = (db: Db, goalId: string): Block | undefined => {
  ensure(db);
  const r = db.all("SELECT * FROM goals_block WHERE goal_id = ?", goalId)[0] as Raw | undefined;
  return r ? blockOfRow(r) : undefined;
};
export const blocksWhere = (db: Db, where: string, ...args: unknown[]): Block[] => {
  ensure(db);
  return (db.all(`SELECT * FROM goals_block WHERE ${where}`, ...args) as Raw[]).map(blockOfRow);
};
export function putBlock(db: Db, b: Block): void {
  ensure(db);
  db.run(
    "INSERT OR REPLACE INTO goals_block (goal_id, wake_id, code, cause, since, from_status, until, resumes, missed, task_id, told_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    b.goalId,
    b.wakeId,
    b.code,
    b.cause,
    b.since,
    b.fromStatus ?? null,
    b.until ?? null,
    b.resumes,
    b.missed,
    b.taskId ?? null,
    b.toldAt ?? null,
  );
}
export const dropBlock = (db: Db, goalId: string): void => {
  ensure(db);
  db.run("DELETE FROM goals_block WHERE goal_id = ?", goalId);
};
/** Check-ins that ran: a wake-up for a check-in that the lead answered. What a person calls a check-in, not the times the clock asked for one. */
export const checkinsRan = (db: Db, goalId: string): number => {
  ensure(db);
  return Number(
    (
      db.all(
        "SELECT COUNT(*) AS n FROM goals_wake WHERE goal_id = ? AND state = 'reported' AND (',' || reason || ',') LIKE '%,checkin,%'",
        goalId,
      )[0] as Raw | undefined
    )?.["n"] ?? 0,
  );
};

/** A wake-up that is out this long with no answer is asked again. */
export const UNANSWERED_MS = 45 * 60_000;

/**
 * Ask for a wake-up. Wakes that arrive while one is pending fold into it (one turn hears every reason), and a wake in the owner's quiet hours waits for them to end. `key` makes a request idempotent:
 * the same key never queues twice, however many times the event that asked is read.
 */
export function queueWake(
  ctx: Pick<GoalsCtx, "db" | "now">,
  g: Goal,
  reason: string,
  detail: string | undefined,
  key: string,
): Wake | undefined {
  ensure(ctx.db);
  const now = ctx.now();
  const id = `gwk_${key.replace(/[^A-Za-z0-9_:.-]/g, "_").slice(0, 120)}`;
  if (wakeById(ctx.db, id)) return undefined;
  const due = now; // agents work day and night: the goal's quiet hours are for people (handlers/quiet.ts)
  // a wake-up held back by a block takes the new reason in and counts the check-in it did not run: nothing is replayed one by one, the next run is told how many went by
  const held = heldWake(ctx.db, g.id);
  if (held) {
    const reasons = new Set(held.reason.split(","));
    reasons.add(reason);
    ctx.db.run("UPDATE goals_wake SET reason = ? WHERE id = ?", [...reasons].join(","), held.id);
    if (reason === "checkin") ctx.db.run("UPDATE goals_block SET missed = missed + 1 WHERE goal_id = ?", g.id);
    ctx.db.run(
      "INSERT OR IGNORE INTO goals_wake (id, goal_id, reason, detail, due_at, state, attempt, created_at) VALUES (?, ?, ?, ?, ?, 'dropped', 0, ?)",
      id,
      g.id,
      reason,
      null,
      due,
      now,
    );
    return wakeById(ctx.db, held.id);
  }
  // a check-in that falls due while one is out with the lead (a sign-in just started a held one) is that one: the owner gets one report. A wake-up for something else that the lead already took is not: its answer may know nothing of a check-in, so that one is asked on its own. One that got no answer for long enough is retried, not covered here
  const out =
    reason === "checkin"
      ? (ctx.db.all(
          "SELECT * FROM goals_wake WHERE goal_id = ? AND (state = 'sent' OR (state = 'claimed' AND (',' || reason || ',') LIKE '%,checkin,%')) AND sent_at >= ? ORDER BY sent_at LIMIT 1",
          g.id,
          now - UNANSWERED_MS,
        )[0] as Raw | undefined)
      : undefined;
  if (out) {
    const w = wakeOf(out);
    ctx.db.run("UPDATE goals_wake SET reason = ? WHERE id = ?", [...new Set([...w.reason.split(","), reason])].join(","), w.id);
    ctx.db.run(
      "INSERT OR IGNORE INTO goals_wake (id, goal_id, reason, detail, due_at, state, attempt, created_at) VALUES (?, ?, ?, ?, ?, 'dropped', 0, ?)",
      id,
      g.id,
      reason,
      null,
      due,
      now,
    );
    return wakeById(ctx.db, w.id);
  }
  const pending = ctx.db.all(
    "SELECT * FROM goals_wake WHERE goal_id = ? AND state = 'pending' ORDER BY created_at LIMIT 1",
    g.id,
  )[0] as Raw | undefined;
  if (pending) {
    const w = wakeOf(pending);
    const reasons = new Set(w.reason.split(","));
    reasons.add(reason);
    const lines = [w.detail, detail]
      .filter((x): x is string => !!x)
      .join("\n")
      .slice(-2000);
    ctx.db.run(
      "UPDATE goals_wake SET reason = ?, detail = ?, due_at = ? WHERE id = ?",
      [...reasons].join(","),
      lines || null,
      Math.min(w.dueAt, due),
      w.id,
    );
    // the key is remembered as a dropped row so a second read of the same event folds nothing in again
    ctx.db.run(
      "INSERT OR IGNORE INTO goals_wake (id, goal_id, reason, detail, due_at, state, attempt, created_at) VALUES (?, ?, ?, ?, ?, 'dropped', 0, ?)",
      id,
      g.id,
      reason,
      null,
      due,
      now,
    );
    return wakeById(ctx.db, w.id);
  }
  ctx.db.run(
    "INSERT INTO goals_wake (id, goal_id, reason, detail, due_at, state, attempt, created_at) VALUES (?, ?, ?, ?, ?, 'pending', 0, ?)",
    id,
    g.id,
    reason,
    detail ?? null,
    due,
    now,
  );
  return wakeById(ctx.db, id);
}

/** This try of a wake-up is over without an answer: the goal keeps its reasons and asks again when it may. Safe to do twice. */
export function putBack(ctx: Pick<GoalsCtx, "db" | "now">, g: Goal, w: Wake): void {
  together(ctx, () => {
    ctx.db.run("UPDATE goals_wake SET state = 'dropped' WHERE id = ?", w.id);
    queueWake(ctx, g, w.reason, w.detail, `cutoff:${w.id}:${w.attempt}`);
  });
}
export const freshKey = (prefix: string): string => `${prefix}:${rand()}`;

/** Send every due wake of a live goal: one goal.woken each, the engine claims it before it runs the turn. */
export function dispatch(ctx: GoalsCtx, g: Goal): number {
  if (!g.threadId) return 0;
  const ended = ENDED.has(g.status);
  if ((!LIVE.has(g.status) && !ended) || leadGone(ctx.db, g)) return 0;
  const now = ctx.now();
  let sent = 0;
  for (const r of ctx.db.all(
    "SELECT * FROM goals_wake WHERE goal_id = ? AND state = 'pending' AND due_at <= ? ORDER BY due_at",
    g.id,
    now,
  ) as Raw[]) {
    const w = wakeOf(r);
    if (ended && !w.reason.split(",").includes("ended")) {
      ctx.db.run("UPDATE goals_wake SET state = 'dropped' WHERE id = ?", w.id);
      continue;
    }
    // one turn at a time: a wake that is with the agent now takes the next one when it reports
    if (openWake(ctx.db, g.id)) break;
    const attempt = w.attempt + 1;
    ctx.db.run("UPDATE goals_wake SET state = 'sent', attempt = ?, sent_at = ? WHERE id = ?", attempt, now, w.id);
    emit(
      ctx,
      g,
      "goal.woken",
      { wakeId: w.id, attempt, reason: w.reason, leadAgentId: g.leadAgentId, owner: g.owner },
      `${w.id}:${attempt}`,
    );
    note(ctx, g.id, "wake", `${whoToken(g.leadAgentId)} was woken because ${reasonWords(w.reason)}.`, w.id);
    sent++;
  }
  return sent;
}
/** Why a lead was woken, in words. Every reason the code queues has an entry (a test walks them); a reason with none reads "something changed", never its key. */
export const REASON_WORDS: Readonly<Record<string, string>> = {
  start: "the goal started",
  checkin: "it is time for a check-in",
  task_done: "a task finished",
  task_blocked: "a task is blocked",
  task_asked: "a task has a question",
  source_changed: "the number moved",
  answered: "an answer came back",
  resumed: "the goal was resumed",
  budget_raised: "the budget was raised",
  extended: "the deadline moved",
  done: "the finish line was reached",
  ended: "the goal ended",
  retry: "the last one got no reply",
  stuck: "there is no progress",
};
export const reasonWords = (reasons: string): string =>
  andList(reasons.split(",").map((r) => REASON_WORDS[r] ?? "something changed"));

// ---- the output shapes ----

export interface Progress {
  value?: number;
  target?: number;
  start?: number;
  percent?: number;
  readAt?: number;
  error?: string;
  itemsDone?: number;
  items?: number;
  tasksDone: number;
  tasks: number;
}
export function progressOf(g: Goal, tasks: { done: number; total: number }): Progress {
  const f = g.finish;
  const p: Progress = { tasksDone: tasks.done, tasks: tasks.total };
  if (f.kind === "number") {
    if (g.value !== undefined) p.value = g.value;
    if (f.target !== undefined) p.target = f.target;
    if (g.startValue !== undefined) p.start = g.startValue;
    if (g.valueAt !== undefined) p.readAt = g.valueAt;
    if (g.readError) p.error = g.readError;
    if (g.value !== undefined && f.target !== undefined) {
      const start = g.startValue ?? (f.direction === "down" ? g.value : 0);
      const span = f.target - start;
      const pct = span === 0 ? (reached(g) ? 100 : 0) : ((g.value - start) / span) * 100;
      p.percent = Math.max(0, Math.min(100, Math.floor(pct)));
    }
  } else if (f.kind === "checklist") {
    const items = f.items ?? [];
    p.items = items.length;
    p.itemsDone = items.filter((i) => i.done === true).length;
    p.percent = items.length === 0 ? 0 : Math.floor((p.itemsDone / items.length) * 100);
  } else if (tasks.total > 0) p.percent = Math.floor((tasks.done / tasks.total) * 100);
  return p;
}
/** Is the finish line reached, by the source alone? An owner-says-done goal never is: the owner says so. */
export function reached(g: Goal): boolean {
  const f = g.finish;
  if (f.kind === "number")
    return (
      g.value !== undefined &&
      f.target !== undefined &&
      (f.direction === "down" ? g.value <= f.target : g.value >= f.target)
    );
  if (f.kind === "checklist") return (f.items ?? []).length > 0 && (f.items ?? []).every((i) => i.done === true);
  return false;
}
/** The one number stuck detection compares from check-in to check-in. */
export function signalOf(g: Goal, tasksDone: number): number | undefined {
  if (g.finish.kind === "number") return g.value;
  if (g.finish.kind === "checklist") return (g.finish.items ?? []).filter((i) => i.done === true).length;
  return tasksDone;
}
export const better = (g: Goal, now: number, before: number): boolean =>
  g.finish.kind === "number" && g.finish.direction === "down" ? now < before : now > before;

export interface OutExtras {
  /** check-ins that ran */ ran: number;
  /** what holds the goal's check-ins back, in words, while something does */ blocked?:
    | Record<string, unknown>
    | undefined;
}
export function goalOut(g: Goal, tasks: { done: number; total: number }, x?: OutExtras): Record<string, unknown> {
  return clean({
    id: g.id,
    title: g.title,
    outcome: g.outcome,
    finish: g.finish,
    deadline: g.deadline,
    owner: g.owner,
    leadAgentId: g.leadAgentId,
    helpers: g.helpers,
    projectId: g.projectId,
    recordIds: g.recordIds,
    budget: g.budget,
    rhythm: g.rhythm,
    zone: g.zone,
    quiet: g.quiet,
    permissions: g.permissions,
    status: g.status,
    statusReason: g.statusReason,
    pausedBy: g.pausedBy,
    pausedAt: g.pausedAt,
    threadId: g.threadId,
    rootTaskId: g.rootTaskId,
    folderId: g.folderId,
    progress: progressOf(g, tasks),
    nextCheckinAt: LIVE.has(g.status) ? g.nextCheckinAt : undefined,
    lastCheckinAt: g.lastCheckinAt,
    checkins: x ? x.ran : g.checkins,
    blocked: x?.blocked,
    spentMicros: spentOf(g),
    turns: g.turns,
    stuckAfter: g.stuckAfter,
    endedAt: g.endedAt,
    ended: g.ended,
    summary: g.summary,
    retro: g.retro,
    createdBy: g.createdBy,
    createdAt: g.createdAt,
    updatedAt: g.updatedAt,
  });
}
export function lineOut(g: Goal, tasks: { done: number; total: number }, x?: OutExtras): Record<string, unknown> {
  return clean({
    id: g.id,
    title: g.title,
    status: g.status,
    statusReason: g.statusReason,
    owner: g.owner,
    leadAgentId: g.leadAgentId,
    threadId: g.threadId,
    folderId: g.folderId,
    deadline: g.deadline,
    nextCheckinAt: LIVE.has(g.status) ? g.nextCheckinAt : undefined,
    progress: progressOf(g, tasks),
    blocked: x?.blocked,
    projectId: g.projectId,
    updatedAt: g.updatedAt,
  });
}

// ---- readings ----

export function addReading(
  db: Db,
  goalId: string,
  at: number,
  r: { ok: boolean; value?: number; error?: string },
): void {
  ensure(db);
  db.run(
    "INSERT OR REPLACE INTO goals_reading (goal_id, at, value, ok, error) VALUES (?, ?, ?, ?, ?)",
    goalId,
    at,
    r.value ?? null,
    r.ok ? 1 : 0,
    r.error ?? null,
  );
}
export function readings(
  db: Db,
  goalId: string,
  limit = 200,
): Array<{ at: number; value?: number; ok: boolean; error?: string; entered?: { kind: string; id: string } }> {
  ensure(db);
  const entered = new Map(
    (db.all('SELECT at, "by" FROM goals_reading_entered WHERE goal_id = ?', goalId) as Raw[]).map((r) => [
      Number(r["at"]),
      String(r["by"]),
    ]),
  );
  return (db.all("SELECT * FROM goals_reading WHERE goal_id = ? ORDER BY at DESC LIMIT ?", goalId, limit) as Raw[])
    .reverse()
    .map((r) => {
      const by = entered.get(Number(r["at"]));
      const i = by === undefined ? -1 : by.indexOf(":");
      return clean({
        at: Number(r["at"]),
        value: num(r["value"]),
        ok: r["ok"] === 1,
        error: str(r["error"]),
        entered: by === undefined ? undefined : { kind: by.slice(0, i), id: by.slice(i + 1) },
      }) as { at: number; value?: number; ok: boolean; error?: string; entered?: { kind: string; id: string } };
    });
}
