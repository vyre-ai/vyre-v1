// Access projections (ARCH 4.5). Roles, groups, grants, resources, policies and the authorize snapshot.
// Built-in role columns come from the permission catalogue. The snapshot is the hot path; access.changed drops it.
// Durable tables: migrations/0001_access_core.sql. Authorize never reads a module table except through this snapshot.
import { loopYield } from "../../lib/loop-budget.ts";
import { fail } from "../../host/src/routes/errors.ts";
import { rawDbOf } from "../../host/src/ctx/db.ts";
import { registry } from "../../generated/registry.ts";
import type { PermissionDef } from "../../packages/contracts/src/index.ts";
import { AccessSnapshot } from "../../kernel/src/authorize/index.ts";
import { THROUGH_AGENT } from "../../lib/through-agent.ts";
import { agentOfName } from "../../lib/words/agent-name.ts";
import { isElevatedRole, isOwnerRole } from "../../kernel/src/authorize/snapshot.ts";
import { FOR_AUTOMATION, ON_TASK } from "../../lib/trust.ts";
import type { Expr, GrantRow, Policy, PrincipalRow, ResourceRow } from "../../kernel/src/authorize/index.ts";

type ProviderPolicy = Extract<Policy, { kind: "provider_label" }>;
type GatePolicy = Extract<Policy, { kind: "gate" }>;

export type Label = "public" | "internal" | "confidential" | "restricted";
export type Level = "view" | "use" | "edit" | "manage";
export type PKind = "person" | "agent" | "actor" | "service";
export type SubjectKind = PKind | "group" | "role" | "link";
export type PolicyKind = "gate" | "spend" | "limit" | "provider_label" | "retention" | "sign_in" | "sharing" | "vault";
export type Status = "invited" | "active" | "suspended" | "removed";

export interface Ref {
  kind: PKind;
  id: string;
}
export interface RoleHolder {
  kind: PKind | "group";
  id: string;
}
export interface SubjectRef {
  kind: SubjectKind;
  id: string;
}
export interface ResourceRef {
  type: string;
  id: string;
}
export interface Cond {
  rowFilter?: unknown;
  hiddenFields?: string[];
  labelCeiling?: Label;
  window?: { from: number; to: number };
  expiresAt?: number;
  /** The grant carries the export right; the person needs no role change to export. */
  export?: boolean;
  /** The holder may share it further, up to their own level, without Manage. */
  reshare?: boolean;
  /** On a grant whose resource is a child thing: it adds no access and narrows what is inherited, to these people (kernel/src/authorize narrowedOut). */
  narrower?: { only: string[] };
  /** A permission exception (handlers/exceptions.ts): not a grant on a resource; it changes which permissions the subject holds. */
  exception?: {
    perms: string[];
    effect: "allow" | "deny" | "own" | "ask";
    own?: string[];
    at?: number;
    area?: string;
    why?: string;
  };
}
export interface RoleRec {
  id: string;
  name: string;
  builtIn: boolean;
  clearance: Label;
  assignableToAgents: boolean;
  permissions: string[];
}
export interface RoleChangeRec {
  before: string[];
  after: string[];
  by: Ref;
  at: number;
}
export interface GroupRec {
  id: string;
  name: string;
  builtIn: boolean;
  members: Ref[];
  managers: Ref[];
}
export interface PrincipalRec {
  id: string;
  kind: PKind;
  name: string;
  owner?: string;
  status: Status;
  title?: string;
  createdAt: number;
}
export interface GrantRec {
  id: string;
  subject: SubjectRef;
  resource: ResourceRef;
  level: Level;
  conditions: Cond;
  by: string;
  source?: string;
  createdAt: number;
}
export interface ResourceRec {
  id: string;
  type: string;
  parentId: string | null;
  label: Label;
  ownerId: string | null;
  holds: number;
  row?: Record<string, unknown>;
}
export interface PolicyRec {
  key: string;
  scope: string;
  kind: PolicyKind;
  value: unknown;
  updatedAt: number;
}
export interface ActorRec {
  id: string;
  provider: string;
  status: "pending" | "active" | "revoked";
  engineerMcp: boolean;
  tokenHash?: string;
  tokenExpires?: number;
  tokenUsed?: boolean;
  credHash?: string;
  lastSeenAt?: number;
}

export interface Db {
  all(sql: string, ...args: unknown[]): unknown[];
  run(sql: string, ...args: unknown[]): { changes: number };
  /** One transaction for the writes of `fn` (a commit for the lot, not one for each statement), where the database has one. */
  batch?<T>(fn: () => T): T;
}
export interface AccessCtx {
  preview?: { issue(person: string): { previewToken: string; expiresAt: number } };
  space: string;
  principal: { kind: string; id: string };
  actingFor?: string | undefined;
  /** Where the call came from ("user" for a person at the app or the API); read only to tell a person's own press from the rest. */
  origin?: string | undefined;
  /** 0 for a call from outside, above 0 for a call another capability made. */
  depth?: number | undefined;
  trace: { traceId: string };
  now(): number;
  db: Db;
  emit(name: string, subject: string, payload: unknown): unknown;
  /** Asks the chat module whether this person or service may read this chat, thread or channel (host/src/seams/people.ts). */
  /** The license's places (host license-places.ts): a guest given a real role takes one. */
  places?: { fullForGuests(personIds: readonly string[]): number | null };
  chatLetsIn?: (who: ChatAsker, r: { type: "thread" | "channel"; id: string }) => Promise<boolean>;
}
export interface ChatAsker {
  kind: "person" | "service";
  id: string;
}

type Code = Parameters<typeof fail>[0];
export function raise(traceId: string, code: Code, message?: string): never {
  throw fail(code, traceId, message ? { message } : {});
}

export const LABEL_RANK: Record<Label, number> = { public: 0, internal: 1, confidential: 2, restricted: 3 };
export const LABEL_OF = ["public", "internal", "confidential", "restricted"] as const;
export const EVERYONE = "grp_everyone";
export const ROLE_IDS = ["rol_owner", "rol_admin", "rol_developer", "rol_member", "rol_guest"] as const;
const ROLE_NAMES = ["owner", "admin", "developer", "member", "guest"] as const;
const CLEARANCE: Record<(typeof ROLE_NAMES)[number], Label> = {
  owner: "restricted",
  admin: "restricted",
  developer: "confidential",
  member: "internal",
  guest: "public",
};
const AGENT_OK: Record<(typeof ROLE_NAMES)[number], boolean> = {
  owner: false,
  admin: false,
  developer: true,
  member: true,
  guest: true,
};
const OPS = new Set(["eq", "ne", "lt", "lte", "gt", "gte", "in", "owner_me", "and", "or"]);
/** The columns and primary key of each table the store persists, in the order `rows()` writes them. */
const SHAPES: Readonly<Record<string, { pk: string[]; cols: string[] }>> = {
  access_meta: { pk: ["id"], cols: ["id", "epoch"] },
  access_roles: {
    pk: ["id"],
    cols: ["id", "name", "builtIn", "clearance", "assignableToAgents", "permissions", "version"],
  },
  access_role_changes: { pk: ["role_id"], cols: ["role_id", "before_json", "after_json", "by_kind", "by_id", "at"] },
  access_groups: { pk: ["id"], cols: ["id", "name", "members", "managers", "builtIn", "version"] },
  access_principals: {
    pk: ["id"],
    cols: ["id", "name", "kind", "owner", "status", "roles", "groups", "title", "createdAt", "version"],
  },
  access_assignments: { pk: ["holder", "role_id"], cols: ["holder", "role_id"] },
  access_grants: {
    pk: ["id"],
    cols: [
      "id",
      "subjectKind",
      "subjectId",
      "resourceType",
      "resourceId",
      "level",
      "conditions",
      "expiresAt",
      "by",
      "source",
      "version",
    ],
  },
  access_resources: { pk: ["id"], cols: ["id", "type", "parent_id", "label", "owner_id", "holds", "row_json"] },
  access_policies: { pk: ["key", "scope"], cols: ["key", "scope", "kind", "value", "updated_at"] },
  access_actors: {
    pk: ["id"],
    cols: [
      "id",
      "provider",
      "status",
      "engineer",
      "token_hash",
      "token_expires",
      "token_used",
      "cred_hash",
      "last_seen",
    ],
  },
  access_fields: { pk: ["k"], cols: ["k", "rank"] },
  access_local_cursor: { pk: ["id"], cols: ["id", "seq"] },
};

/** The field row that holds the cursor of the events folded into the store (modules/access/consumers.ts). */
export const CURSOR_KEY = "seed_cursor";

export function labelRank(l: Label): number {
  return LABEL_RANK[l];
}
export function labelOf(n: number): Label {
  return LABEL_OF[Math.max(0, Math.min(3, n))] ?? "public";
}

/**
 * The permission catalogue is registry.permissions, the typed list tools/gen writes into generated/registry.json from manifests/permissions.ts. It used to be read from that source
 * file as text and parsed with a regex, which broke on layout (and would have seeded a commented-out perm( call). A module may not import manifests/ (boundaries: outside the
 * layer packages) but does import generated/registry.ts, which every daemon already loads, so nothing extra has to ship with it.
 */
export const catalogue = (): readonly PermissionDef[] => registry.permissions as readonly PermissionDef[];

/** Permission keys per built-in role: the owner holds every key, a guest none, and each other role the keys whose defaults name it. */
export function parseCatalogue(defs: readonly PermissionDef[] = catalogue()): Map<string, string[]> {
  const sets = new Map<string, Set<string>>(ROLE_NAMES.map((r) => [r, new Set()]));
  if (defs.length < 50) throw new Error(`catalogue has ${defs.length} permissions`);
  for (const def of defs) {
    for (const role of ROLE_NAMES) if (role !== "guest" && def.defaults[role] === true) sets.get(role)!.add(def.key);
    sets.get("owner")!.add(def.key);
  }
  return new Map([...sets].map(([k, v]) => [k, [...v].sort()]));
}

export function nid(prefix: string): string {
  const b = new Uint8Array(9);
  crypto.getRandomValues(b);
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return `${prefix}_${s}`;
}

export function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function isExpr(x: unknown): x is Expr {
  return (
    !!x && typeof x === "object" && typeof (x as { op?: unknown }).op === "string" && OPS.has((x as { op: string }).op)
  );
}

export function page<T>(
  all: readonly T[],
  cursor?: string,
  limit?: number,
): { rows: T[]; next?: string; total: number } {
  const lim = Math.min(500, Math.max(1, limit ?? 50));
  const start = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
  const rows = all.slice(start, start + lim);
  const out: { rows: T[]; next?: string; total: number } = { rows, total: all.length };
  if (start + rows.length < all.length) out.next = String(start + rows.length);
  return out;
}

function kernelKind(k: PKind): PrincipalRow["kind"] {
  if (k === "agent") return "agent";
  if (k === "service") return "svc";
  return "person";
}
function kernelStatus(s: Status): PrincipalRow["status"] {
  if (s === "active") return "active";
  if (s === "removed") return "removed";
  return "suspended";
}
function subjectKind(k: SubjectKind): "actor" | "group" | "role" {
  if (k === "group") return "group";
  if (k === "role") return "role";
  return "actor";
}

function policyOf(p: PolicyRec): Policy | null {
  const v = p.value;
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  if (p.kind === "provider_label") {
    const allow = o.allow && typeof o.allow === "object" ? (o.allow as Record<string, number>) : {};
    const out: ProviderPolicy = { key: p.key, kind: "provider_label", allow: { ...allow } };
    if (typeof o.defaultMax === "number") out.defaultMax = o.defaultMax;
    return out;
  }
  if (p.kind === "spend" || p.kind === "limit") {
    if (typeof o.meter !== "string" || typeof o.limitMicros !== "number") return null;
    const kinds = Array.isArray(o.principalKinds)
      ? o.principalKinds.filter((k): k is "person" | "agent" | "svc" => k === "person" || k === "agent" || k === "svc")
      : undefined;
    return {
      key: p.key,
      kind: "spend",
      meter: o.meter,
      limitMicros: o.limitMicros,
      ...(kinds && kinds.length ? { principalKinds: kinds } : {}),
    };
  }
  if (p.kind === "gate") {
    if (typeof o.act !== "string" || typeof o.approver !== "string" || !Array.isArray(o.caps)) return null;
    const out: GatePolicy = {
      key: p.key,
      kind: "gate",
      act: o.act,
      approver: o.approver,
      caps: o.caps.filter((c): c is string => typeof c === "string"),
    };
    if (o.humanToo === true) out.humanToo = true;
    if (typeof o.checker_must_be_person === "boolean") out.checker_must_be_person = o.checker_must_be_person;
    return out;
  }
  return null;
}

// F49 (14 Nov 2026): the Space-level grant of each built-in role used to be added only to the snapshot the host decides with, so access.reach and access.check (built here) said "none" for what a member may use.
// The answers a screen asks for (check, reach) add them through `decisionSnapshot`; the store itself stays as the events left it.
/** the Space level each built-in role carries in a Space nothing was seeded in, the same as the seeded roles. Guest (and Temp) get nothing Space-wide: they only hold per-resource grants. */
const BUILT_IN_LEVEL: Readonly<Record<string, "manage" | "edit">> = {
  rol_owner: "manage",
  rol_admin: "manage",
  rol_developer: "edit",
  rol_member: "edit",
};

/**
 * A role carries permissions; the Space-level grant is what lets them act. A role the Space was seeded with (owner, admin, manager, member, temp) arrives with its grants and keeps exactly
 * those. The built-in rol_* roles get their standard level (BUILT_IN_LEVEL). A role made through access.roles.create has none, so one that holds permissions gets an Edit grant on the Space
 * (Manage when it is an elevated role or holds access.manage). A role with no permissions confers nothing.
 */
const ROLE_GRANTED = new WeakSet<AccessSnapshot>();
/** True when role grants were put on this snapshot (decisionSnapshot): it then answers as the host decides, not as a handler's own store did. */
export const hasRoleGrants = (snap: AccessSnapshot): boolean => ROLE_GRANTED.has(snap);

export function withRoleGrants(snap: AccessSnapshot, store: AccessStore, space: string): AccessSnapshot {
  if (ROLE_GRANTED.has(snap)) return snap;
  ROLE_GRANTED.add(snap);
  const have = new Set<string>();
  for (const g of store.grants.values())
    if (g.subject.kind === "role" && g.resource.type === "space") have.add(g.subject.id);
  for (const r of store.roles.values()) {
    if (have.has(r.id) || !r.id.startsWith("rol_")) continue;
    let level = BUILT_IN_LEVEL[r.id];
    if (!level) {
      if (r.builtIn || r.permissions.length === 0) continue;
      level = isElevatedRole(r.id, r.name) || r.permissions.includes("access.manage") ? "manage" : "edit";
    }
    snap.putGrant({
      id: `gr_role_${r.id}`,
      subject_kind: "role",
      subject_id: r.id,
      resource_type: "space",
      resource_id: space,
      level,
      by: "svc_host",
    });
  }
  return snap;
}

let decisionView: ((store: AccessStore) => AccessSnapshot | null) | null = null;
/** consumers.ts hands over the snapshot the host decides with that it keeps beside the kept store (role grants on it, current with it). */
export function setDecisionView(f: (store: AccessStore) => AccessSnapshot | null): void {
  decisionView = f;
}
const DECISIONS = new WeakMap<AccessStore, { epoch: number; snap: AccessSnapshot }>();

/**
 * The snapshot the host decides with, for the handlers that tell a screen what the server would do (access.check, access.reach). It is never the store's own snapshot with the role grants put on
 * it: the store's snapshot answers as a handler's own store always did (no role grants), and one check or reach that added them to it changed what every later read of that snapshot said (who may
 * see a share list, which rows my_access holds), for as long as the snapshot lived. The kept store's decision snapshot is the one access.sync keeps current beside it; any other store gets one built apart.
 */
export function decisionSnapshot(store: AccessStore): AccessSnapshot {
  const space = [...store.resources.values()].find((r) => r.type === "space");
  if (!space) return store.snapshot();
  const kept = decisionView?.(store);
  if (kept) return kept;
  const had = DECISIONS.get(store);
  if (had && had.epoch === store.epoch) return had.snap;
  const snap = builtDecisionSnapshot(store);
  DECISIONS.set(store, { epoch: store.epoch, snap });
  return snap;
}

/** The same, always built from the store as it is this moment: for a handler that tries a change out and takes it back. */
export function builtDecisionSnapshot(store: AccessStore): AccessSnapshot {
  const space = [...store.resources.values()].find((r) => r.type === "space");
  return space ? withRoleGrants(store.buildSnapshot(), store, space.id) : store.buildSnapshot();
}

const GRANT_COLS = [
  "id",
  "subjectKind",
  "subjectId",
  "resourceType",
  "resourceId",
  "level",
  "conditions",
  "expiresAt",
  "by",
  "source",
  "version",
];
/** The columns of a grant's row, in GRANT_COLS order. */
const grantVals = (g: GrantRec): unknown[] => [
  g.id,
  g.subject.kind,
  g.subject.id,
  g.resource.type,
  g.resource.id,
  g.level,
  JSON.stringify(g.conditions),
  g.conditions.expiresAt ?? null,
  g.by,
  g.source ?? null,
  1,
];

/** How many rows a sliced hydrate reads and turns into records between two yields (a test sets it low to force many). */
export const hydrateTuning = { page: 250 };

export class AccessStore {
  epoch = 0;
  catalogue = new Set<string>();
  roles = new Map<string, RoleRec>();
  roleChanges = new Map<string, RoleChangeRec>();
  groups = new Map<string, GroupRec>();
  principals = new Map<string, PrincipalRec>();
  grants = new Map<string, GrantRec>();
  resources = new Map<string, ResourceRec>();
  policies = new Map<string, PolicyRec>();
  actors = new Map<string, ActorRec>();
  assignments = new Map<string, string[]>();
  fieldLabels = new Map<string, number>();
  /** access_local_cursor exists here (migrations/0004): the cursor is kept there, not in access_fields */
  localCursor = false;
  idem = new Map<string, unknown>();
  private snap: AccessSnapshot | null = null;
  private snapEpoch = -1;
  /** True for a grant writer's view of the kept store (`grantView`): the maps but the grants are the kept store's own and may not be written. */
  isGrantView = false;
  /** The grant rows as the tables held them when a grant view was made, to find what the handler changed without reading anything. */
  private grantsWas: Map<string, unknown[]> | null = null;

  /**
   * A grant handler's store without reading the tables: the kept store's maps shared (they are sealed: a write to one is refused), the grants copied (the handler changes those), the kept reader
   * snapshot as the snapshot. Share, unshare and change a share used to read every row of every table into a store of their own and build a snapshot from it, 0.2 s on 20,000 records, seconds on a firm's.
   */
  static grantView(src: AccessStore, plain: AccessSnapshot): AccessStore {
    const v = new AccessStore();
    v.epoch = src.epoch;
    v.catalogue = src.catalogue;
    v.roles = src.roles;
    v.roleChanges = src.roleChanges;
    v.groups = src.groups;
    v.principals = src.principals;
    v.resources = src.resources;
    v.policies = src.policies;
    v.actors = src.actors;
    v.assignments = src.assignments;
    v.fieldLabels = src.fieldLabels;
    v.localCursor = src.localCursor;
    v.grants = new Map([...src.grants].map(([k, g]) => [k, structuredClone(g)]));
    v.grantsWas = new Map([...src.grants.values()].map((g) => [JSON.stringify([g.id]), grantVals(g)]));
    v.isGrantView = true;
    v.adoptSnapshot(plain);
    return v;
  }

  bump(): void {
    this.epoch++;
    this.snap = null;
  }
  /**
   * `bump` for a change to the named resources only: the snapshot this store holds is changed in place for those rows (as access.sync does for a registered object) and kept, not built again from
   * every resource (that was 0.1 s to 0.3 s on 38,000 resources, for each folder the sweep made follow its record). Without a current snapshot there is nothing to change and it is dropped, as `bump` does.
   */
  bumpResources(ids: readonly string[]): void {
    const held = this.snap !== null && this.snapEpoch === this.epoch ? this.snap : null;
    this.epoch++;
    this.snap = null;
    if (!held) return;
    const recs: ResourceRec[] = [];
    for (const id of ids) {
      const r = this.resources.get(id);
      if (!r) return; // a row removed: built again when asked
      recs.push(r);
    }
    for (const r of recs) held.putResource(kernelResource(r));
    this.snap = held;
    this.snapEpoch = this.epoch;
  }
  invalidate(): void {
    this.snap = null;
  }
  /**
   * Take what changed in the sync's kept store since this store was kept (resources registered, grants handlers handed over), as the tables hold it now. Records there are frozen and replaced, never changed:
   * this store gets its own copies. The snapshot it holds is patched in place, as the kept store's own is, instead of being built again from every resource. False where this store keeps no copy of the rows it
   * read (`resBase`): it could not tell later what it changed, so the caller reads the tables.
   */
  adoptChanges(c: {
    resources: ReadonlyArray<readonly [string, ResourceRec | null]>;
    grants: ReadonlyArray<{ del: readonly string[]; put: readonly GrantRec[] }>;
  }): boolean {
    if (!this.resBase) return false;
    let held = this.snap !== null && this.snapEpoch === this.epoch ? this.snap : null;
    for (const [id, r] of c.resources) {
      if (r) {
        const own = structuredClone(r);
        this.resources.set(id, own);
        this.resBase.set(id, { ...own });
        held?.putResource(kernelResource(own));
      } else {
        this.resources.delete(id);
        this.resBase.delete(id);
        held = null; // a row removed: the snapshot is built again when asked
      }
    }
    for (const g of c.grants) {
      for (const id of g.del) {
        this.grants.delete(id);
        held?.revokeGrant(id);
      }
      for (const x of g.put) {
        const own = structuredClone(x);
        this.grants.set(own.id, own);
        held?.putGrant(kernelGrant(own));
      }
    }
    this.epoch++;
    this.snap = held;
    this.snapEpoch = held ? this.epoch : -1;
    return true;
  }

  /** Take `snap` as this store's snapshot at the current epoch (the kept store of access.sync, after it changed the snapshot in place). */
  adoptSnapshot(snap: AccessSnapshot): void {
    this.snap = snap;
    this.snapEpoch = this.epoch;
  }

  seed(): void {
    const parsed = parseCatalogue();
    for (const name of ROLE_NAMES) {
      const id = `rol_${name}`;
      const permissions = parsed.get(name) ?? [];
      for (const k of permissions) this.catalogue.add(k);
      this.roles.set(id, {
        id,
        name: name.charAt(0).toUpperCase() + name.slice(1),
        builtIn: true,
        clearance: CLEARANCE[name],
        assignableToAgents: AGENT_OK[name],
        permissions: [...permissions],
      });
    }
    this.groups.set(EVERYONE, { id: EVERYONE, name: "Everyone", builtIn: true, members: [], managers: [] });
    const t = 1_700_000_000_000;
    this.policies.set(pkey("labels.provider", "space"), {
      key: "labels.provider",
      scope: "space",
      kind: "provider_label",
      updatedAt: t,
      value: { allow: { local: 3 }, defaultMax: 1 },
    });
    this.policies.set(pkey("sharing.public_links", "space"), {
      key: "sharing.public_links",
      scope: "space",
      kind: "sharing",
      value: "admins",
      updatedAt: t,
    });
    this.policies.set(pkey("sign_in.second_factor", "space"), {
      key: "sign_in.second_factor",
      scope: "space",
      kind: "sign_in",
      value: { floor: "optional" },
      updatedAt: t,
    });
    this.policies.set(pkey("retention.default", "space"), {
      key: "retention.default",
      scope: "space",
      kind: "retention",
      value: { days: 0 },
      updatedAt: t,
    });
    this.policies.set(pkey("vault.ladder", "space"), {
      key: "vault.ladder",
      scope: "space",
      kind: "vault",
      value: { order: ["use", "view", "edit", "manage"] },
      updatedAt: t,
    });
    this.epoch = 1;
    this.snap = null;
  }

  /** Row the checker and scopeFor both read: filter fields, plus label, owner and holds taken from the resource. */
  resourceRow(id: string): Record<string, unknown> | undefined {
    return rowOfResource(this.resources.get(id));
  }

  /** Cached authorize snapshot. Rebuilt only when the epoch moves. */
  snapshot(): AccessSnapshot {
    if (this.snap && this.snapEpoch === this.epoch) return this.snap;
    // the read view held across a rebuild (no snapshot kept for it any more): a fresh sealed one, built but not cached, since a reader may not write the store (review 2, finding D)
    if (READ_VIEWS.has(this) && writing === 0) return sealSnapshot(this.build());
    const snap = this.build();
    this.snap = snap;
    this.snapEpoch = this.epoch;
    return snap;
  }

  /** A snapshot of this store as it is, built apart and not kept: nothing a reader did to the kept one (the role grants `decisionSnapshot` puts on it) is in it. */
  buildSnapshot(): AccessSnapshot {
    return this.build();
  }

  /**
   * `snapshot()` for a store nobody else holds yet (one just read in slices): the snapshot is built with a turn of the event loop between its steps, and kept for the epoch it was built at. Building it
   * in one go held the loop for 40 ms to 100 ms on 38,000 resources, the first time each writer needed it.
   */
  async snapshotSliced(): Promise<AccessSnapshot> {
    if (this.snap && this.snapEpoch === this.epoch) return this.snap;
    const epoch = this.epoch;
    const steps = this.buildSteps();
    for (;;) {
      const r = steps.next();
      if (r.done) {
        if (this.epoch === epoch && !(this.snap && this.snapEpoch === epoch)) {
          this.snap = r.value;
          this.snapEpoch = epoch;
        }
        return this.snap && this.snapEpoch === this.epoch ? this.snap : r.value;
      }
      await loopYield();
    }
  }

  private build(): AccessSnapshot {
    const steps = this.buildSteps();
    for (;;) {
      const r = steps.next();
      if (r.done) return r.value;
    }
  }

  private *buildSteps(): Generator<void, AccessSnapshot, void> {
    const snap = new AccessSnapshot();
    snap.labelNames = ["Public", "Internal", "Confidential", "Restricted"];
    for (const r of this.roles.values()) {
      snap.putRole({
        id: r.id,
        clearance: labelRank(r.clearance),
        perms: [...r.permissions],
        name: r.name,
        assignableToAgents: r.assignableToAgents,
      });
    }
    snap.putRole({ id: "rol_engineer_mcp", clearance: 0, perms: ["engineer.mcp"], name: "Engineer MCP" });
    for (const p of this.principals.values()) {
      const row: PrincipalRow = { id: p.id, kind: kernelKind(p.kind), status: kernelStatus(p.status), name: p.name };
      if (p.owner) row.owner = p.owner;
      snap.putPrincipal(row);
    }
    for (const [holder, roles] of this.assignments) {
      const p = this.principals.get(holder);
      for (const roleId of roles) {
        const role = this.roles.get(roleId);
        if (isOwnerRole(roleId, role?.name) && p?.kind !== "person") continue;
        if (p?.kind === "agent" && (isElevatedRole(roleId, role?.name) || role?.assignableToAgents === false)) continue;
        snap.addPrincipalRole({ holder, role: roleId });
      }
    }
    for (const a of this.actors.values())
      if (a.engineerMcp && a.status === "active") snap.addPrincipalRole({ holder: a.id, role: "rol_engineer_mcp" });
    for (const g of this.groups.values()) for (const m of g.members) snap.addMember({ group: g.id, member: m.id });
    let batch: ResourceRow[] = [];
    for (const r of this.resources.values()) {
      batch.push(kernelResource(r));
      if (batch.length >= 1000) {
        snap.putResources(batch);
        batch = [];
        yield;
      }
    }
    snap.putResources(batch);
    for (const k of this.fieldLabels.keys())
    {
      if (k.startsWith("assistant:")) snap.setAssistant(k.slice("assistant:".length), true);
      if (k.startsWith("private:")) snap.setPrivate(k.slice("private:".length), true);
    }
    for (const g of this.grants.values()) snap.putGrant(kernelGrant(g));
    for (const [k, n] of this.fieldLabels) {
      const dot = k.indexOf(".");
      if (dot > 0) snap.setFieldLabel(k.slice(0, dot), k.slice(dot + 1), n);
    }
    const policies: Policy[] = [];
    for (const p of this.policies.values()) {
      const k = policyOf(p);
      if (k) policies.push(k);
    }
    snap.setPolicies(policies);
    snap.rowSource = (id) => this.resourceRow(id);
    return snap;
  }

  rolesOf(holder: string): string[] {
    return this.assignments.get(holder) ?? [];
  }
  setRoles(holder: string, roles: string[]): void {
    this.assignments.set(holder, [...new Set(roles)]);
  }

  directHoldersOf(roleId: string): RoleHolder[] {
    const out: RoleHolder[] = [];
    for (const [holder, roles] of this.assignments)
      if (roles.includes(roleId)) {
        const person = this.principals.get(holder);
        if (person) out.push({ kind: person.kind, id: person.id });
        else if (this.groups.has(holder)) out.push({ kind: "group", id: holder });
      }
    return out;
  }

  holdersOf(roleId: string): Ref[] {
    const out: Ref[] = [];
    const seen = new Set<string>();
    const push = (id: string): void => {
      if (seen.has(id)) return;
      const p = this.principals.get(id);
      if (!p) return;
      const role = this.roles.get(roleId);
      if (role && isOwnerRole(roleId, role.name) && p.kind !== "person") return;
      if (p.kind === "agent" && role && (isElevatedRole(roleId, role.name) || !role.assignableToAgents)) return;
      seen.add(id);
      out.push({ kind: p.kind, id: p.id });
    };
    for (const [holder, roles] of this.assignments)
      if (roles.includes(roleId)) {
        if (this.principals.has(holder)) push(holder);
        const g = this.groups.get(holder);
        if (g && !isOwnerRole(roleId, this.roles.get(roleId)?.name)) for (const m of g.members) push(m.id);
      }
    return out;
  }

  /** Permissions a principal holds from every role except one (group roles included). */
  permsExcept(id: string, skip: string): Set<string> {
    const p = this.principals.get(id);
    const roleIds = new Set<string>(this.rolesOf(id));
    for (const g of this.groups.values())
      if (g.members.some((m) => m.id === id))
        for (const r of this.rolesOf(g.id)) {
          if (!isOwnerRole(r, this.roles.get(r)?.name)) roleIds.add(r);
        }
    const out = new Set<string>();
    for (const rid of roleIds) {
      if (rid === skip) continue;
      const role = this.roles.get(rid);
      if (!role) continue;
      if (isOwnerRole(rid, role.name) && p?.kind !== "person") continue;
      if (p?.kind === "agent" && (isElevatedRole(rid, role.name) || !role.assignableToAgents)) continue;
      for (const k of role.permissions) out.add(k);
    }
    return out;
  }

  /** The grants a subject holds; a permission exception is not one (handlers/exceptions.ts lists those). */
  grantsFor(subject: SubjectRef): GrantRec[] {
    return [...this.grants.values()].filter(
      (g) => g.subject.kind === subject.kind && g.subject.id === subject.id && g.conditions.exception === undefined,
    );
  }

  /**
   * Every row of the durable tables as this store holds it: table, primary key columns, and each row's columns. `persist` compares this with what the store last read or wrote, so it writes
   * only what this store changed. A call holds its own copy of the store (hydrated when the call began), and a whole-table rewrite from an older copy wrote away the rows other calls had added since.
   */
  private rows(withResources = true): Array<{ table: string; pk: string[]; cols: string[]; vals: unknown[] }> {
    const out: Array<{ table: string; pk: string[]; cols: string[]; vals: unknown[] }> = [];
    const add = (table: string, pk: string[], cols: string[], vals: unknown[]): void => {
      out.push({ table, pk, cols, vals });
    };
    add("access_meta", ["id"], ["id", "epoch"], ["space", this.epoch]);
    for (const r of this.roles.values())
      add(
        "access_roles",
        ["id"],
        ["id", "name", "builtIn", "clearance", "assignableToAgents", "permissions", "version"],
        [r.id, r.name, r.builtIn ? 1 : 0, r.clearance, r.assignableToAgents ? 1 : 0, JSON.stringify(r.permissions), 1],
      );
    for (const [roleId, change] of this.roleChanges)
      add(
        "access_role_changes",
        ["role_id"],
        ["role_id", "before_json", "after_json", "by_kind", "by_id", "at"],
        [roleId, JSON.stringify(change.before), JSON.stringify(change.after), change.by.kind, change.by.id, change.at],
      );
    for (const g of this.groups.values())
      add(
        "access_groups",
        ["id"],
        ["id", "name", "members", "managers", "builtIn", "version"],
        [g.id, g.name, JSON.stringify(g.members), JSON.stringify(g.managers), g.builtIn ? 1 : 0, 1],
      );
    for (const p of this.principals.values()) {
      const groups = [...this.groups.values()].filter((g) => g.members.some((m) => m.id === p.id)).map((g) => g.id);
      add(
        "access_principals",
        ["id"],
        ["id", "name", "kind", "owner", "status", "roles", "groups", "title", "createdAt", "version"],
        [
          p.id,
          p.name,
          p.kind,
          p.owner ?? null,
          p.status,
          JSON.stringify(this.rolesOf(p.id)),
          JSON.stringify(groups),
          p.title ?? null,
          p.createdAt,
          1,
        ],
      );
    }
    for (const [holder, roles] of this.assignments)
      for (const roleId of roles)
        add("access_assignments", ["holder", "role_id"], ["holder", "role_id"], [holder, roleId]);
    for (const g of this.grants.values()) add("access_grants", ["id"], GRANT_COLS, grantVals(g));
    if (withResources)
      for (const r of this.resources.values())
        add("access_resources", ["id"], SHAPES["access_resources"]!.cols, resourceVals(r));
    for (const p of this.policies.values())
      add(
        "access_policies",
        ["key", "scope"],
        ["key", "scope", "kind", "value", "updated_at"],
        [p.key, p.scope, p.kind, JSON.stringify(p.value), p.updatedAt],
      );
    for (const a of this.actors.values())
      add(
        "access_actors",
        ["id"],
        ["id", "provider", "status", "engineer", "token_hash", "token_expires", "token_used", "cred_hash", "last_seen"],
        [
          a.id,
          a.provider,
          a.status,
          a.engineerMcp ? 1 : 0,
          a.tokenHash ?? null,
          a.tokenExpires ?? null,
          a.tokenUsed ? 1 : 0,
          a.credHash ?? null,
          a.lastSeenAt ?? null,
        ],
      );
    // the cursor of the folded log events is this computer's own (migrations/0004_local_cursor.sql): kept in access_local_cursor, which never travels, where that table exists
    for (const [k, n] of this.fieldLabels) {
      if (k === CURSOR_KEY && this.localCursor) add("access_local_cursor", ["id"], ["id", "seq"], [k, n]);
      else add("access_fields", ["k"], ["k", "rank"], [k, n]);
    }
    return out;
  }

  /** The rows as they stand now, by table and key, as the comparison `persist` makes next time. */
  private baseline(withResources = true): Map<string, { pk: string[]; cols: string[]; vals: Map<string, unknown[]> }> {
    const by = new Map<string, { pk: string[]; cols: string[]; vals: Map<string, unknown[]> }>();
    for (const r of this.rows(withResources)) {
      let t = by.get(r.table);
      if (!t) {
        t = { pk: r.pk, cols: r.cols, vals: new Map() };
        by.set(r.table, t);
      }
      t.vals.set(JSON.stringify(r.pk.map((c) => r.vals[r.cols.indexOf(c)])), r.vals);
    }
    return by;
  }

  private base: Map<string, { pk: string[]; cols: string[]; vals: Map<string, unknown[]> }> | null = null;
  /**
   * The resource rows as this store last read or wrote them, field by field (not as JSON): the table that grows with the Space (38,000 rows on a firm's) is not worked out into JSON on every commit to
   * find the few rows a handler changed. A resource is unchanged when its fields and its `row` object are the ones recorded; handlers replace `row`, they never edit it in place. Null where this store has no
   * copy of the table to compare with (it was seeded, or not read), and then every resource is written.
   */
  private resBase: Map<string, ResourceRec> | null = null;
  /** The rows hydrate read, until the first persist turns them into `base`. Building the comparison only when something is written keeps a read of the store cheap. */
  private raw: Map<string, Record<string, unknown>[]> | null = null;

  private fromRaw(): Map<string, { pk: string[]; cols: string[]; vals: Map<string, unknown[]> }> | null {
    if (!this.raw) return null;
    const by = new Map<string, { pk: string[]; cols: string[]; vals: Map<string, unknown[]> }>();
    for (const [table, rows] of this.raw) {
      const shape = SHAPES[table];
      if (!shape) continue;
      if (table === "access_resources" && this.resBase) continue;
      const vals = new Map<string, unknown[]>();
      for (const row of rows)
        vals.set(
          JSON.stringify(shape.pk.map((c) => row[c] ?? null)),
          shape.cols.map((c) => row[c] ?? null),
        );
      by.set(table, { pk: shape.pk, cols: shape.cols, vals });
    }
    return by;
  }

  /** Write what this store changed since it last read or wrote the tables: a changed or new row is upserted, a row it dropped is deleted, and nothing else is touched. */
  persist(db: Db): void {
    const byFields = persistMode.resourcesByFields;
    const now = this.baseline(!byFields);
    const was = this.base ?? this.fromRaw();
    for (const [table, t] of now) {
      const before = was?.get(table)?.vals;
      for (const [key, vals] of t.vals) {
        if (before?.has(key) && JSON.stringify(before.get(key)) === JSON.stringify(vals)) continue;
        const cols = t.cols.map((c) => `"${c}"`).join(",");
        const marks = t.cols.map(() => "?").join(",");
        // a counter only moves forward, whichever store writes last: the epoch, and the cursor of the events folded in
        if (table === "access_meta")
          db.run(
            `INSERT INTO access_meta (id,epoch) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET epoch = max(epoch, excluded.epoch)`,
            ...vals,
          );
        else if (table === "access_fields" && vals[0] === CURSOR_KEY)
          db.run(
            `INSERT INTO access_fields (k,rank) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET rank = max(rank, excluded.rank)`,
            ...vals,
          );
        else if (table === "access_local_cursor")
          db.run(
            `INSERT INTO access_local_cursor (id,seq) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET seq = max(seq, excluded.seq)`,
            ...vals,
          );
        else db.run(`INSERT OR REPLACE INTO ${table} (${cols}) VALUES (${marks})`, ...vals);
      }
    }
    for (const [table, t] of was ?? []) {
      const kept = now.get(table)?.vals;
      for (const [key] of t.vals) {
        if (kept?.has(key)) continue;
        const pkVals = JSON.parse(key) as unknown[];
        db.run(`DELETE FROM ${table} WHERE ${t.pk.map((c) => `"${c}" = ?`).join(" AND ")}`, ...pkVals);
      }
    }
    this.base = now;
    this.raw = null;
    if (byFields) this.persistResourceRows(db);
  }

  /** The resource rows that differ from the rows this store read or wrote: upserted, and deleted where the store dropped them. Costs one comparison of fields per resource, no JSON of the unchanged ones. */
  private persistResourceRows(db: Db): void {
    const was = this.resBase;
    const next = was ?? new Map<string, ResourceRec>();
    const cols = SHAPES["access_resources"]!.cols;
    const sql = `INSERT OR REPLACE INTO access_resources (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`;
    let seen = 0;
    for (const r of this.resources.values()) {
      const s = was?.get(r.id);
      if (s) {
        seen++;
        if (
          s.type === r.type &&
          s.parentId === r.parentId &&
          s.label === r.label &&
          s.ownerId === r.ownerId &&
          s.holds === r.holds &&
          s.row === r.row
        )
          continue;
        // the fields moved but the row it would write is the same (a row replaced by an equal one): not written, as before
        if (JSON.stringify(resourceVals(s)) === JSON.stringify(resourceVals(r))) {
          next.set(r.id, { ...r });
          continue;
        }
      }
      db.run(sql, ...resourceVals(r));
      next.set(r.id, { ...r });
    }
    if (was && was.size > seen)
      for (const id of [...was.keys()])
        if (!this.resources.has(id)) {
          db.run(`DELETE FROM access_resources WHERE "id" = ?`, id);
          was.delete(id);
        }
    this.resBase = next;
  }

  /**
   * Write the rows of the named resources that differ from what this store read (or last wrote), and the epoch: nothing else is compared or written. For a handler that changes only those resources
   * (a folder made to follow a record). `persist` turns every row of every table into text to find the same few rows (0.3 s on 11,000 resources, seconds on a firm's). Answers the rows written (what
   * the write counter moves by), or null when the store holds no copy of the resource rows to compare with (the caller then uses `persist`).
   */
  persistChangedResources(db: Db, ids: readonly string[]): number | null {
    if (this.resBase) return this.persistResourcesByFields(db, ids);
    const shape = SHAPES["access_resources"]!;
    const rawRows = this.raw?.get("access_resources");
    const baseVals = this.base?.get("access_resources")?.vals;
    if (!rawRows && !baseVals) return null;
    const valsOf = (row: Record<string, unknown>): unknown[] => shape.cols.map((c) => row[c] ?? null);
    let writes = 0;
    for (const id of ids) {
      const r = this.resources.get(id);
      const key = JSON.stringify([id]);
      let before: unknown[] | undefined;
      let at = -1;
      if (rawRows) {
        at = rawRows.findIndex((x) => x["id"] === id);
        if (at >= 0) before = valsOf(rawRows[at]!);
      } else before = baseVals!.get(key);
      if (!r) {
        if (before === undefined) continue;
        writes += db.run(`DELETE FROM access_resources WHERE "id" = ?`, id).changes;
        if (rawRows && at >= 0) rawRows.splice(at, 1);
        else baseVals?.delete(key);
        continue;
      }
      const vals = [r.id, r.type, r.parentId, r.label, r.ownerId, r.holds, r.row ? JSON.stringify(r.row) : null];
      if (before !== undefined && JSON.stringify(before) === JSON.stringify(vals)) continue;
      const cols = shape.cols.map((c) => `"${c}"`).join(",");
      writes += db.run(
        `INSERT OR REPLACE INTO access_resources (${cols}) VALUES (${shape.cols.map(() => "?").join(",")})`,
        ...vals,
      ).changes;
      if (rawRows) {
        const row = Object.fromEntries(shape.cols.map((c, i) => [c, vals[i]]));
        if (at >= 0) rawRows[at] = row;
        else rawRows.push(row);
      } else baseVals!.set(key, vals);
    }
    writes += db.run(
      `INSERT INTO access_meta (id,epoch) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET epoch = max(epoch, excluded.epoch)`,
      "space",
      this.epoch,
    ).changes;
    return writes;
  }

  /** `persistChangedResources` where the store keeps the rows it read as fields (`resBase`): one comparison of fields per named resource, no JSON of an unchanged one. */
  private persistResourcesByFields(db: Db, ids: readonly string[]): number {
    const was = this.resBase!;
    const cols = SHAPES["access_resources"]!.cols;
    let writes = 0;
    for (const id of new Set(ids)) {
      const r = this.resources.get(id);
      const s = was.get(id);
      if (!r) {
        if (!s) continue;
        writes += db.run(`DELETE FROM access_resources WHERE "id" = ?`, id).changes;
        was.delete(id);
        continue;
      }
      if (s && JSON.stringify(resourceVals(s)) === JSON.stringify(resourceVals(r))) continue;
      writes += db.run(
        `INSERT OR REPLACE INTO access_resources (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
        ...resourceVals(r),
      ).changes;
      was.set(id, { ...r });
    }
    writes += db.run(
      `INSERT INTO access_meta (id,epoch) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET epoch = max(epoch, excluded.epoch)`,
      "space",
      this.epoch,
    ).changes;
    return writes;
  }

  /**
   * Write what a grant handler (share, unshare, change a share) changed: the grant rows that differ from the rows this store read, and the epoch. Nothing else is written or compared, so the cost is
   * the number of grants, not the number of rows of the Space (`persist` writes out every row of every table to find what changed: 0.1 s on 20,000 records, seconds on a firm's). Answers how many
   * rows were written (what the tables' write counter moves by), or null when the store holds no copy of the grant rows to compare with (the caller then uses `persist`).
   */
  persistGrants(db: Db): { writes: number; put: GrantRec[]; del: string[] } | null {
    let was: Map<string, unknown[]> | undefined;
    if (this.raw) {
      const shape = SHAPES["access_grants"]!;
      was = new Map();
      for (const row of this.raw.get("access_grants") ?? [])
        was.set(
          JSON.stringify(shape.pk.map((c) => row[c] ?? null)),
          shape.cols.map((c) => row[c] ?? null),
        );
    } else was = this.grantsWas ?? this.base?.get("access_grants")?.vals;
    if (!was) return null;
    let writes = 0;
    const put: GrantRec[] = [];
    const del: string[] = [];
    const now = new Map<string, unknown[]>();
    for (const g of this.grants.values()) {
      const vals = grantVals(g);
      now.set(JSON.stringify([g.id]), vals);
    }
    for (const [key, vals] of now) {
      if (was.has(key) && JSON.stringify(was.get(key)) === JSON.stringify(vals)) continue;
      put.push(this.grants.get(JSON.parse(key)[0] as string)!);
      const cols = GRANT_COLS.map((c) => `"${c}"`).join(",");
      writes += db.run(
        `INSERT OR REPLACE INTO access_grants (${cols}) VALUES (${GRANT_COLS.map(() => "?").join(",")})`,
        ...vals,
      ).changes;
    }
    for (const key of was.keys())
      if (!now.has(key)) {
        del.push(JSON.parse(key)[0] as string);
        writes += db.run(`DELETE FROM access_grants WHERE "id" = ?`, ...(JSON.parse(key) as unknown[])).changes;
      }
    writes += db.run(
      `INSERT INTO access_meta (id,epoch) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET epoch = max(epoch, excluded.epoch)`,
      "space",
      this.epoch,
    ).changes;
    // what was written is what this store now holds, for any later write of its own
    if (this.grantsWas) this.grantsWas = new Map(now);
    else if (this.raw)
      this.raw.set(
        "access_grants",
        [...now.values()].map((vals) => Object.fromEntries(GRANT_COLS.map((c, i) => [c, vals[i]]))),
      );
    else {
      const b = this.base?.get("access_grants");
      if (b) {
        b.vals.clear();
        for (const [key, vals] of now) b.vals.set(key, vals);
      }
    }
    return { writes, put, del };
  }

  /**
   * Write the Trash mark of these resources, which already have a row: only row_json changes, so the rows that now hold the same text are written by one UPDATE for each hundreds of ids (a folder of ten thousand
   * files is a few dozen statements, not a hundred deletes and inserts). What was written is noted in the comparison `persist` makes, as in persistResources.
   */
  persistMarks(db: Db, ids: Iterable<string>): void {
    if (!this.base && this.raw) {
      this.base = this.fromRaw();
      this.raw = null;
    }
    const byText = new Map<string | null, ResourceRec[]>();
    for (const id of new Set(ids)) {
      const r = this.resources.get(id);
      if (!r) continue;
      const text = r.row ? JSON.stringify(r.row) : null;
      const at = byText.get(text);
      if (at) at.push(r);
      else byText.set(text, [r]);
    }
    const write = (): void => {
      for (const [text, rows] of byText)
        for (let i = 0; i < rows.length; i += 500) {
          const part = rows.slice(i, i + 500);
          db.run(
            `UPDATE access_resources SET row_json = ? WHERE id IN (${part.map(() => "?").join(",")})`,
            text,
            ...part.map((r) => r.id),
          );
          if (!this.base) continue;
          let t = this.base.get("access_resources");
          if (!t) {
            t = { pk: SHAPES["access_resources"]!.pk, cols: SHAPES["access_resources"]!.cols, vals: new Map() };
            this.base.set("access_resources", t);
          }
          for (const r of part)
            t.vals.set(JSON.stringify([r.id]), [r.id, r.type, r.parentId, r.label, r.ownerId, r.holds, text]);
        }
    };
    if (db.batch) db.batch(write);
    else write();
  }

  /**
   * Write just these resources and the cursor of the folded events, for a batch that only registered objects (consumers.ts `apply`): two statements per object instead of the comparison of
   * every row `persist` makes. What was written is noted in that comparison, so a later `persist` of this store neither writes these rows again nor misses one.
   */
  persistResources(db: Db, ids: Iterable<string>, cursorMoved: boolean): void {
    if (!this.base && this.raw) {
      this.base = this.fromRaw();
      this.raw = null;
    }
    const note = (table: string, key: unknown[], vals: unknown[]): void => {
      if (table === "access_resources" && this.resBase) {
        const r = this.resources.get(String(key[0]));
        if (r) this.resBase.set(r.id, { ...r });
        return;
      }
      if (!this.base) return;
      let t = this.base.get(table);
      const shape = SHAPES[table]!;
      if (!t) {
        t = { pk: shape.pk, cols: shape.cols, vals: new Map() };
        this.base.set(table, t);
      }
      t.vals.set(JSON.stringify(key), vals);
    };
    const write = (): void => {
      const rows: unknown[][] = [];
      for (const id of new Set(ids)) {
        // an id named twice is written once
        const r = this.resources.get(id);
        if (r) rows.push(resourceVals(r));
      }
      // a hundred objects to a statement: a thousand new objects were two thousand statements, each through the guard and the trigger that moves the write counter
      for (let i = 0; i < rows.length; i += 100) {
        const part = rows.slice(i, i + 100);
        db.run(`DELETE FROM access_resources WHERE id IN (${part.map(() => "?").join(",")})`, ...part.map((v) => v[0]));
        db.run(
          `INSERT INTO access_resources (id,type,parent_id,label,owner_id,holds,row_json) VALUES ${part.map(() => "(?,?,?,?,?,?,?)").join(",")}`,
          ...part.flat(),
        );
        for (const vals of part) note("access_resources", [vals[0]], vals);
      }
    };
    // one commit for the objects, not two for each: a thousand new objects were a thousand and some commits in one stretch
    if (db.batch) db.batch(write);
    else write();
    if (!cursorMoved) return;
    const n = this.fieldLabels.get(CURSOR_KEY) ?? 0;
    // the cursor is this computer's own (migrations/0004_local_cursor.sql): where access_local_cursor exists it is kept there, as `persist` keeps it, and never in access_fields, which travels
    if (this.localCursor) {
      db.run(
        "INSERT INTO access_local_cursor (id,seq) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET seq = max(seq, excluded.seq)",
        CURSOR_KEY,
        n,
      );
      note("access_local_cursor", [CURSOR_KEY], [CURSOR_KEY, n]);
    } else {
      db.run(
        "INSERT INTO access_fields (k,rank) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET rank = max(rank, excluded.rank)",
        CURSOR_KEY,
        n,
      );
      note("access_fields", [CURSOR_KEY], [CURSOR_KEY, n]);
    }
  }

  hydrate(db: Db): void {
    for (const step of this.hydrateSteps(db)) void step;
  }

  /**
   * hydrate in steps: the three tables that grow with the Space (resources, grants, principals) are read a page at a time (1,000 rows) and their rows turned into records a page at a time, and each page or
   * batch ends with a yield. hydrate() runs the steps straight through; a caller that can wait (loadStoreSliced, for access.sync at a start: reading 38,000 resources whole held the loop 4.4 s) gives
   * the event loop a turn at each yield. The result is the same store either way.
   */
  *hydrateSteps(db: Db): Generator<void, void, void> {
    // the rows as read are kept: they are what the next persist compares against, and keeping them costs nothing here
    const raw = new Map<string, Record<string, unknown>[]>();
    const read = (table: string): unknown[] => {
      const rows = db.all(`SELECT * FROM ${table}`) as Record<string, unknown>[];
      raw.set(table, rows);
      return rows;
    };
    const readPaged = function* (table: string): Generator<void, Record<string, unknown>[], void> {
      const out: Record<string, unknown>[] = [];
      for (let after = 0; ; ) {
        const page = db.all(
          `SELECT rowid AS _rid, * FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT ${hydrateTuning.page}`,
          after,
        ) as Record<string, unknown>[];
        for (const r of page) {
          after = Number(r["_rid"]);
          delete r["_rid"];
          out.push(r);
        }
        if (page.length < hydrateTuning.page) break;
        yield;
      }
      raw.set(table, out);
      return out;
    };
    this.roles.clear();
    this.roleChanges.clear();
    this.groups.clear();
    this.principals.clear();
    this.grants.clear();
    this.resources.clear();
    this.policies.clear();
    this.actors.clear();
    this.assignments.clear();
    this.fieldLabels.clear();
    this.catalogue.clear();
    const shadow = persistMode.resourcesByFields ? new Map<string, ResourceRec>() : null;
    const meta = read("access_meta") as { epoch: number }[];
    for (const r of read("access_roles") as Record<string, unknown>[]) {
      const permissions = JSON.parse(String(r.permissions)) as string[];
      const rec: RoleRec = {
        id: String(r.id),
        name: String(r.name),
        builtIn: !!r.builtIn,
        clearance: r.clearance as Label,
        assignableToAgents: !!r.assignableToAgents,
        permissions,
      };
      this.roles.set(rec.id, rec);
      if (rec.builtIn) for (const k of permissions) this.catalogue.add(k);
    }
    for (const change of read("access_role_changes") as {
      role_id: string;
      before_json: string;
      after_json: string;
      by_kind: PKind;
      by_id: string;
      at: number;
    }[])
      this.roleChanges.set(change.role_id, {
        before: JSON.parse(change.before_json),
        after: JSON.parse(change.after_json),
        by: { kind: change.by_kind, id: change.by_id },
        at: change.at,
      });
    for (const g of read("access_groups") as Record<string, unknown>[]) {
      this.groups.set(String(g.id), {
        id: String(g.id),
        name: String(g.name),
        builtIn: !!g.builtIn,
        members: JSON.parse(String(g.members)) as Ref[],
        managers: JSON.parse(String(g.managers)) as Ref[],
      });
    }
    let sinceYield = 0;
    for (const p of (yield* readPaged("access_principals")) as Record<string, unknown>[]) {
      if (++sinceYield % hydrateTuning.page === 0) yield;
      const rec: PrincipalRec = {
        id: String(p.id),
        kind: p.kind as PKind,
        name: String(p.name),
        status: p.status as Status,
        createdAt: Number(p.createdAt),
      };
      if (p.owner) rec.owner = String(p.owner);
      if (p.title) rec.title = String(p.title);
      this.principals.set(rec.id, rec);
    }
    for (const a of read("access_assignments") as { holder: string; role_id: string }[]) {
      const list = this.assignments.get(a.holder) ?? [];
      list.push(a.role_id);
      this.assignments.set(a.holder, list);
    }
    for (const g of (yield* readPaged("access_grants")) as Record<string, unknown>[]) {
      if (++sinceYield % hydrateTuning.page === 0) yield;
      const conditions = JSON.parse(String(g.conditions)) as Cond;
      if (g.expiresAt != null && conditions.expiresAt === undefined) conditions.expiresAt = Number(g.expiresAt);
      const rec: GrantRec = {
        id: String(g.id),
        subject: { kind: g.subjectKind as SubjectKind, id: String(g.subjectId) },
        resource: { type: String(g.resourceType), id: String(g.resourceId) },
        level: agentLevel(String(g.resourceType), g.level as Level),
        conditions,
        by: String(g.by),
        createdAt: Number(g.version) || 1,
      };
      if (g.source) rec.source = String(g.source);
      this.grants.set(rec.id, rec);
    }
    for (const r of (yield* readPaged("access_resources")) as Record<string, unknown>[]) {
      if (++sinceYield % hydrateTuning.page === 0) yield;
      const rec: ResourceRec = {
        id: String(r.id),
        type: String(r.type),
        parentId: r.parent_id == null ? null : String(r.parent_id),
        label: r.label as Label,
        ownerId: r.owner_id == null ? null : String(r.owner_id),
        holds: Number(r.holds),
      };
      if (r.row_json) rec.row = JSON.parse(String(r.row_json)) as Record<string, unknown>;
      this.resources.set(rec.id, rec);
      shadow?.set(rec.id, { ...rec });
    }
    for (const p of read("access_policies") as Record<string, unknown>[]) {
      const rec: PolicyRec = {
        key: String(p.key),
        scope: String(p.scope),
        kind: p.kind as PolicyKind,
        value: JSON.parse(String(p.value)),
        updatedAt: Number(p.updated_at),
      };
      this.policies.set(pkey(rec.key, rec.scope), rec);
    }
    for (const a of read("access_actors") as Record<string, unknown>[]) {
      const rec: ActorRec = {
        id: String(a.id),
        provider: String(a.provider),
        status: a.status as ActorRec["status"],
        engineerMcp: !!a.engineer,
      };
      if (a.token_hash) rec.tokenHash = String(a.token_hash);
      if (a.token_expires != null) rec.tokenExpires = Number(a.token_expires);
      if (a.token_used) rec.tokenUsed = true;
      if (a.cred_hash) rec.credHash = String(a.cred_hash);
      if (a.last_seen != null) rec.lastSeenAt = Number(a.last_seen);
      this.actors.set(rec.id, rec);
    }
    // the cursor: this computer's own row; one in access_fields (a Space from before 0004, or a copy from another computer) counts only where the local table does not exist yet
    let local: { id: string; seq: number }[] | null = null;
    try {
      local = read("access_local_cursor") as { id: string; seq: number }[];
    } catch {
      local = null;
    }
    this.localCursor = local !== null;
    for (const f of read("access_fields") as { k: string; rank: number }[])
      if (f.k !== CURSOR_KEY || !this.localCursor) this.fieldLabels.set(f.k, Number(f.rank));
    for (const c of local ?? []) if (c.id === CURSOR_KEY) this.fieldLabels.set(CURSOR_KEY, Number(c.seq));
    this.epoch = meta[0]?.epoch ?? 1;
    this.snap = null;
    this.snapEpoch = -1;
    this.base = null;
    if (shadow) raw.delete("access_resources");
    this.resBase = shadow;
    this.raw = raw;
  }
}

/** A resource as access_resources holds it, in the order of the table's columns. */
function resourceVals(r: ResourceRec): unknown[] {
  return [r.id, r.type, r.parentId, r.label, r.ownerId, r.holds, r.row ? JSON.stringify(r.row) : null];
}

/**
 * The Trash mark of a file or folder resource, kept in the resource's own row (row_json, no migration): the id of the file or folder whose move to Trash took this one with it (the same value as the
 * root_id of Files' own Trash row). The access module folds Files' Trash events into it (consumers.ts trashEvent), so a list reads it with the rows it already has, and asks Files nothing.
 */
export const TRASH_KEY = "trashRoot";
/** Is this resource in Trash (the mark is set)? */
export const isTrashed = (r: ResourceRec | undefined): boolean => typeof r?.row?.[TRASH_KEY] === "string";

/** A resource as the authorize snapshot holds it. */
export function kernelResource(r: ResourceRec): ResourceRow {
  // Only people added and Only me cut a resource off from its container (the record from its type, the type from the Space); the row keeps the natural parent, so a seed that re-registers it cannot undo the cut
  const cut = (r.row?.["audience"] === "added" || r.row?.["audience"] === "me") && r.parentId !== null;
  return {
    id: r.id,
    type: r.type,
    parent_id: cut ? null : r.parentId,
    label: labelRank(r.label),
    owner_id: r.ownerId,
    holds: r.holds,
    ...(cut && r.parentId !== null ? { home: r.parentId } : {}),
    ...(r.row?.["exportViewers"] === true ? { export_viewers: true } : {}),
    ...(typeof r.row?.["madeBy"] === "string" ? { made_by: r.row["madeBy"] } : {}),
    ...(typeof r.row?.["madeFor"] === "string" ? { made_for: r.row["madeFor"] } : {}),
    ...(r.row?.["outside"] === true ? { outside: true } : {}),
    ...(typeof r.row?.["agentHome"] === "string" ? { agent_home: r.row["agentHome"] } : {}),
    ...(r.row?.["agentShut"] === true ? { agent_shut: true } : {}),
    ...(r.row?.["ownPeople"] === true ? { own_people: true } : {}),
  };
}

/** The row the checker and scopeFor both read for a resource: filter fields, plus label, owner and holds taken from the resource. */
export function rowOfResource(r: ResourceRec | undefined): Record<string, unknown> | undefined {
  if (!r) return undefined;
  return { ...(r.row ?? {}), id: r.id, owner_id: r.ownerId, label: labelRank(r.label), holds: r.holds };
}

export function kernelGrant(g: GrantRec): GrantRow {
  const c = g.conditions;
  const conditions: NonNullable<GrantRow["conditions"]> = {};
  // copies, not the store's own objects: the snapshot must not change if a store record ever did (review finding 4)
  if (isExpr(c.rowFilter)) conditions.rowFilter = structuredClone(c.rowFilter);
  if (c.labelCeiling !== undefined) conditions.labelCeiling = labelRank(c.labelCeiling);
  if (c.hiddenFields?.length) conditions.hiddenFields = [...c.hiddenFields];
  if (c.window) {
    conditions.notBefore = c.window.from;
    conditions.notAfter = c.window.to;
  }
  if (c.export) conditions.export = true;
  if (c.reshare) conditions.reshare = true;
  if (c.narrower) conditions.narrower = { only: [...c.narrower.only] };
  const row: GrantRow = {
    id: g.id,
    subject_kind: subjectKind(g.subject.kind),
    subject_id: g.subject.id,
    resource_type: g.resource.type,
    resource_id: g.resource.id === "*" ? null : g.resource.id,
    level: g.level,
    conditions,
    expires_at: c.expiresAt ?? null,
    by: g.by,
  };
  // "audience": the roles Only people added leaves on a thing. The checker passes them over on an agent and its folder, so it must be told which they are.
  // ON_TASK: somebody put on the task of an agent. The checker keeps the agent's runs and guests out of it, and it is taken away when they leave the task
  // FOR_AUTOMATION on a channel: it lets the Automation post there, never read, and goes when the Automation is turned off
  const posts = g.resource.type === "channel" && g.source?.startsWith(FOR_AUTOMATION);
  if (g.source?.startsWith(THROUGH_AGENT) || g.source === "audience" || g.source === ON_TASK || posts) row.source = g.source;
  if (c.exception)
    row.exception = {
      perms: [...c.exception.perms],
      effect: c.exception.effect,
      ...(c.exception.own ? { own: [...c.exception.own] } : {}),
    };
  return row;
}

export function pkey(key: string, scope: string): string {
  return `${scope}\n${key}`;
}

const STORES = new WeakMap<Db, AccessStore>();

/** The tables' write counter (migrations/0006_local_stamp.sql), or null where there is none. */
export function stampNow(db: Db): number | null {
  try {
    const n = (db.all(`SELECT "n" FROM access_local_stamp WHERE "id" = 1`)[0] as { n?: unknown } | undefined)?.n;
    return typeof n === "number" || typeof n === "bigint" ? Number(n) : null;
  } catch {
    return null;
  }
}
/** The write counter as it stood when a call's own store was read from the tables. */
const LOAD_STAMP = new WeakMap<AccessStore, number | null>();
export function setLoadStamp(store: AccessStore, stamp: number | null): void {
  LOAD_STAMP.set(store, stamp);
}
/** What a grant handler changed, handed to the kept store of access.sync so it can take the change in place instead of reading every table again (consumers.ts). */
export interface GrantChange {
  loaded: number;
  after: number;
  epoch: number;
  put: GrantRec[];
  del: string[];
  /** the store the handler worked on: when the kept snapshot takes the change, it is that store's snapshot too */
  store: AccessStore;
}
type GrantCtx = Pick<AccessCtx, "db" | "emit" | "principal">;
/** For the tests: false makes grant handlers read and write the whole store, as every handler did, to compare the tables the two ways leave. */
export const persistMode = { targeted: true, resourcesByFields: true };
let grantAdopter: ((ctx: GrantCtx, change: GrantChange) => void) | null = null;
export function setGrantAdopter(f: (ctx: GrantCtx, change: GrantChange) => void): void {
  grantAdopter = f;
}

/** What a grant handler asks for when the kept store cannot serve it (it changes more than grants): it is run again on a store of its own. Nothing was written or emitted before it is thrown. */
export class NeedFullStore extends Error {
  constructor() {
    super("this change needs a store of its own");
  }
}
let writerView: ((ctx: AccessCtx) => AccessStore | null) | null = null;
export function setWriterView(f: (ctx: AccessCtx) => AccessStore | null): void {
  writerView = f;
}
/**
 * Runs a grant handler (share, unshare, change a share) on a view of the kept store of access.sync instead of a store read from the tables. Where there is no kept store, or the handler finds it
 * has to change more than grants (NeedFullStore), it runs as it always did.
 */
export function grantWriter<C extends object, A extends unknown[], R>(
  f: (ctx: C, ...a: A) => Promise<R>,
): (ctx: C, ...a: A) => Promise<R> {
  return async (ctx, ...a) => {
    const c = ctx as unknown as AccessCtx;
    if (persistMode.targeted && !STORES.has(c.db) && !READERS.has(c)) {
      const v = writerView?.(c);
      if (v) STORES.set(c.db, v);
    }
    try {
      return await f(ctx, ...a);
    } catch (e) {
      if (!(e instanceof NeedFullStore)) throw e;
      STORES.delete(c.db);
      return f(ctx, ...a);
    }
  };
}

/**
 * The writer store a folder-follows call left behind (audienceSet), per database, with the write counter as that call left it. The next writer takes it instead of reading the tables again (38,000 resources
 * is 39 page reads per call, and the folder sweep makes one call per project): it is taken only while the counter stands where the call left it, so nothing else has written since, and it is handed
 * to one call at a time (taking it removes it; a call that finishes puts it back with keepWarm).
 */
/** How a writer got its store (the guard prints them): from the warm store a call left behind, read again because the tables moved since (`stale`) or because none was left (`none`), in slices or whole. */
export const storeLoads = { warm: 0, stale: 0, none: 0, sliced: 0, whole: 0, retried: 0, caughtUp: 0, noTail: 0 };
/** Where access.sync's kept store stood when a writer's warm store was kept beside it (consumers.ts `tail`): what `since` needs to say what changed after. */
export interface SyncTail {
  store: object;
  nonRes: number;
  version: number;
  stamp: number;
  grantSeq: number;
}
export interface TailChanges {
  resources: ReadonlyArray<readonly [string, ResourceRec | null]>;
  grants: ReadonlyArray<{ del: readonly string[]; put: readonly GrantRec[] }>;
}
let syncTail: {
  tail(ctx: AccessCtx): SyncTail | null;
  since(ctx: AccessCtx, from: SyncTail): TailChanges | null;
} | null = null;
export function setSyncTail(f: NonNullable<typeof syncTail>): void {
  syncTail = f;
}
const WARM = new WeakMap<object, { store: AccessStore; stamp: number; tail: SyncTail | null }>();
function takeWarm(ctx: AccessCtx): AccessStore | null {
  const raw = rawDbOf(ctx.db);
  const w = raw ? WARM.get(raw) : undefined;
  if (!raw || !w) {
    storeLoads.none++;
    return null;
  }
  WARM.delete(raw);
  const now = stampNow(ctx.db);
  if (now !== w.stamp) {
    // the tables moved since this store was kept. When all that moved is resources the sync registered (a folder made, a record registered) and the sync's kept store is the one this was kept beside, the
    // store takes those resources and is used as it is; anything else, and it is read again
    const changes = w.tail && now !== null && now !== undefined ? syncTail?.since(ctx, w.tail) : null;
    let taken = false;
    try {
      taken = changes ? w.store.adoptChanges(changes) : false;
    } catch {
      taken = false; // half applied: the store is let go and read again
    }
    if (taken) {
      storeLoads.caughtUp++;
      LOAD_STAMP.set(w.store, now as number);
      return w.store;
    }
    storeLoads.stale++;
    return null;
  }
  storeLoads.warm++;
  LOAD_STAMP.set(w.store, w.stamp);
  return w.store;
}
/** The warm writer store, looked at and not taken: null unless the tables still stand where its last call left them. */
export function peekWarm(ctx: AccessCtx): AccessStore | null {
  const raw = rawDbOf(ctx.db);
  const w = raw ? WARM.get(raw) : undefined;
  return w && stampNow(ctx.db) === w.stamp ? w.store : null;
}
/** What a writer that changed only resources hands to the kept store of access.sync, so it takes the change in place instead of reading the tables again (consumers.ts). */
export interface ResourceChange {
  loaded: number;
  after: number;
  ids: readonly string[];
  store: AccessStore;
}
let resourceAdopter: ((ctx: GrantCtx, change: ResourceChange) => void) | null = null;
export function setResourceAdopter(f: (ctx: GrantCtx, change: ResourceChange) => void): void {
  resourceAdopter = f;
}
/** What changedResources saw of the write counter inside the transaction that wrote the rows: where it stood when the transaction began (it holds the write lock from there), the rows it wrote, where it stood after. */
const WRITTEN = new WeakMap<AccessStore, { before: number | null; after: number | null; writes: number }>();
/**
 * A handler that changed only the named resources and wrote them keeps its store for the next writer, and the kept store of access.sync takes the same rows in place. It is kept only when the counter
 * (maintained by the tables' triggers) stood, at the start of the very transaction that wrote the rows, exactly where the store was read: nothing was written to the access tables in between, by anyone.
 * The rows counted against the counter's move are only a second look that can refuse (a write that fired no trigger or an uncounted one): it never accepts. Call it last, once the change is complete.
 */
export function keepWarm(ctx: AccessCtx, store: AccessStore, writes: number | null, ids: readonly string[]): void {
  const raw = rawDbOf(ctx.db);
  const loaded = LOAD_STAMP.get(store);
  const w = WRITTEN.get(store);
  WRITTEN.delete(store);
  if (!raw || writes === null || !w || store.isGrantView || loaded == null) return;
  if (w.before === null || w.after === null || w.before !== loaded) return; // the tables moved since the store was read: not kept
  if (w.after !== w.before + w.writes || w.writes !== writes) return; // a write the rows do not account for: not kept
  if (stampNow(ctx.db) !== w.after) return;
  resourceAdopter?.(ctx, { loaded, after: w.after, ids, store });
  LOAD_STAMP.set(store, w.after);
  const tail = syncTail?.tail(ctx) ?? null;
  // the kept store accounts for every write up to where this store was left (its own rows were handed over just above): only then is it a point to catch up from
  if (!tail || tail.stamp !== w.after) storeLoads.noTail++;
  WARM.set(raw, { store, stamp: w.after, tail: tail && tail.stamp === w.after ? tail : null });
}

export function storeOf(ctx: AccessCtx): AccessStore {
  // a read-only capability (handlers/index.ts readOnly) reads the kept view of access.sync: no read of the tables, and no way to change it
  if (READERS.has(ctx) && readView) {
    const v = readView(ctx);
    if (v) return v;
  }
  let s = STORES.get(ctx.db);
  if (s) return s;
  // a read never writes: on empty tables a reader answers from the seed in memory, writes nothing (a write here could race the owner's claim on a fresh Space) and keeps nothing, so the writer's first
  const reader = READERS.has(ctx);
  if (!reader) {
    const warm = takeWarm(ctx);
    if (warm) {
      STORES.set(ctx.db, warm);
      return warm;
    }
  }
  storeLoads.whole++;
  let kept = true;
  s = loadStore(
    ctx.db,
    (ok) => {
      if (!ok && reader) kept = false;
    },
    !reader,
  );
  LOAD_STAMP.set(s, stampNow(ctx.db));
  if (kept) STORES.set(ctx.db, s);
  return s;
}

/**
 * The writer store of this call's db handle, read in slices before the handler first asks for it (storeOf then finds it). A handler that is async can wait for this; reading the tables whole inside
 * storeOf held the event loop for up to 0.4 s per call on a Space of 38,000 records (the folder sweep makes 40 such calls). The store is kept only if the write counter did not move while it was read;
 * otherwise nothing is kept and storeOf reads the tables as before.
 */
export async function primeStore(ctx: AccessCtx): Promise<void> {
  if (READERS.has(ctx) || STORES.has(ctx.db)) return;
  const warm = takeWarm(ctx);
  if (warm) {
    STORES.set(ctx.db, warm);
    return;
  }
  const turn = (): Promise<void> => new Promise((done) => setImmediate(done));
  // another writer may move the counter while the tables are read in slices: the read is made again (a few times) before storeOf is left to read them whole, which holds the loop for the whole read
  for (let tries = 0; tries < 4; tries++) {
    const before = stampNow(ctx.db);
    if (before === null || before === undefined) return;
    if (tries > 0) storeLoads.retried++;
    const s = await loadStoreSliced(ctx.db, turn);
    if (!s || STORES.has(ctx.db)) return;
    storeLoads.sliced++;
    await s.snapshotSliced();
    if (STORES.has(ctx.db)) return;
    if (stampNow(ctx.db) !== before) continue;
    LOAD_STAMP.set(s, before);
    STORES.set(ctx.db, s);
    return;
  }
}

/** A store read from the tables; a Space whose tables are empty gets the built-in roles and policies, written at once (`persist` false: seeded in memory only, for a read). */
export function loadStore(db: Db, written?: (ok: boolean) => void, persist = true): AccessStore {
  const s = new AccessStore();
  let rows: unknown[] = [];
  try {
    rows = db.all("SELECT * FROM access_roles");
  } catch {
    rows = [];
  }
  if (rows.length) s.hydrate(db);
  else {
    try {
      db.all("SELECT id FROM access_local_cursor LIMIT 1");
      s.localCursor = true;
    } catch {
      /* a Space from before migration 0004 */
    }
    s.seed();
    if (!persist) {
      written?.(false); // the seed stays in memory: the caller must not keep this store as if the tables held it
      return s;
    }
    // a db that cannot take the tables still serves the memory snapshot; `written` says the seed did not reach them, so nobody keeps this store as if it had
    try {
      s.persist(db);
    } catch {
      written?.(false);
    }
  }
  return s;
}

/**
 * A store read from the tables in steps, with `turn` awaited between them so the event loop is served meanwhile. Null where the tables hold no roles yet: that is the seed path, which loadStore
 * takes. The tables may change while it is read (another handler writes between two steps): the caller compares the write counter before and after and discards the store if it moved.
 */
export async function loadStoreSliced(db: Db, turn: () => Promise<void>): Promise<AccessStore | null> {
  let rows: unknown[] = [];
  try {
    rows = db.all("SELECT id FROM access_roles LIMIT 1");
  } catch {
    rows = [];
  }
  if (!rows.length) return null;
  const s = new AccessStore();
  for (const step of s.hydrateSteps(db)) {
    void step;
    await turn();
  }
  return s;
}

export function dropStore(db: Db): void {
  STORES.delete(db);
}

// ---- the read view -------------------------------------------------------------------------------------------------------
// access.sync keeps one store per daemon database (consumers.ts). A capability that only reads is handed that store instead of reading every access table again. It is sealed: outside the
// sync's own synchronous work every map refuses set, delete and clear, every record in it is frozen, its fields and its write methods refuse, and the snapshot it answers through
// `snapshot()` refuses every mutator. The sync replaces records rather than changing them (consumers.ts applyEvent), so a reader holding one never sees it change under it.

const READERS = new WeakSet<object>();
/** True for a call of a capability wrapped in readOnly: it never changes the access store. */
export const isReader = (ctx: object): boolean => READERS.has(ctx);
/** A context that reads what `ctx` writes through: the same database, and the kept read view in place of a store of its own. A writer that must wait for a view to be built asks it of this one (handlers/share.ts settleForWriter). */
export function asReader<C extends object>(ctx: C): C {
  const r = Object.create(ctx) as C;
  READERS.add(r);
  return r;
}
let readView: ((ctx: AccessCtx) => AccessStore | null) | null = null;
/** consumers.ts hands over how to find the kept view of a ctx's database. */
export function setReadView(f: (ctx: AccessCtx) => AccessStore | null): void {
  readView = f;
}

/** Wrap a capability that never changes the access store: its calls to storeOf get the kept read view when there is one (else a store of their own, as before). */
export function readOnly<C extends AccessCtx, I, R>(
  h: (ctx: C, input: I) => Promise<R>,
): (ctx: C, input: I) => Promise<R> {
  return (ctx, input) => {
    READERS.add(ctx);
    return h(ctx, input);
  };
}

let writing = 0;
/** Run `f` as the writer of sealed stores and snapshots (access.sync only). */
export function asKeptWriter<T>(f: () => T): T {
  writing++;
  try {
    return f();
  } finally {
    writing--;
  }
}
export const READ_VIEW_REFUSAL = "The access read view cannot be changed by a capability that reads.";
function mustWrite(): void {
  if (writing === 0) throw new Error(READ_VIEW_REFUSAL);
}

function deepFreeze<T>(v: T): T {
  if (v === null || typeof v !== "object" || Object.isFrozen(v)) return v;
  for (const x of Object.values(v as object)) deepFreeze(x);
  return Object.freeze(v);
}
class SealedMap<K, V> extends Map<K, V> {
  sealed = false;
  /** Moves on every change, so what is derived from the map (an index of the children of each resource) can be kept while it stands. */
  version = 0;
  /** The keys changed at versions floor+1 .. version, newest last (bounded): what a holder of an older version has to look at, instead of every entry. (The Map constructor calls `set` before these fields exist: those are not logged.) */
  private log: K[] = [];
  private floor = 0;
  private note(k: K): void {
    const log = this.log as K[] | undefined;
    if (!log) return;
    log.push(k);
    if (log.length > 4096) {
      const drop = log.length - 2048;
      log.splice(0, drop);
      this.floor += drop;
    }
  }
  /** The keys changed since `version`, or null when that is older than the log goes back (look at everything). */
  changesSince(version: number): K[] | null {
    if (version < this.floor || version > this.version) return null;
    return this.log.slice(version - this.floor);
  }
  override set(k: K, v: V): this {
    if (this.sealed) {
      mustWrite();
      deepFreeze(v);
    }
    this.version++;
    this.note(k);
    return super.set(k, v);
  }
  override delete(k: K): boolean {
    if (this.sealed) mustWrite();
    this.version++;
    this.note(k);
    return super.delete(k);
  }
  override clear(): void {
    if (this.sealed) mustWrite();
    this.version++;
    this.log = [];
    this.floor = this.version;
    super.clear();
  }
}
/** The version of a sealed resource map, or undefined for a plain Map. */
export const mapVersion = (m: unknown): number | undefined =>
  m instanceof SealedMap ? (m as SealedMap<unknown, unknown>).version : undefined;
/** The keys a sealed map changed since `version`, or null (a plain map, or a version the log no longer reaches). */
export const mapChangesSince = (m: unknown, version: number): string[] | null =>
  m instanceof SealedMap ? (m as SealedMap<string, unknown>).changesSince(version) : null;
class SealedSet<T> extends Set<T> {
  sealed = false;
  override add(v: T): this {
    if (this.sealed) mustWrite();
    return super.add(v);
  }
  override delete(v: T): boolean {
    if (this.sealed) mustWrite();
    return super.delete(v);
  }
  override clear(): void {
    if (this.sealed) mustWrite();
    super.clear();
  }
}
/** Every own field becomes an accessor whose setter refuses outside the writer; `methods` refuse outside the writer too; nothing new can be added. */
function sealFields(o: object, methods: readonly string[]): void {
  const rec = o as Record<string, unknown>;
  for (const k of Object.keys(rec)) {
    let v = rec[k];
    Object.defineProperty(o, k, {
      get: () => v,
      set: (x: unknown) => {
        mustWrite();
        v = x;
      },
      enumerable: true,
      configurable: false,
    });
  }
  for (const m of methods) {
    const f = rec[m] as (...a: unknown[]) => unknown;
    Object.defineProperty(o, m, {
      value: (...a: unknown[]) => {
        mustWrite();
        return f.apply(o, a);
      },
      writable: false,
      enumerable: false,
      configurable: false,
    });
  }
  Object.preventExtensions(o);
}

/** Seal a store for the read view (called once, as the writer, on the store access.sync keeps). */
const READ_VIEWS = new WeakSet<AccessStore>();
/** The records of a store frozen a slice at a time, with a turn of the event loop between slices: sealStore (one pass over every record, 40 ms on 38,000) then finds them frozen already. */
export async function freezeSliced(store: AccessStore): Promise<void> {
  for (const v of Object.values(store as unknown as Record<string, unknown>)) {
    if (!(v instanceof Map)) continue;
    let n = 0;
    for (const x of v.values()) {
      deepFreeze(x);
      if (++n % 1000 === 0) await loopYield();
    }
  }
}

export function sealStore(store: AccessStore): AccessStore {
  READ_VIEWS.add(store);
  const rec = store as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(rec)) {
    if (k === "base" || k === "raw" || k === "resBase") continue; // what persist compares against: the store's own, never read by a capability
    if (v instanceof Map) {
      const m = new SealedMap(v);
      for (const x of m.values()) deepFreeze(x);
      m.sealed = true;
      rec[k] = m;
    } else if (v instanceof Set) {
      const m = new SealedSet(v);
      m.sealed = true;
      rec[k] = m;
    }
  }
  sealFields(store, [
    "bump",
    "invalidate",
    "seed",
    "hydrate",
    "persist",
    "persistResources",
    "persistChangedResources",
    "persistGrants",
    "setRoles",
    "adoptSnapshot",
  ]);
  return store;
}

const SNAP_MUTATORS = [
  "putPrincipal",
  "setAssistant",
  "setPrivate",
  "putRole",
  "addPrincipalRole",
  "removePrincipalRole",
  "addMember",
  "removeMember",
  "putGrant",
  "revokeGrant",
  "putResource",
  "putResources",
  "setFieldLabel",
  "setPolicies",
  "changed",
] as const;
/** Seal a snapshot of the read view: every mutator and every public field refuses outside the writer. Its derived caches (filled by reading) are private and still fill. */
export function sealSnapshot(snap: AccessSnapshot): AccessSnapshot {
  const rec = snap as unknown as Record<string, unknown>;
  for (const k of ["epoch", "labelNames", "rowSource", "clock"]) {
    let v = rec[k];
    if (k === "labelNames") v = Object.freeze([...(v as string[])]);
    Object.defineProperty(snap, k, {
      get: () => v,
      set: (x: unknown) => {
        mustWrite();
        v = x;
      },
      enumerable: true,
      configurable: false,
    });
  }
  for (const m of SNAP_MUTATORS) {
    const f = (Object.getPrototypeOf(snap) as Record<string, (...a: unknown[]) => unknown>)[m]!;
    Object.defineProperty(snap, m, {
      value: (...a: unknown[]) => {
        mustWrite();
        return f.apply(snap, a);
      },
      writable: false,
      enumerable: false,
      configurable: false,
    });
  }
  return snap;
}

export function changed(
  ctx: AccessCtx,
  store: AccessStore,
  what: "role" | "group" | "membership" | "label" | "actor" | "assignment",
): void {
  store.bump();
  ctx.emit("access.changed", String(store.epoch), { epoch: store.epoch, what, by: ctx.principal.id });
  try {
    store.persist(ctx.db);
  } catch (e) {
    store.bump();
    throw e;
  }
}

/** `changed` for a handler that changes only the named resources (see AccessStore.persistChangedResources); falls back to the whole write where the store has no copy of the rows to compare with. */
export function changedResources(ctx: AccessCtx, store: AccessStore, ids: readonly string[]): number | null {
  store.bumpResources(ids);
  ctx.emit("access.changed", String(store.epoch), { epoch: store.epoch, what: "assignment", by: ctx.principal.id });
  try {
    const run = (): number | null => {
      const before = stampNow(ctx.db);
      const writes = store.persistChangedResources(ctx.db, ids);
      if (writes === null) store.persist(ctx.db);
      else WRITTEN.set(store, { before, after: stampNow(ctx.db), writes });
      return writes;
    };
    return ctx.db.batch ? ctx.db.batch(run) : run();
  } catch (e) {
    store.bump();
    throw e;
  }
}

/**
 * `changed` for a handler that only adds, changes or removes grants (share, unshare, change a share): it writes the grant rows that differ and the epoch, not every row of every table, and when the
 * tables' write counter shows nothing else wrote since the store was read, it hands the change to the kept store of access.sync so the next sync takes it in place (no second read of the tables).
 */
export function changedGrants(ctx: GrantCtx, store: AccessStore): void {
  store.bump();
  ctx.emit("access.changed", String(store.epoch), { epoch: store.epoch, what: "assignment", by: ctx.principal.id });
  let out: { writes: number; put: GrantRec[]; del: string[] } | null;
  try {
    out = persistMode.targeted ? store.persistGrants(ctx.db) : null;
    if (out === null) {
      store.persist(ctx.db);
      return;
    }
  } catch (e) {
    store.bump();
    throw e;
  }
  const loaded = LOAD_STAMP.get(store);
  const after = stampNow(ctx.db);
  if (grantAdopter && loaded != null && after !== null && after === loaded + out.writes)
    grantAdopter(ctx, { loaded, after, epoch: store.epoch, put: out.put, del: out.del, store });
}

/** Inline reducers drop the snapshot. Row changes live in the tables the handler writes in the same turn. */
export const inline = {
  "access.changed": (store: AccessStore): void => {
    store.invalidate();
  },
  "grant.created": (store: AccessStore): void => {
    store.invalidate();
  },
  "grant.updated": (store: AccessStore): void => {
    store.invalidate();
  },
  "grant.revoked": (store: AccessStore): void => {
    store.invalidate();
  },
  "policy.changed": (store: AccessStore): void => {
    store.invalidate();
  },
};
export const consumers = {};

export function roleView(
  store: AccessStore,
  r: RoleRec,
): {
  id: string;
  name: string;
  builtIn: boolean;
  clearance: Label;
  assignableToAgents: boolean;
  permissions: string[];
  holders: number;
  /** How many of the holders are agents, so a page can say people and agents apart. */
  agents: number;
} {
  const held = store.holdersOf(r.id);
  return {
    id: r.id,
    name: r.name,
    builtIn: r.builtIn,
    clearance: r.clearance,
    assignableToAgents: r.assignableToAgents,
    permissions: r.permissions,
    holders: held.length,
    agents: held.filter((h) => h.kind === "agent").length,
  };
}

export function groupView(g: GroupRec): GroupRec {
  return {
    id: g.id,
    name: g.name,
    builtIn: g.builtIn,
    members: g.members.map((m) => ({ kind: m.kind, id: m.id })),
    managers: g.managers.map((m) => ({ kind: m.kind, id: m.id })),
  };
}

/**
 * An agent has three levels (owner, 4 Nov): Can use, Can edit, Can manage. "Can chat with" was merged into Can use, so an old View grant on an agent is Use, wherever it is read from.
 * Migration 0005 rewrites the stored rows; this covers a row that arrives from the log or a peer after it.
 */
export function agentLevel(resourceType: string, level: Level): Level {
  return resourceType === "agent" && level === "view" ? "use" : level;
}

/** Clear the made-by stamp of a resource: the agent has only what its role and the person's grants give it from now on. Idempotent. */
export function clearMadeBy(store: AccessStore, id: string): boolean {
  const res = store.resources.get(id);
  if (!res?.row || res.row["madeBy"] === undefined) return false;
  const { madeBy: _b, madeFor: _f, ...rest } = res.row;
  void _b;
  void _f;
  store.resources.set(id, { ...res, row: rest });
  return true;
}

export function grantView(g: GrantRec): GrantRec {
  const conditions: Cond = {};
  if (g.conditions.rowFilter !== undefined) conditions.rowFilter = g.conditions.rowFilter;
  if (g.conditions.hiddenFields) conditions.hiddenFields = g.conditions.hiddenFields;
  if (g.conditions.labelCeiling) conditions.labelCeiling = g.conditions.labelCeiling;
  if (g.conditions.window) conditions.window = g.conditions.window;
  if (g.conditions.expiresAt !== undefined) conditions.expiresAt = g.conditions.expiresAt;
  if (g.conditions.export) conditions.export = true;
  if (g.conditions.reshare) conditions.reshare = true;
  if (g.conditions.narrower) conditions.narrower = { only: [...g.conditions.narrower.only] };
  const out: GrantRec = {
    id: g.id,
    subject: { kind: g.subject.kind, id: g.subject.id },
    resource: { type: g.resource.type, id: g.resource.id },
    level: g.level,
    conditions,
    by: g.by,
    createdAt: g.createdAt,
  };
  if (g.source) out.source = g.source;
  return out;
}

type PrincipalOut = {
  id: string;
  kind: PKind;
  name: string;
  owner?: string;
  private?: boolean;
  assistant?: boolean;
  agentName?: string;
  status: Status;
  roles: string[];
  groups: string[];
  title?: string;
  createdAt: number;
};

/** The access_fields key that marks an agent private to its person (no dot: never a field label). */
const PRIVATE_KEY = (id: string): string => `private:${id}`;
/** Mark or unmark an agent as private to its person. True when it changed. */
export function setPrivate(store: AccessStore, id: string, on: boolean, assistant = false): boolean {
  const had = store.fieldLabels.has(PRIVATE_KEY(id));
  const wasAssistant = store.fieldLabels.has(ASSISTANT_KEY(id));
  const isAssistant = on && assistant;
  if (had === on && wasAssistant === isAssistant) return false;
  if (on) store.fieldLabels.set(PRIVATE_KEY(id), 1);
  else store.fieldLabels.delete(PRIVATE_KEY(id));
  if (isAssistant) store.fieldLabels.set(ASSISTANT_KEY(id), 1);
  else store.fieldLabels.delete(ASSISTANT_KEY(id));
  return true;
}
/** The access_fields key that marks an agent as its person's own Assistant (their hands on what they own; see kernel authorize). */
const ASSISTANT_KEY = (id: string): string => `assistant:${id}`;
export const isPrivateAgent = (store: AccessStore, id: string): boolean => store.fieldLabels.has(PRIVATE_KEY(id));
/** How someone else's private agent is named (lib/words/agent-name, lead 12 Nov): their Assistant as "Maya’s Assistant", an outside agent they connected as "Maya Lin (Agent)". */
export const asAgentOf = (personName: string, assistant = false): string =>
  agentOfName(personName, assistant ? "assistant" : "outside");

/**
 * A principal as `viewer` sees it. Someone else's private agent (their assistant, an outside agent they connected) is named as its person, "Ilian Ibarra (Agent)", wears its person's face (`owner`),
 * and never carries its own name, except for an owner or admin (`agentName`, for the audit details line). Its person sees it as it is. No viewer (the server's own reads) sees it as it is.
 */
export function principalView(
  store: AccessStore,
  p: PrincipalRec,
  viewer?: { id: string; admin: boolean },
): PrincipalOut {
  const groups = [...store.groups.values()].filter((g) => g.members.some((m) => m.id === p.id)).map((g) => g.id);
  const out: PrincipalOut = {
    id: p.id,
    kind: p.kind,
    name: p.name,
    status: p.status,
    roles: store.rolesOf(p.id),
    groups,
    createdAt: p.createdAt,
  };
  if (p.owner) out.owner = p.owner;
  if (p.title) out.title = p.title;
  if (
    viewer !== undefined &&
    p.kind === "agent" &&
    p.owner !== undefined &&
    p.owner !== viewer.id &&
    isPrivateAgent(store, p.id)
  ) {
    out.private = true;
    const assistant = store.fieldLabels.has(ASSISTANT_KEY(p.id));
    out.name = asAgentOf(store.principals.get(p.owner)?.name ?? "Someone", assistant);
    if (assistant) out.assistant = true;
    if (viewer.admin) out.agentName = p.name;
  }
  return out;
}

export const LABELS: { label: Label; rank: number; providers: "any" | "approved" | "none"; syncToLaptop: boolean }[] = [
  { label: "public", rank: 0, providers: "any", syncToLaptop: true },
  { label: "internal", rank: 1, providers: "any", syncToLaptop: true },
  { label: "confidential", rank: 2, providers: "approved", syncToLaptop: true },
  { label: "restricted", rank: 3, providers: "none", syncToLaptop: false },
];

const DEFAULT_KEYS = new Set([
  "labels.provider",
  "sharing.public_links",
  "sign_in.second_factor",
  "retention.default",
  "vault.ladder",
]);
export function isDefaultPolicy(key: string): boolean {
  return DEFAULT_KEYS.has(key);
}

export function kindFor(key: string): PolicyKind {
  if (key === "labels.provider" || key.startsWith("label.") || key.startsWith("provider.")) return "provider_label";
  if (key.startsWith("gate.")) return "gate";
  if (key.startsWith("spend.")) return "spend";
  if (key.startsWith("limit.")) return "limit";
  if (key === "retention.default" || key.startsWith("retention.")) return "retention";
  if (key === "sign_in.second_factor" || key.startsWith("sign_in.") || key.startsWith("signin.")) return "sign_in";
  if (key === "sharing.public_links" || key.startsWith("sharing.")) return "sharing";
  if (key === "vault.ladder" || key.startsWith("vault.")) return "vault";
  return "limit";
}
