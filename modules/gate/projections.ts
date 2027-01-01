// Gate projections (ARCH 4.6, spec 2.14). The held-row store (gate_holds), the rules (gate_rules, one row per act and scope), the effective rule (the strictest of Space policy,
// owner floor and the agent's own rule), the fixed summary line of a hold, and the exact preview blocks.
// Durable tables: migrations/0001_gate_holds.sql. Every statement names only gate_* tables (ctx.db refuses anything else, ARCH B2).
// The act kinds below mirror manifests/gate.ts gateActs (frozen, ruling 9); the contract test of this module compares them.
import { forumPostRows } from "../../lib/forum-post-rows.ts";
import { visibleText, visibleWords } from "../../lib/visible-text.ts";
import { placeShort, type HoldPlace } from "../../lib/hold-places.ts";
import { agentStanding } from "../../lib/agent-asker.ts";
import { holdShort, holdTitle, visibleAddress } from "../../lib/hold-words.ts";
import type { CardRow } from "../../lib/hold-rows.ts";
import type { AgentChange } from "./handlers/hold-agent.ts";
import { tableRows, type TableNames, type Emptied } from "../../lib/table-words.ts";
import { KEY_CAP, keyCardNote } from "../../lib/key-command.ts";
import { outwardOf } from "../../lib/outward.ts";
import { isTrustedService } from "../../lib/trust.ts";
import { cut } from "../../lib/whole-text.ts";
import { fail } from "../../host/src/routes/errors.ts";
import { canonical } from "../../lib/canonical.ts";
import type { Ctx } from "../../packages/contracts/src/ctx.ts";

export { cut };

export type ActKey =
  | "send"
  | "post"
  | "pay"
  | "delete"
  | "transfer"
  | "enroll_node"
  | "connection_change"
  | "push_protected"
  | "secret_export"
  | "site_promote"
  | "deploy"
  | "signature_send"
  | "spend_raise"
  | "signin_change"
  | "admit"
  | "authority"
  | "access"
  | "github_approval"
  | "agent_erase"
  | "approve";
export type Risk = "low" | "medium" | "high";
export type Mode = "hold" | "allow";
export type Scope = "space" | "floor" | "agent";
export type HoldState = "held" | "approved" | "denied" | "expired";
export interface PrincipalRef {
  kind: "person" | "agent" | "actor" | "service";
  id: string;
}
export interface Assignee {
  kind: "person" | "agent" | "group" | "role" | "automation";
  id: string;
}

export interface ActDef {
  key: ActKey;
  title: string;
  risk: Risk;
  block: string;
  approvers: string;
  peopleOnly: boolean;
  agentOkFor?: Risk;
  afterHours: number;
  onTimeout: "drop" | "escalate";
  escalateTo: "delegate" | "role";
  emailBackstopHours: number;
  humanToo: boolean;
  /** Stops for a person with the right role however it was reached: no rule, grant, mode or automation lifts it. A person pressing it themselves is let through by the capability's own `when`, before this. */
  alwaysStops: boolean;
  /** Only the person the act is asked of decides it: no rule names another approver, escalates it or lets it time out into someone else's hands. */
  personOnly: boolean;
}
const act = (
  key: ActKey,
  title: string,
  risk: Risk,
  block: string,
  approvers: string,
  o: Partial<ActDef> = {},
): ActDef => ({
  key,
  title,
  risk,
  block,
  approvers,
  peopleOnly: true,
  afterHours: 24,
  onTimeout: "escalate",
  escalateTo: "delegate",
  emailBackstopHours: 4,
  humanToo: false,
  alwaysStops: false,
  personOnly: false,
  ...o,
});
export const ACTS: readonly ActDef[] = [
  act("send", "Send a message", "medium", "doc_excerpt", "asker", { agentOkFor: "low" }),
  act("post", "Post publicly", "medium", "doc_excerpt", "asker", { agentOkFor: "low" }),
  act("pay", "Send money or submit a card", "high", "table", "owner"),
  act("delete", "Delete", "high", "record_card", "asker"),
  act("transfer", "Hand over ownership", "high", "record_card", "asker"),
  act("enroll_node", "Let a new computer join the Space", "high", "record_card", "asker"),
  act("connection_change", "Change a company-wide connection", "high", "table", "role:admin", { alwaysStops: true }),
  act("push_protected", "Change a protected copy of the code", "high", "diff", "role:admin", { humanToo: true }),
  act("secret_export", "Take passwords and keys out of Vyre", "high", "table", "role:admin", { humanToo: true }),
  act("site_promote", "Put a site live for everyone", "high", "deploy", "role:admin", { humanToo: true }),
  act("deploy", "Run code with a site's production keys", "high", "deploy", "asker", { alwaysStops: true }),
  act("signature_send", "Send a document for signature", "high", "file", "role:admin"),
  act("spend_raise", "Allow more spending", "medium", "table", "role:admin"),
  act("signin_change", "Change how people sign in to the Space", "high", "record_card", "role:admin", {
    alwaysStops: true,
  }),
  act("admit", "Let someone in or change who can reach what", "medium", "record_card", "asker"),
  act("authority", "Change who may do what or how much", "high", "record_card", "asker"),
  act("access", "Change the rules of access", "high", "record_card", "asker", { alwaysStops: true }),
  act("agent_erase", "Delete an agent for good", "high", "record_card", "asker", {
    alwaysStops: true,
    personOnly: true,
    onTimeout: "drop",
  }),
  act("approve", "Allow this step", "medium", "doc_excerpt", "asker"),
  act("github_approval", "Let this chat use my GitHub", "high", "table", "asker", {
    alwaysStops: true,
    personOnly: true,
    onTimeout: "drop",
  }),
];
export const actOf = (k: string): ActDef => ACTS.find((a) => a.key === k) ?? ACTS[0]!;

export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
}
export interface CallOpts {
  idempotencyKey?: string;
  /** Re-invoke the parked call with the approval token bound to its payload (the host's Gate resume path). */
  approvalToken?: string;
  /** The principal id of the original caller; the host runs the call as that principal. */
  onBehalfOf?: string;
}
export interface GateCtx {
  /** gate.grants.take: judge this one call as if no outside words had been read (handlers/check.ts decides whether it then goes) */
  unmarked?: boolean;
  space: string;
  principal: { kind: string; id: string };
  actingFor?: string;
  trace: { traceId: string };
  /** 0 for a call from the gateway, above 0 for a call another capability or the host made (P-SEC_10) */
  depth?: number;
  /** forwarded for its caller by another module (a stored schedule, a template or Kit step): the caller's own call, never module code (lib/trust.ts isForwarded) */
  forwarded?: boolean | undefined;
  /** where the call began: the gateway's callers are "user", the Gate hook's own questions and parked calls are "gate" */
  origin?: string;
  device?: string;
  run?: string;
  now(): number;
  db: Db;
  emit(name: string, subject: string, payload: unknown, opts?: { vis?: string }): { id: string };
  call?(cap: string, input: unknown, opts?: CallOpts): Promise<unknown>;
  /** who sits in a role or group now (lib/seat.ts) */
  inSeat?(seat: { kind: "group" | "role"; id: string }, id: string): boolean;
  readAs?(who: { principal: { kind: string; id: string }; actingFor?: string | undefined }, cap: string, input: unknown): Promise<unknown>;
  /** The tasks this call would open to somebody who may not open what their words were made from, for the person who is asked. Served to the gate module only. */
  wordsAlong?(person: string, cap: string, input: unknown): Promise<{ id: string; title: string | null; from: string[] }[]>;
  /** What a move or a copy takes along, and who gets it there. Served to the gate module only. */
  moveLook?: Ctx["moveLook"];
  authorize?(
    action: { perm: string | null; level: string },
    resource: { type: string; id: string | null },
  ): { effect: string };
  /** May every one of these people do this, each on their own grants */
  mayAll?(people: readonly string[], action: { perm: string | null; level: "view" | "use" | "edit" | "manage" }, resource: { type: string; id: string | null }): boolean;
  /** `system`: it runs as the server, whoever asked for it */
  schedule?(at: number | string, cap: string, input: unknown, opts?: { system?: boolean }): Promise<string>;
  keys?: {
    started(): Promise<Array<{ key: string; principal: string; cap: string; at: number }>>;
    release(key: string): Promise<boolean>;
  };
  seal?: {
    seal(v: Uint8Array, scope: string): { keyId: string; nonce: string; bytes: string };
    unseal(s: { keyId: string; nonce: string; bytes: string }): Uint8Array;
  };
  log?: { warn(msg: string, attrs?: Record<string, unknown>): void };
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

export function newHoldId(): string {
  const b = globalThis.crypto.getRandomValues(new Uint8Array(14));
  let s = "";
  for (const x of b) s += (x % 36).toString(36);
  return `hld_${s}`;
}
/** sha-256 of the canonical JSON of a value, as hex (Web Crypto: the crypto imports stay in the kernel, boundary B3). */
export async function sha(v: unknown): Promise<string> {
  const d = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(v)));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- policy values (the gate.* settings) ----

export interface Policy {
  timeoutHours: number;
  emailBackstopHours: number;
  draftedByLabel: boolean;
}
export const POLICY_DEFAULTS: Policy = { timeoutHours: 24, emailBackstopHours: 4, draftedByLabel: true };
const POLICY_KEYS: ReadonlySet<string> = new Set([
  "gate.timeout_hours",
  "gate.email_backstop_hours",
  "gate.drafted_by_label",
]);
export function readPolicy(db: Db): Policy {
  const p: Policy = { ...POLICY_DEFAULTS };
  for (const r of db.all("SELECT policy_key, policy_value FROM gate_policy") as {
    policy_key: string;
    policy_value: string;
  }[]) {
    let v: unknown;
    try {
      v = JSON.parse(r.policy_value);
    } catch {
      continue;
    }
    if (r.policy_key === "gate.timeout_hours" && typeof v === "number" && Number.isInteger(v) && v >= 1)
      p.timeoutHours = v;
    if (r.policy_key === "gate.email_backstop_hours" && typeof v === "number" && Number.isInteger(v) && v >= 1)
      p.emailBackstopHours = v;
    if (r.policy_key === "gate.drafted_by_label" && typeof v === "boolean") p.draftedByLabel = v;
  }
  return p;
}

/**
 * The gate.* settings live in the settings module and a module reads only its own tables, so this keeps the copy `readPolicy` reads, from settings.changed. A reset announces the
 * shipped default as `after`, which reads the same as no row.
 */
export function syncPolicy(db: Db, p: Record<string, unknown>): boolean {
  const key = String(p["key"] ?? "");
  if (!POLICY_KEYS.has(key) || p["scope"] !== "space" || p["after"] === undefined) return false;
  db.run(
    "INSERT OR REPLACE INTO gate_policy (policy_key, policy_value) VALUES (?, ?)",
    key,
    JSON.stringify(p["after"]),
  );
  return true;
}

// ---- rules ----

export interface RuleRow {
  act: ActKey;
  scope: Scope;
  agentId: string;
  mode: Mode;
  approvers?: string;
  agentOkFor?: Risk;
  afterHours?: number;
  onTimeout?: "drop" | "escalate";
  escalateTo?: "delegate" | "role";
  updatedAt: number;
}
type Raw = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function ruleFrom(r: Raw): RuleRow {
  const o: RuleRow = {
    act: r.act as ActKey,
    scope: r.scope as Scope,
    agentId: (r.agent_id as string) ?? "",
    mode: r.mode as Mode,
    updatedAt: num(r.updated_at) ?? 0,
  };
  const approvers = str(r.approvers);
  if (approvers) o.approvers = approvers;
  const ok = str(r.agent_ok_for);
  if (ok) o.agentOkFor = ok as Risk;
  const hours = num(r.after_hours);
  if (hours !== undefined) o.afterHours = hours;
  const ot = str(r.on_timeout);
  if (ot) o.onTimeout = ot as "drop" | "escalate";
  const et = str(r.escalate_to);
  if (et) o.escalateTo = et as "delegate" | "role";
  return o;
}
export function allRules(db: Db, scope?: Scope, agentId?: string): RuleRow[] {
  const rows = db.all(
    "SELECT act, scope, agent_id, mode, approvers, agent_ok_for, after_hours, on_timeout, escalate_to, updated_at FROM gate_rules ORDER BY act, scope, agent_id",
  ) as Raw[];
  return rows
    .map(ruleFrom)
    .filter((r) => (scope === undefined || r.scope === scope) && (agentId === undefined || r.agentId === agentId));
}
export function putRule(db: Db, r: RuleRow): void {
  db.run(
    `INSERT OR REPLACE INTO gate_rules (act, scope, agent_id, mode, approvers, agent_ok_for, after_hours, on_timeout, escalate_to, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    r.act,
    r.scope,
    r.agentId,
    r.mode,
    r.approvers ?? null,
    r.agentOkFor ?? null,
    r.afterHours ?? null,
    r.onTimeout ?? null,
    r.escalateTo ?? null,
    r.updatedAt,
  );
}

export const RISK_RANK: Record<Risk, number> = { low: 0, medium: 1, high: 2 };
export const APPROVER_RANK = (a: string): number => (a === "owner" ? 3 : a.startsWith("role:") ? 2 : 1);
const minRisk = (a: Risk | undefined, b: Risk | undefined): Risk | undefined =>
  a === undefined ? b : b === undefined ? a : RISK_RANK[a] <= RISK_RANK[b] ? a : b;

export interface Effective {
  /** The agent had read text from outside when it asked. */
  outside?: boolean;
  /** Only the person it was asked of decides this one hold. */
  personOnly?: boolean;
  hold: boolean;
  reason: string;
  approvers: string;
  peopleOnly: boolean;
  agentOkFor?: Risk;
  afterHours: number;
  onTimeout: "drop" | "escalate";
  escalateTo: "delegate" | "role";
  emailBackstopHours: number;
  sources: { space: Mode; floor?: Mode; agent?: Mode };
  /** a rule somebody wrote (not the default) asks for approval of this act */
  adminRule: boolean;
}

/** The effective rule for a principal and an act: the strictest of the Space policy, the owner floor and the agent's own rule. An agent rule can only tighten; an `allow` anywhere cannot
 *  loosen a `hold` elsewhere; nothing here reads a mode (spec 2.14): the one thing that lifts a default hold is a grant, matched by the Gate hook. A person's own act skips the Gate unless the act is a human-too kind. */
export function effectiveRule(
  db: Db,
  p: PrincipalRef,
  actKey: string,
  policy: Policy = readPolicy(db),
  adminOnly = false,
): Effective {
  const a = actOf(actKey);
  const rows = allRules(db).filter((r) => r.act === a.key);
  const space = rows.find((r) => r.scope === "space");
  const floor = rows.find((r) => r.scope === "floor");
  const agent = p.kind === "agent" ? rows.find((r) => r.scope === "agent" && r.agentId === p.id) : undefined;
  const sSpace: Mode = space?.mode ?? "hold";
  const sources: Effective["sources"] = {
    space: sSpace,
    ...(floor ? { floor: floor.mode } : {}),
    ...(agent ? { agent: agent.mode } : {}),
  };
  // adminOnly: the default rule (no row) does not ask; only a rule an admin or the owner wrote does
  const wants =
    a.alwaysStops ||
    (sSpace === "hold" && (!adminOnly || space !== undefined)) ||
    floor?.mode === "hold" ||
    agent?.mode === "hold";
  const applies = a.alwaysStops || p.kind !== "person" || a.humanToo;
  const hold = wants && applies;
  const reason = !applies
    ? "A person's own act does not wait for approval."
    : a.alwaysStops
      ? "This always needs a yes from someone who is allowed to decide it."
      : !wants
        ? "The Space rule lets this through."
        : floor?.mode === "hold"
          ? "The owner has set this to always need a yes first."
          : agent?.mode === "hold" && sSpace === "allow"
            ? "This agent is set to ask before it does this."
            : "This Space is set to ask a person before this is done.";
  // approvers: the strictest named by any level
  const named = [floor?.approvers, agent?.approvers, space?.approvers].filter((x): x is string => x !== undefined);
  const approvers = a.personOnly
    ? a.approvers
    : named.reduce((best, x) => (APPROVER_RANK(x) > APPROVER_RANK(best) ? x : best), a.approvers);
  // agents may approve only up to the risk the Space names; an agent's own rule can only lower it
  const base = space?.agentOkFor ?? a.agentOkFor;
  const okFor = a.alwaysStops ? undefined : minRisk(base, agent?.agentOkFor);
  const peopleOnly = okFor === undefined || RISK_RANK[okFor] < RISK_RANK[a.risk];
  // timing: the Space sets it; the floor and the agent can only shorten
  const spaceHours = space?.afterHours ?? policy.timeoutHours;
  const afterHours = Math.min(
    ...[spaceHours, floor?.afterHours, agent?.afterHours].filter((x): x is number => x !== undefined),
  );
  const dropped =
    a.personOnly || [space?.onTimeout ?? a.onTimeout, floor?.onTimeout, agent?.onTimeout].includes("drop");
  const e: Effective = {
    hold,
    reason,
    approvers,
    peopleOnly,
    afterHours,
    onTimeout: dropped ? "drop" : "escalate",
    escalateTo: space?.escalateTo ?? agent?.escalateTo ?? a.escalateTo,
    emailBackstopHours: Math.min(policy.emailBackstopHours, a.emailBackstopHours),
    sources,
    adminRule: a.alwaysStops || space?.mode === "hold" || floor?.mode === "hold" || agent?.mode === "hold",
  };
  if (okFor !== undefined) e.agentOkFor = okFor;
  return e;
}

// ---- holds ----

export interface Hold {
  id: string;
  act: ActKey;
  capName: string;
  capVersion: number;
  input: unknown;
  inputHash: string;
  payloadHash: string;
  principal: PrincipalRef;
  actingFor?: string;
  decisionId: string;
  runId?: string;
  threadId?: string;
  taskId: string;
  state: HoldState;
  summary: string;
  approver: Assignee;
  rule: Effective;
  createdAt: number;
  expiresAt: number;
  backstopAt?: number;
  backstopSchedule?: string;
  expireSchedule?: string;
  escalatedAt?: number;
  sendingAt?: number;
  decidedAt?: number;
  decidedBy?: string;
  possiblySent: boolean;
  /** Why it left without anybody saying yes or no: the quiet line the chat shows. */
  endedWhy?: string;
  error?: string;
  /** What the approved call answered, for a chat turn that waited on it. */
  result?: unknown;
  /** The automation step the call came from. */
  step?: StepRef;
  /** Ask the person: the agent that asked the person this hold runs as (principal). Only that person approves it, and it runs as them. */
  askedBy?: PrincipalRef;
  /** the mark over what the call points at, as the card showed it (stands.ts) */
  stands?: string;
}
export interface StepRef {
  automationId: string;
  nodeId: string;
  defHash: string;
  ask?: boolean;
  /** a person wrote every step and no agent started the Run; absent means no */
  byPerson?: boolean;
  /** nobody kept who wrote it, and a person can say on its page that it is theirs */
  unkept?: boolean;
  /** the Run filled in part of where this call goes, or what the code was given: only a yes for everybody covers it, and a press adds none */
  filled?: boolean;
  /** an agent filled in what this step sends: it goes by that agent's own rules */
  chosen?: { agentId?: string; person?: string; threadId?: string };
  /** the same for every try of the step: the call that runs on a yes gets it back */
  once?: string;
}
const HOLD_SELECT_EXTRA = ", ended_why, result, step, asked_by, stands";
const HOLD_COLS = `id, act, cap_name, cap_version, input, input_hash, payload_hash, principal_kind, principal_id, acting_for, decision_id, run_id, thread_id, task_id, state, summary, approver, rule,
  created_at, expires_at, backstop_at, backstop_schedule, expire_schedule, escalated_at, sending_at, decided_at, decided_by, possibly_sent, error`;

function parse<T>(v: unknown, d: T): T {
  if (typeof v !== "string" || !v) return d;
  try {
    return JSON.parse(v) as T;
  } catch {
    return d;
  }
}
function holdFrom(r: Raw): Hold {
  const h: Hold = {
    id: r.id as string,
    act: r.act as ActKey,
    capName: r.cap_name as string,
    capVersion: num(r.cap_version) ?? 1,
    input: parse<unknown>(r.input, null),
    inputHash: r.input_hash as string,
    payloadHash: r.payload_hash as string,
    principal: { kind: r.principal_kind as PrincipalRef["kind"], id: r.principal_id as string },
    decisionId: r.decision_id as string,
    taskId: (r.task_id as string) ?? "",
    state: r.state as HoldState,
    summary: r.summary as string,
    approver: parse<Assignee>(r.approver, { kind: "role", id: "rol_admin" }),
    rule: parse<Effective>(r.rule, effectiveFallback()),
    createdAt: r.created_at as number,
    expiresAt: r.expires_at as number,
    possiblySent: num(r.possibly_sent) === 1,
  };
  // a hold parked for a person-only act before the rule was pinned is pinned now: its approver is the asker and it never escalates
  if (actOf(h.act).personOnly) h.rule = { ...h.rule, approvers: "asker", peopleOnly: true, onTimeout: "drop" };
  const res = str(r.result);
  if (res) h.result = parse<unknown>(res, null);
  const stp = str(r.step);
  if (stp) h.step = JSON.parse(stp) as StepRef;
  const ab = str(r.asked_by);
  if (ab) h.askedBy = parse<PrincipalRef>(ab, { kind: "agent", id: "" });
  const st = str(r.stands);
  if (st) h.stands = st;
  const af = str(r.acting_for);
  if (af) h.actingFor = af;
  const run = str(r.run_id);
  if (run) h.runId = run;
  const th = str(r.thread_id);
  if (th) h.threadId = th;
  const b = num(r.backstop_at);
  if (b !== undefined) h.backstopAt = b;
  const bs = str(r.backstop_schedule);
  if (bs) h.backstopSchedule = bs;
  const es = str(r.expire_schedule);
  if (es) h.expireSchedule = es;
  const ea = num(r.escalated_at);
  if (ea !== undefined) h.escalatedAt = ea;
  const sa = num(r.sending_at);
  if (sa !== undefined) h.sendingAt = sa;
  const da = num(r.decided_at);
  if (da !== undefined) h.decidedAt = da;
  const db = str(r.decided_by);
  if (db) h.decidedBy = db;
  const why = str(r.ended_why);
  if (why !== undefined) h.endedWhy = why;
  const er = str(r.error);
  if (er) h.error = er;
  return h;
}
const effectiveFallback = (): Effective => ({
  hold: true,
  reason: "",
  approvers: "role:admin",
  peopleOnly: true,
  afterHours: 24,
  onTimeout: "escalate",
  escalateTo: "delegate",
  emailBackstopHours: 4,
  sources: { space: "hold" },
  adminRule: false,
});

export function findHold(db: Db, id: string): Hold | undefined {
  const rows = db.all(`SELECT ${HOLD_COLS}${HOLD_SELECT_EXTRA} FROM gate_holds WHERE id = ?`, id) as Raw[];
  return rows[0] ? holdFrom(rows[0]) : undefined;
}
export function getHold(ctx: GateCtx, id: string): Hold {
  const h = findHold(ctx.db, id);
  if (!h) raise(ctx, "permission.not_found", "That hold is not available.");
  return h;
}
export function holdsWhere(db: Db, where = "", ...args: unknown[]): Hold[] {
  return (
    db.all(
      `SELECT ${HOLD_COLS}${HOLD_SELECT_EXTRA} FROM gate_holds${where ? ` WHERE ${where}` : ""} ORDER BY created_at DESC, id DESC`,
      ...args,
    ) as Raw[]
  ).map(holdFrom);
}
const n = (v: unknown): unknown => (v === undefined ? null : v);
export function insertHold(db: Db, h: Hold): void {
  db.run(
    `INSERT INTO gate_holds (${HOLD_COLS}, step, asked_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    h.id,
    h.act,
    h.capName,
    h.capVersion,
    JSON.stringify(h.input ?? null),
    h.inputHash,
    h.payloadHash,
    h.principal.kind,
    h.principal.id,
    n(h.actingFor),
    h.decisionId,
    n(h.runId),
    n(h.threadId),
    h.taskId,
    h.state,
    h.summary,
    JSON.stringify(h.approver),
    JSON.stringify(h.rule),
    h.createdAt,
    h.expiresAt,
    n(h.backstopAt),
    n(h.backstopSchedule),
    n(h.expireSchedule),
    n(h.escalatedAt),
    n(h.sendingAt),
    n(h.decidedAt),
    n(h.decidedBy),
    h.possiblySent ? 1 : 0,
    n(h.error),
    h.step ? JSON.stringify(h.step) : null,
    h.askedBy ? JSON.stringify(h.askedBy) : null,
  );
}
/** Write the mutable columns of a hold. */
export function saveHold(db: Db, h: Hold): void {
  db.run(
    `UPDATE gate_holds SET task_id = ?, state = ?, approver = ?, rule = ?, expires_at = ?, backstop_at = ?, backstop_schedule = ?, expire_schedule = ?, escalated_at = ?, sending_at = ?,
       decided_at = ?, decided_by = ?, possibly_sent = ?, error = ?, result = ?, ended_why = ? WHERE id = ?`,
    h.taskId,
    h.state,
    JSON.stringify(h.approver),
    JSON.stringify(h.rule),
    h.expiresAt,
    n(h.backstopAt),
    n(h.backstopSchedule),
    n(h.expireSchedule),
    n(h.escalatedAt),
    n(h.sendingAt),
    n(h.decidedAt),
    n(h.decidedBy),
    h.possiblySent ? 1 : 0,
    n(h.error),
    h.result === undefined ? null : JSON.stringify(h.result),
    n(h.endedWhy),
    h.id,
  );
}

/** The id of the held item a call releases (a Chrome send names the page action it lets go): only that id, never the call's other words, so the panel can tie a hold to its card. */
function heldIdOf(input: unknown): string | undefined {
  const v = typeof input === "object" && input !== null ? (input as Record<string, unknown>)["heldId"] : undefined;
  return typeof v === "string" && v.length > 0 && v.length <= 80 ? v : undefined;
}

export function holdOut(h: Hold): Record<string, unknown> {
  return clean({
    id: h.id,
    heldId: heldIdOf(h.input),
    act: h.act,
    capName: h.capName,
    taskId: h.taskId,
    runId: h.runId,
    principal: h.principal,
    actingFor: h.actingFor,
    state: h.state,
    payloadHash: h.payloadHash,
    createdAt: h.createdAt,
    expiresAt: h.expiresAt,
    askedBy: h.askedBy,
    threadId: h.threadId,
    ended: endedOf(h),
    endedWhy: h.endedWhy,
    group: groupOf(h),
  });
}

/** How an ask ended: a yes, a no, or nobody had to answer it any more. */
function endedOf(h: Hold): "yes" | "no" | "not_needed" | undefined {
  if (h.state === "held") return undefined;
  if (h.state === "approved") return "yes";
  return h.state === "expired" || h.endedWhy !== undefined ? "not_needed" : "no";
}

/** Asks that may show as one card carry the same word. Only messages of one agent, for one person, in one chat, and never asks made after outside words with asks made before. A request only its person may decide, or one that carries closed words, has a warning a folded line would hide, so it stands alone. Everything else is a card of its own. */
const GROUPS: ReadonlySet<string> = new Set(["send", "post"]);
function groupOf(h: Hold): string | undefined {
  if (h.state !== "held" || !GROUPS.has(h.act) || h.principal.kind !== "agent" || !h.threadId || h.step || h.askedBy) return undefined;
  if (h.rule.personOnly || (h.rule as Effective & { closedWords?: boolean }).closedWords === true) return undefined;
  return [h.principal.id, h.actingFor ?? "", h.capName, h.threadId, h.approver.kind, h.approver.id, h.rule.outside ? "outside" : "own"].join("|");
}

/** Requester scoping: a hold is its requester's and its approver's. The people who hold the approving role see it through the kernel's grant on its task.
 *  A member's request is never shown to the owner or an admin just because of their role (the owner never approves a member's mail). */
export function mayHandle(ctx: GateCtx, h: Hold): boolean {
  const me = ctx.principal.id;
  if (isTrustedService(ctx.principal)) return true;
  // the agent that asked for the hold is its requester in a turn for nobody, or for the person it asked for; a person who merely asks that agent is not (lib/agent-asker.ts)
  if (
    (h.principal.id === me && agentStanding(ctx, (person) => h.actingFor === person)) ||
    h.actingFor === me ||
    ctx.actingFor === h.principal.id
  )
    return true;
  if (h.approver.id === me && (h.approver.kind === "person" || h.approver.kind === "agent")) return true;
  if (h.approver.kind === "role" || h.approver.kind === "group") {
    return (
      !!ctx.authorize &&
      !!h.taskId &&
      ctx.authorize({ perm: null, level: "use" }, { type: "task", id: h.taskId }).effect === "allow"
    );
  }
  return false;
}

// ---- summary line and preview ----

const RECIPIENT_KEYS = ["to", "cc", "bcc", "recipients"];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** One fixed line per hold: the act, the capability and how many people or how much money. Never the words: events, notifications and logs carry this line, and a draft is the requester's words. */
export function summaryLine(a: ActDef, capName: string, input: unknown): string {
  const o = isObj(input) ? input : {};
  let recipients = 0;
  for (const k of RECIPIENT_KEYS) {
    const v = o[k];
    if (Array.isArray(v)) recipients += v.length;
    else if (typeof v === "string" && v.length > 0) recipients += 1;
  }
  // a held signature send of a copy that is not the exact one says so in its title (built here, from the call's own flag, never from the caller's words)
  if (a.key === "signature_send" && o.plainOk === true)
    return cut(`${a.title} via ${capName} as a preview copy in the plain page look`, 120);
  const parts = [
    a.key === "send" && (outwardOf(capName, input) === null || outwardOf(capName, input)?.channel === "event")
      ? holdTitle(capName, input, a.title)
      : `${a.title} via ${capName}`,
  ];
  if (recipients > 0) parts.push(`to ${recipients} ${recipients === 1 ? "recipient" : "recipients"}`);
  const amount = o.amount;
  if (typeof amount === "number" && Number.isFinite(amount))
    parts.push(`for ${amount}${typeof o.currency === "string" ? ` ${o.currency.slice(0, 3).toUpperCase()}` : ""}`);
  return cut(parts.join(" "), 120);
}

/** What the card of a held act says when the server stopped while the act was running. */
export const INTERRUPTED = "Vyre stopped while this was being done. It may already have happened, in part or whole. Check before you approve it again.";

/** The sentence the card of a held signature send carries when the sender chose a preview copy: built by the server, with no word from the caller in it, so the person pressing Allow is told what it is. */
export function plainCopyNote(a: ActDef, input: unknown): string | undefined {
  if (a.key !== "signature_send" || !isObj(input) || input.plainOk !== true) return undefined;
  return "This sends a preview copy of the file for signature. It's in the plain page look, not the Word template's layout. Allow sends it as it is.";
}

/** The names the preview copy goes to, as names and nothing else: control characters and line breaks removed, runs of spaces made one, each cut at 60 letters, six at most. The card shows them apart from the sentence. */
export function plainCopySigners(a: ActDef, input: unknown): string[] {
  if (a.key !== "signature_send" || !isObj(input) || input.plainOk !== true || !Array.isArray(input.signers)) return [];
  return input.signers
    .flatMap((x) =>
      isObj(x) && typeof x.name === "string"
        ? [
            cut(
              x.name
                .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ")
                .replace(/\s+/g, " ")
                .trim(),
              60,
            ),
          ]
        : [],
    )
    .filter((n) => n !== "")
    .slice(0, 6);
}

/** What standsFor found, on the card (stands.ts): in the card's quiet note, which the chat and Needs you already show. A sentence that was there stays. */
export const withAbout = <T extends { data: unknown }>(blocks: T[], about: string[], changed?: string): T[] =>
  blocks.map((b, i) => {
    if (i !== 0 || (about.length === 0 && !changed)) return b;
    const d = b.data as { note?: string; noteBase?: string; about?: string[] };
    const base = d.noteBase ?? (d.about ? "" : (d.note ?? ""));
    const note = [changed ?? "", base, ...about].filter((x) => x !== "").join("\n");
    return { ...b, data: { ...d, about, noteBase: base, note } };
  });

/** The exact preview (spec 2.14): the whole input, as the act kind's block, so the approver sees what will go out. */
export function previewBlocks(
  a: ActDef,
  capName: string,
  input: unknown,
  edited?: { by: string; at: number },
  holdId?: string,
  names?: { people?: Record<string, string>; attachments?: string[]; note?: string; place?: HoldPlace; tables?: TableNames; empties?: Emptied; rows?: CardRow[]; agent?: AgentChange; gone?: string },
  possiblySent = false,
  unnamed?: { note: string; noteSigners: string[] },
): { type: string; v: number; data: unknown }[] {
  // a held message in a person's words: who, by which channel, when, and what it says as Markdown (lib/outward.ts). The raw input stays beside it, because it is the exact act that was held.
  const outward = outwardOf(capName, input);
  // the person it goes to, by name, so the card says who and not "a teammate" (the call carries an id or a handle)
  if (outward && names?.people)
    outward.to = outward.to.map((r) =>
      r.kind === "person" && r.id && names.people![r.id] ? { ...r, name: names.people![r.id]! } : r,
    );
  if (outward && names?.attachments) outward.attachments = names.attachments;
  // an earlier try was cut off: the card says so above everything else, because approving it again may do it twice
  const own = capName === KEY_CAP ? keyCardNote(input) : plainCopyNote(a, input);
  const note = [possiblySent ? INTERRUPTED : "", own || unnamed?.note || names?.note || ""].filter((x) => x !== "").join(" ");
  return [
    {
      type: a.block,
      v: 1,
      data: {
        act: a.key,
        cap: capName,
        input,
        // a change of members, in words that name who and where (a surface has only ids)
        ...(names?.place ? { wants: placeShort(capName, input, names.place) } : {}),
        ...(capName === "members.invites.create" ? { wants: holdShort(capName, input) } : {}),
        // a change of tables, in the names people see: the question, and every change as a row
        ...(capName === "schema.apply" ? { wants: holdShort(capName, input, { tables: names?.tables ?? {}, empties: names?.empties ?? {} }), rows: tableRows(input, visibleAddress, names?.tables, names?.empties) } : {}),
        ...(names?.rows ? { wants: holdShort(capName, input, { ...(names.agent ? { agent: names.agent } : {}), ...(names.place ? { place: names.place } : {}) }), rows: names.rows } : {}),
        // the name of the one thing it deletes, looked up by the server for the people who read this card
        ...(names?.gone ? { gone: names.gone } : {}),
        ...(holdId ? { holdId } : {}),
        ...(note ? { note, noteSigners: own ? plainCopySigners(a, input) : (unnamed?.noteSigners ?? []) } : {}),
        ...(outward ? { outward: { ...outward, ...(edited ? { edited } : {}) } } : {}),
      },
    },
  ];
}

// ---- the payload hash (bound at park, carried by the approval token): made by the host, see lib/payload-hasher.ts ----
export { bindPayloadHash, payloadHasher } from "../../lib/payload-hasher.ts";
export type { PayloadHasher } from "../../lib/payload-hasher.ts";

/** Replace a held call's input, the two hashes made from it and what it points at (the edit of a held message). Only while it still holds the words this was made from, so a yes or another change that came first wins. False: it did, and nothing is changed. */
export function reviseHoldInput(db: Db, h: Hold, input: unknown, inputHash: string, payloadHash: string, inRelease = false, stands = h.stands): boolean {
  const { changes } = db.run(
    // inRelease: the release itself writes the call out again, so it is the one that holds sending_at
    `UPDATE gate_holds SET input = ?, input_hash = ?, payload_hash = ?, stands = ? WHERE id = ? AND state = 'held' AND payload_hash = ?${inRelease ? "" : " AND sending_at IS NULL"}`,
    JSON.stringify(input ?? null),
    inputHash,
    payloadHash,
    stands ?? null,
    h.id,
    h.payloadHash,
  );
  if (Number(changes) !== 1) return false;
  h.input = input;
  h.inputHash = inputHash;
  h.payloadHash = payloadHash;
  if (stands === undefined) delete h.stands;
  else h.stands = stands;
  return true;
}

// ---- ask the person (docs/ask-the-person.md) ----

/** A field whose name says it holds a secret. In a held call an agent asked for, its value is a Vault handle (#NAME), never the secret itself. */
const SECRET_KEY = /(secret|password|passwd|passphrase|token|api_?key|private_?key|credential)/i;
const HANDLE = /^#[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)?$/;

/** The first path in this input whose name says secret and whose value is not a handle, or null. An agent never carries a secret value into an ask: the card would show it and the log would keep it. */
export function rawSecretIn(input: unknown, path = ""): string | null {
  if (Array.isArray(input)) {
    for (const [i, v] of input.entries()) {
      const hit = rawSecretIn(v, `${path}/${i}`);
      if (hit) return hit;
    }
    return null;
  }
  if (!isObj(input)) return null;
  for (const [k, v] of Object.entries(input)) {
    const at = `${path}/${k}`;
    if (SECRET_KEY.test(k) && !/handle$/i.test(k) && typeof v === "string" && v !== "" && !HANDLE.test(v)) return at;
    const hit = rawSecretIn(v, at);
    if (hit) return hit;
  }
  return null;
}

/** The steps that put words where others read them. */
export const isWords = (cap: string): boolean => cap === "forum.post" || cap === "forum.reply";

/** One input value as a line on the card: text as it is, anything else as compact JSON. */
const shown = (v: unknown): string => (typeof v === "string" ? v : v === undefined ? "" : JSON.stringify(v));

/** Every leaf of an input as one row, a nested field named by its path ("provider clientId"), so a person reads each value on its own line. Lists stay as JSON. */
function flatRows(input: Record<string, unknown>, at = "", most = 400): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(input)) {
    const name = at ? `${at} ${visibleText(k, k.length)}` : visibleText(k, k.length);
    if (isObj(v) && Object.keys(v).length > 0) out.push(...flatRows(v, name));
    // whole: the card in the chat folds a long one and offers Allow only once it is opened
    else out.push([name, visibleWords(shown(v))]);
  }
  return out;
}

/**
 * The card of an ask: what will happen, which agent asked, that it runs as you, and every input exactly, one row each (nested values as JSON). Secrets are handles by then (rawSecretIn refused
 * anything else), so nothing on it is a secret. Drawn by the app as key/value pairs.
 */
export function askBlocks(o: {
  act: string;
  what: string;
  agentName: string;
  capName: string;
  input: unknown;
  readers?: string[] | undefined;
  /** ids among the inputs that the table shows by name */
  names?: Readonly<Record<string, string>>;
  /** inputs the yes does not use, so no row shows them: a task made in a chat stays with that chat whatever its agent named */
  unused?: readonly string[];
  calls?: readonly string[] | undefined;
}): { type: string; v: number; data: unknown }[] {
  const rows: [string, string][] = [
    ["What happens", o.what],
    ["Asked by", o.agentName],
    ["If you allow it", "It is done in your name, one time, exactly as shown"],
    ...(o.readers ? [["Who can read it", o.readers.join(", ")] as [string, string]] : []),
  ];
  // every value is shown to its last word: what a person does not see they can not say yes to
  const inputs: [string, string][] = isObj(o.input) && isWords(o.capName)
    ? forumPostRows(o.input, o.calls).map((r) => [r.label, r.text])
    : isObj(o.input)
    ? flatRows(o.input).filter(([k]) => k !== "idempotencyKey" && !o.unused?.includes(k.split(" ")[0]!))
    : [["input", visibleWords(shown(o.input))]];
  const named = inputs.map(([k, v]): [string, string] => [k, o.names && Object.hasOwn(o.names, v) ? o.names[v]! : v]);
  // the first block also carries { act, cap, input } like every hold's preview, so the chat's approval card reads it the same way, plus `ask` for its own first line
  return [
    {
      type: "pairs",
      v: 1,
      data: { pairs: rows, act: o.act, cap: o.capName, input: o.input, ask: { what: o.what, by: o.agentName } },
    },
    { type: "table", v: 1, data: { columns: ["Input", "Value"], rows: named } },
  ];
}

/** Who approves: the strictest rule names a role or the owner, or the asker (the person the agent works for, else the agent's owner). */
export function approverFor(rule: string, asker: string | undefined): Assignee {
  if (rule === "owner") return { kind: "role", id: "rol_owner" };
  if (rule.startsWith("role:")) return { kind: "role", id: `rol_${rule.slice(5)}` };
  return asker ? { kind: "person", id: asker } : { kind: "role", id: "rol_admin" };
}

export function holdIsExpired(h: Hold, now: number): boolean {
  return h.state === "held" && h.sendingAt === undefined && h.expiresAt <= now;
}
