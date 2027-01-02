// Tasks projections (ARCH 4.7). The task row (tasks_core + tasks_meta), its history, the Space policy and the read queries behind
// tasks.get, tasks.list, tasks.needs_you, tasks.count_needs_you, tasks.my_work and tasks.history.
// Durable tables: migrations/0001_tasks_state.sql. Every statement names only tasks_* tables (ctx.db refuses anything else, ARCH B2).
import { isSetAside } from "../../lib/set-aside.ts";
import { startOfDay, zoneNamed } from "../../lib/clock.ts";
import { together } from "../../lib/together.ts";
import { isHostService, isTrustedService } from "../../lib/trust.ts";
import { agentStanding } from "../../lib/agent-asker.ts";
import { fail } from "../../host/src/routes/errors.ts";
import { makeId } from "../../packages/contracts/src/ids.ts";
import { knowsWords, withoutWords } from "./request-words.ts";
import { shownDigest } from "./shown.ts";
import { anyAway, awayByPerson, awayUntil, withoutAway } from "./own-away.ts";

export type TaskKind = "work" | "approve" | "review" | "answer" | "unblock" | "signature";
export type TaskState = "todo" | "doing" | "in_review" | "awaiting_approval" | "done" | "canceled";
export type Slot = "assigned" | "reviewer" | "approver";
export type AssigneeKind = "person" | "agent" | "group" | "role" | "automation";
export interface Assignee {
  kind: AssigneeKind;
  id: string;
}
export interface Block {
  type: string;
  v?: number;
  data: unknown;
}
export interface ActionDef {
  key: string;
  label: string;
  note?: "required" | "optional";
}
export interface TaskSource {
  kind: "chat" | "run" | "gate" | "journey" | "meeting" | "goal" | "manual";
  id: string;
}
export type Priority = "urgent" | "high" | "normal" | "low";
export interface Recur {
  every: "day" | "week" | "month";
  n?: number;
}

export const KINDS: readonly TaskKind[] = ["work", "approve", "review", "answer", "unblock", "signature"];
export const STATES: readonly TaskState[] = ["todo", "doing", "in_review", "awaiting_approval", "done", "canceled"];
/** The kinds a Request is made of (spec 2.8): what Needs you shows. */
export const REQUEST_KINDS: ReadonlySet<TaskKind> = new Set<TaskKind>(["approve", "review", "answer", "unblock"]);
export const isOpen = (s: TaskState): boolean => s !== "done" && s !== "canceled";
export const isRequest = (k: TaskKind): boolean => REQUEST_KINDS.has(k);

export interface Task {
  id: string;
  kind: TaskKind;
  title: string;
  summary?: string;
  why?: string;
  state: TaskState;
  blocks: Block[];
  actions: ActionDef[];
  assigned: Assignee;
  reviewer?: Assignee;
  approver?: Assignee;
  takenBy?: string;
  takenAt?: number;
  due?: number;
  effort?: number;
  recordId?: string;
  fileIds: string[];
  source?: TaskSource;
  parentTaskId?: string;
  dependsOn: string[];
  followers: string[];
  workingNotes: Record<string, string>;
  threadId?: string;
  reviewLoops: number;
  snoozedUntil?: number;
  expiresAt?: number;
  /** When the task stops mattering (tasks_moment); a due date is not a moment. The clock puts it away one grace period after. */
  relevantUntil?: number;
  /** false when the Space guessed the moment (the default an agent gets): it asks, it never archives by itself */
  momentStated?: boolean;
  /** What proves it is done (tasks_proof): the event that closes it with the proof as its note */
  doneWhen?: { kind: DoneWhenKind; key: string };
  /** Gate holds: the decision and payload hash the approval token is bound to (set once, never edited). */
  decisionId?: string;
  payloadHash?: string;
  handledBy?: string;
  handledAt?: number;
  /** The person responsible for an agent assignee (its owner), resolved when the slot was set. */
  responsible?: string;
  /** The short key of the task in its Space ("VY-123"), and its number. Set once. */
  key?: string;
  keyNo?: number;
  priority?: Priority;
  labels: string[];
  start?: number;
  /** The values of the fields the Space added to the Task type. */
  fields: Record<string, unknown>;
  /** Comes back after it is Done. */
  recur?: Recur;
  /** The thread a crew job or a helper does this task in, when that is not the task's own thread. */
  workerThread?: string;
  createdBy: string;
  /** The person the creating turn acted for, when an agent made the task (empty for a person's own task and for a turn for nobody). Set once. */
  createdFor?: string;
  createdAt: number;
  updatedAt: number;
  version: number;
  /** Put away, not deleted (tasks_archive): when, by whom, the rule and the one sentence a person reads. The task keeps its state. */
  archived?: Archived;
}
/** hand: someone archived it. asked: they answered Archive when asked. passed: its moment passed. gone: what it waited for is gone. quiet: nobody answered the ask. */
export type DoneWhenKind = "vault_item" | "message_sent" | "meeting_ended" | "connection_on";
export const DONE_WHEN_KINDS: readonly DoneWhenKind[] = [
  "vault_item",
  "message_sent",
  "meeting_ended",
  "connection_on",
];
export type ArchiveCode = "hand" | "asked" | "passed" | "gone" | "quiet";
export const ARCHIVE_CODES: readonly ArchiveCode[] = ["hand", "asked", "passed", "gone", "quiet"];
export interface Archived {
  at: number;
  by: string;
  code: ArchiveCode;
  why: string;
}

export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
  /** all the writes of fn, or none (absent on a database without transactions) */
  batch?<T>(fn: () => T): T;
}
export interface EmitOpts {
  idempotencyKey?: string;
  vis?: string;
  cause?: string;
}
export interface TasksCtx {
  /** part of a goal of a project the asker may not open (host/src/daemon/goal-guard.ts) */
  goalShut?(id: string): boolean;
  space: string;
  principal: { kind: string; id: string };
  actingFor?: string;
  /** The person who pressed yes on a held call that now runs (set only on the Gate's resume path): the call runs as the asker, and this is who approved it. */
  approvedBy?: string;
  /** the capability that made this call, from inside another (the pipeline sets it; a caller cannot): how the Gate, a Run step or a module is told from a person or an agent at the top of a call */
  callerCap?: string;
  /** the module that owns callerCap, from the host's own registry: an app a Space installs can name its capability like another's, it cannot take the module's id */
  callerModule?: string;
  /** what the agents behind the automation step that makes this call had read, and no person has said yes to since (the pipeline sets it) */
  stepRead?: readonly { person: string; reads: readonly { type: string; id: string | null; fields?: readonly string[]; unseen?: Readonly<Record<string, readonly string[]>> }[] }[];
  trace: { traceId: string };
  device?: string;
  run?: string;
  thread?: string;
  /** where what an agent from outside has read is kept: it works in no chat (seams/answer-reads.ts readPlace) */
  readIn?: string;
  /** the person who allowed this call on a card that warned of closed words, and the agent that wrote them */
  yesToWords?: string | undefined;
  wordsBy?: string | undefined;
  /** why the engine started the turn an agent's call is made in (message, wake, resume, interrupt, handoff); absent when unknown */
  turn?: { kind: string };
  now(): number;
  log?: { warn(msg: string, attrs?: Record<string, unknown>): void };
  db: Db;
  emit(name: string, subject: string, payload: unknown, opts?: EmitOpts): { id: string };
  call?(cap: string, input: unknown): Promise<unknown>;
  authorize?(
    action: { perm: string | null; level: string },
    resource: { type: string; id: string | null },
  ): { effect: string; reason?: string };
  /** the same answer about other people, each on their own access (the gateway supplies it) */
  mayAll?(
    people: readonly string[],
    action: { perm: string | null; level: string },
    resource: { type: string; id: string | null },
  ): boolean;
  /** May every one of these people read this chat or channel, by the chat's own rule? Absent: nobody is known to. */
  readsChat?(people: readonly string[], chat: { type: string; id: string | null }): boolean;
  /** Does nobody of these people open this record with a field missing that one of `askers` sees (lib/answer-closed.ts)? Absent: no record counts as whole. */
  nothingMissing?(people: readonly string[], record: { type: string; id: string | null }, askers: readonly string[]): boolean;
  /** was this chat always this person's alone, with agents (the gateway supplies it) */
  aloneIn?(person: string, threadId: string, from?: string): boolean;
  /** every active person of the company (the host supplies it); throws while the list is being read again */
  everyone?(): readonly string[];
  /** those of them who are no guests */
  members?(): readonly string[];
  /** Is this principal in the group or role now (lib/seat.ts)? Being allowed on the task says nothing about that. Absent: nobody is. */
  inSeat?(seat: { kind: "group" | "role"; id: string }, id: string): boolean;
  /** Was this one let into this one task by name (host/src/gateway/task-named.ts), not by a role they have? Absent: nobody was. */
  namedOn?(taskId: string, id: string): boolean;
  seal?: {
    seal(v: Uint8Array, scope: string): { keyId: string; nonce: string; bytes: string };
    unseal(s: { keyId: string; nonce: string; bytes: string }): Uint8Array;
  };
}

type Code = Parameters<typeof fail>[0];
export function raise(
  ctx: { trace: { traceId: string } },
  code: Code,
  message?: string,
  details?: Record<string, unknown>,
): never {
  throw fail(code, ctx.trace.traceId, { ...(message ? { message } : {}), ...(details ? { details } : {}) });
}

/** Drop undefined keys so payloads and rows stay valid under exactOptionalPropertyTypes and the JSON schemas. */
export function clean<T extends Record<string, unknown>>(o: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as T;
}

export function newTaskId(): string {
  return makeId("tsk", globalThis.crypto.getRandomValues(new Uint8Array(14)));
}
function randomHex(n: number): string {
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
}

// ---- policy (the three tasks.* settings) ----

export interface Policy {
  reviewLoopLimit: number;
  allowSelfReview: boolean;
  requireHumanApprover: boolean;
  /** living tasks: ask about and put away what no longer matters; days untouched before asking; days after a moment before putting away */
  tidy: boolean;
  askAfterDays: number;
  momentGraceDays: number;
  /** the daily look: one batched model call over the unclear tasks, proposals only */
  assistantLook: boolean;
}
export const POLICY_DEFAULTS: Policy = {
  reviewLoopLimit: 2,
  allowSelfReview: false,
  requireHumanApprover: false,
  tidy: true,
  askAfterDays: 14,
  momentGraceDays: 1,
  assistantLook: false,
};

const POLICY_KEYS: ReadonlySet<string> = new Set([
  "tasks.review_loop_limit",
  "tasks.allow_self_review",
  "tasks.require_human_approver",
  "tasks.tidy",
  "tasks.ask_after_days",
  "tasks.moment_grace_days",
  "tasks.assistant_look",
]);
export function readPolicy(db: Db): Policy {
  const p: Policy = { ...POLICY_DEFAULTS };
  for (const r of db.all("SELECT policy_key, policy_value FROM tasks_policy") as {
    policy_key: string;
    policy_value: string;
  }[]) {
    let v: unknown;
    try {
      v = JSON.parse(r.policy_value);
    } catch {
      continue;
    }
    if (r.policy_key === "tasks.review_loop_limit" && typeof v === "number" && Number.isInteger(v) && v >= 1)
      p.reviewLoopLimit = v;
    if (r.policy_key === "tasks.allow_self_review" && typeof v === "boolean") p.allowSelfReview = v;
    if (r.policy_key === "tasks.require_human_approver" && typeof v === "boolean") p.requireHumanApprover = v;
    if (r.policy_key === "tasks.tidy" && typeof v === "boolean") p.tidy = v;
    if (r.policy_key === "tasks.ask_after_days" && typeof v === "number" && Number.isInteger(v) && v >= 3 && v <= 90)
      p.askAfterDays = v;
    if (r.policy_key === "tasks.assistant_look" && typeof v === "boolean") p.assistantLook = v;
    if (r.policy_key === "tasks.moment_grace_days" && typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 14)
      p.momentGraceDays = v;
  }
  return p;
}

/**
 * The tasks.* settings live in the settings module and a module reads only its own tables, so this keeps the copy `readPolicy` reads, from settings.changed. A reset announces the
 * shipped default as `after`, which reads the same as no row.
 */
export function syncPolicy(db: Db, p: Record<string, unknown>): boolean {
  const key = String(p["key"] ?? "");
  if (!POLICY_KEYS.has(key) || p["scope"] !== "space" || p["after"] === undefined) return false;
  db.run(
    "INSERT OR REPLACE INTO tasks_policy (policy_key, policy_value) VALUES (?, ?)",
    key,
    JSON.stringify(p["after"]),
  );
  return true;
}

// ---- row <-> task ----

const SELECT = `SELECT c.id AS id, m.kind AS kind, c.title AS title, c.summary AS summary, m.why AS why, c.state AS state, m.blocks AS blocks,
  c.actions AS actions, m.assigned AS assigned, m.reviewer AS reviewer, m.approver AS approver, m.taken_by AS taken_by, m.taken_at AS taken_at,
  m.due AS due, m.effort AS effort, c.record_id AS record_id, c.file_ids AS file_ids, m.source_kind AS source_kind, m.source_id AS source_id,
  m.parent_task AS parent_task, m.depends_on AS depends_on, m.followers AS followers, m.working_notes AS working_notes, m.thread_id AS thread_id,
  m.review_loops AS review_loops, m.snoozed_until AS snoozed_until, m.expires_at AS expires_at, m.decision_id AS decision_id,
  m.payload_hash AS payload_hash, c.handled_by AS handled_by, c.handled_at AS handled_at, c.responsible AS responsible,
  c.created_by AS created_by, c.created_at AS created_at, c.updated_at AS updated_at, m.version AS version,
  c.key AS key, c.key_no AS key_no, c.priority AS priority, c.labels AS labels, c.start_at AS start_at, c.fields AS fields, c.recur AS recur, c.worker_thread AS worker_thread, c.created_for AS created_for,
  a.at AS archived_at, a.by AS archived_by, a.code AS archived_code, a.why AS archived_why, mo.until AS moment_until, mo.stated AS moment_stated, pf.kind AS proof_kind, pf.key AS proof_key
  FROM tasks_core c JOIN tasks_meta m ON m.id = c.id LEFT JOIN tasks_archive a ON a.task_id = c.id LEFT JOIN tasks_moment mo ON mo.task_id = c.id LEFT JOIN tasks_proof pf ON pf.task_id = c.id`;

type Raw = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
function json<T>(v: unknown, fallback: T): T {
  if (typeof v !== "string" || v.length === 0) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}

function rowToTask(r: Raw): Task {
  const t: Task = {
    id: r.id as string,
    kind: r.kind as TaskKind,
    title: r.title as string,
    state: r.state as TaskState,
    blocks: json<Block[]>(r.blocks, []),
    actions: json<ActionDef[]>(r.actions, []),
    assigned: json<Assignee>(r.assigned, { kind: "person", id: "" }),
    fileIds: json<string[]>(r.file_ids, []),
    dependsOn: json<string[]>(r.depends_on, []),
    followers: json<string[]>(r.followers, []),
    workingNotes: json<Record<string, string>>(r.working_notes, {}),
    labels: json<string[]>(r.labels, []),
    fields: json<Record<string, unknown>>(r.fields, {}),
    reviewLoops: num(r.review_loops) ?? 0,
    createdBy: r.created_by as string,
    createdAt: r.created_at as number,
    updatedAt: r.updated_at as number,
    version: num(r.version) ?? 0,
  };
  const summary = str(r.summary);
  if (summary !== undefined) t.summary = summary;
  const why = str(r.why);
  if (why !== undefined) t.why = why;
  const reviewer = json<Assignee | null>(r.reviewer, null);
  if (reviewer) t.reviewer = reviewer;
  const approver = json<Assignee | null>(r.approver, null);
  if (approver) t.approver = approver;
  const takenBy = str(r.taken_by);
  if (takenBy !== undefined) t.takenBy = takenBy;
  const takenAt = num(r.taken_at);
  if (takenAt !== undefined) t.takenAt = takenAt;
  const due = num(r.due);
  if (due !== undefined) t.due = due;
  const effort = num(r.effort);
  if (effort !== undefined) t.effort = effort;
  const recordId = str(r.record_id);
  if (recordId !== undefined) t.recordId = recordId;
  const sk = str(r.source_kind),
    si = str(r.source_id);
  if (sk !== undefined && si !== undefined) t.source = { kind: sk as TaskSource["kind"], id: si };
  const parent = str(r.parent_task);
  if (parent !== undefined) t.parentTaskId = parent;
  const thread = str(r.thread_id);
  if (thread !== undefined) t.threadId = thread;
  const snoozed = num(r.snoozed_until);
  if (snoozed !== undefined) t.snoozedUntil = snoozed;
  const expires = num(r.expires_at);
  if (expires !== undefined) t.expiresAt = expires;
  const decision = str(r.decision_id);
  if (decision !== undefined) t.decisionId = decision;
  const hash = str(r.payload_hash);
  if (hash !== undefined) t.payloadHash = hash;
  const handledBy = str(r.handled_by);
  if (handledBy !== undefined) t.handledBy = handledBy;
  const handledAt = num(r.handled_at);
  if (handledAt !== undefined) t.handledAt = handledAt;
  const responsible = str(r.responsible);
  if (responsible !== undefined) t.responsible = responsible;
  const key = str(r.key);
  if (key !== undefined) t.key = key;
  const keyNo = num(r.key_no);
  if (keyNo !== undefined) t.keyNo = keyNo;
  const priority = str(r.priority);
  if (priority !== undefined) t.priority = priority as Priority;
  const start = num(r.start_at);
  if (start !== undefined) t.start = start;
  const recur = json<Recur | null>(r.recur, null);
  if (recur) t.recur = recur;
  const worker = str(r.worker_thread);
  if (worker !== undefined) t.workerThread = worker;
  const createdFor = str(r.created_for);
  if (createdFor !== undefined) t.createdFor = createdFor;
  const until = num(r.moment_until);
  if (until !== undefined) {
    t.relevantUntil = until;
    t.momentStated = r.moment_stated !== 0;
  }
  if (typeof r.proof_kind === "string" && typeof r.proof_key === "string")
    t.doneWhen = { kind: r.proof_kind as DoneWhenKind, key: r.proof_key };
  const archivedAt = num(r.archived_at);
  if (archivedAt !== undefined)
    t.archived = {
      at: archivedAt,
      by: String(r.archived_by ?? ""),
      code: (str(r.archived_code) ?? "hand") as ArchiveCode,
      why: typeof r.archived_why === "string" ? r.archived_why : "",
    };
  return t;
}

const nul = <T>(v: T | undefined): T | null => (v === undefined ? null : v);
const js = (v: unknown): string => JSON.stringify(v);

/** This agent worked on the task, for good (own-work.ts). */
export function noteWorker(db: Db, taskId: string, worker: string): void {
  db.run("INSERT OR IGNORE INTO tasks_workers (task_id, worker) VALUES (?, ?)", taskId, worker);
}
export const ASKED_IN = "gate.asked_in";
/** The chat a task with a chat of its own was made in (handlers/thread.ts). The server writes it, never a caller: it says where an agent may be told to drop its card. */
export const THREAD_ORIGIN = "thread.origin";
export const workersOf = (db: Db, taskId: string): string[] =>
  (db.all("SELECT worker FROM tasks_workers WHERE task_id = ?", taskId) as { worker: string }[]).map((r) => r.worker);

/** Insert or replace both halves of the row. The caller sets updatedAt; version counts writes. */
export function saveTask(db: Db, t: Task): void {
  if (t.keyNo === undefined) mintKey(db, t);
  // every change of hands is saved here, so no way of handing work on forgets who had it
  if (t.kind === "work" && (t.assigned.kind === "agent" || t.assigned.kind === "automation")) noteWorker(db, t.id, t.assigned.id);
  if (t.doneWhen !== undefined)
    db.run(
      "INSERT OR REPLACE INTO tasks_proof (task_id, kind, key) VALUES (?, ?, ?)",
      t.id,
      t.doneWhen.kind,
      t.doneWhen.key.trim().toLowerCase(),
    );
  if (t.relevantUntil !== undefined)
    db.run(
      "INSERT OR REPLACE INTO tasks_moment (task_id, until, stated) VALUES (?, ?, ?)",
      t.id,
      t.relevantUntil,
      t.momentStated === false ? 0 : 1,
    );
  db.run(
    `INSERT OR REPLACE INTO tasks_core (id, title, summary, state, actions, file_ids, record_id, created_by, created_at, updated_at, handled_by, handled_at, responsible, key, key_no, priority, labels, start_at, fields, recur, worker_thread, created_for)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    t.id,
    t.title,
    nul(t.summary),
    t.state,
    js(t.actions),
    js(t.fileIds),
    nul(t.recordId),
    t.createdBy,
    t.createdAt,
    t.updatedAt,
    nul(t.handledBy),
    nul(t.handledAt),
    nul(t.responsible),
    nul(t.key),
    nul(t.keyNo),
    nul(t.priority),
    js(t.labels),
    nul(t.start),
    js(t.fields),
    t.recur ? js(t.recur) : null,
    nul(t.workerThread),
    nul(t.createdFor),
  );
  db.run(
    `INSERT OR REPLACE INTO tasks_meta (id, kind, assigned, reviewer, approver, taken_by, taken_at, snoozed_until, why, blocks, source_kind, source_id,
       parent_task, depends_on, followers, working_notes, review_loops, decision_id, payload_hash, expires_at, due, effort, thread_id, version, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    t.id,
    t.kind,
    js(t.assigned),
    t.reviewer ? js(t.reviewer) : null,
    t.approver ? js(t.approver) : null,
    nul(t.takenBy),
    nul(t.takenAt),
    nul(t.snoozedUntil),
    nul(t.why),
    js(t.blocks),
    nul(t.source?.kind),
    nul(t.source?.id),
    nul(t.parentTaskId),
    js(t.dependsOn),
    js(t.followers),
    js(t.workingNotes),
    t.reviewLoops,
    nul(t.decisionId),
    nul(t.payloadHash),
    nul(t.expiresAt),
    nul(t.due),
    nul(t.effort),
    nul(t.threadId),
    t.version,
    t.updatedAt,
  );
}

const PREFIX_KEY = "tasks.key_prefix";
const DEFAULT_PREFIX = "VY";
/** The letters of a Space's keys: the first two of its name, or the first letter of each of two words. */
export function prefixOf(name: string): string {
  const words = name
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((w) => w !== "");
  const out =
    words.length > 1
      ? words
          .slice(0, 2)
          .map((w) => w[0])
          .join("")
      : (words[0] ?? "").slice(0, 2);
  return out.length === 2 ? out : DEFAULT_PREFIX;
}
export function keyPrefix(db: Db): string | undefined {
  const raw = (
    db.all("SELECT policy_value FROM tasks_policy WHERE policy_key = ?", PREFIX_KEY)[0] as
      | { policy_value?: string }
      | undefined
  )?.policy_value;
  return typeof raw === "string" ? json<string | undefined>(raw, undefined) : undefined;
}
/** Named once, the first time the Space makes a task, from the Space's name. A key already given never changes. */
export async function ensurePrefix(ctx: TasksCtx): Promise<void> {
  if (keyPrefix(ctx.db) !== undefined) return;
  let name = "";
  try {
    name = String(((await ctx.call?.("spaces.get", {})) as { space?: { name?: unknown } } | null)?.space?.name ?? "");
  } catch {
    /* the default letters */
  }
  ctx.db.run(
    "INSERT OR REPLACE INTO tasks_policy (policy_key, policy_value) VALUES (?, ?)",
    PREFIX_KEY,
    JSON.stringify(prefixOf(name)),
  );
}
function mintKey(db: Db, t: Task): void {
  const last = (db.all("SELECT MAX(key_no) AS n FROM tasks_core")[0] as { n?: number | null } | undefined)?.n ?? 0;
  t.keyNo = Number(last) + 1;
  t.key = `${keyPrefix(db) ?? DEFAULT_PREFIX}-${t.keyNo}`;
}

export function findTask(db: Db, id: string): Task | undefined {
  const rows = db.all(`${SELECT} WHERE c.id = ? AND m.deleted_at IS NULL`, id) as Raw[];
  return rows[0] ? rowToTask(rows[0]) : undefined;
}
/** Deleted or not: the one read that can see a task in its Undo window. */
export function findAnyTask(db: Db, id: string): Task | undefined {
  const rows = db.all(`${SELECT} WHERE c.id = ?`, id) as Raw[];
  return rows[0] ? rowToTask(rows[0]) : undefined;
}
export function getTask(ctx: TasksCtx, id: string): Task {
  const t = findTask(ctx.db, id);
  if (!t) raise(ctx, "permission.not_found", "That task is not available.");
  return t;
}
export function allTasks(db: Db, where = "", ...args: unknown[]): Task[] {
  return (
    db.all(
      // a where that names its own ORDER BY (the clock's passes take the oldest first) keeps it; the default is newest first
      `${SELECT} WHERE m.deleted_at IS NULL${where ? ` AND ${where}` : ""}${/\sORDER BY\s/i.test(where) ? "" : " ORDER BY c.created_at DESC, c.id DESC"}`,
      ...args,
    ) as Raw[]
  ).map(rowToTask);
}

/** The SQL that leaves archived tasks out of a read made with allTasks (alias a is the archive mark). */
export const NOT_ARCHIVED = "a.task_id IS NULL";

/** The archive mark of a task: set it, or take it off. The task row itself does not change; the caller touches it so every list sees the change. */
export function markArchived(db: Db, t: Task, a: Archived, proof?: unknown): void {
  db.run(
    "INSERT OR REPLACE INTO tasks_archive (task_id, at, by, code, why, proof) VALUES (?, ?, ?, ?, ?, ?)",
    t.id,
    a.at,
    a.by,
    a.code,
    a.why,
    proof === undefined ? null : JSON.stringify(proof),
  );
  t.archived = a;
}
/** The task no longer has a moment (a person put it back after it passed: it still matters). */
export function clearMoment(db: Db, t: Task): void {
  db.run("DELETE FROM tasks_moment WHERE task_id = ?", t.id);
  delete t.relevantUntil;
  delete t.momentStated;
}
export function clearArchived(db: Db, t: Task): boolean {
  const had = t.archived !== undefined;
  db.run("DELETE FROM tasks_archive WHERE task_id = ?", t.id);
  delete t.archived;
  return had;
}

/** Bump version and updatedAt, then write. */
export function touch(ctx: TasksCtx, db: Db, t: Task): Task {
  t.updatedAt = ctx.now();
  t.version += 1;
  saveTask(db, t);
  return t;
}

// ---- derived: Blocked, index of open tasks ----

export interface OpenIndex {
  open: Set<string>;
  /** parents that have an open Unblock child */
  unblockParents: Set<string>;
  /** open tasks that another open task waits on (dependency) or that block their parent (open Unblock child) */
  blocking: Set<string>;
  /** the open tasks that wait on each id */
  waiters: Map<string, string[]>;
}

export function openIndex(db: Db): OpenIndex {
  const rows = db.all(
    // an archived task is put away: it waits on nothing and nothing waits on it
    "SELECT c.id AS id, m.kind AS kind, m.parent_task AS parent_task, m.depends_on AS depends_on FROM tasks_core c JOIN tasks_meta m ON m.id = c.id WHERE c.state NOT IN ('done', 'canceled') AND m.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM tasks_archive a WHERE a.task_id = c.id)",
  ) as Raw[];
  const idx: OpenIndex = { open: new Set(), unblockParents: new Set(), blocking: new Set(), waiters: new Map() };
  for (const r of rows) idx.open.add(r.id as string);
  for (const r of rows) {
    const id = r.id as string;
    const parent = str(r.parent_task);
    if (r.kind === "unblock" && parent !== undefined) {
      idx.unblockParents.add(parent);
      idx.blocking.add(id);
    }
    for (const d of json<string[]>(r.depends_on, [])) {
      if (!idx.open.has(d)) continue;
      idx.blocking.add(d);
      idx.waiters.set(d, [...(idx.waiters.get(d) ?? []), id]);
    }
  }
  return idx;
}

/** Blocked is derived, never set by hand: an open Unblock child, or a dependency that is not Done or Canceled yet. */
export function isBlocked(t: Task, idx: OpenIndex): boolean {
  if (!isOpen(t.state)) return false;
  if (idx.unblockParents.has(t.id)) return true;
  return t.dependsOn.some((d) => idx.open.has(d));
}

// ---- output ----

export function toOut(t: Task, idx: OpenIndex): Record<string, unknown> {
  const notes = withoutAway(t.workingNotes);
  delete notes[ASKED_IN]; // handed out as askThreadId, and only to someone who may open that chat
  return clean({
    digest: shownDigest(t),
    id: t.id,
    kind: t.kind,
    title: t.title,
    summary: t.summary,
    why: t.why,
    state: t.state,
    blocked: isBlocked(t, idx),
    blocks: t.blocks,
    actions: t.actions,
    assigned: t.assigned,
    reviewer: t.reviewer,
    approver: t.approver,
    takenBy: t.takenBy,
    due: t.due,
    effort: t.effort,
    recordId: t.recordId,
    fileIds: t.fileIds,
    source: t.source,
    key: t.key,
    priority: t.priority,
    labels: t.labels,
    start: t.start,
    fields: t.fields,
    recur: t.recur,
    workerThread: t.workerThread,
    parentTaskId: t.parentTaskId,
    dependsOn: t.dependsOn,
    followers: t.followers,
    workingNotes: notes,
    threadId: t.threadId,
    reviewLoops: t.reviewLoops,
    snoozedUntil: t.snoozedUntil,
    setAside: isSetAside(t.snoozedUntil) || undefined,
    expiresAt: t.expiresAt,
    createdBy: t.createdBy,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    version: t.version,
    relevantUntil: t.relevantUntil,
    doneWhen: t.doneWhen,
    archived: t.archived,
  });
}
/** The row a caller reads: the task, and whether the next move is theirs. */
export const out = (ctx: TasksCtx, t: Task): Record<string, unknown> => outFor(ctx, t, openIndex(ctx.db));
export const outFor = (ctx: TasksCtx, t: Task, idx: OpenIndex): Record<string, unknown> => {
  const shown = knowsWords(ctx, t) ? toOut(t, idx) : withoutWords(toOut(t, idx));
  // the reader sees their own "put away"; the Gate hears of anybody's, so a held act does not run out meanwhile
  const until = ctx.callerModule === "gate" ? anyAway(t) : awayFor(ctx, t);
  const by = ctx.callerModule === "notifications" ? awayByPerson(t.workingNotes) : {};
  const o = { ...shown, ...(until === undefined ? {} : { snoozedUntil: until }), ...(Object.keys(by).length ? { awayFor: by } : {}) };
  return isMyTurn(ctx, t, idx) ? { ...o, yourTurn: true } : o;
};

// ---- participation ----

/** Until when this task is put away for whoever is reading. */
export const awayFor = (ctx: TasksCtx, t: Task): number | undefined => awayUntil(t, ctx.actingFor ?? ctx.principal.id);

export interface Who {
  id: string;
  kind: string;
  actingFor?: string | undefined;
}
export function whoIs(ctx: TasksCtx): Who {
  return { id: ctx.principal.id, kind: ctx.principal.kind, ...(ctx.actingFor ? { actingFor: ctx.actingFor } : {}) };
}
/**
 * Is this person on the task by their own right: in a slot, took it, made it, the person it was made for, responsible for its agent, or a follower? (A group or role slot is the kernel's to say.)
 */
export function personOn(t: Task, person: string, mode: "read" | "act" = "read"): boolean {
  if (
    [t.assigned, t.reviewer, t.approver].some(
      (a) => a !== undefined && (a.kind === "person" || a.kind === "agent") && a.id === person,
    )
  )
    return true;
  return (
    t.takenBy === person ||
    t.createdBy === person ||
    t.createdFor === person ||
    t.responsible === person ||
    // a follower reads, never acts: directly a follower may not start, move or cancel the task, so through an agent neither
    (mode === "read" && t.followers.includes(person))
  );
}
/**
 * Does the agent's own role on this task count in this call? Yes for a person, the server, an agent acting for nobody (a wake, a routine, the baton), and an agent in the task's own thread. For an agent
 * acting for a person, only when that person is on the task themselves: what an agent holds is its work, and never widens what another person who merely asked it can see (lib/agent-asker.ts).
 */
export function roleCounts(ctx: TasksCtx, t: Task, mode: "read" | "act" = "read"): boolean {
  if (
    ctx.thread !== undefined &&
    (ctx.thread === t.threadId || ctx.thread === t.workerThread) &&
    ctx.principal.kind === "agent"
  )
    return true;
  return agentStanding(ctx, (person) => personOn(t, person, mode));
}
/** Who the caller is on THIS task: itself, or, when an agent's own role does not count here, the person it acts for. */
export function whoOn(ctx: TasksCtx, t: Task, mode: "read" | "act" = "read"): Who {
  const w = whoIs(ctx);
  if (roleCounts(ctx, t, mode) || w.actingFor === undefined) return w;
  return { id: w.actingFor, kind: "person" };
}
export const sameAssignee = (a: Assignee | undefined, b: Assignee | undefined): boolean =>
  !!a && !!b && a.kind === b.kind && a.id === b.id;

/** Who took a group or role task. A request held by an agent counts as taken by nobody: only a person answers it, so it stays open to the people it was meant for. */
export const takerOf = (t: Task): string | undefined =>
  t.kind !== "work" && t.takenBy?.startsWith("agt_") ? undefined : t.takenBy;
/** Is the caller one of the group or role this slot names? A question put to people (a request, a review, an approval) is for people: for it an agent only ever stands in for the person it reads the list for. */
export function seated(ctx: TasksCtx, t: Task, a: Assignee, who: Who): boolean {
  if (a.kind !== "group" && a.kind !== "role") return false;
  const seat = { kind: a.kind, id: a.id };
  const asked = isRequest(t.kind) || t.state === "in_review" || t.state === "awaiting_approval";
  const ids = asked ? [who.kind === "agent" ? who.actingFor : who.id] : [who.id, who.actingFor];
  return ids.some((id) => id !== undefined && ctx.inSeat?.(seat, id) === true);
}
/** Does the caller stand behind this slot? Persons, agents and automations by id. A group or role slot is its members' until one of them takes it, and an agent never answers a question put to them.
 *  A service caller (Gate, Journeys, e-sign) acts for every slot. */
export function holds(ctx: TasksCtx, t: Task, slot: Slot, who: Who): boolean {
  if (isTrustedService(who)) return true;
  const a = t[slot];
  if (!a) return false;
  const me = (id: string): boolean => id === who.id || id === who.actingFor;
  if (a.kind === "person" || a.kind === "agent" || a.kind === "automation") return me(a.id);
  if (ctx.principal.kind === "agent" && (isRequest(t.kind) || slot !== "assigned")) return false;
  const taker = takerOf(t);
  if (taker !== undefined && !me(taker)) return false;
  return seated(ctx, t, a, who);
}
/** The slot whose holder acts next: the work slot for todo and doing, the reviewer for In review, the approver for Awaiting approval. */
export function actionableSlot(s: TaskState): Slot | null {
  if (s === "todo" || s === "doing") return "assigned";
  if (s === "in_review") return "reviewer";
  if (s === "awaiting_approval") return "approver";
  return null;
}
/** Direct (by id) involvement in any slot; used by My work and the lists. */
export function involved(t: Task, who: Who): boolean {
  const me = (id: string): boolean => id === who.id || id === who.actingFor;
  for (const s of ["assigned", "reviewer", "approver"] as const) {
    const a = t[s];
    if (a && (a.kind === "person" || a.kind === "agent") && me(a.id)) return true;
  }
  return t.takenBy !== undefined && me(t.takenBy);
}
/** A request for a yes to a held act (modules/gate) or to something remembered for more people (modules/memory): it carries what would be sent or kept. */
export const asksYes = (t: Task): boolean =>
  t.source?.kind === "gate" || (t.source?.kind === "manual" && t.source.id?.startsWith("prm_") === true);
/**
 * Is the task open to this caller at all? A part in it (a slot, having made it, following it) stays after its project closes, so by itself it shows nobody the task: the door decides, as it does when the task is opened.
 * A task the door does not know yet (made in this very call) is nobody's to refuse, and with no door to ask (a hand-built context) the part is enough. An agent that acts for a person is held to that person,
 * except for a request for a yes: that one is the asking agent's and the people's, so another agent of the same person needs its own way in.
 */
export function openTo(ctx: TasksCtx, t: Task, who: Who): boolean {
  if (!ctx.authorize || isTrustedService(who)) return true;
  if (ctx.goalShut?.(t.id) === true) return false;
  const view = { perm: null, level: "view" };
  const said = ctx.authorize(view, { type: "task", id: t.id });
  if (said.effect === "allow" || said.reason === "not_found") return true;
  if (who.kind === "person" || (ctx.principal.kind === "agent" && asksYes(t))) return false;
  return who.actingFor === undefined || ctx.mayAll?.([who.actingFor], view, { type: "task", id: t.id }) === true;
}
/** The task a call names beside its own (the one above it, one it waits on). One that is closed to the caller answers exactly like one that does not exist. */
export function namedTask(ctx: TasksCtx, id: string): Task | null {
  const t = findTask(ctx.db, id);
  return t && openTo(ctx, t, whoOn(ctx, t)) ? t : null;
}
/** Group and role slots: the caller sees the task when the kernel grants view on it (the grant follows the group or role). */
export function visibleTo(ctx: TasksCtx, t: Task): boolean {
  const who = whoOn(ctx, t);
  // only the server itself (a hook such as a Journey advancing a record on a finished task); no other service, and never a tenant's svc_ principal
  if (isHostService(who)) return true;
  if (involved(t, who) || t.createdBy === who.id || t.followers.includes(who.id))
    return openTo(ctx, t, who);
  if (!ctx.authorize || ctx.goalShut?.(t.id) === true) return false;
  return ctx.authorize({ perm: null, level: "view" }, { type: "task", id: t.id }).effect === "allow";
}
/** Is the next action on this task mine? Direct id match, or a group or role slot the kernel lets me act on. */
export function actionableByMe(ctx: TasksCtx, t: Task): boolean {
  const slot = actionableSlot(t.state);
  if (!slot) return false;
  const a = t[slot];
  if (!a) return false;
  const who = whoOn(ctx, t, "act");
  if (a.kind === "group" || a.kind === "role") {
    const taker = takerOf(t);
    if (taker !== undefined && taker !== who.id && taker !== who.actingFor) return false;
    if (!seated(ctx, t, a, who)) return false;
    return (
      !!ctx.authorize && ctx.authorize({ perm: null, level: "use" }, { type: "task", id: t.id }).effect === "allow"
    );
  }
  return holds(ctx, t, slot, who);
}

// ---- history and events ----

export function emitTask(
  ctx: TasksCtx,
  db: Db,
  name: string,
  t: Pick<Task, "id">,
  payload: Record<string, unknown>,
  h: { type: string; by: string; note?: string },
): string {
  const ev = ctx.emit(name, `task/${t.id}`, clean({ taskId: t.id, ...payload }), { vis: "participants" });
  db.run(
    "INSERT INTO tasks_history (id, task_id, at, type, actor, note, event_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
    `thx_${randomHex(8)}`,
    t.id,
    ctx.now(),
    h.type,
    h.by,
    nul(h.note),
    ev.id,
  );
  return ev.id;
}

/** Save a change and tell of it in one step: a server that is killed in between keeps both or neither, so nobody is given a task they were never told of. */
export function touchAndTell(
  ctx: TasksCtx,
  db: Db,
  name: string,
  t: Task,
  payload: Record<string, unknown>,
  h: { type: string; by: string; note?: string },
): string {
  return together(ctx, () => {
    touch(ctx, db, t);
    return emitTask(ctx, db, name, t, payload, h);
  });
}

// ---- queries ----

export function page<T>(
  all: readonly T[],
  cursor?: string,
  limit?: number,
): { rows: T[]; next?: string; total: number } {
  const lim = Math.min(500, Math.max(1, limit ?? 50));
  const start = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
  const rows = all.slice(start, start + lim);
  const res: { rows: T[]; next?: string; total: number } = { rows, total: all.length };
  if (start + rows.length < all.length) res.next = String(start + rows.length);
  return res;
}

const DAY = 86_400_000;
/** The grace after a moment before the task is put away. */
export const MOMENT_GRACE_MS = DAY;
export type Reason = "ready" | "due_today" | "overdue" | "blocking";
export interface NeedsItem {
  task: Task;
  reason: Reason;
  handledBy?: string;
  yourTurn?: boolean;
}

/** The start of the day a moment falls in, on the clock of a time zone. A zone Intl does not know (or none) reads as UTC. */
export function startOfDayIn(ms: number, tz?: string): number {
  return startOfDay(ms, zoneNamed(tz));
}
/** A person's time zone: the profile.timezone setting, copied here from settings.changed (a module reads only its own tables). UTC until they set one. */
export function tzOf(db: Db, person: string): string {
  try {
    const r = db.all("SELECT tz FROM tasks_tz WHERE person = ?", person)[0] as { tz?: string } | undefined;
    return r?.tz || "UTC";
  } catch {
    return "UTC";
  }
}
export function syncTz(db: Db, p: Record<string, unknown>): boolean {
  if (p["key"] !== "profile.timezone" || p["scope"] !== "person" || typeof p["person"] !== "string") return false;
  const tz = typeof p["after"] === "string" ? p["after"] : "";
  if (tz === "" || tz === "UTC") db.run("DELETE FROM tasks_tz WHERE person = ?", p["person"]);
  else db.run("INSERT OR REPLACE INTO tasks_tz (person, tz) VALUES (?, ?)", p["person"], tz);
  return true;
}

export function syncQuiet(db: Db, p: Record<string, unknown>): boolean {
  if (typeof p["goalId"] !== "string") return false;
  if (p["quiet"] === true) db.run("INSERT OR IGNORE INTO tasks_quiet (goal_id) VALUES (?)", p["goalId"]);
  else db.run("DELETE FROM tasks_quiet WHERE goal_id = ?", p["goalId"]);
  return true;
}

/** An Approve or a Review that was sent back stays open for the requester's thread, and the person asked has nothing to press until it is handed in again. */
const sentBack = (t: Task): boolean => (t.kind === "approve" || t.kind === "review") && t.state === "doing";

/**
 * Is the next move on this task the caller's, so it belongs at the top of their Tasks under Needs you? A request addressed to them; a work task handed in for their review or approval; work sent
 * back to them with fixes; work someone else gave them that nobody has started; a group or role task of theirs nobody took yet. Never one that is closed, and a blocked one only when it was handed in: whoever checks it has to hear of it.
 */
export function isMyTurn(ctx: TasksCtx, t: Task, idx: OpenIndex): boolean {
  const handedIn = t.kind === "work" && (t.state === "in_review" || t.state === "awaiting_approval");
  if (!isOpen(t.state) || t.archived !== undefined || (isBlocked(t, idx) && !handedIn) || !actionableByMe(ctx, t)) return false;
  if (isRequest(t.kind)) return !sentBack(t);
  if (t.kind !== "work") return false;
  if (handedIn) return true;
  const shared = t.assigned.kind === "group" || t.assigned.kind === "role";
  if (shared && t.takenBy === undefined) return true;
  if (t.workingNotes["fixes"] !== undefined) return true;
  const who = whoOn(ctx, t);
  return (
    t.state === "todo" &&
    t.createdBy !== who.id &&
    t.createdBy !== who.actingFor &&
    t.workingNotes["plan.parent"] !== "1"
  );
}

/** Freshness of a Needs you row, 1 down to 0: whole until it is 2 days late, then halved every 3 days. Rows that are not late are 1. */
export function needsScore(reason: Reason, due: number | undefined, startOfToday: number): number {
  if (reason !== "overdue" || due === undefined) return 1;
  const lateDays = (startOfToday - due) / DAY;
  return Math.pow(0.5, Math.max(0, lateDays - 2) / 3);
}

/** The Needs you rule of spec 2.8: my Ready requests (Approve, Review, Answer, Unblock), or tasks due today or overdue, or tasks that block someone.
 *  Snoozed requests are hidden until their time. Requests I did not get to because a role-mate acted show "handled by".
 *  `askedIn`: only what was asked in that chat. The open chat reads it at every change, so nothing else is loaded for it. */
export function needsYou(ctx: TasksCtx, askedIn?: string): NeedsItem[] {
  const now = ctx.now();
  const idx = openIndex(ctx.db);
  const who = whoIs(ctx);
  // "today" is the reader's own day, in their time zone
  const sod = startOfDayIn(now, ctx.principal.kind === "person" ? tzOf(ctx.db, who.actingFor ?? who.id) : undefined);
  const eod = sod + DAY;
  const items: NeedsItem[] = [];
  // what is on the card "Still need these?" is asked about, not shown on top of Needs you
  const asked = new Set(
    (ctx.db.all("SELECT task_id FROM tasks_ask WHERE kept_until IS NULL") as { task_id: string }[]).map(
      (r) => r.task_id,
    ),
  );
  const here = askedIn === undefined ? [] : [askedIn];
  // a paused goal's cards wait with it; its own chat (askedIn) still shows what was asked there
  const quiet = new Set(askedIn === undefined ? (ctx.db.all("SELECT goal_id FROM tasks_quiet") as { goal_id: string }[]).map((r) => r.goal_id) : []);
  const only = here.length ? ` AND CASE WHEN json_valid(m.working_notes) THEN json_extract(m.working_notes, '$."${ASKED_IN}"') END = ?` : "";
  for (const t of allTasks(ctx.db, `c.state NOT IN ('done', 'canceled') AND ${NOT_ARCHIVED}${only}`, ...here)) {
    if (asked.has(t.id) || quiet.has(String(t.workingNotes["goal.id"]))) continue;
    const mine =
      actionableByMe(ctx, t) ||
      (t.assigned.kind !== "group" && t.assigned.kind !== "role" && involved(t, whoOn(ctx, t)));
    if (!mine || !openTo(ctx, t, whoOn(ctx, t))) continue;
    if (sentBack(t) && actionableByMe(ctx, t)) continue;
    if ((awayFor(ctx, t) ?? 0) > now) continue;
    const turn = isMyTurn(ctx, t, idx);
    let reason: Reason | null = null;
    if (t.due !== undefined && t.due < sod) reason = "overdue";
    else if (t.due !== undefined && t.due < eod) reason = "due_today";
    else if (turn) reason = "ready";
    else if (idx.blocking.has(t.id)) reason = "blocking";
    if (reason) items.push(turn ? { task: t, reason, yourTurn: true } : { task: t, reason });
  }
  // role-addressed requests resolved by someone else in the last day
  for (const t of allTasks(
    ctx.db,
    `c.state IN ('done', 'canceled') AND c.handled_by IS NOT NULL AND c.handled_at >= ?${only}`,
    now - DAY,
    ...here,
  )) {
    if (!isRequest(t.kind) || t.handledBy === undefined || t.handledBy === who.id) continue;
    // "handled by" is for the others of that group or role, not for everybody who may read the task
    const addressed = [t.assigned, t.reviewer, t.approver].some((a) => a && seated(ctx, t, a, who));
    if (
      !addressed ||
      !ctx.authorize ||
      ctx.authorize({ perm: null, level: "view" }, { type: "task", id: t.id }).effect !== "allow"
    )
      continue;
    items.push({ task: t, reason: "ready", handledBy: t.handledBy });
  }
  // What is asked of the person, times how fresh it is: a late due date loses weight (half every 3 days after the 2nd), so work from two weeks ago is not the top row
  const base: Record<Reason, number> = { overdue: 4, due_today: 4, blocking: 3, ready: 2 };
  const handledLast = (i: NeedsItem): number => (i.handledBy === undefined ? 0 : 1);
  const score = (i: NeedsItem): number => needsScore(i.reason, i.task.due, sod) * base[i.reason];
  items.sort(
    (a, b) =>
      handledLast(a) - handledLast(b) ||
      score(b) - score(a) ||
      (a.task.due ?? Infinity) - (b.task.due ?? Infinity) ||
      b.task.createdAt - a.task.createdAt,
  );
  return items;
}

export type Scope = "mine" | "assigned_by_me" | "following" | "record" | "run" | "all";
export interface ListFilter {
  scope: Scope;
  states?: TaskState[] | undefined;
  kinds?: TaskKind[] | undefined;
  recordId?: string | undefined;
  runId?: string | undefined;
  assignee?: Assignee | undefined;
  /** The one item made for something: what its `source.id` names. */
  sourceId?: string | undefined;
  includeSnoozed?: boolean | undefined;
}

export function listTasks(ctx: TasksCtx, f: ListFilter): Task[] {
  const now = ctx.now();
  const who = whoIs(ctx);
  const pool =
    f.scope === "record" && f.recordId !== undefined
      ? allTasks(ctx.db, "c.record_id = ?", f.recordId)
      : f.scope === "run" && f.runId !== undefined
        ? allTasks(ctx.db, "m.source_kind = 'run' AND m.source_id = ?", f.runId)
        : f.scope === "assigned_by_me"
          ? allTasks(ctx.db, "c.created_by = ?", who.id)
          : allTasks(ctx.db);
  return pool.filter((t) => {
    if (t.archived !== undefined) return false; // put away: the Archived list is tasks.index with archived
    const w = whoOn(ctx, t);
    if (f.scope === "mine" && !(involved(t, w) || actionableByMe(ctx, t))) return false;
    if (f.scope === "following" && !t.followers.includes(w.id)) return false;
    if (f.scope === "assigned_by_me" && (t.createdBy !== w.id || t.assigned.id === w.id)) return false;
    if (f.scope === "record" && f.recordId === undefined) return false;
    if (f.scope === "run" && f.runId === undefined) return false;
    if (f.states && !f.states.includes(t.state)) return false;
    if (f.kinds && !f.kinds.includes(t.kind)) return false;
    if (f.assignee && !sameAssignee(t.assigned, f.assignee)) return false;
    if (f.sourceId !== undefined && t.source?.id !== f.sourceId) return false;
    if (!f.includeSnoozed && (awayFor(ctx, t) ?? 0) > now) return false;
    return visibleTo(ctx, t);
  });
}

export type Section = "open" | "assigned_by_me" | "done" | "all";
export function myWork(
  ctx: TasksCtx,
  section: Section,
): { tasks: Task[]; counts: { open: number; assignedByMe: number; done: number } } {
  const on = (t: Task): Who => whoOn(ctx, t);
  const all = allTasks(ctx.db, NOT_ARCHIVED).filter(
    (t) => (involved(t, on(t)) || t.createdBy === on(t).id || actionableByMe(ctx, t)) && openTo(ctx, t, on(t)),
  );
  const open = all.filter((t) => isOpen(t.state) && (involved(t, on(t)) || actionableByMe(ctx, t)));
  const byMe = all.filter((t) => isOpen(t.state) && t.createdBy === on(t).id && !(t.assigned.id === on(t).id));
  const done = all.filter((t) => !isOpen(t.state) && (involved(t, on(t)) || t.createdBy === on(t).id));
  const counts = { open: open.length, assignedByMe: byMe.length, done: done.length };
  const pick =
    section === "open"
      ? open
      : section === "assigned_by_me"
        ? byMe
        : section === "done"
          ? done
          : [...new Map([...open, ...byMe, ...done].map((t) => [t.id, t] as const)).values()];
  return { tasks: pick, counts };
}

export function historyOf(
  db: Db,
  taskId: string,
): { at: number; type: string; by: string; note?: string; eventId: string }[] {
  const rows = db.all(
    "SELECT at, type, actor, note, event_id FROM tasks_history WHERE task_id = ? ORDER BY at DESC, rowid DESC",
    taskId,
  ) as Raw[];
  return rows.map((r) =>
    clean({
      at: r.at as number,
      type: r.type as string,
      by: r.actor as string,
      note: str(r.note),
      eventId: r.event_id as string,
    }),
  );
}
