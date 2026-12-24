// The door for tests: today's call pipeline (host/src/invoke.ts) over the real kernel authorize and the real idempotency, with
// a ledger and a store that outlive a "restart" and a clock that is the test clock. This is the smallest rig that lets a law
// or a simulated month talk to the real door with no daemon, no network and no real time. It adds no behaviour of its own.
//
// Seams used, all already in InvokeDeps: `now` (the clock), `commit` (the ledger), `idem` (the repeat store), `gate`, `rate`.
import { AccessSnapshot, authorize } from "../../../kernel/src/authorize/index.ts";
import { createIdempotency } from "../../../kernel/src/idempotency/index.ts";
import { createInvoke, createRateLimiter, indexCapabilities } from "../../../host/src/invoke.ts";
import type { AuditRow, CommitBatch, CtxSeed, GateHook, Handler, Invoke, InvokeDeps } from "../../../host/src/invoke.ts";
import type { CapabilityDef } from "../../../packages/contracts/src/types.ts";
import type { EventEnvelope } from "../../../packages/contracts/src/envelope.ts";
import type { Clock } from "../../../kernel/src/clock/index.ts";

/** The error a handler throws. */
export { fail } from "../../../host/src/invoke.ts";

export const SPACE = "spc_sim";
export const OWNER = "usr_olivia";
export const MEMBER = "usr_sam";
export const OTHER_MEMBER = "usr_dana";
export const GUEST = "usr_gus";
export const AGENT = "agt_lead";

/** A capability with the plain defaults of a write on the Space; `over` changes any field. */
export function cap(name: string, over: Partial<CapabilityDef> = {}): CapabilityDef {
  return {
    v: 1,
    name,
    summary: name,
    input: { type: "object" },
    output: { type: "object" },
    errors: [],
    resource: { type: "space" },
    permission: null,
    level: "use",
    risk: "low",
    effects: "write",
    emits: [],
    idempotency: "key",
    surfaces: {},
    examples: [],
    ...over,
  } as unknown as CapabilityDef;
}

/** A Space with an owner, two members, a guest, and an agent owned by the owner. Nobody has a grant on anything but what a test adds. */
export function people(): AccessSnapshot {
  const s = new AccessSnapshot();
  s.putRole({ id: "rol_owner", clearance: 3, perms: [], name: "Owner" });
  s.putRole({ id: "rol_member", clearance: 2, perms: [], name: "Member" });
  s.putRole({ id: "rol_guest", clearance: 1, perms: [], name: "Guest" });
  const person = (id: string, role: string) => {
    s.putPrincipal({ id, kind: "person", status: "active", name: id });
    s.addPrincipalRole({ holder: id, role });
  };
  person(OWNER, "rol_owner");
  person(MEMBER, "rol_member");
  person(OTHER_MEMBER, "rol_member");
  person(GUEST, "rol_guest");
  s.putPrincipal({ id: AGENT, kind: "agent", owner: OWNER, status: "active", name: "Lead" });
  s.putResource({ id: SPACE, type: "space", parent_id: null, label: 0, owner_id: OWNER, holds: 0 });
  return s;
}

export function grant(
  s: AccessSnapshot,
  id: string,
  who: string,
  type: string,
  rid: string | null,
  level: "view" | "use" | "edit" | "manage" = "use",
): void {
  s.putGrant({ id, subject_kind: "actor", subject_id: who, resource_type: type, resource_id: rid, level });
}

export interface DoorOptions {
  clock: Clock;
  caps: CapabilityDef[];
  handlers: Record<string, Handler>;
  snap?: AccessSnapshot;
  gate?: GateHook;
  /** Strings that must not reach a log line. */
  secrets?: () => readonly string[];
  /** Called with each commit before it lands; throw to stop the home between the effect and the entry. */
  beforeCommit?: (b: CommitBatch) => void | Promise<void>;
  /** Replaces the door's begun-entry writer; throw to show a ledger that cannot be written. */
  begin?: (row: AuditRow) => void | Promise<void>;
  validateInput?: InvokeDeps["validateInput"];
  /** Which chats, runs and messages the caller may know of; without it, all of them. */
  sight?: InvokeDeps["sight"];
}

export interface Door {
  invoke: Invoke;
  snap: AccessSnapshot;
  /** Every commit that landed, in order. Survives a restart. */
  commits: CommitBatch[];
  /** Deny and hold rows the door wrote outside a commit. */
  audits: AuditRow[];
  /** Events as stored. */
  events: EventEnvelope[];
  /** What was logged, as one string, for a secret search. */
  logged(): string;
  /** A new door over the same ledger, the same repeat store and the same access: the home came back. */
  restart(o?: Partial<DoorOptions>): Door;
  /** Spans the door recorded. */
  spans: Array<{ cap: string; status: string; code?: string | undefined }>;
}

interface Durable {
  commits: CommitBatch[];
  audits: AuditRow[];
  events: EventEnvelope[];
  store: Map<string, { hash: string; result: unknown }>;
  logs: string[];
}

export function createDoor(o: DoorOptions, durable?: Durable): Door {
  const snap = o.snap ?? people();
  const d: Durable = durable ?? { commits: [], audits: [], events: [], store: new Map(), logs: [] };
  const spans: Door["spans"] = [];
  const idem = createIdempotency({
    get: (k) => d.store.get(k) ?? null,
    put: (k, _p, _c, rec) => {
      if (!d.store.has(k)) d.store.set(k, rec as { hash: string; result: unknown });
    },
    settle: (k, _p, _c, rec) => {
      d.store.set(k, rec as { hash: string; result: unknown });
    },
    release: (k) => {
      d.store.delete(k);
    },
  });
  const deps: InvokeDeps = {
    caps: indexCapabilities(o.caps),
    validateInput: o.validateInput ?? (() => []),
    authorize: (req) => authorize(snap, req),
    handler: (c) => o.handlers[c],
    commit: async (b) => {
      await o.beforeCommit?.(b);
      d.commits.push(b);
      const stored = b.events.map((e, i) => ({ ...e, seq: d.events.length + i + 1 }));
      d.events.push(...stored);
      return stored;
    },
    audit: (r) => void d.audits.push(r),
    begin: o.begin ?? ((r) => void d.commits.push({ cap: r.cap, v: r.v, principal: r.principal, events: [], audit: r })),
    idem,
    rate: createRateLimiter(),
    onUnexpected: (a) => void d.logs.push(`unexpected ${a.cap} ${a.message}`),
    onSpan: (s) => spans.push({ cap: s.cap, status: s.status, code: s.code }),
    log: {
      debug() {},
      info: (m, a) => void d.logs.push(`${m} ${JSON.stringify(a ?? null)}`),
      warn: (m, a) => void d.logs.push(`${m} ${JSON.stringify(a ?? null)}`),
      error: (m, a) => void d.logs.push(`${m} ${JSON.stringify(a ?? null)}`),
    },
    now: () => o.clock.now(),
    ...(o.gate ? { gate: o.gate } : {}),
    ...(o.sight ? { sight: o.sight } : {}),
    ...(o.secrets ? { secrets: o.secrets } : {}),
  };
  const invoke = createInvoke(deps);
  const door: Door = {
    invoke,
    snap,
    commits: d.commits,
    audits: d.audits,
    events: d.events,
    spans,
    logged: () => d.logs.join("\n"),
    restart: (over = {}) => createDoor({ ...o, snap, ...over }, d),
  };
  return door;
}

export const personSeed = (id: string, over: Partial<CtxSeed> = {}): CtxSeed => ({
  space: SPACE,
  principal: { kind: "person", id },
  ...over,
});
export const agentSeed = (forPerson: string, over: Partial<CtxSeed> = {}): CtxSeed => ({
  space: SPACE,
  principal: { kind: "agent", id: AGENT },
  actingFor: forPerson,
  ...over,
});
