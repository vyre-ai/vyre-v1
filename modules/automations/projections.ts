// Automations projections (spec 2.12, ARCH 7.7). The definition row, its versions, Groups, the webhook secret, what a promoted Automation holds, the Runs it started,
// and the Space policy behind the three automations.* settings.
// Durable tables: migrations/0001_automations.sql. Every statement names only automations_* tables (ctx.db refuses anything else, ARCH B2).
import type { Unseen } from "../../host/src/seams/answer-kept.ts";
import { agentStanding } from "../../lib/agent-asker.ts";
import { fail } from "../../host/src/routes/errors.ts";
import { mintUuid } from "../../lib/ids.ts";
import { isOwnPress } from "../../lib/trust.ts";
import { namesOf } from "./name-marks.ts";
import { keepGone, olderOf, onThePage, shownAuthors, writersOf } from "./authors.ts";
import type { StepAuthor, Written } from "./authors.ts";

export type Kind = "personal" | "space";
export type Status = "on" | "off" | "draft" | "paused";
export interface Assignee {
  kind: string;
  id: string;
}
export interface Subject {
  kind: string;
  id: string;
}
export interface AiBlock {
  /** answer: one reply, no tools (the default); task: an agent turn with its tools and skills */
  mode?: "answer" | "task";
  agentId?: string;
  keyId?: string;
  backupKeyId?: string;
  assigned?: Assignee;
  reviewer?: Assignee;
  approver?: Assignee;
  timeoutMinutes?: number;
  nudgeMinutes?: number;
  escalateTo?: Assignee;
  /** Names of the Space's skills this step is given: their instructions go in its brief. */
  skills?: string[];
}
export interface Branch {
  label: string;
  to: string;
  when?: string;
}
// Same shape as StepOnError in lib/step-failure.ts. fail stops the run. continue records the error and goes on.
// retry lets the engine try again. skip and substitute go on without another attempt. route goes to another step, optionally only for listed codes.
export interface OnError {
  mode: "fail" | "continue" | "retry" | "route" | "skip" | "substitute";
  max?: number;
  route?: string;
  codes?: string[];
  output?: unknown;
}
export interface Node {
  id: string;
  key: string;
  title?: string;
  input: Record<string, unknown>;
  next?: string[];
  branches?: Branch[];
  onError?: OnError;
  ai?: AiBlock;
  askBeforeSending?: boolean;
}
export interface TriggerRef {
  key: string;
  config?: Record<string, unknown>;
  filter?: unknown;
}
/** The automation's own AI account: the Space account every AI step runs on unless the step chooses its own, and the one that takes over when it cannot pay. Absent: Automatic (the cheapest Space AI account kept for automations). */
export interface DefinitionAi {
  keyId?: string;
  backupKeyId?: string;
}
export interface Definition {
  triggers: TriggerRef[];
  nodes: Node[];
  start?: string[];
  allowSelfTrigger?: boolean;
  ai?: DefinitionAi;
}
export interface Alerts {
  who: Subject[];
  when: { mode: "every" | "after_n"; n?: number };
  where: { needsYou: boolean; dm: boolean; channelId?: string };
  escalation: { to: Subject; afterHours: number }[];
}
export interface Automation {
  id: string;
  name: string;
  description?: string;
  kind: Kind;
  groupId?: string;
  folderId?: string;
  ownerId: string;
  status: Status;
  pausedReason?: string;
  version: number;
  definition: Definition;
  followers: string[];
  alerts: Alerts;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  /** A Space automation's "runs as" person: who last turned it on, published a change to it while on, or put it on the Space, by their own press. Its agent work acts for them (lead 12 Nov). */
  runsAs?: string;
}
export interface VersionRow {
  versionId: string;
  n: number;
  by: string;
  at: number;
  reason?: string;
  name?: string;
  authors?: StepAuthor[];
}
export interface GroupRow {
  id: string;
  name: string;
  count: number;
  order: number;
}
export interface Grant {
  resource: string;
  level: "view" | "use" | "edit" | "manage";
  via: "owner_access" | "role" | "new_grant";
}

export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
}
export interface EmitOpts {
  idempotencyKey?: string;
  vis?: string;
  cause?: string;
}
export interface AutoCtx {
  space: string;
  principal: { kind: string; id: string };
  actingFor?: string;
  /** the thread a tool call came from, when an agent made it in one */
  thread?: string;
  /** where what an agent from outside has read is kept (seams/answer-reads.ts readPlace) */
  readIn?: string;
  /** the Run whose step made this call */
  run?: string;
  /** where the call came from; "mcp" for an outside agent's call, even one run as its person under the setup grant */
  origin?: string;
  /** how many capabilities deep this call is: 0 from the gateway */
  depth?: number;
  /** forwarded for its caller by another module (a stored schedule, a template or Kit step): the caller's own call, never module code (lib/trust.ts isForwarded) */
  forwarded?: boolean;
  /** on a nested call: the capability whose handler made it (the server sets it, never a caller) */
  callerCap?: string;
  /** the person who said yes to a held call that now runs again (the server sets it, never a caller) */
  approvedBy?: string;
  trace: { traceId: string };
  now(): number;
  db: Db;
  emit(name: string, subject: string, payload: unknown, opts?: EmitOpts): { id: string };
  log?: {
    info(msg: string, attrs?: Record<string, unknown>): void;
    warn(msg: string, attrs?: Record<string, unknown>): void;
  };
  call?(cap: string, input: unknown): Promise<unknown>;
  authorize?(
    action: { perm: string | null; level: string; direct?: boolean },
    resource: { type: string; id: string | null },
  ): { effect: string };
  /** may every one of these people do this, each on their own grants? */
  mayAll?(people: readonly string[], action: { perm: string | null; level: "view" | "use" | "edit" | "manage" }, resource: { type: string; id: string | null }): boolean;
  /** May every one of these people read this chat or channel, by the chat's own rule? Absent: nobody is known to. */
  readsChat?(people: readonly string[], chat: { type: string; id: string | null }): boolean;
  /** Does nobody of these people open this record with a field missing that one of `askers` sees (lib/answer-closed.ts)? Absent: no record counts as whole. */
  nothingMissing?(people: readonly string[], record: { type: string; id: string | null }, askers: readonly string[]): boolean;
  /** every active person of the company; throws while that is not known */
  everyone?(): readonly string[];
  /** those of them who are no guests */
  members?(): readonly string[];
  /** which fields of one record a person may see (the host's rule for records.get), null when they may not see it; a hand-built test ctx may omit it */
  recordFieldGate?(
    person: string,
    type: string,
    recordId: string,
    opts?: { deleted?: boolean },
  ): Promise<((field: string) => boolean) | null | "later">;
  /** https://<space address>, when the host knows it; webhook URLs are paths without it */
  baseUrl?: string;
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
export function clean<T extends Record<string, unknown>>(o: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as T;
}
export const nul = <T>(v: T | undefined): T | null => (v === undefined ? null : v);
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
const js = (v: unknown): string => JSON.stringify(v);

/** `prefix_` plus 32 lowercase hex digits: the shape every id pattern in the manifests accepts. */
export const newId = (prefix: string, now: number): string => `${prefix}_${mintUuid(now).replaceAll("-", "")}`;
export function newSecret(): string {
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
}

// ---- policy (the three automations.* settings) ----

export interface Policy {
  maxChainDepth: number;
  defaultAlert: { when: "every" | "after_n"; n?: number; where: "needs_you" | "dm" };
  runOnImport: boolean;
  personalSpace: boolean;
}
export const POLICY_DEFAULTS: Policy = {
  maxChainDepth: 8,
  defaultAlert: { when: "every", where: "needs_you" },
  runOnImport: false,
  personalSpace: false,
};

const POLICY_KEYS: ReadonlySet<string> = new Set([
  "automations.default_error_alert",
  "automations.max_chain_depth",
  "automations.run_automations_on_import",
]);
export function readPolicy(db: Db): Policy {
  const p: Policy = { ...POLICY_DEFAULTS };
  for (const r of db.all("SELECT policy_key, policy_value FROM automations_policy") as {
    policy_key: string;
    policy_value: string;
  }[]) {
    const v = json<unknown>(r.policy_value, undefined);
    if (r.policy_key === "automations.max_chain_depth" && typeof v === "number" && Number.isInteger(v) && v >= 1)
      p.maxChainDepth = Math.min(8, v);
    if (r.policy_key === "automations.default_error_alert" && v && typeof v === "object") {
      const a = v as { when?: unknown; n?: unknown; where?: unknown };
      p.defaultAlert = clean({
        when: a.when === "after_n" ? "after_n" : "every",
        n: num(a.n),
        where: a.where === "dm" ? "dm" : "needs_you",
      }) as Policy["defaultAlert"];
    }
    if (r.policy_key === "automations.run_automations_on_import" && typeof v === "boolean") p.runOnImport = v;
    if (r.policy_key === "space.personal" && typeof v === "boolean") p.personalSpace = v;
  }
  return p;
}

/**
 * The automations.* settings live in the settings module and a module reads only its own tables, so this keeps the copy `readPolicy` reads, from settings.changed. A reset announces the
 * shipped default as `after`, which reads the same as no row.
 */
export function syncPolicy(db: Db, p: Record<string, unknown>): boolean {
  const key = String(p["key"] ?? "");
  if (!POLICY_KEYS.has(key) || p["scope"] !== "space" || p["after"] === undefined) return false;
  db.run(
    "INSERT OR REPLACE INTO automations_policy (policy_key, policy_value) VALUES (?, ?)",
    key,
    JSON.stringify(p["after"]),
  );
  return true;
}

export function defaultAlerts(policy: Policy, ownerId: string): Alerts {
  const a = policy.defaultAlert;
  return {
    who: [{ kind: "person", id: ownerId }],
    when: a.when === "after_n" ? { mode: "after_n", n: a.n ?? 3 } : { mode: "every" },
    where: { needsYou: a.where === "needs_you", dm: a.where === "dm" },
    escalation: [],
  };
}

// ---- rows ----

type Raw = Record<string, unknown>;
function rowToAutomation(r: Raw): Automation {
  const a: Automation = {
    id: r.id as string,
    name: r.name as string,
    kind: r.kind as Kind,
    ownerId: r.owner_id as string,
    status: r.status as Status,
    version: num(r.version) ?? 1,
    definition: json<Definition>(r.definition, { triggers: [], nodes: [] }),
    followers: json<string[]>(r.followers, []),
    alerts: json<Alerts>(r.alerts, {
      who: [],
      when: { mode: "every" },
      where: { needsYou: true, dm: false },
      escalation: [],
    }),
    createdBy: r.created_by as string,
    createdAt: num(r.created_at) ?? 0,
    updatedAt: num(r.updated_at) ?? 0,
  };
  const d = str(r.description);
  if (d !== undefined) a.description = d;
  const g = str(r.group_id);
  if (g !== undefined) a.groupId = g;
  const f = str(r.folder_id);
  if (f !== undefined) a.folderId = f;
  const p = str(r.paused_reason);
  if (p !== undefined) a.pausedReason = p;
  const ra = str(r.runs_as);
  if (ra !== undefined) a.runsAs = ra;
  return a;
}

export function saveAutomation(db: Db, a: Automation): void {
  db.run(
    `INSERT OR REPLACE INTO automations_defs (id, name, description, kind, group_id, folder_id, owner_id, status, paused_reason, version, definition, followers, alerts,
       created_by, created_at, updated_at, deleted_at, runs_as) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    a.id,
    a.name,
    nul(a.description),
    a.kind,
    nul(a.groupId),
    nul(a.folderId),
    a.ownerId,
    a.status,
    nul(a.pausedReason),
    a.version,
    js(a.definition),
    js(a.followers),
    js(a.alerts),
    a.createdBy,
    a.createdAt,
    a.updatedAt,
    nul(a.runsAs),
  );
}
export function findAutomation(db: Db, id: string, withDeleted = false): Automation | undefined {
  const rows = db.all(
    `SELECT * FROM automations_defs WHERE id = ?${withDeleted ? "" : " AND deleted_at IS NULL"}`,
    id,
  ) as Raw[];
  return rows[0] ? rowToAutomation(rows[0]) : undefined;
}
export function getAutomation(ctx: AutoCtx, id: string, withDeleted = false): Automation {
  const a = findAutomation(ctx.db, id, withDeleted);
  if (!a) raise(ctx, "permission.not_found", "That automation is not available.");
  return a;
}
export function allAutomations(db: Db, where = "", ...args: unknown[]): Automation[] {
  return (
    db.all(
      `SELECT * FROM automations_defs WHERE deleted_at IS NULL${where ? ` AND ${where}` : ""} ORDER BY updated_at DESC, id DESC`,
      ...args,
    ) as Raw[]
  ).map(rowToAutomation);
}
export function touch(ctx: AutoCtx, a: Automation): Automation {
  a.updatedAt = ctx.now();
  saveAutomation(ctx.db, a);
  return a;
}
export function markDeleted(ctx: AutoCtx, id: string): void {
  ctx.db.run("UPDATE automations_defs SET deleted_at = ? WHERE id = ?", ctx.now(), id);
}
export function markRestored(ctx: AutoCtx, id: string): void {
  ctx.db.run("UPDATE automations_defs SET deleted_at = NULL, updated_at = ? WHERE id = ?", ctx.now(), id);
}

export function out(a: Automation): Record<string, unknown> {
  return clean({
    id: a.id,
    name: a.name,
    description: a.description,
    kind: a.kind,
    groupId: a.groupId,
    ownerId: a.ownerId,
    status: a.status,
    pausedReason: a.pausedReason,
    version: a.version,
    definition: a.definition,
    followers: a.followers,
    alerts: a.alerts,
    createdBy: a.createdBy,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    runsAs: a.kind === "space" ? a.runsAs : undefined,
  });
}

/** A change to an automation that is on is published by whoever saved it. A change while it is not on ends the yes somebody else gave: turning it on gives a new one. */
export function changedBy(ctx: AutoCtx, a: Automation): void {
  if (a.status === "on") noteRunsAs(ctx, a);
  else if (a.runsAs !== ctx.principal.id) delete a.runsAs;
}

/**
 * Who presses for a Space automation: a person's own press, not an agent acting for them and not an outside tool's call (isPersonPress). Their press is the yes its agent work runs on; any other
 * caller's change leaves the automation running as nobody until a person turns it on again.
 */
export function noteRunsAs(ctx: AutoCtx, a: Automation): void {
  if (a.kind !== "space") return;
  if (isOwnPress(ctx)) a.runsAs = ctx.principal.id;
  else delete a.runsAs;
}

// ---- versions ----

/** What a version was made from, when that is not the one before it: a restore, a copy, a package. Its steps keep the writers they have there. `id` is the Automation it stood in. */
export interface MadeFrom {
  written: Written[];
  id?: string;
  /** An agent made it: every step is its own, and only what was read for the one it was made from comes along. */
  own?: true;
}
export function saveVersion(ctx: AutoCtx, a: Automation, reason?: string, from?: MadeFrom): VersionRow {
  const source = from?.written ?? [];
  const before = [...(from?.own ? [] : source), ...onThePage(ctx.db, a.id, a.version - 1)];
  const steps = writersOf(ctx, a.definition, before, () => [...(from?.own ? source : []), ...olderOf(ctx.db, from?.id ?? a.id)]);
  const authors = [...steps, ...namesOf(ctx, a, [...onThePage(ctx.db, a.id, a.version - 1), ...source], !from)];
  const row: VersionRow = clean({
    versionId: newId("ver", ctx.now()),
    n: a.version,
    by: ctx.principal.id,
    at: ctx.now(),
    reason,
    name: a.name,
    authors: shownAuthors(authors),
  });
  ctx.db.run(
    "INSERT INTO automations_versions (version_id, automation_id, n, by_who, at, reason, name, definition, authors) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    row.versionId,
    a.id,
    row.n,
    row.by,
    row.at,
    nul(reason),
    a.name,
    js(a.definition),
    js(authors),
  );
  return row;
}
/** This version passed the save check: the server saved it after the check existed, or made it from a version that had passed. */
export function markChecked(db: Db, automationId: string, n: number): void {
  db.run("INSERT OR IGNORE INTO automations_checked (automation_id, n) VALUES (?, ?)", automationId, n);
}
/** A version made from another one (a restore, a copy, a promote, a schedule-limit change) is as strict as its source was: strictness never silently resets, and a version that was never checked does not become one. */
export function carryChecked(db: Db, fromId: string, fromN: number, toId: string, toN: number): void {
  if (isChecked(db, fromId, fromN)) markChecked(db, toId, toN);
}
export function isChecked(db: Db, automationId: string, n: number): boolean {
  return db.all("SELECT 1 FROM automations_checked WHERE automation_id = ? AND n = ?", automationId, n).length > 0;
}
export function listVersions(db: Db, id: string): VersionRow[] {
  return (
    db.all(
      "SELECT version_id, n, by_who, at, reason, name, authors FROM automations_versions WHERE automation_id = ? ORDER BY n DESC",
      id,
    ) as Raw[]
  ).map((r) =>
    clean({
      versionId: r.version_id as string,
      n: num(r.n) ?? 0,
      by: r.by_who as string,
      at: num(r.at) ?? 0,
      reason: str(r.reason),
      name: str(r.name),
      authors: typeof r.authors === "string" ? shownAuthors(json<StepAuthor[]>(r.authors, [])) : undefined,
    }),
  );
}
export function versionDefinition(db: Db, id: string, n: number): Definition | undefined {
  const r = (
    db.all("SELECT definition FROM automations_versions WHERE automation_id = ? AND n = ?", id, n) as Raw[]
  )[0];
  return r ? json<Definition | undefined>(r.definition, undefined) : undefined;
}
export function versionById(
  db: Db,
  id: string,
  versionId: string,
): { n: number; name?: string; definition: Definition } | undefined {
  const r = (
    db.all(
      "SELECT n, name, definition FROM automations_versions WHERE automation_id = ? AND version_id = ?",
      id,
      versionId,
    ) as Raw[]
  )[0];
  if (!r) return undefined;
  return clean({
    n: num(r.n) ?? 0,
    name: str(r.name),
    definition: json<Definition>(r.definition, { triggers: [], nodes: [] }),
  });
}

// ---- groups ----

export function listGroups(db: Db): GroupRow[] {
  return (
    db.all(
      `SELECT g.id AS id, g.name AS name, g.ord AS ord, (SELECT COUNT(*) FROM automations_defs d WHERE d.group_id = g.id AND d.deleted_at IS NULL) AS n
     FROM automations_groups g ORDER BY g.ord ASC, g.id ASC`,
    ) as Raw[]
  ).map((r) => ({ id: r.id as string, name: r.name as string, count: num(r.n) ?? 0, order: num(r.ord) ?? 0 }));
}
export function findGroup(db: Db, id: string): GroupRow | undefined {
  return listGroups(db).find((g) => g.id === id);
}

// ---- Runs started ----

/** Where a child Run sits inside its parent. `held` is a loop iteration waiting for a free concurrency slot. */
export interface RunScope {
  containerNodeId: string;
  laneId?: string;
  iterationIndex?: number;
  iterationKey?: string;
  item?: unknown;
  held?: boolean;
  /** the mark of this round or lane, the same when the loop is tried again (runs StepCall.once) */
  once?: string;
}
export interface RunLink {
  runId: string;
  automationId: string;
  version: number;
  trigger: string;
  test: boolean;
  payload: unknown;
  depth: number;
  origin?: string;
  eventId?: string;
  principal: { kind: "person" | "service"; id: string };
  parentRun?: string;
  startedAt: number;
  scope?: RunScope;
  /** A test of a draft ran this definition, not a saved version. */
  draftDefinition?: Definition;
  chosenBy?: ChosenBy;
}
/** The agent that filled in what a Run was started with, whom it works for and in which chat. The Run may send no more than that agent may. */
export interface ChosenBy {
  agentId?: string | undefined;
  person?: string | undefined;
  threadId?: string | undefined;
  /** it only wrote a step somewhere before this Run: no agent was at work, so a line this Run posts begins the count of answers anew */
  wroteOnly?: true | undefined;
  /** what it had read in that chat by then. It can name private things, so it never leaves the server */
  reads?: { type: string; id: string | null; person: string; unseen?: Unseen }[] | undefined;
}
function scopeOf(v: unknown): RunScope | undefined {
  const s = json<RunScope | undefined>(v, undefined);
  if (!s || typeof s !== "object" || Array.isArray(s) || typeof s.containerNodeId !== "string") return undefined;
  return s;
}
function rowToRunLink(r: Raw): RunLink {
  return clean({
    runId: r.run_id as string,
    automationId: r.automation_id as string,
    version: num(r.version) ?? 1,
    trigger: r.trigger_key as string,
    test: num(r.test) === 1,
    payload: json<unknown>(r.payload, null),
    depth: num(r.depth) ?? 0,
    origin: str(r.origin),
    eventId: str(r.event_id),
    principal: { kind: r.principal_kind as "person" | "service", id: r.principal_id as string },
    parentRun: str(r.parent_run),
    startedAt: num(r.started_at) ?? 0,
    scope: scopeOf(r.scope),
    draftDefinition: json<Definition | undefined>(r.draft_definition, undefined),
    chosenBy: json<ChosenBy | undefined>(r.chosen_by, undefined),
  }) as RunLink;
}
export function saveRunLink(db: Db, l: RunLink): void {
  db.run(
    `INSERT OR REPLACE INTO automations_runs (run_id, automation_id, version, trigger_key, test, payload, depth, origin, event_id, principal_kind, principal_id, parent_run, started_at, scope, draft_definition, chosen_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    l.runId,
    l.automationId,
    l.version,
    l.trigger,
    l.test ? 1 : 0,
    js(l.payload ?? null),
    l.depth,
    nul(l.origin),
    nul(l.eventId),
    l.principal.kind,
    l.principal.id,
    nul(l.parentRun),
    l.startedAt,
    l.scope === undefined ? null : js(l.scope),
    l.draftDefinition === undefined ? null : js(l.draftDefinition),
    l.chosenBy === undefined ? null : js(l.chosenBy),
  );
}

export interface DraftRow {
  definition: Definition;
  baseVersion: number;
  rev: number;
  by: string;
  at: number;
  /** who wrote each step; absent for a draft saved before that was kept */
  authors?: StepAuthor[];
}
export function findDraft(db: Db, automationId: string): DraftRow | undefined {
  const r = (db.all("SELECT * FROM automations_drafts WHERE automation_id = ?", automationId) as Raw[])[0];
  if (!r) return undefined;
  const definition = json<Definition | undefined>(r.definition, undefined);
  if (!definition) return undefined;
  return {
    definition,
    baseVersion: num(r.base_version) ?? 1,
    rev: num(r.rev) ?? 1,
    by: r.by_who as string,
    at: num(r.at) ?? 0,
    ...(typeof r.authors === "string" ? { authors: json<StepAuthor[]>(r.authors, []) } : {}),
  };
}
/** What a read of an Automation carries about its draft. */
export const draftShown = (d: DraftRow): Record<string, unknown> => ({
  ...d,
  ...(d.authors ? { authors: shownAuthors(d.authors) } : {}),
});
export function writeDraft(db: Db, automationId: string, d: DraftRow): void {
  keepGone(db, automationId, d.definition);
  db.run(
    "INSERT OR REPLACE INTO automations_drafts (automation_id, definition, base_version, rev, by_who, at, authors) VALUES (?, ?, ?, ?, ?, ?, ?)",
    automationId,
    js(d.definition),
    d.baseVersion,
    d.rev,
    d.by,
    d.at,
    d.authors ? js(d.authors) : null,
  );
}
export function dropDraft(db: Db, automationId: string): void {
  keepGone(db, automationId);
  db.run("DELETE FROM automations_drafts WHERE automation_id = ?", automationId);
}
/** Real past starts of one trigger, newest first: what a test can be tried on. Tests and empty payloads are not events. */
export function pastEvents(db: Db, trigger: string, limit: number, automationId?: string): RunLink[] {
  return (
    db.all(
      `SELECT * FROM automations_runs WHERE trigger_key = ? AND test = 0 AND payload NOT IN ('null', '{}') ${
        automationId ? "AND automation_id = ?" : ""
      } ORDER BY started_at DESC, run_id DESC LIMIT ?`,
      ...(automationId ? [trigger, automationId, limit] : [trigger, limit]),
    ) as Raw[]
  ).map(rowToRunLink);
}
/** The Run of an Automation that one event started (never a test), when there is one. */
export function findRunByEvent(db: Db, automationId: string, eventId: string): RunLink | undefined {
  const r = (
    db.all(
      "SELECT * FROM automations_runs WHERE automation_id = ? AND event_id = ? AND test = 0 ORDER BY started_at ASC LIMIT 1",
      automationId,
      eventId,
    ) as Raw[]
  )[0];
  return r ? rowToRunLink(r) : undefined;
}
export function findRunLink(db: Db, runId: string): RunLink | undefined {
  const r = (db.all("SELECT * FROM automations_runs WHERE run_id = ?", runId) as Raw[])[0];
  return r ? rowToRunLink(r) : undefined;
}
export function listChildLinks(db: Db, parentRunId: string): RunLink[] {
  return (
    db.all(
      "SELECT * FROM automations_runs WHERE parent_run = ? ORDER BY started_at ASC, run_id ASC",
      parentRunId,
    ) as Raw[]
  ).map(rowToRunLink);
}
/** Every child link that carries a scope. Recover uses this to find a parent parked on children that already finished. */
export function listScopedChildren(db: Db): RunLink[] {
  return (
    db.all(
      "SELECT * FROM automations_runs WHERE parent_run IS NOT NULL AND scope IS NOT NULL ORDER BY started_at ASC, run_id ASC",
    ) as Raw[]
  ).map(rowToRunLink);
}

// ---- Space-automation principal ----

/** A Space Automation runs as a Service principal of its own; the id follows the Automation's. */
export const serviceFor = (automationId: string): string => `svc_${automationId.replace(/^aut_/, "")}`;

/** What a Run of this Automation acts as: the owner's access for a Personal one, the Automation's own for a Space one. */
export function principalFor(a: Pick<Automation, "id" | "kind" | "ownerId">): {
  kind: "person" | "service";
  id: string;
} {
  return a.kind === "space" ? { kind: "service", id: serviceFor(a.id) } : { kind: "person", id: a.ownerId };
}

export function vaultAllowlist(db: Db, automationId: string): string[] {
  return (
    db.all("SELECT name FROM automations_vault WHERE automation_id = ? ORDER BY name", automationId) as {
      name: string;
    }[]
  ).map((r) => r.name);
}

// ---- events ----

export function emitAuto(ctx: AutoCtx, name: string, automationId: string, payload: Record<string, unknown>): void {
  ctx.emit(name, `automation/${automationId}`, clean({ automationId, ...payload }));
}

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

// ---- who ----

export const isOwner = (ctx: AutoCtx, a: Pick<Automation, "ownerId" | "createdBy">): boolean =>
  (a.ownerId === ctx.principal.id && agentStanding(ctx, () => false)) ||
  (ctx.actingFor !== undefined && a.ownerId === ctx.actingFor);
export const me = (ctx: AutoCtx): string => ctx.actingFor ?? ctx.principal.id;
